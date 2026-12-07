/** Niveles de zoom de los botones y del teclado, como en Fotos. */
export const ZOOM_STEPS = [0.05, 0.08, 0.1, 0.125, 0.167, 0.25, 0.333, 0.5, 0.667, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32];
export const ZOOM_MIN = ZOOM_STEPS[0];
export const ZOOM_MAX = ZOOM_STEPS[ZOOM_STEPS.length - 1];

export const clampZoom = (s: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, s));

/** El siguiente nivel por encima (o por debajo) de la escala actual. */
export function stepZoom(scale: number, bigger: boolean): number {
  if (bigger) return ZOOM_STEPS.find((s) => s > scale * 1.001) ?? ZOOM_MAX;
  return [...ZOOM_STEPS].reverse().find((s) => s < scale * 0.999) ?? ZOOM_MIN;
}

/** Escala que cabe entera en el hueco; sin ampliar las pequeñas salvo que se pida. */
export function fitScale(natural: { w: number; h: number }, box: { w: number; h: number }, enlarge: boolean): number {
  if (!natural.w || !natural.h || !box.w || !box.h) return 1;
  const s = Math.min(box.w / natural.w, box.h / natural.h);
  return enlarge ? s : Math.min(1, s);
}

/** Tamaño que ocupa en pantalla, girado o no. */
export function rotatedSize(natural: { w: number; h: number }, quarterTurns: number) {
  return quarterTurns % 2 === 0 ? natural : { w: natural.h, h: natural.w };
}

/** Limita el desplazamiento para que la foto no se pierda fuera del hueco. */
export function clampOffset(offset: { x: number; y: number }, shown: { w: number; h: number }, box: { w: number; h: number }) {
  const maxX = Math.max(0, (shown.w - box.w) / 2);
  const maxY = Math.max(0, (shown.h - box.h) / 2);
  // «+ 0» convierte -0 en 0.
  return { x: Math.min(maxX, Math.max(-maxX, offset.x)) + 0, y: Math.min(maxY, Math.max(-maxY, offset.y)) + 0 };
}

/**
 * Zoom que deja quieto el punto bajo el cursor: `point` es la posición del
 * cursor respecto al centro del hueco.
 */
export function zoomAround(offset: { x: number; y: number }, from: number, to: number, point: { x: number; y: number }) {
  const k = to / from;
  return { x: point.x - (point.x - offset.x) * k, y: point.y - (point.y - offset.y) * k };
}

/** Índice siguiente, con vuelta al principio o parándose en los extremos. */
export function neighbor(index: number, count: number, delta: number, wrap: boolean): number {
  if (count === 0) return -1;
  const next = index + delta;
  if (wrap) return ((next % count) + count) % count;
  return Math.min(count - 1, Math.max(0, next));
}
