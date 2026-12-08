import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { AppError, DefaultStatus, Folder, Launch, PhotoInfo } from "./types";

/** false cuando la interfaz se abre en un navegador normal (p. ej. `npm run dev`). */
export const runtimeAvailable = isTauri();

const NO_RUNTIME: AppError = {
  kind: "noRuntime",
  message: "La interfaz se está ejecutando fuera de Tauri y no puede leer archivos. Ábrela con «npm run tauri dev».",
};

function toAppError(raw: unknown): AppError {
  if (raw && typeof raw === "object" && "message" in raw && "kind" in raw) return raw as AppError;
  return { kind: "io", message: String(raw) };
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!runtimeAvailable) throw NO_RUNTIME;
  try {
    return await invoke<T>(command, args);
  } catch (raw) {
    throw toAppError(raw);
  }
}

export function errorMessage(e: unknown): string {
  return toAppError(e).message;
}

/** URL con la que el WebView lee un archivo local (protocolo asset, con rangos para vídeo). */
export function fileUrl(path: string, version = 0): string {
  const url = convertFileSrc(path);
  return version ? `${url}?v=${version}` : url;
}

export const api = {
  platformInfo: () => call<{ os: string }>("platform_info"),
  launchRequest: () => call<Launch>("launch_request"),
  systemAccent: () => call<string | null>("system_accent"),
  listFolder: (path: string) => call<Folder>("list_folder", { path }),
  thumbnail: (path: string) => call<string | null>("thumbnail", { path }),
  preview: (path: string) => call<string>("preview", { path }),
  photoInfo: (path: string) => call<PhotoInfo>("photo_info", { path }),
  trashFile: (path: string) => call<void>("trash_file", { path }),
  rotateImage: (path: string, clockwise: boolean) => call<void>("rotate_image", { path, clockwise }),
  copyFile: (path: string) => call<void>("copy_file", { path }),
  setWallpaper: (path: string) => call<void>("set_wallpaper", { path }),
  reveal: (path: string) => call<void>("reveal", { path }),
  openWith: (path: string) => call<void>("open_with", { path }),
  defaultStatus: () => call<DefaultStatus>("default_status"),
  makeDefault: () => call<DefaultStatus>("make_default"),
  openDefaultSettings: () => call<void>("open_default_settings"),
  removeDefault: () => call<DefaultStatus>("remove_default"),
  openInNewWindow: (path: string) => call<void>("open_in_new_window", { path }),
  /** Guarda una copia con el tramo [start, end] (segundos) y devuelve su ruta. */
  trimVideo: (path: string, start: number, end: number) => call<string>("trim_video", { path, start, end }),
  cancelTrim: () => call<void>("cancel_trim"),
  /** Avance del recorte, de 0 a 1. */
  onTrimProgress: (handler: (progress: number) => void): Promise<UnlistenFn> =>
    runtimeAvailable ? listen<number>("trim-progress", (e) => handler(e.payload)) : Promise.resolve(() => {}),
};
