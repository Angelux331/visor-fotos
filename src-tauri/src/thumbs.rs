//! Miniaturas de la tira inferior y copias en PNG de los formatos que el
//! WebView no dibuja. Todo se guarda en la caché de la app con un nombre que
//! depende de la ruta, la fecha y el tamaño, así que un archivo editado genera
//! una miniatura nueva.
//!
//! - Windows: el Shell (`IShellItemImageFactory`), igual que el Explorador:
//!   fotos, HEIC/RAW si hay códec, y fotogramas de vídeo.
//! - Linux: la caché de miniaturas de freedesktop (la que llenan Nautilus,
//!   Dolphin…), la biblioteca `image`, gdk-pixbuf para HEIC/RAW/SVG y
//!   ffmpegthumbnailer o totem-video-thumbnailer para los vídeos.

use std::{
    fs,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use image::{DynamicImage, ImageFormat};

use crate::{
    error::AppError,
    media::{self, Kind},
};

/// Lado de las miniaturas de la tira (se ven a 64 px; el doble cubre pantallas HiDPI).
pub const THUMB: u32 = 160;
/// Lado máximo de la copia para ver un formato convertido.
pub const PREVIEW: u32 = 4096;

pub struct ThumbCache {
    dir: PathBuf,
}

impl ThumbCache {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    fn target(&self, path: &Path, tag: &str) -> Result<PathBuf, AppError> {
        let meta = fs::metadata(path).map_err(|e| AppError::from_io(e, path))?;
        let mtime = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis());
        let key = format!("{tag}|{}|{mtime}|{}", path.display(), meta.len());
        fs::create_dir_all(&self.dir).map_err(|e| AppError::from_io(e, &self.dir))?;
        Ok(self.dir.join(format!("{:x}.png", md5::compute(key))))
    }

    /// Miniatura en PNG, o None si no hay forma de hacerla (la tira muestra un icono).
    pub fn thumbnail(&self, path: &Path) -> Result<Option<PathBuf>, AppError> {
        let target = self.target(path, "t")?;
        if target.is_file() {
            return Ok(Some(target));
        }
        let Some(image) = make_thumbnail(path) else { return Ok(None) };
        save_png(&image, &target)?;
        Ok(Some(target))
    }

    /// Copia en PNG para mostrar un formato que el WebView no dibuja.
    pub fn preview(&self, path: &Path) -> Result<PathBuf, AppError> {
        let target = self.target(path, "p")?;
        if target.is_file() {
            return Ok(target);
        }
        let image = decode(path, PREVIEW).ok_or_else(|| {
            AppError::Io(format!(
                "No se puede mostrar «{}»: falta el códec para este formato.",
                path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
            ))
        })?;
        save_png(&image, &target)?;
        Ok(target)
    }
}

/// Escribe primero a un archivo temporal: dos peticiones a la vez nunca dejan
/// un PNG a medias en la caché.
fn save_png(image: &DynamicImage, target: &Path) -> Result<(), AppError> {
    let partial = target.with_extension(format!("{}.part", std::process::id()));
    image
        .save_with_format(&partial, ImageFormat::Png)
        .map_err(|e| AppError::Io(format!("No se pudo guardar la miniatura: {e}")))?;
    fs::rename(&partial, target).map_err(|e| {
        let _ = fs::remove_file(&partial);
        AppError::from_io(e, target)
    })
}

/// Decodifica con la biblioteca `image` (los dos sistemas) y reduce a `max` px.
fn decode_with_image(path: &Path, max: u32) -> Option<DynamicImage> {
    let reader = image::ImageReader::open(path).ok()?.with_guessed_format().ok()?;
    let img = reader.decode().ok()?;
    Some(if img.width() > max || img.height() > max { img.thumbnail(max, max) } else { img })
}

fn make_thumbnail(path: &Path) -> Option<DynamicImage> {
    let (kind, _) = media::classify(path)?;
    match kind {
        Kind::Image => decode(path, THUMB),
        Kind::Video => video_frame(path),
    }
}

// --- Windows -----------------------------------------------------------------------------

#[cfg(windows)]
fn decode(path: &Path, max: u32) -> Option<DynamicImage> {
    // `image` primero para lo que conoce mejor (TIFF/TGA…); para el resto, el
    // Shell (rápido, con caché de Windows y los códecs instalados) y `image` de reserva.
    let ext = media::extension(path);
    if matches!(ext.as_str(), "tif" | "tiff" | "tga" | "ppm" | "pgm" | "pbm" | "pnm" | "qoi") {
        if let Some(img) = decode_with_image(path, max) {
            return Some(img);
        }
    }
    crate::win::shell_image(path, max).map(DynamicImage::ImageRgba8).or_else(|| decode_with_image(path, max))
}

#[cfg(windows)]
fn video_frame(path: &Path) -> Option<DynamicImage> {
    crate::win::shell_image(path, THUMB).map(DynamicImage::ImageRgba8)
}

// --- Linux --------------------------------------------------------------------------------

#[cfg(target_os = "linux")]
fn decode(path: &Path, max: u32) -> Option<DynamicImage> {
    if max <= THUMB {
        if let Some(img) = freedesktop_cached(path) {
            return Some(img);
        }
    }
    decode_with_image(path, max).or_else(|| pixbuf(path, max))
}

/// gdk-pixbuf con los cargadores instalados (libheif, librsvg, libopenraw…).
#[cfg(target_os = "linux")]
fn pixbuf(path: &Path, max: u32) -> Option<DynamicImage> {
    use gtk::gdk_pixbuf::{Pixbuf, ffi};
    use gtk::glib::translate::from_glib_full;
    use std::os::unix::ffi::OsStrExt;
    // Se llama a la función de C directamente: algunos cargadores (el de libheif
    // de Ubuntu 24.04, con un .heic roto) devuelven NULL sin rellenar el error, y
    // `Pixbuf::from_file_at_scale` da por hecho que eso no pasa y cierra la app.
    let c_path = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut error = std::ptr::null_mut();
    let raw = unsafe {
        ffi::gdk_pixbuf_new_from_file_at_scale(
            c_path.as_ptr(),
            max as i32,
            max as i32,
            gtk::glib::ffi::GTRUE,
            &mut error,
        )
    };
    if !error.is_null() {
        unsafe { gtk::glib::ffi::g_error_free(error) };
    }
    if raw.is_null() {
        return None;
    }
    let pb: Pixbuf = unsafe { from_glib_full(raw) };
    let pb = pb.apply_embedded_orientation().unwrap_or(pb);
    let (w, h) = (pb.width() as u32, pb.height() as u32);
    let stride = pb.rowstride() as usize;
    let channels = pb.n_channels() as usize;
    let bytes = pb.read_pixel_bytes();
    let mut rgba = image::RgbaImage::new(w, h);
    for y in 0..h as usize {
        for x in 0..w as usize {
            let i = y * stride + x * channels;
            let p = &bytes[i..i + channels];
            let a = if channels == 4 { p[3] } else { 255 };
            rgba.put_pixel(x as u32, y as u32, image::Rgba([p[0], p[1], p[2], a]));
        }
    }
    Some(DynamicImage::ImageRgba8(rgba))
}

/// Miniatura que ya hizo el gestor de archivos (~/.cache/thumbnails), si es del archivo actual.
#[cfg(target_os = "linux")]
fn freedesktop_cached(path: &Path) -> Option<DynamicImage> {
    let uri = url::Url::from_file_path(path).ok()?.to_string();
    let name = format!("{:x}.png", md5::compute(uri.as_bytes()));
    let mtime = fs::metadata(path).ok()?.modified().ok()?;
    let cache = dirs::cache_dir()?.join("thumbnails");
    for size in ["large", "normal", "x-large"] {
        let candidate = cache.join(size).join(&name);
        let Ok(meta) = fs::metadata(&candidate) else { continue };
        // Más nueva que el archivo: sigue valiendo.
        if meta.modified().ok().is_some_and(|t| t >= mtime) {
            if let Ok(img) = image::open(&candidate) {
                return Some(img);
            }
        }
    }
    None
}

#[cfg(target_os = "linux")]
fn video_frame(path: &Path) -> Option<DynamicImage> {
    if let Some(img) = freedesktop_cached(path) {
        return Some(img);
    }
    let out = std::env::temp_dir().join(format!("visor-fotos-{}-{:x}.png", std::process::id(), md5::compute(path.to_string_lossy().as_bytes())));
    let input = path.to_string_lossy().into_owned();
    let output = out.to_string_lossy().into_owned();
    let size = THUMB.to_string();
    let attempts: [(&str, Vec<&str>); 2] = [
        ("ffmpegthumbnailer", vec!["-i", &input, "-o", &output, "-s", &size, "-c", "png"]),
        ("totem-video-thumbnailer", vec!["-s", &size, &input, &output]),
    ];
    for (program, args) in attempts {
        let Some(exe) = crate::xdg::find_program(program) else { continue };
        let ok = std::process::Command::new(exe)
            .args(&args)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .is_ok_and(|s| s.success());
        if ok {
            let img = image::open(&out).ok();
            let _ = fs::remove_file(&out);
            if img.is_some() {
                return img;
            }
        }
    }
    None
}

// --- otros sistemas ------------------------------------------------------------------------

#[cfg(not(any(windows, target_os = "linux")))]
fn decode(path: &Path, max: u32) -> Option<DynamicImage> {
    decode_with_image(path, max)
}

#[cfg(not(any(windows, target_os = "linux")))]
fn video_frame(_path: &Path) -> Option<DynamicImage> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    #[test]
    fn thumbnail_is_cached_and_small() {
        let tmp = TempDir::new("miniatura");
        let file = tmp.0.join("grande.png");
        image::RgbImage::from_pixel(800, 400, image::Rgb([200, 10, 10])).save(&file).unwrap();
        let cache = ThumbCache::new(tmp.0.join("cache"));
        let first = cache.thumbnail(&file).unwrap().expect("miniatura");
        let img = image::open(&first).unwrap();
        assert!(img.width() <= THUMB && img.height() <= THUMB);
        assert_eq!(cache.thumbnail(&file).unwrap().unwrap(), first);
    }

    #[test]
    fn tiff_gets_a_png_preview() {
        let tmp = TempDir::new("tiff");
        let file = tmp.0.join("escaneo.tiff");
        image::RgbImage::from_pixel(30, 20, image::Rgb([0, 0, 255])).save(&file).unwrap();
        let cache = ThumbCache::new(tmp.0.join("cache"));
        let preview = cache.preview(&file).unwrap();
        assert_eq!(image::image_dimensions(&preview).unwrap(), (30, 20));
    }

    #[test]
    fn broken_file_explains_itself() {
        let tmp = TempDir::new("roto");
        let file = tmp.0.join("foto.heic");
        fs::write(&file, b"no es una foto").unwrap();
        let cache = ThumbCache::new(tmp.0.join("cache"));
        assert!(cache.preview(&file).unwrap_err().to_string().contains("códec"));
    }
}
