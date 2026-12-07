//! Integraciones con el escritorio: fondo de pantalla y color de acento.

use std::{
    fs,
    path::Path,
    process::{Command, Stdio},
};

use crate::error::AppError;


#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum WallpaperBackend {
    Gnome,
    Cinnamon,
    Mate,
    Plasma,
    #[cfg_attr(not(windows), allow(dead_code))]
    Windows,
}

fn wallpaper_backend() -> Option<WallpaperBackend> {
    if cfg!(windows) {
        return Some(WallpaperBackend::Windows);
    }
    if !cfg!(target_os = "linux") {
        return None;
    }
    let desktops = crate::xdg::current_desktops();
    let has = |name: &str| desktops.iter().any(|d| d == name);
    let gsettings = crate::xdg::find_program("gsettings").is_some();
    if gsettings && (has("gnome") || has("ubuntu") || has("unity") || has("budgie") || has("pantheon")) {
        Some(WallpaperBackend::Gnome)
    } else if gsettings && (has("x-cinnamon") || has("cinnamon")) {
        Some(WallpaperBackend::Cinnamon)
    } else if gsettings && has("mate") {
        Some(WallpaperBackend::Mate)
    } else if has("kde") && crate::xdg::find_program("plasma-apply-wallpaperimage").is_some() {
        Some(WallpaperBackend::Plasma)
    } else {
        None
    }
}

fn run(program: &str, args: &[&str]) -> Result<(), AppError> {
    let output = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| AppError::Io(format!("No se pudo ejecutar «{program}»: {e}")))?;
    if output.status.success() {
        Ok(())
    } else {
        Err(AppError::Io(format!(
            "«{program}» no pudo cambiar el fondo: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )))
    }
}

/// Copia la imagen a ~/.local/share/backgrounds (como Nautilus) para que el
/// fondo no desaparezca si el original se mueve o se borra, y la aplica.
pub fn set_wallpaper(image: &Path) -> Result<(), AppError> {
    let backend = wallpaper_backend()
        .ok_or_else(|| AppError::Io("Cambiar el fondo de pantalla no está disponible en este escritorio.".into()))?;
    fs::metadata(image).map_err(|e| AppError::from_io(e, image))?;
    let data = dirs::data_dir().ok_or_else(|| AppError::Io("No se encuentra la carpeta de datos del usuario.".into()))?;
    let folder = if backend == WallpaperBackend::Windows {
        data.join("Visor de fotos").join("Fondos")
    } else {
        data.join("backgrounds")
    };
    fs::create_dir_all(&folder).map_err(|e| AppError::from_io(e, &folder))?;
    let name = image.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "fondo".into());
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut copy = folder.join(format!("{stamp}-{name}"));
    // Windows solo admite JPEG, PNG y BMP como fondo: lo demás (WebP) se convierte a PNG.
    let native = image
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .is_some_and(|e| matches!(e.as_str(), "jpg" | "jpeg" | "png" | "bmp"));
    if backend == WallpaperBackend::Windows && !native {
        copy.set_extension("png");
        image::open(image)
            .and_then(|img| img.save_with_format(&copy, image::ImageFormat::Png))
            .map_err(|e| AppError::Io(format!("No se pudo preparar la imagen: {e}")))?;
    } else {
        fs::copy(image, &copy).map_err(|e| AppError::from_io(e, &copy))?;
    }
    let path = copy.to_string_lossy().into_owned();
    let uri = url::Url::from_file_path(&copy).map(|u| u.to_string()).unwrap_or_else(|_| format!("file://{path}"));

    match backend {
        WallpaperBackend::Gnome => {
            run("gsettings", &["set", "org.gnome.desktop.background", "picture-uri", &uri])?;
            // GNOME 42+ usa una clave distinta para el tema oscuro; en versiones antiguas no existe.
            let _ = run("gsettings", &["set", "org.gnome.desktop.background", "picture-uri-dark", &uri]);
            Ok(())
        }
        WallpaperBackend::Cinnamon => run("gsettings", &["set", "org.cinnamon.desktop.background", "picture-uri", &uri]),
        WallpaperBackend::Mate => run("gsettings", &["set", "org.mate.background", "picture-filename", &path]),
        WallpaperBackend::Plasma => run("plasma-apply-wallpaperimage", &[&path]),
        #[cfg(windows)]
        WallpaperBackend::Windows => crate::win::set_wallpaper(&copy),
        #[cfg(not(windows))]
        WallpaperBackend::Windows => unreachable!("solo se elige en Windows"),
    }
}

// --- color de acento ------------------------------------------------------------

/// Color de acento del sistema como "#rrggbb": el de Windows (DWM) o el del
/// escritorio de Linux (KDE `kdeglobals`, GNOME `accent-color`). None si no hay
/// ninguno o no se puede leer; la interfaz usa entonces el verde de Boreal.
pub fn accent_color() -> Option<String> {
    accent_color_impl()
}

#[cfg(windows)]
fn accent_color_impl() -> Option<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let out = Command::new("reg")
        .args(["query", r"HKCU\Software\Microsoft\Windows\DWM", "/v", "AccentColor"])
        .stdin(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let hex = text.split_whitespace().find(|w| w.starts_with("0x"))?;
    let v = u32::from_str_radix(&hex[2..], 16).ok()?;
    // DWM lo guarda como 0xAABBGGRR.
    Some(format!("#{:02x}{:02x}{:02x}", v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff))
}

#[cfg(target_os = "linux")]
fn accent_color_impl() -> Option<String> {
    let desktop = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default().to_lowercase();
    if desktop.contains("kde") {
        kde_accent().or_else(gnome_accent)
    } else {
        gnome_accent().or_else(kde_accent)
    }
}

/// KDE: `AccentColor=r,g,b` en la sección [General] de ~/.config/kdeglobals.
#[cfg(target_os = "linux")]
fn kde_accent() -> Option<String> {
    let text = fs::read_to_string(dirs::config_dir()?.join("kdeglobals")).ok()?;
    let mut in_general = false;
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            in_general = line == "[General]";
            continue;
        }
        if !in_general {
            continue;
        }
        if let Some(value) = line.strip_prefix("AccentColor=") {
            let parts: Vec<u8> = value.split(',').filter_map(|p| p.trim().parse().ok()).collect();
            if parts.len() >= 3 {
                return Some(format!("#{:02x}{:02x}{:02x}", parts[0], parts[1], parts[2]));
            }
            if let Some(h) = value.trim().strip_prefix('#') {
                if h.len() >= 6 {
                    return Some(format!("#{}", h[h.len() - 6..].to_lowercase()));
                }
            }
        }
    }
    None
}

/// GNOME 47+: `accent-color` es un nombre de su paleta (blue, teal, green…).
#[cfg(target_os = "linux")]
fn gnome_accent() -> Option<String> {
    let program = crate::xdg::find_program("gsettings")?;
    let out = Command::new(program)
        .args(["get", "org.gnome.desktop.interface", "accent-color"])
        .stdin(Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let raw = String::from_utf8_lossy(&out.stdout);
    let hex = match raw.trim().trim_matches('\'') {
        "blue" => "#3584e4",
        "teal" => "#2190a4",
        "green" => "#3a944a",
        "yellow" => "#c88800",
        "orange" => "#ed5b00",
        "red" => "#e62d42",
        "pink" => "#d56199",
        "purple" => "#9141ac",
        "slate" => "#6f8396",
        _ => return None,
    };
    Some(hex.to_string())
}

#[cfg(not(any(windows, target_os = "linux")))]
fn accent_color_impl() -> Option<String> {
    None
}
