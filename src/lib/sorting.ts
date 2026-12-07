import type { MediaFile } from "./types";

export type SortKey = "name" | "modified" | "size" | "type";
export type SortDirection = "asc" | "desc";

export interface SortOrder {
  key: SortKey;
  direction: SortDirection;
}

// Orden «natural» como el explorador: «foto2» va antes que «foto10».
const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });

const extension = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
};

function compareBy(key: SortKey, a: MediaFile, b: MediaFile): number {
  switch (key) {
    case "name":
      return collator.compare(a.name, b.name);
    case "modified":
      return (a.modified ?? 0) - (b.modified ?? 0);
    case "size":
      return a.size - b.size;
    case "type":
      return collator.compare(extension(a.name), extension(b.name));
  }
}

/** Según la clave elegida y, a igualdad, por nombre (igual que la vista del explorador). */
export function sortFiles(files: MediaFile[], order: SortOrder): MediaFile[] {
  const sign = order.direction === "asc" ? 1 : -1;
  return [...files].sort((a, b) => {
    const primary = compareBy(order.key, a, b) * sign;
    return primary !== 0 ? primary : collator.compare(a.name, b.name);
  });
}

const KEYS: SortKey[] = ["name", "modified", "size", "type"];

/** «modified:desc» (lo que pasa el explorador) → orden; null si no se entiende. */
export function parseSort(raw: string | null | undefined): SortOrder | null {
  if (!raw) return null;
  const [key, direction] = raw.split(":");
  if (!KEYS.includes(key as SortKey)) return null;
  return { key: key as SortKey, direction: direction === "desc" ? "desc" : "asc" };
}
