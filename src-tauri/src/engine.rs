//! Todo lo que habla con yt-dlp: argumentos, análisis de enlaces y ejecución.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read};
#[cfg(windows)]
use std::os::windows::{io::AsRawHandle, process::CommandExt};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

/// Tope de elementos que se leen de una lista (las "mix" de YouTube son infinitas).
const MAX_ENTRIES: u32 = 1000;
const EXE: &str = std::env::consts::EXE_SUFFIX;

/// Al soltarlo, Windows mata yt-dlp y todos sus hijos (ffmpeg, deno).
#[cfg(windows)]
pub struct KillHandle(#[allow(dead_code)] win32job::Job);
// SAFETY: solo envuelve un HANDLE del kernel, utilizable desde cualquier hilo.
#[cfg(windows)]
unsafe impl Send for KillHandle {}

/// Al soltarlo, mata el grupo de procesos de yt-dlp: él y todos sus hijos (ffmpeg, deno).
#[cfg(unix)]
pub struct KillHandle(i32);
#[cfg(unix)]
impl Drop for KillHandle {
    fn drop(&mut self) {
        // SAFETY: kill no toca memoria; un pid negativo es el grupo entero.
        unsafe { libc::kill(-self.0, libc::SIGKILL) };
    }
}

/// Sin ventana de consola (Windows) y en su propio grupo de procesos (Linux).
fn quiet(c: &mut Command) -> &mut Command {
    #[cfg(windows)]
    c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    c.stdin(Stdio::null())
}

#[cfg(windows)]
fn guard(child: &Child) -> std::io::Result<KillHandle> {
    let mut info = win32job::ExtendedLimitInfo::new();
    info.limit_kill_on_job_close();
    let job = win32job::Job::create_with_limit_info(&info).map_err(std::io::Error::other)?;
    job.assign_process(child.as_raw_handle() as _).map_err(std::io::Error::other)?;
    Ok(KillHandle(job))
}

#[cfg(unix)]
fn guard(child: &Child) -> std::io::Result<KillHandle> {
    Ok(KillHandle(child.id() as i32))
}

/// Lo que MainActivity.kt prepara antes de arrancar Rust.
#[cfg(target_os = "android")]
pub mod android {
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::time::Duration;

    pub fn var(name: &str) -> PathBuf {
        std::env::var_os(name).unwrap_or_default().into()
    }

    /// La primera vez hay que descomprimir Python y FFmpeg. Si falla, yt-dlp no arrancará y
    /// se verá su error; aquí queda en el registro el motivo.
    pub fn wait_ready() {
        let ready = var("GZ_READY");
        for _ in 0..600 {
            if let Ok(e) = std::fs::read_to_string(&ready) {
                if !e.is_empty() {
                    eprintln!("No se pudo preparar el motor: {e}");
                }
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    pub fn env(c: &mut Command, bin: &Path) {
        let engine = var("GZ_ENGINE");
        let python = engine.join("python/usr");
        let libs = [python.join("lib"), engine.join("ffmpeg/usr/lib")];
        let path = std::env::var_os("PATH").unwrap_or_default();
        let path = std::env::split_paths(&path).chain([bin.to_path_buf()]);
        c.env("LD_LIBRARY_PATH", std::env::join_paths(libs).unwrap_or_default())
            .env("PATH", std::env::join_paths(path).unwrap_or_default())
            .env("SSL_CERT_FILE", python.join("etc/tls/cert.pem"))
            .env("PYTHONHOME", &python)
            .env("HOME", &python)
            .env("TMPDIR", var("GZ_CACHE"));
    }
}

#[derive(Clone)]
pub struct Tools {
    /// Programas incluidos con la app (ffmpeg, ffprobe, deno; yt-dlp en Windows).
    pub bin: PathBuf,
    /// yt-dlp. En Linux es una copia en la carpeta de datos, para que pueda actualizarse.
    pub engine: PathBuf,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    pub start: f64,
    pub end: Option<f64>,
    pub exact: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    /// mp4, mkv, mp3, m4a, opus, ogg
    pub format: String,
    /// Altura máxima del vídeo; None = la mejor.
    pub height: Option<u32>,
    /// Kbps para mp3/ogg; None = la mejor.
    pub bitrate: Option<u32>,
    pub metadata: bool,
    /// Idiomas de subtítulos: "es", "en"
    pub subs: Vec<String>,
    pub clip: Option<Clip>,
    /// Un archivo por capítulo, en su propia carpeta.
    pub chapters: bool,
    /// Quitar los patrocinios que marca la comunidad de SponsorBlock.
    pub sponsor: bool,
    /// Igualar el volumen (solo MP3 y OGG, que ya se recodifican).
    pub normalize: bool,
    /// "en" o, si no, español. Va en los nombres de archivo, así que se fija al añadir la
    /// descarga: si cambiara a medias, yt-dlp no encontraría lo ya bajado.
    pub lang: String,
}

/// Láminas de miniaturas que YouTube usa en su barra de progreso.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Storyboard {
    pub sheets: Vec<String>,
    pub rows: u64,
    pub columns: u64,
    pub width: u64,
    pub height: u64,
    pub fps: f64,
}

impl Options {
    pub fn is_video(&self) -> bool {
        matches!(self.format.as_str(), "mp4" | "mkv")
    }

    pub fn text(&self, es: &'static str, en: &'static str) -> &'static str {
        if self.lang == "en" { en } else { es }
    }

    fn levelled(&self) -> &'static str {
        self.text(" volumen igualado", " volume levelled")
    }

    fn unsponsored(&self) -> &'static str {
        self.text(" sin patrocinios", " no sponsors")
    }

    fn splits(&self) -> bool {
        self.chapters && self.clip.is_none()
    }

    pub fn validate(&self) -> Result<(), String> {
        if !matches!(self.format.as_str(), "mp4" | "mkv" | "mp3" | "m4a" | "opus" | "ogg") {
            return Err("Formato no admitido.".into());
        }
        if self.subs.iter().any(|s| !matches!(s.as_str(), "es" | "en")) {
            return Err("Idioma de subtítulos no admitido.".into());
        }
        if let Some(c) = &self.clip {
            let ok = c.start.is_finite()
                && c.start >= 0.0
                && c.end.is_none_or(|e| e.is_finite() && e > c.start);
            if !ok {
                return Err("El fin del fragmento debe ser posterior al inicio.".into());
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub url: String,
    pub title: String,
    pub channel: Option<String>,
    pub duration: Option<f64>,
    pub thumbnail: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    pub is_list: bool,
    pub title: String,
    pub heights: Vec<u32>,
    pub items: Vec<Item>,
    /// El enlace era de un vídeo que además está dentro de una lista.
    pub list_url: Option<String>,
    pub chapters: usize,
    pub storyboard: Option<Storyboard>,
}

pub enum Event {
    /// Fracción 0..1 si se conoce el total.
    Progress { fraction: Option<f64>, bytes: Option<f64>, total: Option<f64> },
    Processing,
}

pub fn check_url(url: &str) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if (lower.starts_with("https://") || lower.starts_with("http://"))
        && !url.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        Ok(())
    } else {
        Err("Eso no parece un enlace. Debe empezar por https://".into())
    }
}

fn query<'a>(url: &'a str, key: &str) -> Option<&'a str> {
    let q = url.split_once('?')?.1.split('#').next()?;
    q.split('&').find_map(|p| p.split_once('=').filter(|(k, v)| *k == key && !v.is_empty()).map(|(_, v)| v))
}

fn stamp(s: f64) -> String {
    let t = s as u64;
    if t >= 3600 {
        format!("{}.{:02}.{:02}", t / 3600, t / 60 % 60, t % 60)
    } else {
        format!("{}.{:02}", t / 60, t % 60)
    }
}

pub fn safe_folder(name: &str, fallback: &str) -> String {
    let s: String = name
        .chars()
        .map(|c| if c.is_control() || r#"<>:"/\|?*%$"#.contains(c) { '_' } else { c })
        .take(100)
        .collect();
    let s = s.trim().trim_end_matches(['.', ' ']).to_string();
    if s.is_empty() { fallback.into() } else { s }
}

impl Tools {
    pub fn new(bin: PathBuf) -> Self {
        let mut t = Tools { bin, engine: PathBuf::new() };
        t.engine = t.tool("yt-dlp");
        t
    }

    /// El incluido con la app; si no está (p. ej. un paquete de distribución), el del sistema.
    pub fn bundled(&self, name: &str) -> Option<PathBuf> {
        // En Android los programas van disfrazados de biblioteca: es lo único que deja ejecutar.
        let file = if cfg!(target_os = "android") { format!("lib{name}.so") } else { format!("{name}{EXE}") };
        Some(self.bin.join(file)).filter(|p| p.is_file())
    }

    pub fn tool(&self, name: &str) -> PathBuf {
        self.bundled(name).unwrap_or_else(|| format!("{name}{EXE}").into())
    }

    /// ffmpeg o ffprobe, listo para añadirle argumentos.
    fn helper(&self, name: &str) -> Command {
        #[allow(unused_mut)]
        let mut c = Command::new(self.tool(name));
        #[cfg(target_os = "android")]
        android::env(&mut c, &self.bin);
        c
    }

    fn command(&self) -> Command {
        #[cfg(not(target_os = "android"))]
        let mut c = Command::new(&self.engine);
        // En Android yt-dlp es un archivo de Python, no un programa.
        #[cfg(target_os = "android")]
        let mut c = {
            android::wait_ready();
            let mut c = self.helper("python");
            c.arg(&self.engine);
            c
        };
        let (name, file) = if cfg!(target_os = "android") { ("quickjs", "qjs") } else { ("deno", "deno") };
        let mut js = OsString::from(name);
        if let Some(d) = self.bundled(file) {
            js.push(":");
            js.push(d);
        }
        c.args(["--ignore-config", "--encoding", "utf-8", "--color", "never"]).arg("--js-runtimes").arg(js);
        if let Some(f) = self.bundled("ffmpeg") {
            // Con la ruta de libffmpeg.so, yt-dlp deduce sola la de libffprobe.so.
            c.arg("--ffmpeg-location").arg(if cfg!(target_os = "android") { &f } else { &self.bin });
        }
        quiet(&mut c);
        c
    }

    pub fn version(&self) -> Result<String, String> {
        let o = self.command().arg("--version").output().map_err(|e| e.to_string())?;
        Ok(String::from_utf8_lossy(&o.stdout).trim().to_string())
    }

    pub fn update(&self) -> Result<String, String> {
        let o = self.command().arg("-U").output().map_err(|e| e.to_string())?;
        if o.status.success() { self.version() } else { Err(explain(&String::from_utf8_lossy(&o.stderr))) }
    }

    pub fn probe(&self, url: &str) -> Result<Probe, String> {
        check_url(url)?;
        let o = self
            .command()
            .args(["-J", "--flat-playlist", "--no-playlist", "--no-warnings"])
            .args(["--playlist-end", &MAX_ENTRIES.to_string()])
            .args(["--", url])
            .output()
            .map_err(|e| format!("No se pudo iniciar yt-dlp: {e}"))?;
        if !o.status.success() {
            return Err(explain(&String::from_utf8_lossy(&o.stderr)));
        }
        let v: Value =
            serde_json::from_slice(&o.stdout).map_err(|_| "Respuesta inesperada de yt-dlp.".to_string())?;
        let title = v["title"].as_str().unwrap_or("Sin título").to_string();

        if v["_type"] == "playlist" {
            let mut items = Vec::new();
            collect(&v, &mut items);
            if items.is_empty() {
                return Err("La lista está vacía o es privada.".into());
            }
            return Ok(Probe { is_list: true, title, heights: vec![], items, list_url: None, chapters: 0, storyboard: None });
        }
        if v["is_live"] == true || v["live_status"] == "is_upcoming" {
            return Err("Es un directo o un estreno. Podrás descargarlo cuando termine.".into());
        }
        let mut heights: Vec<u32> = v["formats"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|f| f["vcodec"] != "none")
            .filter_map(|f| f["height"].as_u64().map(|h| h as u32))
            .filter(|h| *h >= 144)
            .collect();
        heights.sort_unstable_by(|a, b| b.cmp(a));
        heights.dedup();
        let list_url = query(url, "v")
            .and_then(|_| query(url, "list"))
            .map(|l| format!("https://www.youtube.com/playlist?list={l}"));
        let mut item = to_item(&v);
        item.url = v["webpage_url"].as_str().unwrap_or(url).to_string();
        let chapters = v["chapters"].as_array().map_or(0, Vec::len);
        Ok(Probe { is_list: false, title, heights, items: vec![item], list_url, chapters, storyboard: storyboard(&v) })
    }

    fn args(&self, o: &Options, tmp: &Path) -> Vec<OsString> {
        let mut a: Vec<OsString> = Vec::new();
        let mut add = |xs: &[&str]| a.extend(xs.iter().map(OsString::from));
        add(&["--no-playlist", "--newline", "--progress", "--no-mtime", "--windows-filenames", "-N", "4"]);
        add(&[
            "--progress-template",
            "download:[P]%(info.vcodec)s|%(info.acodec)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s",
            "--progress-template",
            "postprocess:[PP]%(progress.status)s",
            "--print",
            "after_move:[F]%(filepath)s",
        ]);

        let mut tag = String::new();
        if o.is_video() {
            // Primero la resolución pedida; a igualdad, códecs compatibles para no recodificar.
            let res = o.height.map(|h| format!("res:{h}")).unwrap_or_else(|| "res".into());
            let sort =
                if o.format == "mp4" { format!("{res},fps,vcodec:h264,acodec:m4a") } else { format!("{res},fps") };
            add(&["-f", "bv*+ba/b", "-S", &sort, "--merge-output-format", &o.format, "--remux-video", &o.format]);
            tag.push_str(" (%(height)sp)");
        } else {
            let (src, codec) = match o.format.as_str() {
                "m4a" => ("ba[ext=m4a]/ba/b", "m4a"),
                "opus" => ("ba[acodec=opus]/ba/b", "opus"),
                "ogg" => ("ba/b", "vorbis"),
                _ => ("ba/b", "mp3"),
            };
            // En Vorbis, "0" serían más de 500 kbps: enorme y sin ganancia sobre el original.
            let best = if codec == "vorbis" { "256K" } else { "0" };
            let quality = o.bitrate.map(|b| format!("{b}K")).unwrap_or_else(|| best.into());
            add(&["-f", src, "-x", "--audio-format", codec, "--audio-quality", &quality]);
            if let Some(b) = o.bitrate {
                tag.push_str(&format!(" ({b}k)"));
            }
        }
        if o.metadata {
            add(&["--embed-metadata"]);
            // ffmpeg no sabe copiar la carátula al partir un OGG u OPUS en capítulos.
            let cover = !(o.splits() && matches!(o.format.as_str(), "ogg" | "opus"));
            if cover {
                add(&["--embed-thumbnail", "--convert-thumbnails", "jpg"]);
            }
            if cover && !o.is_video() {
                // Carátula cuadrada, como la esperan los reproductores de música.
                add(&["--ppa", r#"ThumbnailsConvertor+ffmpeg_o:-vf "crop=w='min(iw,ih)':h='min(iw,ih)'""#]);
            }
        }
        if o.normalize && matches!(o.format.as_str(), "mp3" | "ogg") {
            add(&["--ppa", "ExtractAudio+ffmpeg_o:-af loudnorm=I=-14:TP=-1.5:LRA=11 -ar 48000"]);
            tag.push_str(o.levelled());
        }
        if o.sponsor && o.clip.is_none() {
            add(&["--sponsorblock-remove", "sponsor"]);
            tag.push_str(o.unsponsored());
        }
        if o.splits() {
            add(&["--split-chapters", "-o", "chapter:capitulos/%(section_number)02d %(section_title).120B.%(ext)s"]);
        }
        if o.is_video() && !o.subs.is_empty() {
            let langs: Vec<&str> =
                o.subs.iter().map(|l| if l == "es" { "es,es-ES,es-419" } else { "en,en-US,en-GB" }).collect();
            // -i: si faltan o fallan los subtítulos, el vídeo se guarda igualmente.
            add(&["-i", "--write-subs", "--write-auto-subs", "--embed-subs", "--compat-options", "no-keep-subs"]);
            add(&["--sub-langs", &langs.join(",")]);
        }
        if let Some(c) = &o.clip {
            let end = c.end.map(|e| e.to_string()).unwrap_or_else(|| "inf".into());
            add(&["--download-sections", &format!("*{}-{end}", c.start)]);
            tag.push_str(&format!(" {}-{}", stamp(c.start), c.end.map(stamp).unwrap_or_else(|| o.text("fin", "end").into())));
            if c.exact {
                add(&["--force-keyframes-at-cuts"]);
                tag.push_str(o.text(" exacto", " exact"));
            }
        }
        add(&["-o", &format!("%(title).150B{tag} [%(id)s].%(ext)s")]);
        a.push("-P".into());
        a.push(tmp.into());
        a
    }

    /// Cada capítulo como pista de un disco: su título, su número y el vídeo como álbum.
    /// Si algo falla, el archivo se queda como estaba.
    fn tag_parts(&self, parts: &Path, whole: &Path, o: &Options) {
        let album = whole.file_stem().unwrap_or_default().to_string_lossy();
        let album = album.rsplit_once(" [").map_or(&*album, |(a, _)| a);
        let album = album.trim_end_matches(o.unsponsored()).trim_end_matches(o.levelled());
        for f in std::fs::read_dir(parts).into_iter().flatten().flatten().map(|e| e.path()) {
            let name = f.file_stem().unwrap_or_default().to_string_lossy().into_owned();
            let (Some((track, title)), Some(ext)) = (name.split_once(' '), f.extension()) else { continue };
            let out = parts.with_file_name("pista").with_extension(ext);
            let mut c = self.helper("ffmpeg");
            c.args(["-v", "error", "-y", "-i"]).arg(&f).args(["-map", "0", "-map", "-0:d?", "-c", "copy"]);
            for (k, v) in [("title", title), ("track", track.trim_start_matches('0')), ("album", album)] {
                // OGG y OPUS guardan las etiquetas en la pista de audio; el resto, en el archivo.
                for scope in ["-metadata", "-metadata:s:a:0"] {
                    if scope == "-metadata" || matches!(ext.to_str(), Some("ogg" | "opus")) {
                        c.arg(scope).arg(format!("{k}={v}"));
                    }
                }
            }
            let ok = quiet(c.arg(&out)).status();
            if ok.is_ok_and(|s| s.success()) {
                let _ = std::fs::rename(&out, &f);
            }
        }
    }

    /// Avisa si algún idioma pedido no ha acabado dentro del archivo.
    fn missing_subs(&self, file: &Path, o: &Options) -> Option<String> {
        if !o.is_video() || o.subs.is_empty() {
            return None;
        }
        let mut c = self.helper("ffprobe");
        c.args(["-v", "error", "-select_streams", "s", "-show_entries", "stream_tags=language", "-of", "csv=p=0"]);
        let out = quiet(c.arg(file)).output().ok()?;
        let found = String::from_utf8_lossy(&out.stdout).into_owned();
        let missing: Vec<&str> = [("es", "spa", "español"), ("en", "eng", "inglés")]
            .iter()
            .filter(|(id, tag, _)| o.subs.iter().any(|s| s == id) && !found.contains(tag))
            .map(|(.., name)| *name)
            .collect();
        (!missing.is_empty()).then(|| format!("sin subtítulos en {}: el sitio no los ha dado", missing.join(" ni ")))
    }

    /// Bloquea hasta que termina. Devuelve la ruta final y, si procede, un aviso.
    ///
    /// yt-dlp trabaja solo en `tmp`: si viera la carpeta de destino, tomaría archivos ya
    /// terminados como intermedios y los borraría (p. ej. un M4A al crear después un OGG).
    pub fn download(
        &self,
        url: &str,
        o: &Options,
        dir: &Path,
        tmp: &Path,
        on_spawn: impl FnOnce(KillHandle),
        mut on_event: impl FnMut(Event),
    ) -> Result<(PathBuf, Option<String>), String> {
        check_url(url)?;
        let mut c = self.command();
        c.args(self.args(o, tmp)).args(["--", url]).stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            // Grupo propio, para matar también a ffmpeg y deno al pausar o cancelar.
            c.process_group(0);
            // Si la app muere de golpe, yt-dlp también. El hilo que lo lanza espera a que
            // termine, así que vive tanto como él (la señal se ata al hilo, no al proceso).
            #[cfg(any(target_os = "linux", target_os = "android"))]
            // SAFETY: entre fork y exec solo se llama a prctl, que es async-signal-safe.
            unsafe {
                c.pre_exec(|| {
                    libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
                    Ok(())
                });
            }
        }
        let mut child = c.spawn().map_err(|e| format!("No se pudo iniciar yt-dlp: {e}"))?;

        match guard(&child) {
            Ok(k) => on_spawn(k),
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("No se pudo controlar el proceso: {e}"));
            }
        }

        let mut err = child.stderr.take().unwrap();
        let errors = std::thread::spawn(move || {
            let mut b = Vec::new();
            let _ = err.read_to_end(&mut b);
            String::from_utf8_lossy(&b).into_owned()
        });

        let mut file = None;
        let mut out = BufReader::new(child.stdout.take().unwrap());
        let mut buf = Vec::new();
        while out.read_until(b'\n', &mut buf).unwrap_or(0) > 0 {
            let line = String::from_utf8_lossy(&buf);
            let line = line.trim();
            if let Some(p) = line.strip_prefix("[P]") {
                on_event(parse_progress(p, o.is_video()));
            } else if line.starts_with("[PP]") {
                on_event(Event::Processing);
            } else if let Some(p) = line.strip_prefix("[F]") {
                file = Some(PathBuf::from(p));
            }
            buf.clear();
        }
        let ok = child.wait().map(|s| s.success()).unwrap_or(false);
        let errors = errors.join().unwrap_or_default();
        match file {
            Some(f) if f.is_file() && (ok || !o.subs.is_empty()) => {
                let warning = self.missing_subs(&f, o);
                let parts = tmp.join("capitulos");
                let (moved, warning) = match parts.is_dir() && o.splits() {
                    true => {
                        if o.metadata {
                            self.tag_parts(&parts, &f, o);
                        }
                        (deliver_parts(&parts, &f, dir), warning)
                    }
                    false if o.splits() => (deliver(&f, dir), Some("no tenía capítulos: va entero".into())),
                    false => (deliver(&f, dir), warning),
                };
                moved.map(|f| (f, warning)).map_err(|e| format!("No se pudo guardar en la carpeta de destino: {e}"))
            }
            _ => Err(explain(&errors)),
        }
    }
}

/// Mueve el archivo a `dir` sin pisar nunca uno existente: añade " (2)", " (3)"...
fn deliver(file: &Path, dir: &Path) -> std::io::Result<PathBuf> {
    use std::fs;
    fs::create_dir_all(dir)?;
    let stem = file.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    let ext = file.extension().unwrap_or_default().to_string_lossy().into_owned();
    let mut n = 1;
    let target = loop {
        let name = if n == 1 { format!("{stem}.{ext}") } else { format!("{stem} ({n}).{ext}") };
        let p = dir.join(name);
        // create_new reserva el nombre aunque terminen dos descargas a la vez.
        match fs::OpenOptions::new().write(true).create_new(true).open(&p) {
            Ok(_) => break p,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => n += 1,
            Err(e) => return Err(e),
        }
    };
    // rename no funciona entre discos distintos; entonces se copia.
    let moved = fs::rename(file, &target).or_else(|_| fs::copy(file, &target).map(|_| ()));
    if let Err(e) = moved {
        let _ = fs::remove_file(&target);
        return Err(e);
    }
    Ok(target)
}

/// Lleva los capítulos a una carpeta nueva con el nombre del vídeo.
fn deliver_parts(parts: &Path, whole: &Path, dir: &Path) -> std::io::Result<PathBuf> {
    use std::fs;
    fs::create_dir_all(dir)?;
    let stem = safe_folder(&whole.file_stem().unwrap_or_default().to_string_lossy(), "_");
    let mut n = 1;
    let target = loop {
        let p = dir.join(if n == 1 { stem.clone() } else { format!("{stem} ({n})") });
        match fs::create_dir(&p) {
            Ok(()) => break p,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => n += 1,
            Err(e) => return Err(e),
        }
    };
    for f in fs::read_dir(parts)? {
        deliver(&f?.path(), &target)?;
    }
    Ok(target)
}

fn parse_progress(p: &str, video_job: bool) -> Event {
    let f: Vec<&str> = p.split('|').collect();
    let num = |i: usize| f.get(i).and_then(|s| s.parse::<f64>().ok());
    let bytes = num(2);
    let total = num(3).or(num(4)).filter(|t| *t > 0.0);
    let raw = bytes.zip(total).map(|(b, t)| (b / t).min(1.0));
    // Vídeo y audio se bajan por separado: una sola barra, 90 % + 10 %.
    let fraction = raw.map(|r| match (video_job, f[0] == "none", f.get(1) == Some(&"none")) {
        (true, false, true) => r * 0.9,
        (true, true, _) => 0.9 + r * 0.1,
        _ => r,
    });
    Event::Progress { fraction, bytes, total }
}

/// Aplana canales (Vídeos / Shorts / Directos vienen como listas anidadas).
fn collect(v: &Value, out: &mut Vec<Item>) {
    for e in v["entries"].as_array().into_iter().flatten() {
        if e["entries"].is_array() {
            collect(e, out);
        } else if !e.is_null() {
            let item = to_item(e);
            let hidden = matches!(item.title.as_str(), "[Private video]" | "[Deleted video]");
            if check_url(&item.url).is_ok() && !hidden {
                out.push(item);
            }
        }
    }
}

fn storyboard(v: &Value) -> Option<Storyboard> {
    let formats = v["formats"].as_array()?.iter().filter(|f| f["ext"] == "mhtml");
    // La más nítida: con 10 o 12 fotogramas bastan unas pocas láminas.
    let f = formats.max_by_key(|f| f["width"].as_u64())?;
    let sheets: Vec<String> = f["fragments"]
        .as_array()?
        .iter()
        .filter_map(|s| s["url"].as_str().filter(|u| u.starts_with("https://")).map(str::to_string))
        .collect();
    let n = |k: &str| f[k].as_u64().filter(|n| *n > 0);
    (!sheets.is_empty()).then_some(Storyboard {
        sheets,
        rows: n("rows")?,
        columns: n("columns")?,
        width: n("width")?,
        height: n("height")?,
        fps: f["fps"].as_f64().filter(|x| *x > 0.0)?,
    })
}

fn to_item(v: &Value) -> Item {
    let s = |k: &str| v[k].as_str().map(str::to_string);
    // De las miniaturas de una lista basta una pequeña: la primera.
    let thumb = s("thumbnail").or_else(|| v["thumbnails"][0]["url"].as_str().map(str::to_string));
    Item {
        url: s("url").or_else(|| s("webpage_url")).unwrap_or_default(),
        title: s("title").unwrap_or_else(|| "Sin título".into()),
        channel: s("channel").or_else(|| s("uploader")),
        duration: v["duration"].as_f64(),
        thumbnail: thumb.filter(|t| t.starts_with("https://")),
    }
}

/// El 403 de YouTube suele ser un enlace caducado: la cola lo reintenta sola.
pub const FORBIDDEN: &str = "El sitio ha rechazado la descarga (403). Actualiza el motor y reintenta.";

/// Traduce los errores habituales; el resto se muestra tal cual.
pub fn explain(stderr: &str) -> String {
    let line =
        stderr.lines().rev().find(|l| l.contains("ERROR:")).unwrap_or_else(|| stderr.lines().last().unwrap_or(""));
    let l = line.to_lowercase();
    let has = |xs: &[&str]| xs.iter().any(|x| l.contains(x));
    let msg = if has(&["private video"]) {
        "El vídeo es privado."
    } else if has(&["not a bot"]) {
        "YouTube está limitando tu conexión. Espera un rato y vuelve a intentarlo."
    } else if has(&["confirm your age", "age-restricted"]) {
        "El vídeo tiene restricción de edad y exige iniciar sesión."
    } else if has(&["members-only", "join this channel"]) {
        "El vídeo es solo para miembros del canal."
    } else if has(&["drm"]) {
        "El vídeo está protegido con DRM y no se puede descargar."
    } else if has(&["getaddrinfo", "timed out", "connection", "unable to connect"]) {
        "No hay conexión con el sitio. Revisa tu internet y reintenta."
    } else if has(&["no space left", "errno 28"]) {
        "No queda espacio en el disco."
    } else if has(&["permission denied", "errno 13"]) {
        "No se puede escribir en la carpeta de destino."
    } else if has(&["403"]) {
        FORBIDDEN
    } else if has(&["unsupported url"]) {
        "Ese sitio o enlace no está soportado."
    } else if has(&["unavailable", "not available"]) {
        "El vídeo no está disponible."
    } else {
        let raw = line.trim().trim_start_matches("ERROR:").trim();
        return if raw.is_empty() {
            "La descarga ha fallado sin dar detalles.".into()
        } else {
            raw.chars().take(220).collect()
        };
    };
    msg.into()
}

#[cfg(test)]
#[path = "engine_tests.rs"]
mod tests;
