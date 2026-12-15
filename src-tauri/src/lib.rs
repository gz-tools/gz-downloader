mod engine;
mod queue;

use engine::{Item, Options, Probe, Tools};
use queue::{Queue, View};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State, async_runtime::spawn_blocking};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

type Q<'a> = State<'a, Arc<Queue>>;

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
    let dir = folder.map(|f| dir.join(engine::safe_folder(&f))).unwrap_or(dir);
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

#[tauri::command]
fn reveal(app: AppHandle, q: Q, id: u64) -> Result<(), String> {
    let f = q.file(id).filter(|f| f.exists()).ok_or("El archivo ya no está ahí.")?;
    app.opener().reveal_item_in_dir(f).map_err(|e| e.to_string())
}

#[tauri::command]
fn open(app: AppHandle, q: Q, id: u64) -> Result<(), String> {
    let f = q.file(id).filter(|f| f.exists()).ok_or("El archivo ya no está ahí.")?;
    app.opener().open_path(f.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// Versión nueva publicada en GitHub, si la hay.
#[tauri::command]
async fn check_update(app: AppHandle) -> Result<Option<String>, String> {
    let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    Ok(update.map(|u| u.version))
}

/// Descarga la versión nueva, comprueba su firma y la instala. Windows cierra y reabre la app.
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
    update.install(bytes).map_err(|e| format!("No se pudo instalar la versión nueva: {e}"))
}

/// Tiñe la barra de título con el verde de la cabecera (Windows 11; en el 10 no hace nada).
fn tint_title_bar(app: &tauri::App) {
    use windows_sys::Win32::Graphics::Dwm::{DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR, DwmSetWindowAttribute};
    let Some(hwnd) = app.get_webview_window("main").and_then(|w| w.hwnd().ok()) else { return };
    // Formato 0x00BBGGRR.
    for (attr, color) in [(DWMWA_CAPTION_COLOR, 0x00AE_CF58_u32), (DWMWA_TEXT_COLOR, 0x001D_2113)] {
        unsafe { DwmSetWindowAttribute(hwnd.0 as _, attr as u32, (&raw const color).cast(), 4) };
    }
}

#[tauri::command]
fn default_dir(app: AppHandle) -> Option<PathBuf> {
    app.path().download_dir().ok()
}

#[tauri::command]
async fn pick_dir(app: AppHandle) -> Option<PathBuf> {
    spawn_blocking(move || app.dialog().file().blocking_pick_folder()).await.ok()??.into_path().ok()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Debe ir el primero: una segunda copia solo trae la ventana al frente.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let res = app.path().resource_dir()?;
            // ffmpeg y yt-dlp no siempre aceptan el prefijo \\?\ de Windows.
            let res = res.to_str().and_then(|s| s.strip_prefix(r"\\?\")).map(PathBuf::from).unwrap_or(res);
            let data = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&data)?;
            tint_title_bar(app);
            let handle = app.handle().clone();
            app.manage(Queue::new(Tools { bin: res.join("bin") }, data.join("en-curso"), data.join("nido.json"), move |v| {
                let _ = handle.emit("job", v);
            }));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            probe, engine_version, update_engine, add, jobs, pause, resume, remove, clear_done, set_max, reveal, open, check_update, install_update,
            default_dir, pick_dir
        ])
        .run(tauri::generate_context!())
        .expect("no se pudo iniciar la aplicación");
}
