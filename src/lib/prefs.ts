import type { SortOrder } from "./sorting";

/** Ajustes del visor (los de apariencia están en appearance.ts). */
export interface Preferences {
  /** Fondo detrás de la foto: el del tema o negro. */
  backdrop: "theme" | "black";
  /** La rueda del ratón sin Ctrl: zoom (como Fotos) o pasar de foto. */
  wheel: "zoom" | "navigate";
  /** Al pasar de la última: volver a la primera o parar. */
  wrap: boolean;
  showFilmstrip: boolean;
  /** Ampliar las fotos y vídeos más pequeños que la ventana hasta llenarla (por defecto, sí). */
  enlargeSmall: boolean;
  /** Orden cuando el visor se abre sin que nadie diga cuál (doble clic en otro programa). */
  sort: SortOrder;
  videoAutoplay: boolean;
  videoMuted: boolean;
  videoLoop: boolean;
  /** Segundos por foto en la presentación. */
  slideSeconds: number;
  slideShuffle: boolean;
  confirmDelete: boolean;
  showInfo: boolean;
}

export const DEFAULT_PREFS: Preferences = {
  backdrop: "theme",
  wheel: "zoom",
  wrap: true,
  showFilmstrip: true,
  enlargeSmall: true,
  sort: { key: "name", direction: "asc" },
  videoAutoplay: true,
  videoMuted: false,
  videoLoop: false,
  slideSeconds: 4,
  slideShuffle: false,
  confirmDelete: true,
  showInfo: false,
};

const KEY = "visor.preferencias";
/**
 * Versión de los ajustes guardados. La 2 pasó a ajustar a la ventana también
 * las fotos pequeñas: quien venía de la 1 tenía «ampliar» desactivado por defecto,
 * no por elección, así que se activa al migrar.
 */
const VERSION = 2;

export const SLIDE_MIN = 1;
export const SLIDE_MAX = 60;

export function loadPrefs(): Preferences {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_PREFS;
    const saved = JSON.parse(raw) as Partial<Preferences> & { version?: number };
    if ((saved.version ?? 1) < 2) saved.enlargeSmall = true;
    return sanitize({ ...DEFAULT_PREFS, ...saved });
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: Preferences) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...prefs, version: VERSION }));
  } catch {
    // Sin almacenamiento solo se pierden los ajustes entre sesiones.
  }
}

export function sanitize(p: Preferences): Preferences {
  const sortKeys = ["name", "modified", "size", "type"];
  return {
    backdrop: p.backdrop === "black" ? "black" : "theme",
    wheel: p.wheel === "navigate" ? "navigate" : "zoom",
    wrap: p.wrap !== false,
    showFilmstrip: p.showFilmstrip !== false,
    enlargeSmall: p.enlargeSmall !== false,
    sort: {
      key: sortKeys.includes(p.sort?.key) ? p.sort.key : "name",
      direction: p.sort?.direction === "desc" ? "desc" : "asc",
    },
    videoAutoplay: p.videoAutoplay !== false,
    videoMuted: p.videoMuted === true,
    videoLoop: p.videoLoop === true,
    slideSeconds: Math.min(SLIDE_MAX, Math.max(SLIDE_MIN, Math.round(Number(p.slideSeconds) || DEFAULT_PREFS.slideSeconds))),
    slideShuffle: p.slideShuffle === true,
    confirmDelete: p.confirmDelete !== false,
    showInfo: p.showInfo === true,
  };
}
