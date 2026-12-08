//! Comandos que invoca la interfaz. La E/S corre en el pool de tareas
//! bloqueantes para no congelar la ventana.

use std::{path::PathBuf, sync::Arc};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

use crate::{
    assoc::{self, DefaultStatus},
    error::AppError,
    images,
    media::{self, Folder, PhotoInfo},
    system,
    thumbs::ThumbCache,
};

async fn blocking<T, F>(task: F) -> Result<T, AppError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, AppError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|e| AppError::Io(format!("La tarea en segundo plano falló: {e}")))?
}

fn absolute(path: &str) -> Result<PathBuf, AppError> {
    let p = PathBuf::from(path);
    if p.is_absolute() { Ok(p) } else { Err(AppError::InvalidPath(path.to_string())) }
}

/// Lo que pidió quien abrió el visor: un archivo (o carpeta) y el orden de la
/// vista desde la que se abrió (el explorador lo pasa con `--sort=clave:dir`).
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Launch {
    pub path: Option<String>,
    pub sort: Option<String>,
}

impl Launch {
    pub fn from_args(args: impl IntoIterator<Item = String>) -> Self {
        let mut launch = Launch::default();
        for arg in args {
            if let Some(sort) = arg.strip_prefix("--sort=") {
                launch.sort = Some(sort.to_string());
            } else if arg.starts_with("--") {
                continue;
            } else if launch.path.is_none() {
                let p = PathBuf::from(&arg);
                let p = if p.is_absolute() { p } else { std::env::current_dir().map(|d| d.join(&p)).unwrap_or(p) };
                launch.path = Some(dunce::simplified(&p).to_string_lossy().into_owned());
            }
        }
        launch
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    pub os: &'static str,
}

#[tauri::command]
pub fn platform_info() -> PlatformInfo {
    PlatformInfo { os: std::env::consts::OS }
}

#[tauri::command]
pub fn launch_request(launch: State<'_, Launch>) -> Launch {
    launch.inner().clone()
}

#[tauri::command]
pub async fn system_accent() -> Result<Option<String>, AppError> {
    blocking(|| Ok(system::accent_color())).await
}

/// Lista la carpeta y deja que el WebView lea sus archivos (y solo esos).
#[tauri::command]
pub async fn list_folder(app: AppHandle, path: String) -> Result<Folder, AppError> {
    let target = absolute(&path)?;
    let folder = blocking(move || media::list_folder(&target)).await?;
    let _ = app.asset_protocol_scope().allow_directory(&folder.dir, false);
    // El archivo pedido puede estar en otra carpeta si es un acceso directo; se permite también.
    let _ = app.asset_protocol_scope().allow_file(&path);
    Ok(folder)
}

#[tauri::command]
pub async fn thumbnail(app: AppHandle, state: State<'_, Arc<ThumbCache>>, path: String) -> Result<Option<String>, AppError> {
    let target = absolute(&path)?;
    let cache = Arc::clone(state.inner());
    let file = blocking(move || cache.thumbnail(&target)).await?;
    // Se permite cada archivo de la caché que se entrega: los permisos por
    // carpeta («**» o «*») no casan con la carpeta de caché en Windows.
    Ok(file.map(|f| {
        let _ = app.asset_protocol_scope().allow_file(&f);
        f.to_string_lossy().into_owned()
    }))
}

#[tauri::command]
pub async fn preview(app: AppHandle, state: State<'_, Arc<ThumbCache>>, path: String) -> Result<String, AppError> {
    let target = absolute(&path)?;
    let cache = Arc::clone(state.inner());
    let file = blocking(move || cache.preview(&target)).await?;
    let _ = app.asset_protocol_scope().allow_file(&file);
    Ok(file.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn photo_info(path: String) -> Result<PhotoInfo, AppError> {
    let target = absolute(&path)?;
    blocking(move || media::photo_info(&target)).await
}

/// A la Papelera de reciclaje (Windows) o a la papelera de freedesktop (Linux).
#[tauri::command]
pub async fn trash_file(path: String) -> Result<(), AppError> {
    let target = absolute(&path)?;
    blocking(move || {
        trash::delete(&target).map_err(|e| AppError::Io(format!("No se pudo enviar «{}» a la papelera: {e}", target.display())))
    })
    .await
}

#[tauri::command]
pub async fn rotate_image(path: String, clockwise: bool) -> Result<(), AppError> {
    absolute(&path)?;
    blocking(move || images::rotate(&[path], clockwise)).await
}

/// Copia el archivo al portapapeles del sistema, para pegarlo en otra aplicación.
#[tauri::command]
pub async fn copy_file(app: AppHandle, path: String) -> Result<(), AppError> {
    absolute(&path)?;
    blocking(move || crate::clipboard::write(&app, &[path], false)).await
}

#[tauri::command]
pub async fn set_wallpaper(path: String) -> Result<(), AppError> {
    let target = absolute(&path)?;
    blocking(move || system::set_wallpaper(&target)).await
}

/// Muestra el archivo seleccionado en el gestor de archivos.
#[tauri::command]
pub async fn reveal(app: AppHandle, path: String) -> Result<(), AppError> {
    let target = absolute(&path)?;
    blocking(move || {
        app.opener()
            .reveal_item_in_dir(&target)
            .map_err(|e| AppError::Io(format!("No se pudo mostrar la carpeta: {e}")))
    })
    .await
}

/// «Abrir con»: el diálogo de Windows; en Linux, la aplicación predeterminada
/// si no es este visor (si lo es, no hay a dónde ir y se avisa).
#[tauri::command]
pub async fn open_with(window: WebviewWindow, path: String) -> Result<(), AppError> {
    let target = absolute(&path)?;
    #[cfg(windows)]
    {
        // El HWND es un número: se pasa al hilo de trabajo como tal.
        let raw = window.hwnd().ok().map(|h| h.0 as isize);
        blocking(move || {
            let owner = raw.map(|r| windows::Win32::Foundation::HWND(r as *mut core::ffi::c_void));
            crate::win::open_with_dialog(owner, &target)
        })
        .await
    }
    #[cfg(not(windows))]
    {
        let app = window.app_handle().clone();
        blocking(move || {
            let status = assoc::status()?;
            let kind = media::classify(&target).map(|(k, _)| k);
            let mine = match kind {
                Some(media::Kind::Video) => status.videos,
                _ => status.images,
            };
            if mine {
                return Err(AppError::Io(
                    "Este visor es la aplicación predeterminada para este tipo. Elige otra en los ajustes del sistema o con «Abrir con» del explorador."
                        .into(),
                ));
            }
            app.opener()
                .open_path(target.to_string_lossy(), None::<String>)
                .map_err(|e| AppError::Io(format!("No se pudo abrir: {e}")))
        })
        .await
    }
}

#[tauri::command]
pub async fn default_status() -> Result<DefaultStatus, AppError> {
    blocking(assoc::status).await
}

#[tauri::command]
pub async fn make_default() -> Result<DefaultStatus, AppError> {
    blocking(|| {
        assoc::make_default()?;
        assoc::status()
    })
    .await
}

#[tauri::command]
pub async fn open_default_settings() -> Result<(), AppError> {
    blocking(assoc::open_settings).await
}

#[tauri::command]
pub async fn remove_default() -> Result<DefaultStatus, AppError> {
    blocking(|| {
        assoc::remove_default()?;
        assoc::status()
    })
    .await
}

/// Ventana nueva del visor con otro archivo (Ctrl+N o abrir desde el diálogo).
#[tauri::command]
pub async fn open_in_new_window(path: String) -> Result<(), AppError> {
    let exe = std::env::current_exe().map_err(|e| AppError::Io(e.to_string()))?;
    std::process::Command::new(exe)
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| AppError::Io(format!("No se pudo abrir otra ventana: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn launch_reads_path_and_sort() {
        let abs = std::env::temp_dir().join("foto.jpg").to_string_lossy().into_owned();
        let l = Launch::from_args(["--sort=modified:desc".to_string(), abs.clone()]);
        assert_eq!(l.sort.as_deref(), Some("modified:desc"));
        assert_eq!(l.path.as_deref(), Some(abs.as_str()));
        assert!(Launch::from_args(Vec::<String>::new()).path.is_none());
    }
}

/// Recorta un vídeo entre `start` y `end` (segundos) y guarda la copia junto al
/// original. El avance llega con el evento `trim-progress` (0 a 1).
#[tauri::command]
pub async fn trim_video(app: AppHandle, path: String, start: f64, end: f64) -> Result<String, AppError> {
    let input = absolute(&path)?;
    let state = app.state::<crate::video::TrimState>();
    let cancel = crate::video::begin(&state).ok_or_else(|| AppError::Io("Ya se está recortando otro vídeo.".into()))?;
    let handle = app.clone();
    let result = blocking(move || {
        let mut last = -1.0;
        let mut report = |p: f64| {
            // Solo cuando cambia de verdad: la interfaz no necesita cien avisos por segundo.
            if (p - last).abs() >= 0.005 || p >= 1.0 {
                last = p;
                let _ = handle.emit("trim-progress", p);
            }
        };
        crate::video::trim(&input, start, end, &cancel, &mut report)
    })
    .await;
    app.state::<crate::video::TrimState>().busy.store(false, std::sync::atomic::Ordering::SeqCst);
    let output = result?;
    let _ = app.asset_protocol_scope().allow_file(&output);
    Ok(output.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn cancel_trim(state: State<'_, crate::video::TrimState>) {
    state.cancel.store(true, std::sync::atomic::Ordering::SeqCst);
}
