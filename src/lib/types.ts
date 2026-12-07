export type Kind = "image" | "video";
export type Display = "direct" | "convert";

export interface MediaFile {
  path: string;
  name: string;
  kind: Kind;
  display: Display;
  size: number;
  /** Milisegundos desde 1970. */
  modified: number | null;
}

export interface Folder {
  dir: string;
  files: MediaFile[];
}

export interface Launch {
  path: string | null;
  /** «clave:dirección» que pasa el explorador, p. ej. «modified:desc». */
  sort: string | null;
}

export interface PhotoInfo {
  size: number;
  modified: number | null;
  created: number | null;
  taken: string | null;
  camera: string | null;
  lens: string | null;
  exposure: string | null;
  aperture: string | null;
  iso: string | null;
  focalLength: string | null;
  width: number | null;
  height: number | null;
  latitude: number | null;
  longitude: number | null;
}

export interface DefaultStatus {
  registered: boolean;
  images: boolean;
  videos: boolean;
  /** Windows: la última pulsación se hace en Configuración. */
  needsSettings: boolean;
}

export interface AppError {
  kind: string;
  message: string;
}
