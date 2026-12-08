mod assoc;
// Igual que en el explorador: la lectura del portapapeles no se usa aquí.
#[allow(dead_code)]
mod clipboard;
mod commands;
#[allow(dead_code)]
mod error;
mod images;
mod media;
mod sniff;
mod system;
#[cfg(test)]
mod testutil;
mod thumbs;
mod video;
#[cfg(windows)]
mod win;
mod xdg;

use std::sync::Arc;

use tauri::Manager;

/// `visor-fotos --register` / `--unregister` desde un instalador o una
/// terminal: hace el registro y sale sin abrir ventana.
fn cli_only() -> Option<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|a| a == "--register") {
        return Some(match assoc::make_default() {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("{e}");
                1
            }
        });
    }
    if args.iter().any(|a| a == "--unregister") {
        return Some(match assoc::remove_default() {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("{e}");
                1
            }
        });
    }
    None
}

/// Windows: la barra de tareas usa el icono «grande» de la ventana y, si no lo
/// hay, el del ejecutable guardado en la caché de iconos (que puede ser uno
/// antiguo). Se le da el del propio ejecutable para que siempre sea el actual.
#[cfg(windows)]
fn set_taskbar_icon(window: &tauri::WebviewWindow) {
    use std::os::windows::ffi::OsStrExt;
    use windows::Win32::{
        Foundation::{HWND, LPARAM, WPARAM},
        UI::{
            Shell::ExtractIconExW,
            WindowsAndMessaging::{HICON, ICON_BIG, SendMessageW, WM_SETICON},
        },
    };
    let Ok(exe) = std::env::current_exe() else { return };
    let path: Vec<u16> = exe.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut large = HICON::default();
    let count = unsafe { ExtractIconExW(windows::core::PCWSTR(path.as_ptr()), 0, Some(&mut large), None, 1) };
    if count == 0 || large.is_invalid() {
        return;
    }
    if let Ok(h) = window.hwnd() {
        unsafe {
            SendMessageW(HWND(h.0 as _), WM_SETICON, Some(WPARAM(ICON_BIG as usize)), Some(LPARAM(large.0 as isize)));
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Some(code) = cli_only() {
        std::process::exit(code);
    }
    let launch = commands::Launch::from_args(std::env::args().skip(1));
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::all()
                        - tauri_plugin_window_state::StateFlags::VISIBLE
                        - tauri_plugin_window_state::StateFlags::DECORATIONS
                        - tauri_plugin_window_state::StateFlags::FULLSCREEN,
                )
                .build(),
        )
        .manage(launch)
        .manage(video::TrimState::default())
        .setup(|app| {
            let cache_root = app.path().app_cache_dir()?;
            let thumbs_dir = cache_root.join("miniaturas");
            let _ = std::fs::create_dir_all(&thumbs_dir);
            // Cada miniatura se permite al entregarla (commands::thumbnail).
            app.manage(Arc::new(thumbs::ThumbCache::new(thumbs_dir)));
            // La interfaz muestra la ventana cuando ya está pintada; si no llegara
            // a hacerlo, se muestra igualmente a los 3 segundos.
            if let Some(window) = app.get_webview_window("main") {
                #[cfg(windows)]
                set_taskbar_icon(&window);
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(3));
                    if !window.is_visible().unwrap_or(true) {
                        let _ = window.show();
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::platform_info,
            commands::launch_request,
            commands::system_accent,
            commands::list_folder,
            commands::thumbnail,
            commands::preview,
            commands::photo_info,
            commands::trash_file,
            commands::rotate_image,
            commands::copy_file,
            commands::set_wallpaper,
            commands::reveal,
            commands::open_with,
            commands::default_status,
            commands::make_default,
            commands::open_default_settings,
            commands::remove_default,
            commands::open_in_new_window,
            commands::trim_video,
            commands::cancel_trim,
        ])
        .run(tauri::generate_context!())
        .expect("no se pudo iniciar el visor de fotos");
}
