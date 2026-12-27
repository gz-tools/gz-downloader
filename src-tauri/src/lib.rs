mod engine;
mod follow;
mod queue;

use engine::{Item, Options, Probe, Tools};
use follow::{FollowView, Follows};
use queue::{Queue, View};
#[cfg(target_os = "android")]
use std::path::Path;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, async_runtime::spawn_blocking};
#[cfg(desktop)]
use tauri::window::{ProgressBarState, ProgressBarStatus};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_deep_link::DeepLinkExt;
#[cfg(not(target_os = "android"))]
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
#[cfg(desktop)]
use tauri_plugin_updater::UpdaterExt;

type Q<'a> = State<'a, Arc<Queue>>;
type F<'a> = State<'a, Arc<Follows>>;

/// Enlace recibido de fuera (gzdownloader://...) que la interfaz aún no ha recogido.
#[derive(Default)]
struct Inbox(Mutex<Option<String>>);

/// De "gzdownloader://get?url=https%3A%2F%2F..." saca el enlace, solo si es una web.
/// Cualquier página puede abrir gzdownloader://, así que esto nunca descarga: solo busca.
fn link_from(deep: &url::Url) -> Option<String> {
    let link = deep.query_pairs().find(|(k, _)| k == "url")?.1.into_owned();
    (deep.scheme() == "gzdownloader" && engine::check_url(&link).is_ok()).then_some(link)
}

fn focus(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        #[cfg(desktop)]
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn receive(app: &AppHandle, urls: &[url::Url]) {
    if let Some(link) = urls.iter().find_map(link_from) {
        *app.state::<Inbox>().0.lock().unwrap() = Some(link);
        let _ = app.emit("link", ());
        focus(app);
    }
}

#[tauri::command]
fn take_link(inbox: State<Inbox>) -> Option<String> {
    inbox.0.lock().unwrap().take()
}

/// El enlace que haya en el portapapeles; cualquier otro texto no sale de aquí.
#[tauri::command]
fn clipboard_link(app: AppHandle) -> Option<String> {
    let text = app.clipboard().read_text().ok()?;
    let text = text.trim();
    (text.len() < 2000 && engine::check_url(text).is_ok()).then(|| text.to_string())
}

/// Aviso del sistema, solo si no estás mirando la ventana.
#[tauri::command]
fn notify(app: AppHandle, title: String, body: String) {
    let looking = app.get_webview_window("main").is_some_and(|w| w.is_focused().unwrap_or(false));
    if !looking {
        let _ = app.notification().builder().title(title).body(body).show();
    }
}

#[cfg(mobile)]
#[tauri::command]
fn taskbar() {}

/// Progreso en el icono de la barra de tareas.
#[cfg(desktop)]
#[tauri::command]
fn taskbar(app: AppHandle, state: String, progress: u64) {
    let status = match state.as_str() {
        "normal" => ProgressBarStatus::Normal,
        "busy" => ProgressBarStatus::Indeterminate,
        "paused" => ProgressBarStatus::Paused,
        "error" => ProgressBarStatus::Error,
        _ => ProgressBarStatus::None,
    };
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_progress_bar(ProgressBarState { status: Some(status), progress: Some(progress.min(100)) });
    }
}

#[tauri::command]
fn follows(f: F) -> Vec<FollowView> {
    f.views()
}
#[tauri::command]
fn follow(f: F, url: String, title: String, items: Vec<Item>, options: Options, dir: PathBuf) -> Result<(), String> {
    options.validate()?;
    engine::check_url(&url)?;
    if !dir.is_absolute() {
        return Err("Elige una carpeta de destino.".into());
    }
    let dir = dir.join(engine::safe_folder(&title, options.text("Lista", "Playlist")));
    f.add(url, title, options, dir, items);
    Ok(())
}
#[tauri::command]
fn unfollow(f: F, id: u64) {
    f.remove(id)
}
#[tauri::command]
fn follow_auto(f: F, id: u64, auto: bool) {
    f.set_auto(id, auto)
}
#[tauri::command]
fn follow_fetch(f: F, id: u64) {
    f.fetch(id)
}
#[tauri::command]
async fn follow_check(f: F<'_>) -> Result<(), String> {
    let f = f.inner().clone();
    blocking(move || {
        f.check();
        Ok(())
    })
    .await
}

/// Da permiso a la interfaz para leer ese archivo y reproducirlo dentro de la app.
#[tauri::command]
fn play(app: AppHandle, q: Q, id: u64) -> Result<PathBuf, String> {
    let f = q.file(id).filter(|f| f.is_file()).ok_or("El archivo ya no está ahí.")?;
    app.asset_protocol_scope().allow_file(&f).map_err(|e| e.to_string())?;
    Ok(f)
}

#[cfg(unix)]
fn copy_dir(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for f in std::fs::read_dir(from)? {
        let f = f?.path();
        let target = to.join(f.file_name().unwrap_or_default());
        if f.is_dir() { copy_dir(&f, &target)? } else { std::fs::copy(&f, &target).map(|_| ())? }
    }
    Ok(())
}

/// Abre la carpeta de la extensión, para cargarla en el navegador.
#[tauri::command]
fn extension_folder(app: AppHandle) -> Result<(), String> {
    let dir = app.path().resource_dir().map_err(|e| e.to_string())?.join("extension");
    // Un AppImage se monta en una ruta distinta cada vez: el navegador perdería la extensión.
    // Se copia a la carpeta de datos, que no cambia.
    #[cfg(unix)]
    let dir = {
        let to = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("extension");
        copy_dir(&dir, &to).map_err(|e| e.to_string())?;
        to
    };
    app.opener().open_path(dir.to_string_lossy().trim_start_matches(r"\\?\"), None::<&str>).map_err(|e| e.to_string())
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn probe(q: Q<'_>, url: String) -> Result<Probe, String> {
    let t = q.tools.clone();
    blocking(move || t.probe(url.trim())).await
}

#[tauri::command]
async fn engine_version(q: Q<'_>) -> Result<String, String> {
    let t = q.tools.clone();
    blocking(move || t.version()).await
}

#[tauri::command]
async fn update_engine(q: Q<'_>) -> Result<String, String> {
    if q.busy() {
        return Err("Espera a que terminen las descargas en curso.".into());
    }
    let t = q.tools.clone();
    blocking(move || t.update()).await
}

#[tauri::command]
fn add(q: Q, items: Vec<Item>, options: Options, dir: PathBuf, folder: Option<String>) -> Result<(), String> {
    options.validate()?;
    items.iter().try_for_each(|i| engine::check_url(&i.url))?;
    if !dir.is_absolute() {
        return Err("Elige una carpeta de destino.".into());
    }
    let dir = folder.map(|f| dir.join(engine::safe_folder(&f, options.text("Lista", "Playlist")))).unwrap_or(dir);
    q.add(items, options, dir);
    Ok(())
}

#[tauri::command]
fn jobs(q: Q) -> Vec<View> {
    q.views()
}
#[tauri::command]
fn pause(q: Q, id: u64) {
    q.pause(id)
}
#[tauri::command]
fn resume(q: Q, id: u64) {
    q.resume(id)
}
#[tauri::command]
fn remove(q: Q, id: u64) {
    q.remove(id)
}
#[tauri::command]
fn clear_done(q: Q) {
    q.clear_done()
}
#[tauri::command]
fn set_max(q: Q, max: usize) {
    q.set_max(max)
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn reveal(files: State<'_, Files>, q: Q<'_>, id: u64) -> Result<(), String> {
    let f = q.file(id).filter(|f| f.exists()).ok_or("El archivo ya no está ahí.")?;
    // Los capítulos van en su propia carpeta: se abre esa.
    let dir = if f.is_dir() { &f } else { f.parent().unwrap_or(&f) };
    files.call("openFolder", dir).await
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn open(files: State<'_, Files>, q: Q<'_>, id: u64) -> Result<(), String> {
    let f = q.file(id).filter(|f| f.exists()).ok_or("El archivo ya no está ahí.")?;
    files.call(if f.is_dir() { "openFolder" } else { "openFile" }, &f).await
}

#[cfg(desktop)]
#[tauri::command]
fn reveal(app: AppHandle, q: Q, id: u64) -> Result<(), String> {
    let f = q.file(id).filter(|f| f.exists()).ok_or("El archivo ya no está ahí.")?;
    app.opener().reveal_item_in_dir(f).map_err(|e| e.to_string())
}

#[cfg(desktop)]
#[tauri::command]
fn open(app: AppHandle, q: Q, id: u64) -> Result<(), String> {
    let f = q.file(id).filter(|f| f.exists()).ok_or("El archivo ya no está ahí.")?;
    app.opener().open_path(f.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// En Android la app aún no se actualiza sola: se descarga de la web.
#[cfg(mobile)]
#[tauri::command]
fn check_update() -> Option<String> {
    None
}
#[cfg(mobile)]
#[tauri::command]
fn install_update(app: AppHandle) -> Result<(), String> {
    let url = "https://github.com/gz-tools/gz-downloader/releases/latest";
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// Versión nueva publicada en GitHub, si la hay.
#[cfg(desktop)]
#[tauri::command]
async fn check_update(app: AppHandle) -> Result<Option<String>, String> {
    let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    Ok(update.map(|u| u.version))
}

/// Descarga la versión nueva, comprueba su firma y la instala. Windows cierra y reabre la app;
/// en Linux se sustituye el AppImage y la app se reinicia sola.
#[cfg(desktop)]
#[tauri::command]
async fn install_update(app: AppHandle, q: Q<'_>) -> Result<(), String> {
    const BUSY: &str = "Espera a que terminen las descargas en curso, o páusalas.";
    if q.busy() {
        return Err(BUSY.into());
    }
    let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    let Some(update) = update else { return Ok(()) };
    let mut got = 0;
    let bytes = update
        .download(
            |n, total| {
                got += n as u64;
                let _ = app.emit("update", total.map(|t| got as f64 / t as f64));
            },
            || {},
        )
        .await
        .map_err(|e| format!("No se pudo descargar la versión nueva: {e}"))?;
    if q.busy() {
        return Err(BUSY.into());
    }
    // En desarrollo no hay nada instalado que reemplazar.
    if cfg!(debug_assertions) {
        return Err(format!("Modo desarrollo: {} bytes con firma válida, sin instalar.", bytes.len()));
    }
    update.install(bytes).map_err(|e| format!("No se pudo instalar la versión nueva: {e}"))?;
    #[cfg(not(windows))]
    {
        app.state::<Arc<Queue>>().kill_all();
        app.restart();
    }
    #[allow(unreachable_code)]
    Ok(())
}

/// Tiñe la barra de título con el verde de la cabecera (Windows 11; en el 10 no hace nada).
#[cfg(windows)]
fn tint_title_bar(app: &tauri::App) {
    use windows_sys::Win32::Graphics::Dwm::{DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR, DwmSetWindowAttribute};
    let Some(hwnd) = app.get_webview_window("main").and_then(|w| w.hwnd().ok()) else { return };
    // Formato 0x00BBGGRR.
    for (attr, color) in [(DWMWA_CAPTION_COLOR, 0x00AE_CF58_u32), (DWMWA_TEXT_COLOR, 0x001D_2113)] {
        unsafe { DwmSetWindowAttribute(hwnd.0 as _, attr as u32, (&raw const color).cast(), 4) };
    }
}

/// En Linux la app vive en una carpeta de solo lectura (o dentro del AppImage), así que
/// yt-dlp se copia a la de datos para que «Actualizar el motor» pueda sustituirlo.
/// Cada versión de la app vuelve a poner el suyo, igual que el instalador de Windows.
#[cfg(all(unix, not(target_os = "android")))]
fn writable_engine(tools: &mut Tools, data: &std::path::Path, version: &str) {
    use std::os::unix::fs::PermissionsExt;
    let Some(src) = tools.bundled("yt-dlp") else { return }; // Se usa el del sistema.
    let dir = data.join("bin");
    let (dst, stamp_file) = (dir.join("yt-dlp"), dir.join("incluido.txt"));
    let stamp = format!("{version} {}", std::fs::metadata(&src).map(|m| m.len()).unwrap_or(0));
    let fresh = dst.is_file() && std::fs::read_to_string(&stamp_file).is_ok_and(|s| s == stamp);
    if !fresh {
        let tmp = dir.join("yt-dlp.nuevo");
        let copied = std::fs::create_dir_all(&dir)
            .and_then(|_| std::fs::copy(&src, &tmp))
            .and_then(|_| std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755)))
            .and_then(|_| std::fs::rename(&tmp, &dst))
            .and_then(|_| std::fs::write(&stamp_file, &stamp));
        if copied.is_err() {
            return; // Se queda el incluido: funciona, aunque no se pueda actualizar.
        }
    }
    tools.engine = dst;
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn default_dir(app: AppHandle) -> Option<PathBuf> {
    app.path().download_dir().ok()
}

/// La que da Tauri en Android es privada de la app, no la de Descargas.
#[cfg(target_os = "android")]
#[tauri::command]
fn default_dir() -> PathBuf {
    engine::android::var("GZ_DOWNLOADS")
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn pick_dir(files: State<'_, Files>) -> Result<Option<PathBuf>, String> {
    Ok(files.call::<Reply<PathBuf>>("pickFolder", Path::new("")).await?.value)
}

/// Android solo deja escribir cualquier archivo en Descargas y Documentos, salvo con permiso.
#[tauri::command]
fn can_write(dir: PathBuf) -> bool {
    let test = dir.join("gz-prueba.tmp");
    let ok = std::fs::write(&test, "").is_ok();
    let _ = std::fs::remove_file(test);
    ok
}

/// Lleva a los ajustes de Android para dar ese permiso. Devuelve si se ha dado.
#[cfg(target_os = "android")]
#[tauri::command]
async fn allow_storage(files: State<'_, Files>) -> Result<bool, String> {
    Ok(files.call::<Reply<bool>>("allowStorage", Path::new("")).await?.value.unwrap_or(false))
}
#[cfg(desktop)]
#[tauri::command]
fn allow_storage() -> bool {
    true // En el ordenador no hay nada que pedir.
}

#[cfg(desktop)]
#[tauri::command]
async fn pick_dir(app: AppHandle) -> Option<PathBuf> {
    spawn_blocking(move || app.dialog().file().blocking_pick_folder()).await.ok()??.into_path().ok()
}

/// FilesPlugin.kt: lo que en Android no se puede hacer solo con rutas.
#[cfg(target_os = "android")]
struct Files(tauri::plugin::PluginHandle<tauri::Wry>);

#[cfg(target_os = "android")]
impl Files {
    fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
        tauri::plugin::Builder::new("files")
            .setup(|app, api| {
                app.manage(Files(api.register_android_plugin("local.urraca.app", "FilesPlugin")?));
                Ok(())
            })
            .build()
    }

    async fn call<T: serde::de::DeserializeOwned>(&self, command: &str, path: &Path) -> Result<T, String> {
        use tauri::plugin::mobile::PluginInvokeError::InvokeRejected;
        self.0.run_mobile_plugin_async(command, serde_json::json!({ "path": path })).await.map_err(|e| match e {
            InvokeRejected(r) => r.message.unwrap_or_default(),
            e => e.to_string(),
        })
    }

    /// Hace que lo descargado aparezca en Galería y en la app de música. Sin esperar: la cola
    /// avisa con su cerrojo echado.
    fn scan(app: &AppHandle, file: PathBuf) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(e) = app.state::<Files>().call::<()>("scan", &file).await {
                eprintln!("No se pudo añadir a la galería: {e}");
            }
        });
    }
}

/// Respuesta de FilesPlugin.kt.
#[cfg(target_os = "android")]
#[derive(serde::Deserialize)]
struct Reply<T> {
    value: Option<T>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder
        // Debe ir el primero: una segunda copia solo trae la ventana al frente.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            focus(app);
        }))
        .plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(Files::plugin());
    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(Inbox::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let res = app.path().resource_dir()?;
            // ffmpeg y yt-dlp no siempre aceptan el prefijo \\?\ de Windows.
            let res = res.to_str().and_then(|s| s.strip_prefix(r"\\?\")).map(PathBuf::from).unwrap_or(res);
            let data = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&data)?;
            #[cfg(windows)]
            tint_title_bar(app);
            #[allow(unused_mut)]
            let mut tools = Tools::new(res.join("bin"));
            #[cfg(target_os = "android")]
            {
                tools.bin = engine::android::var("GZ_BIN");
                tools.engine = engine::android::var("GZ_ENGINE").join("yt-dlp");
            }
            #[cfg(all(unix, not(target_os = "android")))]
            writable_engine(&mut tools, &data, &app.package_info().version.to_string());
            let handle = app.handle().clone();
            let queue = Queue::new(tools.clone(), data.join("en-curso"), data.join("nido.json"), move |v| {
                let _ = handle.emit("job", v);
                #[cfg(target_os = "android")]
                if let (queue::Status::Done, Some(f)) = (v.status, &v.file) {
                    Files::scan(&handle, f.clone());
                }
            });
            app.manage(queue.clone());

            let handle = app.handle().clone();
            let download = Box::new(move |items, options, dir| queue.add(items, options, dir));
            let follows = Follows::new(data.join("siguiendo.json"), tools, download, move |v| {
                let _ = handle.emit("follows", v);
            });
            app.manage(follows.clone());
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(15));
                loop {
                    follows.check();
                    std::thread::sleep(Duration::from_secs(3600));
                }
            });

            // Los paquetes .deb y .rpm registran gzdownloader:// al instalarse; un AppImage, no.
            #[cfg(target_os = "linux")]
            if std::env::var_os("APPIMAGE").is_some() || cfg!(debug_assertions) {
                let _ = app.deep_link().register_all();
            }
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                receive(app.handle(), &urls);
            }
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |e| receive(&handle, &e.urls()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            probe, engine_version, update_engine, add, jobs, pause, resume, remove, clear_done, set_max, reveal, open, check_update, install_update, take_link,
            clipboard_link, notify, taskbar, follows, follow, unfollow, follow_auto, follow_fetch, follow_check, play,
            extension_folder,
            default_dir, pick_dir, can_write, allow_storage
        ])
        .build(tauri::generate_context!())
        .expect("no se pudo iniciar la aplicación")
        .run(|app, e| {
            // En Windows ya lo hace el sistema al cerrar los Job Objects.
            if let tauri::RunEvent::Exit = e {
                app.state::<Arc<Queue>>().kill_all();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::link_from;

    #[test]
    fn enlaces_de_fuera() {
        let get = |s: &str| link_from(&s.parse().unwrap());
        assert_eq!(get("gzdownloader://get?url=https%3A%2F%2Fyoutu.be%2Fx%3Ft%3D1").as_deref(), Some("https://youtu.be/x?t=1"));
        assert_eq!(get("gzdownloader://get?url=file%3A%2F%2F%2Fc%3A%2Fx"), None);
        assert_eq!(get("gzdownloader://get?url=--exec"), None);
        assert_eq!(get("https://x.com/?url=https%3A%2F%2Fy.com"), None);
    }
}
