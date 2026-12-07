//! Qué archivos ve el visor, cómo se muestran y la lista de la carpeta.

use std::{
    fs::{self, File},
    io::BufReader,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use serde::Serialize;

use crate::error::AppError;

/// Imágenes que el WebView dibuja tal cual (WebView2 en Windows, WebKitGTK en Linux).
pub const WEB_IMAGES: &[&str] = &["jpg", "jpeg", "jfif", "pjpeg", "pjp", "png", "apng", "gif", "webp", "bmp", "ico", "svg", "avif"];
/// Imágenes que se convierten a PNG antes de mostrarlas: con la biblioteca
/// `image` en los dos sistemas, o con los códecs del sistema (Windows: WIC;
/// Linux: los cargadores de gdk-pixbuf, p. ej. libheif o libopenraw).
pub const CONVERTED_IMAGES: &[&str] = &[
    "tif", "tiff", "tga", "ppm", "pgm", "pbm", "pnm", "qoi", "heic", "heif", "hif", "jxl", "jxr", "wdp", "dng", "cr2", "cr3",
    "nef", "nrw", "arw", "srf", "sr2", "orf", "rw2", "raf", "pef", "srw", "x3f", "raw",
];
/// Vídeos. Los que el WebView no sabe reproducir muestran un aviso con «Abrir con».
pub const VIDEOS: &[&str] = &["mp4", "m4v", "webm", "mov", "mkv", "ogv", "avi", "wmv", "3gp", "mpg", "mpeg", "ts", "m2ts", "mts", "flv"];

/// Lo que el visor pide ser al sistema al hacerse predeterminado.
pub const REGISTERED_IMAGES: &[&str] = &[
    "jpg", "jpeg", "jfif", "png", "gif", "webp", "bmp", "ico", "avif", "tif", "tiff", "heic", "heif", "jxl", "dng", "cr2",
    "cr3", "nef", "arw", "orf", "rw2", "raf",
];
pub const REGISTERED_VIDEOS: &[&str] = &["mp4", "m4v", "webm", "mov", "mkv", "avi", "wmv", "3gp", "mpg", "mpeg", "ogv"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Image,
    Video,
}

/// Cómo llega a la pantalla: el archivo directamente, o una copia en PNG.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Display {
    Direct,
    Convert,
}

pub fn extension(path: &Path) -> String {
    path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

pub fn classify(path: &Path) -> Option<(Kind, Display)> {
    let ext = extension(path);
    let ext = ext.as_str();
    if WEB_IMAGES.contains(&ext) {
        Some((Kind::Image, Display::Direct))
    } else if CONVERTED_IMAGES.contains(&ext) {
        Some((Kind::Image, Display::Convert))
    } else if VIDEOS.contains(&ext) {
        Some((Kind::Video, Display::Direct))
    } else {
        None
    }
}

/// Tipo MIME (para el .desktop de Linux y el diálogo de abrir).
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn mime_for(ext: &str) -> Option<&'static str> {
    Some(match ext {
        "jpg" | "jpeg" | "jfif" | "pjpeg" | "pjp" => "image/jpeg",
        "png" | "apng" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "ico" => "image/vnd.microsoft.icon",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        "tif" | "tiff" => "image/tiff",
        "heic" => "image/heic",
        "heif" | "hif" => "image/heif",
        "jxl" => "image/jxl",
        "dng" => "image/x-adobe-dng",
        "cr2" => "image/x-canon-cr2",
        "cr3" => "image/x-canon-cr3",
        "nef" => "image/x-nikon-nef",
        "arw" => "image/x-sony-arw",
        "orf" => "image/x-olympus-orf",
        "rw2" => "image/x-panasonic-rw2",
        "raf" => "image/x-fuji-raf",
        "mp4" => "video/mp4",
        "m4v" => "video/x-m4v",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "wmv" => "video/x-ms-wmv",
        "3gp" => "video/3gpp",
        "mpg" | "mpeg" => "video/mpeg",
        "ogv" => "video/ogg",
        _ => return None,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaFile {
    pub path: String,
    pub name: String,
    pub kind: Kind,
    pub display: Display,
    pub size: u64,
    /// Milisegundos desde 1970.
    pub modified: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub dir: String,
    pub files: Vec<MediaFile>,
}

fn millis(time: std::io::Result<std::time::SystemTime>) -> Option<u64> {
    time.ok()?.duration_since(UNIX_EPOCH).ok().map(|d| d.as_millis() as u64)
}

#[cfg(windows)]
fn hidden(_name: &str, meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const HIDDEN: u32 = 0x2;
    const SYSTEM: u32 = 0x4;
    meta.file_attributes() & (HIDDEN | SYSTEM) != 0
}

#[cfg(not(windows))]
fn hidden(name: &str, _meta: &fs::Metadata) -> bool {
    name.starts_with('.')
}

pub fn media_file(path: &Path, meta: &fs::Metadata) -> Option<MediaFile> {
    let (kind, display) = classify(path)?;
    Some(MediaFile {
        path: path.to_string_lossy().into_owned(),
        name: path.file_name()?.to_string_lossy().into_owned(),
        kind,
        display,
        size: meta.len(),
        modified: millis(meta.modified()),
    })
}

/// Las fotos y vídeos de la carpeta de `target` (un archivo o una carpeta),
/// sin ocultos. El orden lo pone la interfaz.
pub fn list_folder(target: &Path) -> Result<Folder, AppError> {
    let meta = fs::metadata(target).map_err(|e| AppError::from_io(e, target))?;
    let dir: PathBuf = if meta.is_dir() {
        target.to_path_buf()
    } else {
        target.parent().map(Path::to_path_buf).ok_or_else(|| AppError::InvalidPath(target.display().to_string()))?
    };
    let mut files = Vec::new();
    let read = fs::read_dir(&dir).map_err(|e| AppError::from_io(e, &dir))?;
    for entry in read.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        // El archivo pedido se muestra aunque esté oculto.
        if hidden(&name, &meta) && path != target {
            continue;
        }
        if let Some(file) = media_file(&path, &meta) {
            files.push(file);
        }
    }
    // Si se pidió un archivo que no es de un tipo conocido pero existe, se incluye
    // igualmente: la interfaz explicará que no puede mostrarlo.
    if !meta.is_dir() && !files.iter().any(|f| Path::new(&f.path) == target) {
        files.push(MediaFile {
            path: target.to_string_lossy().into_owned(),
            name: target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
            kind: Kind::Image,
            display: Display::Convert,
            size: meta.len(),
            modified: millis(meta.modified()),
        });
    }
    Ok(Folder { dir: dir.to_string_lossy().into_owned(), files })
}

// --- información de la foto ----------------------------------------------------------

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhotoInfo {
    pub size: u64,
    pub modified: Option<u64>,
    pub created: Option<u64>,
    /// «2024:06:01 18:07:39» tal como lo guarda la cámara.
    pub taken: Option<String>,
    pub camera: Option<String>,
    pub lens: Option<String>,
    pub exposure: Option<String>,
    pub aperture: Option<String>,
    pub iso: Option<String>,
    pub focal_length: Option<String>,
    /// Ancho y alto guardados en el archivo (antes de aplicar la orientación).
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
}

pub fn photo_info(path: &Path) -> Result<PhotoInfo, AppError> {
    let meta = fs::metadata(path).map_err(|e| AppError::from_io(e, path))?;
    let mut info = PhotoInfo {
        size: meta.len(),
        modified: millis(meta.modified()),
        created: millis(meta.created()),
        ..Default::default()
    };
    if let Ok((w, h)) = image::image_dimensions(path) {
        info.width = Some(w);
        info.height = Some(h);
    }
    if let Ok(file) = File::open(path) {
        if let Ok(exif) = exif::Reader::new().read_from_container(&mut BufReader::new(file)) {
            fill_exif(&mut info, &exif);
        }
    }
    Ok(info)
}

fn fill_exif(info: &mut PhotoInfo, exif: &exif::Exif) {
    use exif::{In, Tag, Value};
    let text = |tag: Tag| -> Option<String> {
        let field = exif.get_field(tag, In::PRIMARY)?;
        let s = field.display_value().with_unit(exif).to_string();
        let s = s.trim().trim_matches('"').trim().to_string();
        (!s.is_empty()).then_some(s)
    };
    info.taken = text(Tag::DateTimeOriginal).or_else(|| text(Tag::DateTime));
    let make = text(Tag::Make).unwrap_or_default();
    let model = text(Tag::Model).unwrap_or_default();
    // Muchos fabricantes repiten la marca en el modelo («Canon» + «Canon EOS R6»).
    info.camera = match (make.is_empty(), model.is_empty()) {
        (_, false) if model.to_lowercase().starts_with(&make.to_lowercase()) => Some(model),
        (false, false) => Some(format!("{make} {model}")),
        (false, true) => Some(make),
        (true, false) => Some(model),
        (true, true) => None,
    };
    info.lens = text(Tag::LensModel);
    info.exposure = text(Tag::ExposureTime);
    info.aperture = text(Tag::FNumber);
    info.iso = text(Tag::PhotographicSensitivity);
    info.focal_length = text(Tag::FocalLength);
    let dim = |tag: Tag| exif.get_field(tag, In::PRIMARY).and_then(|f| f.value.get_uint(0));
    if info.width.is_none() {
        info.width = dim(Tag::PixelXDimension);
        info.height = dim(Tag::PixelYDimension);
    }
    let coord = |value: Tag, reference: Tag| -> Option<f64> {
        let field = exif.get_field(value, In::PRIMARY)?;
        let Value::Rational(parts) = &field.value else { return None };
        if parts.len() < 3 {
            return None;
        }
        let deg = parts[0].to_f64() + parts[1].to_f64() / 60.0 + parts[2].to_f64() / 3600.0;
        let negative = exif
            .get_field(reference, In::PRIMARY)
            .map(|f| f.display_value().to_string())
            .is_some_and(|r| r.contains('S') || r.contains('W'));
        Some(if negative { -deg } else { deg })
    };
    info.latitude = coord(Tag::GPSLatitude, Tag::GPSLatitudeRef);
    info.longitude = coord(Tag::GPSLongitude, Tag::GPSLongitudeRef);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    #[test]
    fn classifies_by_extension() {
        assert_eq!(classify(Path::new("a.JPG")), Some((Kind::Image, Display::Direct)));
        assert_eq!(classify(Path::new("a.heic")), Some((Kind::Image, Display::Convert)));
        assert_eq!(classify(Path::new("a.mkv")), Some((Kind::Video, Display::Direct)));
        assert_eq!(classify(Path::new("a.txt")), None);
    }

    #[test]
    fn lists_media_and_skips_the_rest() {
        let tmp = TempDir::new("lista");
        for name in ["b.png", "a.jpg", "notas.txt", "clip.mp4"] {
            fs::write(tmp.0.join(name), b"x").unwrap();
        }
        fs::create_dir(tmp.0.join("sub.jpg")).unwrap();
        let folder = list_folder(&tmp.0.join("a.jpg")).unwrap();
        let mut names: Vec<_> = folder.files.iter().map(|f| f.name.as_str()).collect();
        names.sort();
        assert_eq!(names, ["a.jpg", "b.png", "clip.mp4"]);
        assert_eq!(folder.files.iter().find(|f| f.name == "clip.mp4").unwrap().kind, Kind::Video);
    }

    #[test]
    fn an_unknown_file_that_was_asked_for_is_kept() {
        let tmp = TempDir::new("desconocido");
        fs::write(tmp.0.join("foto.xyz"), b"x").unwrap();
        let folder = list_folder(&tmp.0.join("foto.xyz")).unwrap();
        assert_eq!(folder.files.len(), 1);
    }

    #[test]
    fn info_reads_dimensions() {
        let tmp = TempDir::new("info");
        let file = tmp.0.join("p.png");
        image::RgbImage::new(7, 3).save(&file).unwrap();
        let info = photo_info(&file).unwrap();
        assert_eq!((info.width, info.height), (Some(7), Some(3)));
        assert!(info.taken.is_none());
    }

    #[test]
    fn every_registered_type_has_a_mime_and_is_classified() {
        for ext in REGISTERED_IMAGES.iter().chain(REGISTERED_VIDEOS) {
            assert!(mime_for(ext).is_some(), "{ext} sin tipo MIME");
            assert!(classify(Path::new(&format!("x.{ext}"))).is_some(), "{ext} sin clasificar");
        }
    }
}
