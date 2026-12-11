import {
  ArrowRepeatAll20Regular,
  Cut20Regular,
  FullScreenMaximize20Regular,
  FullScreenMinimize20Regular,
  Pause24Filled,
  Play24Filled,
  ArrowClockwise20Regular,
  ArrowCounterclockwise20Regular,
  SkipBack1020Regular,
  SkipBack1520Regular,
  SkipForward1020Regular,
  SkipForward1520Regular,
  SkipForward3020Regular,
  Speaker220Regular,
  SpeakerMute20Regular,
} from "@fluentui/react-icons";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { api, errorMessage } from "../lib/api";
import { formatDuration, formatTenths } from "../lib/format";
import { fitScale } from "../lib/zoom";
import { useMenu } from "./Menu";
import { useNotify } from "./Toasts";

export interface VideoHandle {
  togglePlay: () => void;
}

interface Props {
  /** Hueco disponible: el vídeo se ajusta a él. */
  box: { w: number; h: number };
  src: string;
  /** Ruta del archivo, para guardar el recorte junto a él. */
  path: string;
  autoPlay: boolean;
  muted: boolean;
  /** Repetir: lo guardan las preferencias, así que sigue igual en el próximo vídeo. */
  loop: boolean;
  onLoopChange: (loop: boolean) => void;
  /** Segundos de los botones de retroceder y avanzar (Opciones). */
  skipBack: number;
  skipForward: number;
  /** Agrandar los vídeos más pequeños que el hueco. */
  enlarge: boolean;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  onMeta: (meta: { width: number; height: number; duration: number }) => void;
  onEnded: () => void;
  onError: () => void;
  /** Se guardó una copia recortada: la interfaz la abre. */
  onTrimmed: (path: string) => void;
  /** La barra se muestra u oculta: las flechas de anterior y siguiente la siguen. */
  onChromeChange?: (visible: boolean) => void;
  /** HUD oculto (lo guarda la ventana, así que sigue así al cambiar de archivo). */
  hudHidden: boolean;
  /** Clic fuera del centro: muestra u oculta todo el HUD. */
  onToggleHud: () => void;
}

const HIDE_AFTER_MS = 2200;
/** El puntero se oculta solo por tiempo: quieto este rato mientras se reproduce. */
const CURSOR_IDLE_MS = 2500;
const SPEEDS = [1, 1.5, 2, 3];
/** Lo mínimo que puede durar el tramo recortado. */
const MIN_CLIP = 0.5;

const speedLabel = (s: number) => `${s.toLocaleString("es", { maximumFractionDigits: 2 })}x`;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Vídeo con controles como los del Reproductor multimedia de Windows 11: la
 * barra de tiempo arriba con los minutos a los lados, y debajo el volumen, los
 * saltos de 10 y 30 s alrededor del botón de reproducir, la velocidad, recortar
 * y pantalla completa. Un clic en el vídeo lo pausa o lo reanuda.
 */
export const VideoPlayer = forwardRef<VideoHandle, Props>(function VideoPlayer(props, ref) {
  const { box, src, path, autoPlay, muted: startMuted, loop, enlarge, fullscreen, onToggleFullscreen, onLoopChange, skipBack, skipForward, onMeta, onEnded, onError, onTrimmed, onChromeChange, hudHidden, onToggleHud } =
    props;
  const menu = useMenu();
  const notify = useNotify();
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  const [muted, setMuted] = useState(startMuted);
  const [volume, setVolume] = useState(1);
  const [speed, setSpeed] = useState(1);
  const looping = loop;
  const [awake, setAwake] = useState(true);
  const [flash, setFlash] = useState<{ id: number; playing: boolean } | null>(null);
  /** Modo recortar: el tramo elegido, en segundos. */
  const [trim, setTrim] = useState<{ start: number; end: number } | null>(null);
  /** Guardando la copia: avance de 0 a 1. */
  const [saving, setSaving] = useState<number | null>(null);
  const hideTimer = useRef(0);
  const [cursorIdle, setCursorIdle] = useState(false);
  const cursorTimer = useRef(0);

  const v = () => video.current;

  const seek = (t: number) => {
    const el = v();
    if (!el || !duration) return;
    el.currentTime = clamp(t, 0, duration);
    setTime(el.currentTime);
  };

  const toggle = () => {
    const el = v();
    if (!el) return;
    if (el.paused || el.ended) {
      // Recortando, se reproduce solo el tramo elegido.
      if (trim && (el.currentTime < trim.start || el.currentTime >= trim.end - 0.05)) el.currentTime = trim.start;
      void el.play();
    } else el.pause();
    setFlash({ id: Date.now(), playing: !el.paused });
  };

  useImperativeHandle(ref, () => ({ togglePlay: toggle }));

  // Los controles se apartan mientras se ve; en pausa o recortando se quedan.
  const wake = () => {
    setAwake(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setAwake(false), HIDE_AFTER_MS);
    setCursorIdle(false);
    window.clearTimeout(cursorTimer.current);
    cursorTimer.current = window.setTimeout(() => setCursorIdle(true), CURSOR_IDLE_MS);
  };
  useEffect(
    () => () => {
      window.clearTimeout(hideTimer.current);
      window.clearTimeout(cursorTimer.current);
    },
    [],
  );

  useEffect(() => {
    const el = v();
    if (el) el.muted = muted;
  }, [muted]);
  useEffect(() => {
    const el = v();
    if (el) el.volume = volume;
  }, [volume]);
  useEffect(() => {
    const el = v();
    if (el) el.playbackRate = speed;
  }, [speed]);

  // Recortando: Esc sale, las flechas mueven el cursor (no cambian de vídeo),
  // I y O fijan el inicio y el final donde está el cursor.
  useEffect(() => {
    if (!trim) return;
    const onKey = (e: KeyboardEvent) => {
      const el = v();
      if (!el) return;
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.key === "Escape") {
        stop();
        if (saving !== null) void api.cancelTrim();
        else setTrim(null);
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        stop();
        seek(el.currentTime + (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 1 : 0.1));
      } else if ((e.key === "i" || e.key === "I") && saving === null) {
        stop();
        setTrim((t) => t && { ...t, start: clamp(el.currentTime, 0, t.end - MIN_CLIP) });
      } else if ((e.key === "o" || e.key === "O") && saving === null) {
        stop();
        setTrim((t) => t && { ...t, end: clamp(el.currentTime, t.start + MIN_CLIP, duration) });
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // seek y duration se leen al pulsar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trim !== null, saving, duration]);

  const startTrim = () => {
    if (!duration) return;
    v()?.pause();
    setTrim({ start: 0, end: duration });
  };

  const saveTrim = async () => {
    if (!trim) return;
    v()?.pause();
    setSaving(0);
    const off = await api.onTrimProgress((p) => setSaving(p));
    try {
      const out = await api.trimVideo(path, trim.start, trim.end);
      const name = out.slice(Math.max(out.lastIndexOf("/"), out.lastIndexOf("\\")) + 1);
      notify(`Guardado como «${name}». El original no se ha tocado.`);
      setTrim(null);
      onTrimmed(out);
    } catch (e) {
      const message = errorMessage(e);
      notify(message, message.startsWith("Recorte cancelado") ? "info" : "error");
    } finally {
      off();
      setSaving(null);
    }
  };

  const speedMenu = (owner: HTMLElement) =>
    menu.toggle({
      label: "Velocidad",
      owner,
      anchor: { type: "below", rect: owner.getBoundingClientRect() },
      entries: [
        { kind: "header", label: "Velocidad de reproducción" },
        ...SPEEDS.map((s) => ({ kind: "item" as const, label: s === 1 ? "Normal (1x)" : speedLabel(s), checked: speed === s, onSelect: () => setSpeed(s) })),
      ],
    });

  const scale = natural.w ? fitScale(natural, box, enlarge) : 0;
  const videoStyle = scale
    ? { width: Math.round(natural.w * scale), height: Math.round(natural.h * scale) }
    : { maxWidth: box.w, maxHeight: box.h };
  const controlsVisible = trim !== null || (!hudHidden && (!playing || awake));

  useEffect(() => onChromeChange?.(controlsVisible), [controlsVisible, onChromeChange]);

  // La zona que pausa: el centro del vídeo, no todo. Cualquier otro clic
  // muestra u oculta la barra (y con ella las flechas).
  const shownW = scale ? natural.w * scale : box.w;
  const shownH = scale ? natural.h * scale : box.h;
  const centerW = Math.min(shownW, clamp(shownW * 0.42, 96, 380));
  const centerH = Math.min(shownH, clamp(shownH * 0.42, 96, 380));

  const onPlayerClick = (e: React.MouseEvent) => {
    // El vídeo decide aquí qué hace su clic; el escenario no lo vuelve a contar.
    e.stopPropagation();
    const target = e.target as HTMLElement;
    if (target.closest(".player-controls")) return;
    if (target.closest(".player-center")) {
      toggle();
      return;
    }
    if (trim) return;
    if (hudHidden) {
      onToggleHud();
      wake();
    } else if (controlsVisible) onToggleHud();
    else wake();
  };

  return (
    <div
      className={`player${controlsVisible ? "" : " is-quiet"}${playing && cursorIdle && !trim ? " is-cursor-idle" : ""}`}
      onPointerMove={wake}
      onPointerLeave={() => playing && setAwake(false)}
      onClick={onPlayerClick}
    >
      <video
        ref={video}
        className="player-video"
        style={videoStyle}
        src={src}
        autoPlay={autoPlay}
        muted={startMuted}
        loop={looping && !trim}
        playsInline
        onPlay={() => {
          setPlaying(true);
          wake();
        }}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          if (trim && !el.paused && el.currentTime >= trim.end) {
            // En bucle, el tramo vuelve a empezar; si no, se para al final.
            if (looping) el.currentTime = trim.start;
            else {
              el.pause();
              el.currentTime = trim.end;
            }
          }
          setTime(el.currentTime);
        }}
        onProgress={(e) => {
          const b = e.currentTarget.buffered;
          if (b.length) setBuffered(b.end(b.length - 1));
        }}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          setDuration(el.duration);
          setNatural({ w: el.videoWidth, h: el.videoHeight });
          el.playbackRate = speed;
          onMeta({ width: el.videoWidth, height: el.videoHeight, duration: el.duration });
        }}
        onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
        onEnded={() => {
          setPlaying(false);
          if (!trim && !looping) onEnded();
        }}
        onError={onError}
      />

      <span className="player-center" style={{ width: centerW, height: centerH }} title={playing ? "Pausa" : "Reproducir"}>
        {!playing && !trim && !hudHidden && (
          <span className="player-center-hint" aria-hidden>
            <Play24Filled />
          </span>
        )}
      </span>

      {flash && !hudHidden && (
        <span key={flash.id} className="player-flash" aria-hidden onAnimationEnd={() => setFlash(null)}>
          {flash.playing ? <Play24Filled /> : <Pause24Filled />}
        </span>
      )}

      <div className={`player-controls${trim ? " is-trimming" : ""}`} onClick={(e) => e.stopPropagation()}>
        {trim ? (
          <TrimBar
            duration={duration}
            time={time}
            start={trim.start}
            end={trim.end}
            disabled={saving !== null}
            onChange={(start, end, moved) => {
              setTrim({ start, end });
              v()?.pause();
              seek(moved === "start" ? start : end);
            }}
            onSeek={(t) => seek(t)}
          />
        ) : (
          <SeekBar duration={duration} time={time} buffered={buffered} onSeek={seek} />
        )}

        <div className="ctrl-row">
          <div className="ctrl-side">
            {trim ? (
              <span className="trim-summary">
                Recortar · <span className="num-ui">{formatTenths(trim.end - trim.start)}</span>
              </span>
            ) : (
              <>
                <button
                  type="button"
                  className="fl-button"
                  aria-label={muted ? "Activar sonido" : "Silenciar"}
                  title={muted ? "Activar sonido" : "Silenciar"}
                  onClick={() => setMuted((m) => !m)}
                >
                  {muted || volume === 0 ? <SpeakerMute20Regular /> : <Speaker220Regular />}
                </button>
                <input
                  className="fl-slider"
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={muted ? 0 : volume}
                  aria-label="Volumen"
                  title={`Volumen: ${Math.round((muted ? 0 : volume) * 100)}`}
                  style={{ ["--level" as string]: `${(muted ? 0 : volume) * 100}%` }}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setVolume(val);
                    setMuted(val === 0);
                  }}
                />
              </>
            )}
          </div>

          <div className="ctrl-center">
            {!trim && (
              <button type="button" className="fl-button" aria-label={`Retroceder ${skipBack} segundos`} title={`Retroceder ${skipBack} segundos`} onClick={() => seek(time - skipBack)}>
                <SkipIcon back seconds={skipBack} />
              </button>
            )}
            <button
              type="button"
              className="fl-play"
              aria-label={playing ? "Pausa" : trim ? "Reproducir el tramo" : "Reproducir"}
              title={playing ? "Pausa (Espacio)" : trim ? "Reproducir el tramo (Espacio)" : "Reproducir (Espacio)"}
              disabled={saving !== null}
              onClick={toggle}
            >
              {playing ? <Pause24Filled /> : <Play24Filled />}
            </button>
            {!trim && (
              <button type="button" className="fl-button" aria-label={`Avanzar ${skipForward} segundos`} title={`Avanzar ${skipForward} segundos`} onClick={() => seek(time + skipForward)}>
                <SkipIcon seconds={skipForward} />
              </button>
            )}
          </div>

          <div className="ctrl-side ctrl-side--end">
            {trim ? (
              saving !== null ? (
                <>
                  <span className="save-progress" role="progressbar" aria-label="Guardando la copia" aria-valuenow={Math.round(saving * 100)}>
                    <span style={{ width: `${Math.round(saving * 100)}%` }} />
                  </span>
                  <span className="num-ui save-pct">{Math.round(saving * 100)} %</span>
                  <button type="button" className="fl-text" onClick={() => void api.cancelTrim()}>
                    Cancelar
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="fl-text" title="Salir sin guardar (Esc)" onClick={() => setTrim(null)}>
                    Cancelar
                  </button>
                  <button type="button" className="fl-text fl-text--accent" title="Guarda el tramo como un vídeo nuevo junto al original" onClick={() => void saveTrim()}>
                    Guardar copia
                  </button>
                </>
              )
            ) : (
              <>
                <button
                  type="button"
                  className={`fl-button${looping ? " is-on" : ""}`}
                  aria-label="Repetir"
                  aria-pressed={looping}
                  title={looping ? "Repetir: activado" : "Repetir: desactivado"}
                  onClick={() => onLoopChange(!looping)}
                >
                  <ArrowRepeatAll20Regular />
                </button>
                <button
                  type="button"
                  className="fl-button fl-button--text"
                  aria-label={`Velocidad: ${speedLabel(speed)}`}
                  title="Velocidad de reproducción"
                  onClick={(e) => speedMenu(e.currentTarget)}
                >
                  {speedLabel(speed)}
                </button>
                <button type="button" className="fl-button" aria-label="Recortar" title="Recortar" disabled={!duration} onClick={startTrim}>
                  <Cut20Regular />
                </button>
                <button
                  type="button"
                  className="fl-button"
                  aria-label={fullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
                  title={fullscreen ? "Salir de pantalla completa (Esc)" : "Pantalla completa (F11)"}
                  onClick={onToggleFullscreen}
                >
                  {fullscreen ? <FullScreenMinimize20Regular /> : <FullScreenMaximize20Regular />}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});

/** Barra de tiempo como el control deslizante de Windows 11, con los minutos a los lados. */
function SeekBar({ duration, time, buffered, onSeek }: { duration: number; time: number; buffered: number; onSeek: (t: number) => void }) {
  const track = useRef<HTMLDivElement>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);

  const at = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    const ratio = clamp((clientX - r.left) / r.width, 0, 1);
    return { x: ratio * r.width, t: ratio * (duration || 0) };
  };
  const shown = scrub ?? time;
  const pct = duration ? (shown / duration) * 100 : 0;
  const loaded = duration ? (buffered / duration) * 100 : 0;

  return (
    <div className="seek-row">
      <span className="num-ui seek-time">{formatDuration(shown)}</span>
      <div
        ref={track}
        className={`fl-seek${scrub !== null ? " is-dragging" : ""}`}
        role="slider"
        aria-label="Posición del vídeo"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(shown)}
        aria-valuetext={`${formatDuration(shown)} de ${formatDuration(duration)}`}
        tabIndex={0}
        onPointerDown={(e: ReactPointerEvent<HTMLDivElement>) => {
          if (e.button !== 0 || !duration) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setScrub(at(e.clientX).t);
        }}
        onPointerMove={(e) => {
          const a = at(e.clientX);
          setHover(a);
          if (scrub !== null) setScrub(a.t);
        }}
        onPointerUp={() => {
          if (scrub !== null) onSeek(scrub);
          setScrub(null);
        }}
        onPointerCancel={() => setScrub(null)}
        onPointerLeave={() => setHover(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            e.stopPropagation();
            onSeek(time + (e.key === "ArrowRight" ? 5 : -5));
          }
        }}
      >
        <span className="fl-rail" />
        <span className="fl-loaded" style={{ width: `${loaded}%` }} />
        <span className="fl-fill" style={{ width: `${pct}%` }} />
        <span className="fl-thumb" style={{ left: `${pct}%` }} />
        {hover && duration > 0 && (
          <span className="fl-tip num-ui" style={{ left: hover.x }}>
            {formatDuration(hover.t)}
          </span>
        )}
      </div>
      <span className="num-ui seek-time">{formatDuration(duration)}</span>
    </div>
  );
}

/**
 * El tramo a recortar: dos tiradores (inicio y final) sobre la duración entera
 * y la línea blanca del cursor. Arrastrar un tirador enseña ese fotograma.
 */
function TrimBar({
  duration,
  time,
  start,
  end,
  disabled,
  onChange,
  onSeek,
}: {
  duration: number;
  time: number;
  start: number;
  end: number;
  disabled: boolean;
  onChange: (start: number, end: number, moved: "start" | "end") => void;
  onSeek: (t: number) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<"start" | "end" | "head" | null>(null);
  const at = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return clamp((clientX - r.left) / r.width, 0, 1) * duration;
  };
  const pct = (t: number) => (duration ? (t / duration) * 100 : 0);

  const move = (clientX: number) => {
    const t = at(clientX);
    if (drag.current === "start") onChange(clamp(t, 0, end - MIN_CLIP), end, "start");
    else if (drag.current === "end") onChange(start, clamp(t, start + MIN_CLIP, duration), "end");
    else if (drag.current === "head") onSeek(clamp(t, start, end));
  };

  const grab = (which: "start" | "end" | "head") => (e: ReactPointerEvent<HTMLElement>) => {
    if (disabled || e.button !== 0) return;
    e.stopPropagation();
    track.current!.setPointerCapture(e.pointerId);
    drag.current = which;
    move(e.clientX);
  };

  return (
    <div className="seek-row">
      <span className="num-ui seek-time" title="Inicio (I)">
        {formatTenths(start)}
      </span>
      <div
        ref={track}
        className={`trim-track${disabled ? " is-disabled" : ""}`}
        onPointerDown={grab("head")}
        onPointerMove={(e) => drag.current && move(e.clientX)}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        <span className="trim-range" style={{ left: `${pct(start)}%`, width: `${pct(end) - pct(start)}%` }} />
        <span className="trim-head" style={{ left: `${pct(time)}%` }} />
        <span
          className="trim-handle trim-handle--start"
          role="slider"
          aria-label="Inicio del recorte"
          aria-valuetext={formatTenths(start)}
          tabIndex={0}
          style={{ left: `${pct(start)}%` }}
          onPointerDown={grab("start")}
        />
        <span
          className="trim-handle trim-handle--end"
          role="slider"
          aria-label="Final del recorte"
          aria-valuetext={formatTenths(end)}
          tabIndex={0}
          style={{ left: `${pct(end)}%` }}
          onPointerDown={grab("end")}
        />
      </div>
      <span className="num-ui seek-time" title="Final (O)">
        {formatTenths(end)}
      </span>
    </div>
  );
}

/** El icono de Fluent con su número si existe (10, 15, 30); si no, la flecha con el número dentro. */
function SkipIcon({ back = false, seconds }: { back?: boolean; seconds: number }) {
  if (back && seconds === 10) return <SkipBack1020Regular />;
  if (back && seconds === 15) return <SkipBack1520Regular />;
  if (!back && seconds === 10) return <SkipForward1020Regular />;
  if (!back && seconds === 15) return <SkipForward1520Regular />;
  if (!back && seconds === 30) return <SkipForward3020Regular />;
  return (
    <span className="skip-icon" aria-hidden>
      {back ? <ArrowCounterclockwise20Regular /> : <ArrowClockwise20Regular />}
      <span className="skip-icon-num num">{seconds}</span>
    </span>
  );
}
