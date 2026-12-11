import { ChevronLeft20Regular, ChevronRight20Regular, ImageOff24Regular } from "@fluentui/react-icons";
import { VideoPlayer, type VideoHandle } from "./VideoPlayer";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { api, errorMessage, fileUrl } from "../lib/api";
import type { Preferences } from "../lib/prefs";
import type { MediaFile } from "../lib/types";
import { clampOffset, clampZoom, fitScale, rotatedSize, stepZoom, zoomAround } from "../lib/zoom";

export interface StageHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  actualSize: () => void;
  setScale: (scale: number) => void;
  /** Gira la vista al instante; quien llama guarda el archivo girado. */
  turn: (clockwise: boolean) => void;
  togglePlay: () => void;
}

export interface MediaMeta {
  width: number;
  height: number;
  duration?: number;
}

interface Props {
  file: MediaFile | null;
  /** Cambia cuando el archivo se reescribe (al girarlo): fuerza a releerlo. */
  version: number;
  prefs: Preferences;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onScale: (scale: number, fitted: boolean) => void;
  onMeta: (meta: MediaMeta | null) => void;
  onVideoEnded: () => void;
  onOpenWith: () => void;
  onReveal: () => void;
  /** Clic en la foto o en el fondo (no en el vídeo): muestra u oculta la tira. */
  /** HUD oculto: no se ve ninguna parte, pero las franjas de los lados siguen
   *  cambiando de archivo y el centro del vídeo sigue pausando. */
  hudHidden: boolean;
  /** Un clic en la foto, en el fondo o fuera del centro del vídeo. */
  onToggleHud: () => void;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  /** Se guardó una copia recortada de un vídeo. */
  onTrimmed: (path: string) => void;
  /** El botón de repetir del reproductor cambia la preferencia (y se recuerda). */
  onLoopChange: (loop: boolean) => void;
  empty: ReactNode;
}

interface Shown {
  path: string;
  src: string;
  w: number;
  h: number;
}

type Load = { state: "idle" } | { state: "loading" } | { state: "error"; message: string };

const WHEEL_NAV_THRESHOLD = 60;
/** Lo que tiene su propio clic: el vídeo (pausa), sus controles, botones y avisos. */
const INTERACTIVE = "button, input, a, .player-video, .player-controls, .stage-message";

/** La foto o el vídeo, con zoom, arrastre y los botones de anterior y siguiente. */
export const Stage = forwardRef<StageHandle, Props>(function Stage(props, ref) {
  const { file, version, prefs, canPrev, canNext, onPrev, onNext, onScale, onMeta, onVideoEnded, onOpenWith, onReveal, hudHidden, onToggleHud, fullscreen, onToggleFullscreen, onTrimmed, onLoopChange, empty } = props;
  const box = useRef<HTMLDivElement>(null);
  const player = useRef<VideoHandle>(null);
  /** Dónde empezó el clic: si el puntero se movió (arrastre), no cuenta como clic. */
  const press = useRef<{ x: number; y: number } | null>(null);
  const clickTimer = useRef(0);
  const [boxSize, setBoxSize] = useState({ w: 0, h: 0 });
  const [shown, setShown] = useState<Shown | null>(null);
  const [load, setLoad] = useState<Load>({ state: "idle" });
  const [slow, setSlow] = useState(false);
  const [fitted, setFitted] = useState(true);
  const [scale, setScaleState] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [turns, setTurns] = useState(0);
  const [dragging, setDragging] = useState(false);
  /** La barra del vídeo está a la vista: las flechas aparecen y se van con ella. */
  const [chrome, setChrome] = useState(true);
  const wheelNav = useRef(0);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number; id: number } | null>(null);

  const isVideo = file?.kind === "video";
  const natural = shown ? rotatedSize({ w: shown.w, h: shown.h }, turns) : { w: 0, h: 0 };
  const fitValue = fitScale(natural, boxSize, prefs.enlargeSmall);
  const effective = fitted ? fitValue : scale;
  const shownSize = { w: natural.w * effective, h: natural.h * effective };
  const pannable = !isVideo && (shownSize.w > boxSize.w + 1 || shownSize.h > boxSize.h + 1);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const r = entry.contentRect;
      setBoxSize({ w: r.width, h: r.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => onScale(effective, fitted), [effective, fitted, onScale]);

  // Cargar la foto nueva sin vaciar la pantalla: la anterior sigue hasta que
  // la nueva está decodificada (pasar de una a otra no parpadea).
  useEffect(() => {
    if (!file || file.kind !== "image") {
      setShown(null);
      setLoad({ state: "idle" });
      if (!file) onMeta(null);
      return;
    }
    let cancelled = false;
    setLoad({ state: "loading" });
    setSlow(false);
    const slowTimer = window.setTimeout(() => !cancelled && setSlow(true), 250);
    (async () => {
      try {
        const src = file.display === "direct" ? fileUrl(file.path, version) : fileUrl(await api.preview(file.path), version);
        const img = new Image();
        img.decoding = "async";
        img.src = src;
        await img.decode();
        if (cancelled) return;
        setShown({ path: file.path, src, w: img.naturalWidth, h: img.naturalHeight });
        setTurns(0);
        setFitted(true);
        setOffset({ x: 0, y: 0 });
        setLoad({ state: "idle" });
        onMeta({ width: img.naturalWidth, height: img.naturalHeight });
      } catch (e) {
        if (cancelled) return;
        setShown(null);
        onMeta(null);
        const message =
          typeof e === "object" && e && "kind" in e
            ? errorMessage(e)
            : "No se puede mostrar esta foto: el archivo está dañado o su formato no se admite.";
        setLoad({ state: "error", message });
      } finally {
        window.clearTimeout(slowTimer);
      }
    })();
    return () => {
      cancelled = true;
      window.clearTimeout(slowTimer);
    };
    // onMeta es estable (useCallback en App).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file?.path, file?.kind, file?.display, version]);


  // Vídeo: arranca en el modo de ajuste y avisa de su tamaño y duración.
  useEffect(() => {
    if (isVideo) {
      setFitted(true);
      setTurns(0);
      setOffset({ x: 0, y: 0 });
    }
  }, [isVideo, file?.path]);

  const applyScale = useCallback(
    (next: number, around?: { x: number; y: number }) => {
      if (!shown) return;
      const target = clampZoom(next);
      const point = around ?? { x: 0, y: 0 };
      const moved = zoomAround(offset, effective, target, point);
      const size = { w: natural.w * target, h: natural.h * target };
      setOffset(clampOffset(moved, size, boxSize));
      setScaleState(target);
      setFitted(false);
    },
    [shown, offset, effective, natural.w, natural.h, boxSize],
  );

  const fit = useCallback(() => {
    setFitted(true);
    setOffset({ x: 0, y: 0 });
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => applyScale(stepZoom(effective, true)),
      zoomOut: () => {
        const next = stepZoom(effective, false);
        // Por debajo del ajuste no tiene sentido alejarse más que a «ajustar».
        if (next <= fitValue && effective > fitValue) fit();
        else applyScale(next);
      },
      fit,
      actualSize: () => applyScale(1),
      setScale: (s) => applyScale(s),
      turn: (clockwise) => {
        setTurns((t) => (t + (clockwise ? 1 : 3)) % 4);
        setFitted(true);
        setOffset({ x: 0, y: 0 });
      },
      togglePlay: () => player.current?.togglePlay(),
    }),
    [applyScale, effective, fitValue, fit],
  );

  const relativePoint = (clientX: number, clientY: number) => {
    const r = box.current!.getBoundingClientRect();
    return { x: clientX - r.left - r.width / 2, y: clientY - r.top - r.height / 2 };
  };

  const onWheel = (e: React.WheelEvent) => {
    if (isVideo || !shown) {
      if (!e.ctrlKey && prefs.wheel === "navigate") navigateByWheel(e.deltaY);
      return;
    }
    if (e.ctrlKey || prefs.wheel === "zoom") {
      const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016));
      const next = effective * factor;
      if (next <= fitValue && e.deltaY > 0) {
        fit();
        return;
      }
      applyScale(next, relativePoint(e.clientX, e.clientY));
    } else {
      navigateByWheel(e.deltaY);
    }
  };

  const navigateByWheel = (delta: number) => {
    wheelNav.current += delta;
    if (Math.abs(wheelNav.current) < WHEEL_NAV_THRESHOLD) return;
    if (wheelNav.current > 0) onNext();
    else onPrev();
    wheelNav.current = 0;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    press.current = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    if (e.button !== 0 || !pannable || (e.target as HTMLElement).closest(INTERACTIVE)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y, id: e.pointerId };
    setDragging(true);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    setOffset(clampOffset({ x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y }, shownSize, boxSize));
  };

  const endDrag = (e: React.PointerEvent) => {
    if (drag.current?.id === e.pointerId) {
      drag.current = null;
      setDragging(false);
    }
  };

  // Un clic en la foto o en el fondo muestra u oculta la tira. Se espera un
  // instante por si es un doble clic (que hace zoom) y no cuenta si se arrastró.
  const onClick = (e: React.MouseEvent) => {
    const start = press.current;
    press.current = null;
    if (!file || (e.target as HTMLElement).closest(INTERACTIVE)) return;
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4) return;
    window.clearTimeout(clickTimer.current);
    // El segundo clic de un doble clic lo atiende onDoubleClick (zoom).
    if (e.detail > 1) return;
    clickTimer.current = window.setTimeout(onToggleHud, 230);
  };

  useEffect(() => () => window.clearTimeout(clickTimer.current), []);

  const onDoubleClick = (e: React.MouseEvent) => {
    window.clearTimeout(clickTimer.current);
    if (isVideo || !shown || (e.target as HTMLElement).closest("button")) return;
    if (fitted || Math.abs(effective - fitValue) < 0.001) {
      // Al tamaño real, o al doble si la foto ya cabía a su tamaño.
      applyScale(fitValue >= 1 ? fitValue * 2 : 1, relativePoint(e.clientX, e.clientY));
    } else fit();
  };

  // Al cambiar el tamaño de la ventana el desplazamiento sigue dentro de los límites.
  useEffect(() => {
    if (!fitted) setOffset((o) => clampOffset(o, shownSize, boxSize));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxSize.w, boxSize.h]);

  const showingOther = shown && file && shown.path !== file.path;

  return (
    <div
      ref={box}
      className={`stage${pannable ? " is-pannable" : ""}${dragging ? " is-dragging" : ""}${isVideo ? " has-video" : ""}${isVideo && !chrome ? " chrome-hidden" : ""}${hudHidden ? " hud-hidden" : ""}`}
      onWheel={onWheel}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      {!file && empty}

      {file?.kind === "image" && shown && (
        <img
          className={`stage-image${showingOther ? " is-stale" : ""}`}
          src={shown.src}
          alt={file.name}
          draggable={false}
          style={{
            width: shown.w,
            height: shown.h,
            transform: `translate(-50%, -50%) translate(${offset.x}px, ${offset.y}px) rotate(${turns * 90}deg) scale(${effective})`,
          }}
        />
      )}

      {file?.kind === "video" && load.state !== "error" && (
        <VideoPlayer
          key={`${file.path}|${version}`}
          ref={player}
          box={boxSize}
          src={fileUrl(file.path, version)}
          path={file.path}
          enlarge={prefs.enlargeSmall}
          fullscreen={fullscreen}
          onToggleFullscreen={onToggleFullscreen}
          onTrimmed={onTrimmed}
          onChromeChange={setChrome}
          hudHidden={hudHidden}
          onToggleHud={onToggleHud}
          autoPlay={prefs.videoAutoplay}
          muted={prefs.videoMuted}
          loop={prefs.videoLoop}
          onLoopChange={onLoopChange}
          skipBack={prefs.skipBack}
          skipForward={prefs.skipForward}
          onMeta={(m) => onMeta(m)}
          onEnded={onVideoEnded}
          onError={() => setLoad({ state: "error", message: "Este vídeo no se puede reproducir aquí: su formato o códec no lo admite el visor." })}
        />
      )}

      {load.state === "loading" && slow && <div className="stage-progress" role="progressbar" aria-label="Cargando" />}

      {file && load.state === "error" && (
        <div className="stage-message" role="alert">
          <ImageOff24Regular className="stage-message-icon" aria-hidden />
          <p className="stage-message-title">{file.name}</p>
          <p className="stage-message-text">{load.message}</p>
          <div className="stage-message-actions">
            <button type="button" className="button" onClick={onOpenWith}>
              Abrir con otra aplicación…
            </button>
            <button type="button" className="button" onClick={onReveal}>
              Mostrar en la carpeta
            </button>
          </div>
        </div>
      )}

      {file && (
        <>
          <button
            type="button"
            className="stage-nav stage-nav--prev"
            aria-label="Anterior"
            title="Anterior (←)"
            disabled={!canPrev}
            onClick={onPrev}
            tabIndex={-1}
          >
            <span className="stage-nav-pill">
              <ChevronLeft20Regular />
            </span>
          </button>
          <button
            type="button"
            className="stage-nav stage-nav--next"
            aria-label="Siguiente"
            title="Siguiente (→)"
            disabled={!canNext}
            onClick={onNext}
            tabIndex={-1}
          >
            <span className="stage-nav-pill">
              <ChevronRight20Regular />
            </span>
          </button>
        </>
      )}
    </div>
  );
});
