import { api, fileUrl, runtimeAvailable } from "./api";

/**
 * Miniaturas de la tira: como mucho tres a la vez para no frenar la foto que
 * se está viendo, y en memoria mientras la carpeta siga abierta.
 */
const MAX_IN_FLIGHT = 3;
const cache = new Map<string, Promise<string | null>>();
const waiting: (() => void)[] = [];
let inFlight = 0;

function next() {
  while (inFlight < MAX_IN_FLIGHT && waiting.length) {
    inFlight += 1;
    waiting.shift()!();
  }
}

/** La clave incluye la fecha: si el archivo cambia (al girarlo) se pide otra. */
export function thumbnailUrl(path: string, modified: number | null): Promise<string | null> {
  if (!runtimeAvailable) return Promise.resolve(null);
  const key = `${path}|${modified ?? 0}`;
  let found = cache.get(key);
  if (!found) {
    found = new Promise<string | null>((resolve) => {
      waiting.push(() => {
        api
          .thumbnail(path)
          .then((file) => resolve(file ? fileUrl(file) : null))
          .catch(() => resolve(null))
          .finally(() => {
            inFlight -= 1;
            next();
          });
      });
      next();
    });
    cache.set(key, found);
  }
  return found;
}

export function forgetThumbnails() {
  cache.clear();
}
