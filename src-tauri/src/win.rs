//! Integración con el Shell y el registro de Windows.
//!
//! - Miniaturas y vista previa de formatos con códec del sistema (HEIC, RAW,
//!   vídeo) con `IShellItemImageFactory`, lo mismo que pinta el Explorador.
//! - «Abrir con» con el diálogo de Windows (`SHOpenWithDialog`).
//! - Fondo de pantalla (`SystemParametersInfoW`).
//! - Registro como aplicación de fotos y vídeos en HKCU (sin permisos de
//!   administrador) y la página de Configuración donde se elige como predeterminada.

use std::{
    ffi::{OsStr, c_void},
    os::windows::ffi::OsStrExt,
    path::Path,
};

use image::RgbaImage;
use windows::{
    Win32::{
        Foundation::{ERROR_CANCELLED, HWND, SIZE},
        Graphics::Gdi::{
            BI_RGB, BITMAP, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, DeleteObject, GetDC, GetDIBits, GetObjectW,
            HBITMAP, ReleaseDC,
        },
        System::{
            Com::{COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoInitializeEx, CoUninitialize},
            Registry::{
                HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ, RegCloseKey, RegCreateKeyExW,
                RegDeleteKeyW, RegDeleteTreeW, RegDeleteValueW, RegOpenKeyExW, RegSetValueExW,
            },
        },
        UI::{
            Shell::{
                ASSOCF_NONE, ASSOCSTR_EXECUTABLE, AssocQueryStringW, IShellItemImageFactory, OAIF_ALLOW_REGISTRATION,
                OAIF_EXEC, OAIF_REGISTER_EXT, OPENASINFO, SHCNE_ASSOCCHANGED, SHCNF_IDLIST, SHChangeNotify,
                SHCreateItemFromParsingName, SHOpenWithDialog, SIIGBF_THUMBNAILONLY,
            },
            WindowsAndMessaging::{SPI_SETDESKWALLPAPER, SPIF_SENDCHANGE, SPIF_UPDATEINIFILE, SystemParametersInfoW},
        },
    },
    core::{PCWSTR, PWSTR},
};

use crate::{assoc, error::AppError};

fn wide(s: &OsStr) -> Vec<u16> {
    s.encode_wide().chain(Some(0)).collect()
}

fn wide_str(s: &str) -> Vec<u16> {
    wide(OsStr::new(s))
}

/// COM inicializado en este hilo mientras vive el valor.
struct Com(bool);

impl Com {
    fn init() -> Self {
        Com(unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) }.is_ok())
    }
}

impl Drop for Com {
    fn drop(&mut self) {
        if self.0 {
            unsafe { CoUninitialize() };
        }
    }
}

// --- miniaturas y vista previa -----------------------------------------------------

/// Imagen del contenido del archivo (foto, fotograma de vídeo) en RGBA, como
/// mucho de `size` px por lado. Usa los códecs instalados en Windows.
pub fn shell_image(path: &Path, size: u32) -> Option<RgbaImage> {
    let _com = Com::init();
    let w = wide(path.as_os_str());
    let factory: IShellItemImageFactory = unsafe { SHCreateItemFromParsingName(PCWSTR(w.as_ptr()), None) }.ok()?;
    let side = size as i32;
    let bitmap = unsafe { factory.GetImage(SIZE { cx: side, cy: side }, SIIGBF_THUMBNAILONLY) }.ok()?;
    let image = unsafe { bitmap_to_rgba(bitmap) };
    unsafe {
        let _ = DeleteObject(bitmap.into());
    }
    image
}

unsafe fn bitmap_to_rgba(bitmap: HBITMAP) -> Option<RgbaImage> {
    let mut bm = BITMAP::default();
    let got = unsafe {
        GetObjectW(bitmap.into(), std::mem::size_of::<BITMAP>() as i32, Some(&mut bm as *mut BITMAP as *mut c_void))
    };
    if got == 0 || bm.bmWidth <= 0 || bm.bmHeight == 0 {
        return None;
    }
    let (width, height) = (bm.bmWidth, bm.bmHeight.abs());
    let mut info = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: width,
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut pixels = vec![0u8; width as usize * height as usize * 4];
    let lines = unsafe {
        let dc = GetDC(None);
        let lines =
            GetDIBits(dc, bitmap, 0, height as u32, Some(pixels.as_mut_ptr() as *mut c_void), &mut info, DIB_RGB_COLORS);
        ReleaseDC(None, dc);
        lines
    };
    if lines == 0 {
        return None;
    }
    Some(rgba_from_bgra(width as u32, height as u32, pixels))
}

/// BGRA de GDI a RGBA: sin alfa → opaco; con alfa premultiplicado → se divide.
fn rgba_from_bgra(width: u32, height: u32, mut px: Vec<u8>) -> RgbaImage {
    let no_alpha = px.chunks_exact(4).all(|p| p[3] == 0);
    let premultiplied = !no_alpha && px.chunks_exact(4).all(|p| p[0].max(p[1]).max(p[2]) <= p[3]);
    for p in px.chunks_exact_mut(4) {
        p.swap(0, 2);
        if no_alpha {
            p[3] = 255;
        } else if premultiplied && p[3] > 0 && p[3] < 255 {
            let a = p[3] as u32;
            for c in &mut p[..3] {
                *c = ((*c as u32 * 255 + a / 2) / a).min(255) as u8;
            }
        }
    }
    RgbaImage::from_raw(width, height, px).expect("tamaño de búfer correcto")
}

// --- «Abrir con» y fondo ---------------------------------------------------------------

pub fn open_with_dialog(owner: Option<HWND>, path: &Path) -> Result<(), AppError> {
    let _com = Com::init();
    let w = wide(path.as_os_str());
    let info = OPENASINFO {
        pcszFile: PCWSTR(w.as_ptr()),
        pcszClass: PCWSTR::null(),
        oaifInFlags: OAIF_ALLOW_REGISTRATION | OAIF_REGISTER_EXT | OAIF_EXEC,
    };
    match unsafe { SHOpenWithDialog(owner, &info) } {
        Ok(()) => Ok(()),
        Err(e) if e.code() == ERROR_CANCELLED.to_hresult() => Ok(()),
        Err(e) => Err(AppError::Io(format!("No se pudo mostrar el diálogo «Abrir con»: {}", e.message()))),
    }
}

pub fn set_wallpaper(image: &Path) -> Result<(), AppError> {
    let mut w = wide(image.as_os_str());
    unsafe {
        SystemParametersInfoW(SPI_SETDESKWALLPAPER, 0, Some(w.as_mut_ptr() as *mut c_void), SPIF_UPDATEINIFILE | SPIF_SENDCHANGE)
    }
    .map_err(|e| AppError::Io(format!("Windows no pudo cambiar el fondo: {}", e.message())))
}

// --- aplicación predeterminada ----------------------------------------------------------

/// Programa que abre hoy esa extensión («.jpg»), según Windows.
pub fn default_executable(ext: &str) -> Option<String> {
    let w = wide_str(ext);
    let mut len = 0u32;
    unsafe {
        let _ = AssocQueryStringW(ASSOCF_NONE, ASSOCSTR_EXECUTABLE, PCWSTR(w.as_ptr()), PCWSTR::null(), None, &mut len);
    }
    if len == 0 {
        return None;
    }
    let mut buf = vec![0u16; len as usize];
    let hr = unsafe {
        AssocQueryStringW(ASSOCF_NONE, ASSOCSTR_EXECUTABLE, PCWSTR(w.as_ptr()), PCWSTR::null(), Some(PWSTR(buf.as_mut_ptr())), &mut len)
    };
    if hr.is_err() {
        return None;
    }
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    Some(String::from_utf16_lossy(&buf[..end]))
}

struct Key(HKEY);

impl Key {
    /// Crea (o abre) HKCU\<path> para escribir.
    fn create(path: &str) -> Result<Self, AppError> {
        let w = wide_str(path);
        let mut key = HKEY::default();
        let status = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(w.as_ptr()),
                None,
                PCWSTR::null(),
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                None,
                &mut key,
                None,
            )
        };
        if status.is_err() {
            return Err(AppError::Io(format!("No se pudo escribir en el registro (HKCU\\{path}).")));
        }
        Ok(Key(key))
    }

    /// Valor de texto; `name == None` es el valor «(Predeterminado)».
    fn set(&self, name: Option<&str>, value: &str) -> Result<(), AppError> {
        let name_w = name.map(wide_str);
        let data: Vec<u8> = wide_str(value).iter().flat_map(|c| c.to_le_bytes()).collect();
        let status = unsafe {
            RegSetValueExW(
                self.0,
                name_w.as_ref().map_or(PCWSTR::null(), |n| PCWSTR(n.as_ptr())),
                None,
                REG_SZ,
                Some(&data),
            )
        };
        if status.is_err() {
            return Err(AppError::Io("No se pudo escribir un valor en el registro.".into()));
        }
        Ok(())
    }
}

impl Drop for Key {
    fn drop(&mut self) {
        unsafe {
            let _ = RegCloseKey(self.0);
        }
    }
}

fn delete_tree(path: &str) {
    let w = wide_str(path);
    unsafe {
        // Borra el contenido y luego la clave misma.
        let _ = RegDeleteTreeW(HKEY_CURRENT_USER, PCWSTR(w.as_ptr()));
        let _ = RegDeleteKeyW(HKEY_CURRENT_USER, PCWSTR(w.as_ptr()));
    }
}

fn delete_value(path: &str, name: &str) {
    let w = wide_str(path);
    let mut key = HKEY::default();
    unsafe {
        if RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(w.as_ptr()), None, KEY_WRITE, &mut key).is_ok() {
            let n = wide_str(name);
            let _ = RegDeleteValueW(key, PCWSTR(n.as_ptr()));
            let _ = RegCloseKey(key);
        }
    }
}

/// ¿Existe HKCU\<path>?
pub fn key_exists(path: &str) -> bool {
    let w = wide_str(path);
    let mut key = HKEY::default();
    unsafe {
        let ok = RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(w.as_ptr()), None, KEY_READ, &mut key).is_ok();
        if ok {
            let _ = RegCloseKey(key);
        }
        ok
    }
}

/// Avisa al Explorador y a Configuración de que las asociaciones cambiaron.
fn notify_assoc_changed() {
    unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None) };
}

/// Registra el visor como aplicación capaz de abrir fotos y vídeos: ProgIDs,
/// «Abrir con», Capabilities para la página de Configuración y App Paths para
/// que otros programas (el explorador) lo encuentren.
pub fn register(exe: &Path) -> Result<(), AppError> {
    let exe_s = exe.to_string_lossy();
    let command = format!("\"{exe_s}\" \"%1\"");
    // Sin comillas, como lo escriben los demás programas: «ruta,índice».
    let icon = format!("{exe_s},0");
    let file_name = exe.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| assoc::EXE_NAME.into());

    for (prog, label) in [(assoc::PROG_IMAGE, "Imagen"), (assoc::PROG_VIDEO, "Vídeo")] {
        let base = format!(r"Software\Classes\{prog}");
        Key::create(&base)?.set(None, &format!("{label} ({})", assoc::APP_NAME))?;
        Key::create(&base)?.set(Some("FriendlyTypeName"), label)?;
        Key::create(&format!(r"{base}\DefaultIcon"))?.set(None, &icon)?;
        let open = Key::create(&format!(r"{base}\shell\open"))?;
        open.set(Some("FriendlyAppName"), assoc::APP_NAME)?;
        Key::create(&format!(r"{base}\shell\open\command"))?.set(None, &command)?;
    }

    let caps = format!(r"{}\Capabilities", assoc::APP_KEY);
    let caps_key = Key::create(&caps)?;
    caps_key.set(Some("ApplicationName"), assoc::APP_NAME)?;
    caps_key.set(Some("ApplicationDescription"), "Ver las fotos y los vídeos de una carpeta, uno tras otro.")?;
    caps_key.set(Some("ApplicationIcon"), &icon)?;
    let file_assoc = Key::create(&format!(r"{caps}\FileAssociations"))?;
    let app_types = Key::create(&format!(r"Software\Classes\Applications\{file_name}\SupportedTypes"))?;
    for (ext, prog) in assoc::extensions() {
        let dotted = format!(".{ext}");
        file_assoc.set(Some(&dotted), prog)?;
        app_types.set(Some(&dotted), "")?;
        Key::create(&format!(r"Software\Classes\{dotted}\OpenWithProgids"))?.set(Some(prog), "")?;
    }
    let app = Key::create(&format!(r"Software\Classes\Applications\{file_name}"))?;
    app.set(Some("FriendlyAppName"), assoc::APP_NAME)?;
    Key::create(&format!(r"Software\Classes\Applications\{file_name}\shell\open\command"))?.set(None, &command)?;
    Key::create(r"Software\RegisteredApplications")?.set(Some(assoc::APP_NAME), &caps)?;
    let paths = Key::create(&format!(r"Software\Microsoft\Windows\CurrentVersion\App Paths\{file_name}"))?;
    paths.set(None, &exe_s)?;
    notify_assoc_changed();
    Ok(())
}

/// Deshace todo lo que escribe `register`. Las extensiones vuelven a abrirse
/// con lo que Windows tenga como predeterminado después.
pub fn unregister(exe_name: &str) {
    for prog in [assoc::PROG_IMAGE, assoc::PROG_VIDEO] {
        delete_tree(&format!(r"Software\Classes\{prog}"));
    }
    for (ext, prog) in assoc::extensions() {
        delete_value(&format!(r"Software\Classes\.{ext}\OpenWithProgids"), prog);
    }
    delete_tree(assoc::APP_KEY);
    delete_tree(&format!(r"Software\Classes\Applications\{exe_name}"));
    delete_value(r"Software\RegisteredApplications", assoc::APP_NAME);
    delete_tree(&format!(r"Software\Microsoft\Windows\CurrentVersion\App Paths\{exe_name}"));
    notify_assoc_changed();
}
