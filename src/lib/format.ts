const units = ["bytes", "KB", "MB", "GB", "TB"];

/** 1536 → «1,5 MB», con el mismo redondeo que el Explorador. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value < 10 ? 1 : 0;
  return `${value.toLocaleString("es", { maximumFractionDigits: digits })} ${units[unit]}`;
}

const dateFormat = new Intl.DateTimeFormat("es", { dateStyle: "long", timeStyle: "short" });

export function formatDate(ms: number | null | undefined): string | null {
  return ms ? dateFormat.format(new Date(ms)) : null;
}

/** «2024:06:01 18:07:39» (EXIF) → fecha legible; si no se entiende, tal cual. */
export function formatExifDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = /^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(raw);
  if (!m) return raw;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
  return Number.isNaN(d.getTime()) ? raw : dateFormat.format(d);
}

/** 0.256 → «26 %» (con espacio fino, como se escribe en español). */
export function formatPercent(scale: number): string {
  return `${Math.round(scale * 100)} %`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return "";
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(r).padStart(2, "0")}`;
}

/** 4.56 → «0:04.5»: con décimas, para los puntos de corte de un vídeo. */
export function formatTenths(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00.0";
  const tenths = Math.floor(seconds * 10);
  const whole = Math.floor(tenths / 10);
  return `${formatDuration(whole)}.${tenths % 10}`;
}
