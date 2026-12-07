//! El visor como aplicación predeterminada de fotos y vídeos.
//!
//! - Windows: se registra en HKCU (sin administrador) y abre Configuración →
//!   Aplicaciones predeterminadas. Windows no deja que un programa se ponga
//!   predeterminado solo: el usuario escribe el tipo (.jpg) y elige «Visor de
//!   fotos». Windows 11 no siempre muestra en esa página, ni en la lista de cada
//!   tipo, una aplicación recién registrada por usuario; la primera vez puede
//!   hacer falta «Elegir una aplicación en el PC» y buscar el ejecutable. Desde
//!   ahí aparece en la lista de los demás tipos.
//! - Linux: instala `visor-fotos.desktop` y su icono en ~/.local/share y lo
//!   pone como predeterminado con `xdg-mime`, que es lo que hacen los
//!   escritorios (GNOME, KDE, XFCE…) cuando se elige en sus ajustes.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::{error::AppError, media};

pub const APP_NAME: &str = "Visor de fotos";
#[cfg_attr(not(windows), allow(dead_code))]
pub const APP_KEY: &str = r"Software\VisorFotos";
#[cfg_attr(not(windows), allow(dead_code))]
pub const PROG_IMAGE: &str = "VisorFotos.Imagen";
#[cfg_attr(not(windows), allow(dead_code))]
pub const PROG_VIDEO: &str = "VisorFotos.Video";
#[cfg_attr(not(windows), allow(dead_code))]
pub const EXE_NAME: &str = "visor-fotos.exe";
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub const DESKTOP_ID: &str = "visor-fotos.desktop";

/// Extensiones que se registran, con su ProgID (imagen o vídeo). SVG queda
/// fuera a propósito: suele abrirse con el navegador o un editor.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn extensions() -> impl Iterator<Item = (&'static str, &'static str)> {
    media::REGISTERED_IMAGES
        .iter()
        .map(|e| (*e, PROG_IMAGE))
        .chain(media::REGISTERED_VIDEOS.iter().map(|e| (*e, PROG_VIDEO)))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DefaultStatus {
    /// El sistema conoce el visor (registro en Windows, .desktop en Linux).
    pub registered: bool,
    /// Abre hoy las fotos JPEG.
    pub images: bool,
    /// Abre hoy los vídeos MP4.
    pub videos: bool,
    /// Windows: la última pulsación se hace en Configuración.
    pub needs_settings: bool,
}

fn current_exe() -> Result<PathBuf, AppError> {
    std::env::current_exe()
        .map(|p| dunce::canonicalize(&p).unwrap_or(p))
        .map_err(|e| AppError::Io(format!("No se encuentra el ejecutable del visor: {e}")))
}

// --- Windows ------------------------------------------------------------------------

#[cfg(windows)]
fn same_exe(found: &str, exe: &Path) -> bool {
    let found = dunce::canonicalize(found).unwrap_or_else(|_| PathBuf::from(found));
    found.to_string_lossy().eq_ignore_ascii_case(&exe.to_string_lossy())
}

#[cfg(windows)]
pub fn status() -> Result<DefaultStatus, AppError> {
    let exe = current_exe()?;
    let opens = |ext: &str| crate::win::default_executable(ext).is_some_and(|f| same_exe(&f, &exe));
    let registered = crate::win::key_exists(&format!(r"{APP_KEY}\Capabilities"));
    Ok(DefaultStatus { registered, images: opens(".jpg"), videos: opens(".mp4"), needs_settings: true })
}

#[cfg(windows)]
trait NoWindow {
    fn creation_flags_no_window(&mut self) -> &mut Self;
}

#[cfg(windows)]
impl NoWindow for std::process::Command {
    fn creation_flags_no_window(&mut self) -> &mut Self {
        use std::os::windows::process::CommandExt;
        self.creation_flags(0x0800_0000)
    }
}

/// Registra el visor y abre su página en Configuración → Aplicaciones predeterminadas.
#[cfg(windows)]
pub fn make_default() -> Result<(), AppError> {
    crate::win::register(&current_exe()?)?;
    open_settings()
}

#[cfg(windows)]
pub fn open_settings() -> Result<(), AppError> {
    // «explorer.exe ms-settings:…» no abre nada desde un proceso sin consola;
    // `cmd /c start` pasa por ShellExecute, que sí entiende el esquema.
    std::process::Command::new("cmd")
        .args(["/c", "start", "", "ms-settings:defaultapps"])
        .creation_flags_no_window()
        .spawn()
        .map(|_| ())
        .map_err(|e| AppError::Io(format!("No se pudo abrir Configuración: {e}")))
}

#[cfg(windows)]
pub fn remove_default() -> Result<(), AppError> {
    let exe = current_exe()?;
    let name = exe.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| EXE_NAME.into());
    crate::win::unregister(&name);
    Ok(())
}

// --- Linux -----------------------------------------------------------------------------

#[cfg(target_os = "linux")]
mod linux {
    use std::{fs, path::PathBuf, process::Command};

    use super::*;

    const ICON: &[u8] = include_bytes!("../icons/128x128@2x.png");

    fn applications_dir() -> Result<PathBuf, AppError> {
        dirs::data_dir()
            .map(|d| d.join("applications"))
            .ok_or_else(|| AppError::Io("No se encuentra ~/.local/share.".into()))
    }

    pub fn mime_types() -> Vec<&'static str> {
        media::REGISTERED_IMAGES
            .iter()
            .chain(media::REGISTERED_VIDEOS)
            .filter_map(|e| media::mime_for(e))
            .fold(Vec::new(), |mut acc, m| {
                if !acc.contains(&m) {
                    acc.push(m);
                }
                acc
            })
    }

    /// El texto del .desktop. `Exec` entre comillas por si la ruta tiene espacios.
    pub fn desktop_entry(exe: &Path) -> String {
        let exe = exe.to_string_lossy().replace('\\', "\\\\").replace('"', "\\\"");
        format!(
            "[Desktop Entry]\nType=Application\nName={APP_NAME}\nGenericName=Visor de imágenes\nComment=Ver las fotos y los vídeos de una carpeta, uno tras otro\nExec=\"{exe}\" %f\nIcon=visor-fotos\nTerminal=false\nCategories=Graphics;Viewer;AudioVideo;Video;Player;\nMimeType={};\nStartupWMClass=visor-fotos\n",
            mime_types().join(";")
        )
    }

    fn run(program: &str, args: &[&str]) -> Result<String, AppError> {
        let path = crate::xdg::find_program(program).ok_or_else(|| AppError::Io(format!("Falta la herramienta «{program}».")))?;
        let out = Command::new(path)
            .args(args)
            .stdin(std::process::Stdio::null())
            .output()
            .map_err(|e| AppError::Io(format!("No se pudo ejecutar «{program}»: {e}")))?;
        if !out.status.success() {
            return Err(AppError::Io(format!("«{program}» falló: {}", String::from_utf8_lossy(&out.stderr).trim())));
        }
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    }

    pub fn install() -> Result<(), AppError> {
        let exe = current_exe()?;
        let apps = applications_dir()?;
        fs::create_dir_all(&apps).map_err(|e| AppError::from_io(e, &apps))?;
        let desktop = apps.join(DESKTOP_ID);
        fs::write(&desktop, desktop_entry(&exe)).map_err(|e| AppError::from_io(e, &desktop))?;
        if let Some(data) = dirs::data_dir() {
            let icons = data.join("icons/hicolor/256x256/apps");
            if fs::create_dir_all(&icons).is_ok() {
                let _ = fs::write(icons.join("visor-fotos.png"), ICON);
            }
        }
        let _ = run("update-desktop-database", &[&apps.to_string_lossy()]);
        Ok(())
    }

    pub fn status() -> Result<DefaultStatus, AppError> {
        let registered = applications_dir().map(|d| d.join(DESKTOP_ID).is_file()).unwrap_or(false);
        let opens = |mime: &str| run("xdg-mime", &["query", "default", mime]).is_ok_and(|id| id == DESKTOP_ID);
        Ok(DefaultStatus { registered, images: opens("image/jpeg"), videos: opens("video/mp4"), needs_settings: false })
    }

    pub fn make_default() -> Result<(), AppError> {
        install()?;
        let mut args = vec!["default", DESKTOP_ID];
        let mimes = mime_types();
        args.extend(mimes.iter().copied());
        run("xdg-mime", &args).map(|_| ())
    }

    /// Quita el .desktop y las líneas que lo hacían predeterminado en mimeapps.list.
    pub fn remove_default() -> Result<(), AppError> {
        if let Ok(apps) = applications_dir() {
            let _ = fs::remove_file(apps.join(DESKTOP_ID));
            let _ = run("update-desktop-database", &[&apps.to_string_lossy()]);
        }
        if let Some(config) = dirs::config_dir() {
            let list = config.join("mimeapps.list");
            if let Ok(text) = fs::read_to_string(&list) {
                let cleaned = remove_from_mimeapps(&text);
                if cleaned != text {
                    let _ = fs::write(&list, cleaned);
                }
            }
        }
        Ok(())
    }

    /// Quita el visor de cada línea `tipo=a.desktop;b.desktop;` y borra las que quedan vacías.
    pub fn remove_from_mimeapps(text: &str) -> String {
        let mut out = String::with_capacity(text.len());
        for line in text.lines() {
            if let Some((key, value)) = line.split_once('=').filter(|_| !line.starts_with('[')) {
                let kept: Vec<&str> = value.split(';').filter(|v| !v.is_empty() && *v != DESKTOP_ID).collect();
                if kept.is_empty() {
                    continue;
                }
                out.push_str(&format!("{key}={};\n", kept.join(";")));
            } else {
                out.push_str(line);
                out.push('\n');
            }
        }
        out
    }
}

#[cfg(target_os = "linux")]
pub use linux::{make_default, remove_default, status};

#[cfg(target_os = "linux")]
pub fn open_settings() -> Result<(), AppError> {
    Ok(())
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn status() -> Result<DefaultStatus, AppError> {
    Ok(DefaultStatus { registered: false, images: false, videos: false, needs_settings: false })
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn make_default() -> Result<(), AppError> {
    Err(AppError::Io("No disponible en este sistema.".into()))
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn remove_default() -> Result<(), AppError> {
    Ok(())
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn open_settings() -> Result<(), AppError> {
    Ok(())
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::linux::*;

    #[test]
    fn desktop_entry_quotes_paths_with_spaces() {
        let entry = desktop_entry(std::path::Path::new("/home/ana/Mis apps/visor-fotos"));
        assert!(entry.contains("Exec=\"/home/ana/Mis apps/visor-fotos\" %f"));
        assert!(entry.contains("image/jpeg;"));
        assert!(entry.contains("video/mp4;"));
    }

    #[test]
    fn mimeapps_cleanup_keeps_other_apps() {
        let text = "[Default Applications]\nimage/jpeg=visor-fotos.desktop;\nimage/png=org.gnome.Loupe.desktop;visor-fotos.desktop;\n";
        let out = remove_from_mimeapps(text);
        assert_eq!(out, "[Default Applications]\nimage/png=org.gnome.Loupe.desktop;\n");
    }
}
