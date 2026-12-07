import { Dismiss16Regular } from "@fluentui/react-icons";
import { useEffect, useState } from "react";
import { api, runtimeAvailable } from "../lib/api";
import { formatDate, formatDuration, formatExifDate, formatSize } from "../lib/format";
import type { MediaFile, PhotoInfo } from "../lib/types";
import type { MediaMeta } from "./Stage";

interface Props {
  file: MediaFile;
  meta: MediaMeta | null;
  onClose: () => void;
  onReveal: () => void;
}

/** Información del archivo, como el panel «Información» de Fotos. */
export function InfoPanel({ file, meta, onClose, onReveal }: Props) {
  const [info, setInfo] = useState<PhotoInfo | null>(null);

  useEffect(() => {
    if (!runtimeAvailable) return;
    let alive = true;
    setInfo(null);
    // Al pasar fotos deprisa solo se lee la última en la que uno se para.
    const t = window.setTimeout(() => {
      api.photoInfo(file.path).then((i) => alive && setInfo(i)).catch(() => {});
    }, 120);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [file.path, file.modified]);

  const width = meta?.width ?? info?.width;
  const height = meta?.height ?? info?.height;
  const megapixels = width && height && file.kind === "image" ? (width * height) / 1e6 : null;
  const folder = file.path.slice(0, Math.max(file.path.lastIndexOf("/"), file.path.lastIndexOf("\\")));
  const exposure = [info?.aperture, info?.exposure, info?.iso ? `ISO ${info.iso}` : null, info?.focalLength].filter(Boolean).join("   ");

  return (
    <aside className="info" aria-label="Información">
      <div className="info-head">
        <h2 className="info-title">Información</h2>
        <button type="button" className="icon-button icon-button--small" aria-label="Cerrar información" title="Cerrar (Ctrl+I)" onClick={onClose}>
          <Dismiss16Regular />
        </button>
      </div>
      <p className="info-name" title={file.name}>
        {file.name}
      </p>
      <dl className="info-list">
        {info?.taken && <Row label="Fecha de captura" value={formatExifDate(info.taken)} />}
        <Row label="Modificado" value={formatDate(file.modified)} />
        {info?.created && <Row label="Creado" value={formatDate(info.created)} />}
        {width && height ? (
          <Row
            label="Dimensiones"
            value={
              <span className="num">
                {width} × {height}
                {megapixels ? <span className="info-sub"> · {megapixels.toLocaleString("es", { maximumFractionDigits: 1 })} MP</span> : null}
              </span>
            }
          />
        ) : null}
        {meta?.duration ? <Row label="Duración" value={<span className="num">{formatDuration(meta.duration)}</span>} /> : null}
        <Row label="Tamaño" value={<span className="num">{formatSize(file.size)}</span>} />
        {info?.camera && <Row label="Cámara" value={info.camera} />}
        {info?.lens && <Row label="Objetivo" value={info.lens} />}
        {exposure && <Row label="Exposición" value={<span className="num">{exposure}</span>} />}
        {info?.latitude != null && info?.longitude != null && (
          <Row label="Ubicación" value={<span className="num">{info.latitude.toFixed(5)}, {info.longitude.toFixed(5)}</span>} />
        )}
        <Row
          label="Carpeta"
          value={
            <button type="button" className="link" title="Mostrar en la carpeta" onClick={onReveal}>
              {folder}
            </button>
          }
        />
      </dl>
    </aside>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  if (value == null || value === "") return null;
  return (
    <div className="info-row">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
