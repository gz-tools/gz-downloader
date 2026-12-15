//! Cola de descargas: cuántas van a la vez, pausa, reanudación y cancelación.

use crate::engine::{Event, Item, KillHandle, Options, Tools};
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

struct Job {
    view: View,
    url: String,
    options: Options,
    dir: PathBuf,
    /// Hay un hilo a cargo. Sigue a true un instante tras pausar, hasta que muere el proceso.
    active: bool,
    kill: Option<KillHandle>,
}

struct Inner {
    jobs: Vec<Job>,
    next_id: u64,
    max: usize,
}

pub struct Queue {
    inner: Mutex<Inner>,
    pub tools: Tools,
    tmp: PathBuf,
    /// Lo ya descargado, para volver a verlo al abrir la app.
    nest: PathBuf,
    emit: Box<dyn Fn(&View) + Send + Sync>,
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
        // Restos de una sesión anterior (solo hay una instancia de la app).
        let _ = std::fs::remove_dir_all(&tmp);
        let jobs: Vec<Job> = std::fs::read(&nest)
            .ok()
            .and_then(|b| serde_json::from_slice::<Vec<View>>(&b).ok())
            .unwrap_or_default()
            .into_iter()
            .filter(|v| v.file.as_ref().is_some_and(|f| f.is_file()))
            .map(|view| Job {
                view,
                url: String::new(),
                options: Options::default(),
                dir: PathBuf::new(),
                active: false,
                kill: None,
            })
            .collect();
        let next_id = jobs.iter().map(|j| j.view.id).max().unwrap_or(0) + 1;
        Arc::new(Self {
            inner: Mutex::new(Inner { jobs, next_id, max: 3 }),
            nest,
            tools,
            tmp,
            emit: Box::new(emit),
        })
    }

    fn save(&self, jobs: &[Job]) {
        let done: Vec<&View> = jobs.iter().map(|j| &j.view).filter(|v| v.status == Status::Done).collect();
        if let Ok(b) = serde_json::to_vec(&done[done.len().saturating_sub(200)..]) {
            let _ = std::fs::write(&self.nest, b);
        }
    }

    pub fn views(&self) -> Vec<View> {
        let q = self.inner.lock().unwrap();
        q.jobs.iter().filter(|j| j.view.status != Status::Cancelled).map(|j| j.view.clone()).collect()
    }

    pub fn busy(&self) -> bool {
        self.inner.lock().unwrap().jobs.iter().any(|j| j.active)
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
        {
            let mut q = self.inner.lock().unwrap();
            for item in items {
                let id = q.next_id;
                q.next_id += 1;
                let view = View {
                    id,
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
                    url: item.url,
                    options: options.clone(),
                    dir: dir.clone(),
                    active: false,
                    kill: None,
                });
            }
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
        if to == Status::Cancelled && !j.active {
            q.jobs.remove(i);
            self.save(&q.jobs);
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
            let (url, options, dir) = (j.url.clone(), j.options.clone(), j.dir.clone());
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
                    j.view.bytes = std::fs::metadata(&f).ok().map(|m| m.len() as f64);
                    j.view.file = Some(f);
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
        if status == Status::Done {
            self.save(&q.jobs);
        }
        if matches!(status, Status::Cancelled | Status::Done) {
            let _ = std::fs::remove_dir_all(self.tmp.join(id.to_string()));
        }
    }
}
