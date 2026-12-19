//! Cola de descargas: cuántas van a la vez, pausa, reanudación y cancelación.

use crate::engine::{self, Event, Item, KillHandle, Options, Tools};
use crate::follow::write_json;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Queued,
    Running,
    Processing,
    Paused,
    Done,
    Error,
    Cancelled,
}

/// Lo que ve la interfaz.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    pub id: u64,
    #[serde(default)]
    pub url: String,
    pub title: String,
    pub thumbnail: Option<String>,
    pub label: String,
    pub status: Status,
    pub fraction: Option<f64>,
    pub bytes: Option<f64>,
    pub speed: Option<f64>,
    pub eta: Option<f64>,
    pub error: Option<String>,
    /// Terminó bien, pero falta algo (p. ej. subtítulos).
    pub warning: Option<String>,
    pub file: Option<PathBuf>,
}

/// Lo que se guarda en disco de cada descarga, terminada o no.
#[derive(Serialize, Deserialize)]
struct Saved {
    #[serde(flatten)]
    view: View,
    #[serde(default)]
    options: Options,
    #[serde(default)]
    dir: PathBuf,
}

struct Job {
    view: View,
    options: Options,
    dir: PathBuf,
    /// Hay un hilo a cargo. Sigue a true un instante tras pausar, hasta que muere el proceso.
    active: bool,
    kill: Option<KillHandle>,
    /// Reintentos automáticos tras un 403 desde el último arranque a mano.
    retries: u8,
}

/// Cuántas veces se reintenta sola una descarga rechazada con 403.
const AUTO_RETRIES: u8 = 3;

struct Inner {
    jobs: Vec<Job>,
    next_id: u64,
    max: usize,
}

pub struct Queue {
    inner: Mutex<Inner>,
    pub tools: Tools,
    tmp: PathBuf,
    /// La cola y lo ya descargado, para recuperarlos al abrir la app.
    nest: PathBuf,
    emit: Box<dyn Fn(&View) + Send + Sync>,
}

/// Tamaño de un archivo, o de todos los de una carpeta de capítulos.
fn size(p: &std::path::Path) -> u64 {
    match std::fs::read_dir(p) {
        Ok(dir) => dir.flatten().filter_map(|e| e.metadata().ok()).map(|m| m.len()).sum(),
        Err(_) => std::fs::metadata(p).map(|m| m.len()).unwrap_or(0),
    }
}

fn live(s: Status) -> bool {
    matches!(s, Status::Running | Status::Processing)
}

/// Velocidad suavizada: la que da yt-dlp salta con cada bloque.
#[derive(Default)]
struct Meter {
    last: Option<(Instant, f64)>,
    speed: Option<f64>,
}

impl Meter {
    fn update(&mut self, bytes: f64) {
        let Some((t, b)) = self.last else {
            self.last = Some((Instant::now(), bytes));
            return;
        };
        if bytes < b {
            // Empieza otro archivo (el audio, tras el vídeo).
            self.last = Some((Instant::now(), bytes));
            return;
        }
        let dt = t.elapsed().as_secs_f64();
        if dt < 0.5 {
            return;
        }
        let now = (bytes - b) / dt;
        self.speed = Some(self.speed.map_or(now, |s| s * 0.75 + now * 0.25));
        self.last = Some((Instant::now(), bytes));
    }
}

impl Queue {
    pub fn new(tools: Tools, tmp: PathBuf, nest: PathBuf, emit: impl Fn(&View) + Send + Sync + 'static) -> Arc<Self> {
        let jobs: Vec<Job> = std::fs::read(&nest)
            .ok()
            .and_then(|b| serde_json::from_slice::<Vec<Saved>>(&b).ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|s| match s.view.status {
                Status::Done => s.view.file.as_ref().is_some_and(|f| f.exists()),
                Status::Cancelled => false,
                _ => engine::check_url(&s.view.url).is_ok() && s.options.validate().is_ok(),
            })
            .map(|Saved { mut view, options, dir }| {
                // Lo que estaba en marcha al cerrar vuelve a la cola y sigue donde iba.
                if live(view.status) {
                    view.status = Status::Queued;
                }
                Job { view, options, dir, active: false, kill: None, retries: 0 }
            })
            .collect();
        let next_id = jobs.iter().map(|j| j.view.id).max().unwrap_or(0) + 1;
        // Restos a medio bajar que ya no son de nadie (solo hay una instancia de la app).
        for dir in std::fs::read_dir(&tmp).into_iter().flatten().flatten() {
            let id = dir.file_name().to_string_lossy().parse::<u64>().ok();
            if !jobs.iter().any(|j| Some(j.view.id) == id && j.view.status != Status::Done) {
                let _ = std::fs::remove_dir_all(dir.path());
            }
        }
        let queue = Arc::new(Self {
            inner: Mutex::new(Inner { jobs, next_id, max: 3 }),
            nest,
            tools,
            tmp,
            emit: Box::new(emit),
        });
        queue.pump();
        queue
    }

    fn save(&self, jobs: &[Job]) {
        let done = jobs.iter().filter(|j| j.view.status == Status::Done).count();
        let mut skip = done.saturating_sub(500);
        let keep: Vec<Saved> = jobs
            .iter()
            .filter(|j| match j.view.status {
                Status::Cancelled => false,
                Status::Done if skip > 0 => {
                    skip -= 1;
                    false
                }
                _ => true,
            })
            .map(|j| Saved { view: j.view.clone(), options: j.options.clone(), dir: j.dir.clone() })
            .collect();
        write_json(&self.nest, &keep);
    }

    pub fn views(&self) -> Vec<View> {
        let q = self.inner.lock().unwrap();
        q.jobs.iter().filter(|j| j.view.status != Status::Cancelled).map(|j| j.view.clone()).collect()
    }

    pub fn busy(&self) -> bool {
        self.inner.lock().unwrap().jobs.iter().any(|j| j.active)
    }

    /// Al cerrar la app: corta los procesos sin tocar la cola, que se reanuda al volver.
    pub fn kill_all(&self) {
        self.inner.lock().unwrap().jobs.iter_mut().for_each(|j| j.kill = None);
    }

    pub fn file(&self, id: u64) -> Option<PathBuf> {
        self.inner.lock().unwrap().jobs.iter().find(|j| j.view.id == id)?.view.file.clone()
    }

    pub fn set_max(self: &Arc<Self>, max: usize) {
        self.inner.lock().unwrap().max = max.clamp(1, 8);
        self.pump();
    }

    pub fn add(self: &Arc<Self>, items: Vec<Item>, options: Options, dir: PathBuf) {
        let mut label = options.format.to_uppercase();
        if options.is_video() {
            label += &options.height.map(|h| format!(" · {h}p")).unwrap_or_else(|| " · máxima".into());
        } else if let Some(b) = options.bitrate {
            label += &format!(" · {b} kbps");
        }
        if options.clip.is_some() {
            label += " · fragmento";
        }
        if options.chapters {
            label += " · capítulos";
        }
        {
            let mut q = self.inner.lock().unwrap();
            for item in items {
                let id = q.next_id;
                q.next_id += 1;
                let view = View {
                    id,
                    url: item.url,
                    title: item.title,
                    thumbnail: item.thumbnail,
                    label: label.clone(),
                    status: Status::Queued,
                    fraction: None,
                    bytes: None,
                    speed: None,
                    eta: None,
                    error: None,
                    warning: None,
                    file: None,
                };
                (self.emit)(&view);
                q.jobs.push(Job {
                    view,
                    options: options.clone(),
                    dir: dir.clone(),
                    active: false,
                    kill: None,
                    retries: 0,
                });
            }
            self.save(&q.jobs);
        }
        self.pump();
    }

    /// Cambia el estado si `allowed` lo permite y corta el proceso si lo había.
    fn stop(&self, id: u64, to: Status, allowed: impl Fn(Status) -> bool) {
        let mut q = self.inner.lock().unwrap();
        let Some(i) = q.jobs.iter().position(|j| j.view.id == id) else { return };
        let j = &mut q.jobs[i];
        if !allowed(j.view.status) {
            return;
        }
        j.view.status = to;
        j.view.speed = None;
        j.view.eta = None;
        j.kill = None;
        (self.emit)(&j.view);
        let idle = !j.active;
        self.save(&q.jobs);
        if to == Status::Cancelled && idle {
            q.jobs.remove(i);
            let _ = std::fs::remove_dir_all(self.tmp.join(id.to_string()));
        }
    }

    pub fn pause(self: &Arc<Self>, id: u64) {
        self.stop(id, Status::Paused, |s| matches!(s, Status::Queued | Status::Running));
        self.pump();
    }

    /// Quita de la lista; si estaba a medias, la cancela. Nunca borra un archivo terminado.
    pub fn remove(self: &Arc<Self>, id: u64) {
        self.stop(id, Status::Cancelled, |_| true);
        self.pump();
    }

    /// Reanuda una pausada o reintenta una fallida: yt-dlp continúa desde lo ya bajado.
    pub fn resume(self: &Arc<Self>, id: u64) {
        self.with(id, |j| {
            if matches!(j.view.status, Status::Paused | Status::Error) {
                j.view.status = Status::Queued;
                j.view.error = None;
                j.retries = 0;
                (self.emit)(&j.view);
            }
        });
        self.pump();
    }

    pub fn clear_done(self: &Arc<Self>) {
        for v in self.views().iter().filter(|v| v.status == Status::Done) {
            self.remove(v.id);
        }
    }

    fn pump(self: &Arc<Self>) {
        let mut q = self.inner.lock().unwrap();
        while q.jobs.iter().filter(|j| j.active).count() < q.max {
            let Some(j) = q.jobs.iter_mut().find(|j| j.view.status == Status::Queued && !j.active) else { break };
            j.active = true;
            j.view.status = Status::Running;
            (self.emit)(&j.view);
            let (me, id) = (self.clone(), j.view.id);
            let (url, options, dir) = (j.view.url.clone(), j.options.clone(), j.dir.clone());
            std::thread::spawn(move || me.run(id, url, options, dir));
        }
    }

    fn with(&self, id: u64, f: impl FnOnce(&mut Job)) {
        if let Some(j) = self.inner.lock().unwrap().jobs.iter_mut().find(|j| j.view.id == id) {
            f(j);
        }
    }

    fn run(self: Arc<Self>, id: u64, url: String, options: Options, dir: PathBuf) {
        let tmp = self.tmp.join(id.to_string());
        let mut last: Option<Instant> = None;
        let mut meter = Meter::default();
        let result = self.tools.download(
            &url,
            &options,
            &dir,
            &tmp,
            // Si se pausó mientras arrancaba, el handle se suelta aquí y el proceso muere.
            |k| {
                self.with(id, |j| {
                    if live(j.view.status) {
                        j.kill = Some(k)
                    }
                })
            },
            |e| {
                let processing = matches!(e, Event::Processing);
                if !processing && last.is_some_and(|t| t.elapsed() < Duration::from_millis(120)) {
                    return;
                }
                last = Some(Instant::now());
                if let Event::Progress { bytes: Some(b), .. } = e {
                    meter.update(b);
                }
                self.with(id, |j| {
                    if !live(j.view.status) || (processing && j.view.status == Status::Processing) {
                        return;
                    }
                    match e {
                        Event::Progress { fraction, bytes, total } => {
                            j.view.status = Status::Running;
                            j.view.fraction = fraction;
                            j.view.bytes = bytes;
                            j.view.speed = meter.speed;
                            j.view.eta =
                                bytes.zip(total).zip(meter.speed).map(|((b, t), s)| (t - b).max(0.0) / s.max(1.0));
                        }
                        Event::Processing => {
                            j.view.status = Status::Processing;
                            j.view.speed = None;
                            j.view.eta = None;
                        }
                    }
                    (self.emit)(&j.view);
                });
            },
        );
        self.finish(id, result);
        self.pump();
    }

    fn finish(&self, id: u64, result: Result<(PathBuf, Option<String>), String>) {
        let mut q = self.inner.lock().unwrap();
        let Some(i) = q.jobs.iter().position(|j| j.view.id == id) else { return };
        let j = &mut q.jobs[i];
        j.active = false;
        j.kill = None;
        if live(j.view.status) {
            j.view.speed = None;
            j.view.eta = None;
            match result {
                Ok((f, warning)) => {
                    j.view.warning = warning;
                    j.view.status = Status::Done;
                    j.view.fraction = Some(1.0);
                    j.view.bytes = Some(size(&f) as f64);
                    j.view.file = Some(f);
                }
                // Lo mismo que pulsar «Reintentar»: vuelve a la cola, yt-dlp pide enlaces
                // nuevos y sigue desde lo ya bajado.
                Err(e) if e == engine::FORBIDDEN && j.retries < AUTO_RETRIES => {
                    j.retries += 1;
                    j.view.status = Status::Queued;
                    j.view.error = None;
                }
                Err(e) => {
                    j.view.status = Status::Error;
                    j.view.error = Some(e);
                }
            }
            (self.emit)(&j.view);
        }
        let status = j.view.status;
        if status == Status::Cancelled {
            q.jobs.remove(i);
        }
        self.save(&q.jobs);
        if matches!(status, Status::Cancelled | Status::Done) {
            let _ = std::fs::remove_dir_all(self.tmp.join(id.to_string()));
        }
    }
}
