//! Recortar un vídeo: guarda una copia con el tramo elegido junto al original.
//!
//! - Windows: `Windows.Media.Editing` (el mismo motor que la app Fotos), sin
//!   nada que instalar. Vuelve a codificar en MP4 (H.264 + AAC) con el tamaño,
//!   la cadencia y la calidad del original, así que el corte es exacto.
//! - Linux: `ffmpeg`, si está instalado (casi siempre lo está); si no, se
//!   explica cómo instalarlo. También vuelve a codificar, por la misma razón.
//!
//! El progreso se avisa con un número de 0 a 1 y se puede cancelar en cualquier
//! momento; una copia a medias se borra.

use std::{
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};

use crate::error::AppError;

/// Recorte en curso (uno a la vez): la interfaz puede pedir que se cancele.
#[derive(Default)]
pub struct TrimState {
    pub cancel: Arc<AtomicBool>,
    pub busy: AtomicBool,
}

/// Nombre de la copia: «vídeo (recortado).mp4», o «vídeo (recortado 2).mp4»… si ya existe.
pub fn output_path(input: &Path) -> PathBuf {
    let dir = input.parent().map(Path::to_path_buf).unwrap_or_default();
    let stem = input.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "vídeo".into());
    let mut n = 1;
    loop {
        let name = if n == 1 { format!("{stem} (recortado).mp4") } else { format!("{stem} (recortado {n}).mp4") };
        let candidate = dir.join(name);
        if !candidate.exists() {
            return candidate;
        }
        n += 1;
    }
}

fn check_range(start: f64, end: f64) -> Result<(), AppError> {
    if !(start.is_finite() && end.is_finite()) || start < 0.0 || end - start < 0.3 {
        return Err(AppError::Io("El tramo elegido es demasiado corto: deja al menos medio segundo.".into()));
    }
    Ok(())
}

fn cancelled() -> AppError {
    AppError::Io("Recorte cancelado.".into())
}

/// Recorta `input` entre `start` y `end` (segundos) y devuelve la ruta de la copia.
pub fn trim(
    input: &Path,
    start: f64,
    end: f64,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(f64),
) -> Result<PathBuf, AppError> {
    check_range(start, end)?;
    std::fs::metadata(input).map_err(|e| AppError::from_io(e, input))?;
    let output = output_path(input);
    let result = platform::trim(input, &output, start, end, cancel, progress);
    if result.is_err() {
        let _ = std::fs::remove_file(&output);
    }
    result.map(|_| output)
}

// --- Windows ------------------------------------------------------------------------------

#[cfg(windows)]
mod platform {
    use std::{
        path::Path,
        sync::{
            Arc,
            atomic::{AtomicBool, AtomicU64, Ordering},
        },
        time::Duration,
    };

    use windows::{
        Foundation::TimeSpan,
        Media::{
            Editing::{MediaClip, MediaComposition, MediaTrimmingPreference},
            MediaProperties::{MediaEncodingProfile, VideoEncodingQuality},
            Transcoding::TranscodeFailureReason,
        },
        Storage::{CreationCollisionOption, StorageFile, StorageFolder},
        Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx, CoUninitialize},
        core::HSTRING,
    };
    use windows_future::{AsyncOperationProgressHandler, AsyncStatus};

    use super::cancelled;
    use crate::error::AppError;

    /// Las API de WinRT esperan un apartamento multihilo en este hilo.
    struct Mta(bool);
    impl Mta {
        fn init() -> Self {
            Mta(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok())
        }
    }
    impl Drop for Mta {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    fn failed(e: windows::core::Error) -> AppError {
        AppError::Io(format!("Windows no pudo recortar el vídeo: {}", e.message()))
    }

    /// TimeSpan cuenta en unidades de 100 ns.
    fn span(seconds: f64) -> TimeSpan {
        TimeSpan { Duration: (seconds * 10_000_000.0).round() as i64 }
    }

    pub fn trim(
        input: &Path,
        output: &Path,
        start: f64,
        end: f64,
        cancel: &AtomicBool,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), AppError> {
        let _mta = Mta::init();
        let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(input.as_os_str()))
            .and_then(|op| op.join())
            .map_err(failed)?;
        let clip = MediaClip::CreateFromFileAsync(&file).and_then(|op| op.join()).map_err(|e| {
            AppError::Io(format!(
                "Este vídeo no se puede recortar: Windows no tiene el códec para abrirlo ({}).",
                e.message()
            ))
        })?;
        let total = clip.OriginalDuration().map_err(failed)?.Duration as f64 / 10_000_000.0;
        let end = end.min(total);
        clip.SetTrimTimeFromStart(span(start)).map_err(failed)?;
        clip.SetTrimTimeFromEnd(span((total - end).max(0.0))).map_err(failed)?;

        let composition = MediaComposition::new().map_err(failed)?;
        composition.Clips().and_then(|c| c.Append(&clip)).map_err(failed)?;

        // Perfil MP4 con el tamaño, la cadencia y la calidad del original.
        let profile = MediaEncodingProfile::CreateMp4(VideoEncodingQuality::HD1080p).map_err(failed)?;
        if let (Ok(src), Ok(dst)) = (clip.GetVideoEncodingProperties(), profile.Video()) {
            let (w, h) = (src.Width().unwrap_or(0), src.Height().unwrap_or(0));
            if w > 0 && h > 0 {
                let _ = dst.SetWidth(w);
                let _ = dst.SetHeight(h);
            }
            let bitrate = src.Bitrate().unwrap_or(0);
            if bitrate > 0 {
                let _ = dst.SetBitrate(bitrate.clamp(2_000_000, 80_000_000));
            }
            if let (Ok(sf), Ok(df)) = (src.FrameRate(), dst.FrameRate()) {
                let (n, d) = (sf.Numerator().unwrap_or(0), sf.Denominator().unwrap_or(0));
                if n > 0 && d > 0 {
                    let _ = df.SetNumerator(n);
                    let _ = df.SetDenominator(d);
                }
            }
        }

        let dir = output.parent().ok_or_else(|| AppError::Io("El vídeo no está en ninguna carpeta.".into()))?;
        let name = output.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let folder = StorageFolder::GetFolderFromPathAsync(&HSTRING::from(dir.as_os_str()))
            .and_then(|op| op.join())
            .map_err(failed)?;
        let target = folder
            .CreateFileAsync(&HSTRING::from(name), CreationCollisionOption::FailIfExists)
            .and_then(|op| op.join())
            .map_err(failed)?;

        let op = composition
            .RenderToFileWithProfileAsync(&target, MediaTrimmingPreference::Precise, &profile)
            .map_err(failed)?;
        // El avance llega en otro hilo (0 a 100): se guarda aquí y se lee al sondear.
        let pct = Arc::new(AtomicU64::new(0f64.to_bits()));
        let pct_cb = Arc::clone(&pct);
        op.SetProgress(&AsyncOperationProgressHandler::new(move |_, value: windows::core::Ref<f64>| {
            pct_cb.store((*value).to_bits(), Ordering::Relaxed);
            Ok(())
        }))
        .map_err(failed)?;

        loop {
            let status = op.Status().map_err(failed)?;
            if status != AsyncStatus::Started {
                break;
            }
            if cancel.load(Ordering::Relaxed) {
                let _ = op.Cancel();
                // Espera a que suelte el archivo para poder borrarlo.
                for _ in 0..50 {
                    if op.Status().map(|s| s != AsyncStatus::Started).unwrap_or(true) {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(100));
                }
                return Err(cancelled());
            }
            progress((f64::from_bits(pct.load(Ordering::Relaxed)) / 100.0).clamp(0.0, 1.0));
            std::thread::sleep(Duration::from_millis(150));
        }

        match op.Status().map_err(failed)? {
            AsyncStatus::Completed => match op.GetResults().map_err(failed)? {
                r if r == TranscodeFailureReason::None => {
                    progress(1.0);
                    Ok(())
                }
                r if r == TranscodeFailureReason::CodecNotFound => {
                    Err(AppError::Io("Windows no tiene el códec para guardar este vídeo.".into()))
                }
                _ => Err(AppError::Io("Windows no pudo guardar el vídeo recortado.".into())),
            },
            AsyncStatus::Canceled => Err(cancelled()),
            _ => Err(AppError::Io(format!(
                "Windows no pudo recortar el vídeo: {}",
                op.ErrorCode().map(|c| windows::core::Error::from(c).message()).unwrap_or_default()
            ))),
        }
    }
}

// --- Linux (y otros) ------------------------------------------------------------------------

#[cfg(not(windows))]
mod platform {
    use std::{
        io::{BufRead, BufReader},
        path::Path,
        process::{Command, Stdio},
        sync::atomic::{AtomicBool, Ordering},
    };

    use super::cancelled;
    use crate::error::AppError;

    pub fn trim(
        input: &Path,
        output: &Path,
        start: f64,
        end: f64,
        cancel: &AtomicBool,
        progress: &mut dyn FnMut(f64),
    ) -> Result<(), AppError> {
        let ffmpeg = crate::xdg::find_program("ffmpeg").ok_or_else(|| {
            AppError::Io("Para recortar vídeos hace falta ffmpeg. Instálalo (por ejemplo: sudo apt install ffmpeg) y vuelve a intentarlo.".into())
        })?;
        let length = end - start;
        let mut child = Command::new(ffmpeg)
            .args(["-hide_banner", "-nostdin", "-nostats", "-loglevel", "error", "-y"])
            .args(["-ss", &format!("{start:.3}"), "-i"])
            .arg(input)
            .args(["-t", &format!("{length:.3}")])
            .args(["-map", "0:v:0", "-map", "0:a:0?"])
            .args(["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p"])
            .args(["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-progress", "pipe:1"])
            .arg(output)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| AppError::Io(format!("No se pudo ejecutar ffmpeg: {e}")))?;

        let stdout = child.stdout.take().expect("stdout con pipe");
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if cancel.load(Ordering::Relaxed) {
                let _ = child.kill();
                let _ = child.wait();
                return Err(cancelled());
            }
            if let Some(p) = super::parse_ffmpeg_progress(&line, length) {
                progress(p);
            }
        }
        let out = child.wait_with_output().map_err(|e| AppError::Io(format!("ffmpeg falló: {e}")))?;
        if cancel.load(Ordering::Relaxed) {
            return Err(cancelled());
        }
        if !out.status.success() {
            let msg = String::from_utf8_lossy(&out.stderr);
            let msg = msg.lines().last().unwrap_or("error desconocido").trim().to_string();
            return Err(AppError::Io(format!("ffmpeg no pudo recortar el vídeo: {msg}")));
        }
        progress(1.0);
        Ok(())
    }
}

/// Línea de `ffmpeg -progress`: «out_time_us=1234567» → avance de 0 a 1.
#[cfg_attr(windows, allow(dead_code))]
pub fn parse_ffmpeg_progress(line: &str, length: f64) -> Option<f64> {
    let us = line.strip_prefix("out_time_us=").or_else(|| line.strip_prefix("out_time_ms="))?;
    let us: f64 = us.trim().parse().ok()?;
    (length > 0.0).then(|| (us / 1_000_000.0 / length).clamp(0.0, 1.0))
}

/// Marca el recorte como en curso; `None` si ya hay otro.
pub fn begin(state: &TrimState) -> Option<Arc<AtomicBool>> {
    if state.busy.swap(true, Ordering::SeqCst) {
        return None;
    }
    state.cancel.store(false, Ordering::SeqCst);
    Some(Arc::clone(&state.cancel))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::TempDir;

    #[test]
    fn copies_never_overwrite() {
        let tmp = TempDir::new("recorte");
        let input = tmp.0.join("clip.mov");
        std::fs::write(&input, b"x").unwrap();
        let first = output_path(&input);
        assert_eq!(first.file_name().unwrap(), "clip (recortado).mp4");
        std::fs::write(&first, b"x").unwrap();
        assert_eq!(output_path(&input).file_name().unwrap(), "clip (recortado 2).mp4");
    }

    #[test]
    fn too_short_ranges_are_refused() {
        assert!(check_range(1.0, 1.1).is_err());
        assert!(check_range(-1.0, 3.0).is_err());
        assert!(check_range(1.0, 3.0).is_ok());
    }

    #[test]
    fn reads_ffmpeg_progress() {
        assert_eq!(parse_ffmpeg_progress("out_time_us=2500000", 5.0), Some(0.5));
        assert_eq!(parse_ffmpeg_progress("out_time_us=9000000", 5.0), Some(1.0));
        assert_eq!(parse_ffmpeg_progress("frame=10", 5.0), None);
    }

    #[test]
    fn only_one_trim_at_a_time() {
        let state = TrimState::default();
        assert!(begin(&state).is_some());
        assert!(begin(&state).is_none());
        state.busy.store(false, Ordering::SeqCst);
        assert!(begin(&state).is_some());
    }

    /// Prueba real con un vídeo: TRIM_VIDEO=ruta cargo test trims_a_real_video -- --ignored --nocapture
    #[test]
    #[ignore]
    fn trims_a_real_video() {
        let input = PathBuf::from(std::env::var("TRIM_VIDEO").expect("TRIM_VIDEO"));
        let cancel = AtomicBool::new(false);
        let mut last = 0.0;
        let out = trim(&input, 1.0, 3.5, &cancel, &mut |p| last = p).expect("recorte");
        eprintln!("copia: {} ({} bytes), avance final {last}", out.display(), std::fs::metadata(&out).unwrap().len());
        assert!(std::fs::metadata(&out).unwrap().len() > 1000);
        let _ = std::fs::remove_file(out);
    }
}
