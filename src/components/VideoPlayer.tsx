import {
  Pause20Filled,
  Pause24Filled,
  Play20Filled,
  Play24Filled,
  Speaker220Regular,
  SpeakerMute20Regular,
} from "@fluentui/react-icons";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { formatDuration } from "../lib/format";

export interface VideoHandle {
  togglePlay: () => void;
}

interface Props {
  /** Hueco disponible: el vídeo ocupa solo su tamaño real dentro de él. */
  box: { w: number; h: number };
  src: string;
  autoPlay: boolean;
  muted: boolean;
  loop: boolean;
  onMeta: (meta: { width: number; height: number; duration: number }) => void;
  onEnded: () => void;
  onError: () => void;
}

const HIDE_AFTER_MS = 2200;

/**
 * Vídeo con controles propios en el lenguaje de Boreal: la barra de progreso
 * es el hilo de luz de Respiro (relleno verde con cabeza de luz). Un clic en
 * el vídeo lo pausa o lo reanuda; los controles se apartan mientras se ve.
 */
export const VideoPlayer = forwardRef<VideoHandle, Props>(function VideoPlayer(
  { box, src, autoPlay, muted: startMuted, loop, onMeta, onEnded, onError },
  ref,
) {
  const video = useRef<HTMLVideoElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [muted, setMuted] = useState(startMuted);
  const [volume, setVolume] = useState(1);
  const [awake, setAwake] = useState(true);
  const [scrub, setScrub] = useState<number | null>(null);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const [flash, setFlash] = useState<{ id: number; playing: boolean } | null>(null);
  const hideTimer = useRef(0);

  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused || v.ended) void v.play();
    else v.pause();
    // El icono de lo que acaba de pasar: ▶ al reanudar, ❚❚ al pausar.
    setFlash({ id: Date.now(), playing: !v.paused });
  };

  useImperativeHandle(ref, () => ({ togglePlay: toggle }));

  // Despierta los controles al mover el ratón; mientras se reproduce, se
  // vuelven a ocultar solos. En pausa se quedan.
  const wake = () => {
    setAwake(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setAwake(false), HIDE_AFTER_MS);
  };
  useEffect(() => () => window.clearTimeout(hideTimer.current), []);

  useEffect(() => {
    const v = video.current;
    if (v) v.muted = muted;
  }, [muted]);

  useEffect(() => {
    const v = video.current;
    if (v) v.volume = volume;
  }, [volume]);

  const timeAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    return { x: ratio * r.width, t: ratio * (duration || 0) };
  };

  const startScrub = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !duration) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { t } = timeAt(e.clientX);
    setScrub(t);
  };

  const moveScrub = (e: ReactPointerEvent<HTMLDivElement>) => {
    const at = timeAt(e.clientX);
    setHover(at);
    if (scrub !== null) setScrub(at.t);
  };

  const endScrub = () => {
    if (scrub !== null && video.current) video.current.currentTime = scrub;
    setScrub(null);
  };

  const shown = scrub ?? time;
  const progress = duration ? (shown / duration) * 100 : 0;
  const loaded = duration ? (buffered / duration) * 100 : 0;
  const controlsVisible = !playing || awake || scrub !== null;

  return (
    <div
      className={`player${controlsVisible ? "" : " is-quiet"}`}
      onPointerMove={wake}
      onPointerLeave={() => playing && setAwake(false)}
    >
      <div className="player-frame">
      <video
        ref={video}
        className="player-video"
        style={{ maxWidth: box.w, maxHeight: box.h }}
        src={src}
        autoPlay={autoPlay}
        muted={startMuted}
        loop={loop}
        playsInline
        onClick={toggle}
        onPlay={() => {
          setPlaying(true);
          wake();
        }}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onProgress={(e) => {
          const b = e.currentTarget.buffered;
          if (b.length) setBuffered(b.end(b.length - 1));
        }}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          setDuration(v.duration);
          onMeta({ width: v.videoWidth, height: v.videoHeight, duration: v.duration });
        }}
        onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
        onEnded={() => {
          setPlaying(false);
          onEnded();
        }}
        onError={onError}
      />

      {flash && (
        <span key={flash.id} className="player-flash" aria-hidden onAnimationEnd={() => setFlash(null)}>
          {flash.playing ? <Play24Filled /> : <Pause24Filled />}
        </span>
      )}

      <div className="player-controls" onClick={(e) => e.stopPropagation()}>
        <div
          ref={track}
          className={`thread${scrub !== null ? " is-scrubbing" : ""}`}
          role="slider"
          aria-label="Posición del vídeo"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(shown)}
          aria-valuetext={`${formatDuration(shown)} de ${formatDuration(duration)}`}
          tabIndex={0}
          onPointerDown={startScrub}
          onPointerMove={moveScrub}
          onPointerUp={endScrub}
          onPointerCancel={endScrub}
          onPointerLeave={() => setHover(null)}
          onKeyDown={(e) => {
            const v = video.current;
            if (!v) return;
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              e.stopPropagation();
              v.currentTime = Math.min(duration, Math.max(0, v.currentTime + (e.key === "ArrowRight" ? 5 : -5)));
            }
          }}
        >
          <span className="thread-rail" />
          <span className="thread-loaded" style={{ width: `${loaded}%` }} />
          <span className="thread-fill" style={{ width: `${progress}%` }} />
          <span className="thread-head" style={{ left: `${progress}%` }} />
          {hover && duration > 0 && (
            <span className="thread-tip num" style={{ left: hover.x }}>
              {formatDuration(hover.t)}
            </span>
          )}
        </div>

        <div className="player-row">
          <button type="button" className="player-button" aria-label={playing ? "Pausa" : "Reproducir"} title={playing ? "Pausa (Espacio)" : "Reproducir (Espacio)"} onClick={toggle}>
            {playing ? <Pause20Filled /> : <Play20Filled />}
          </button>
          <span className="player-time num">
            {formatDuration(shown)} <span className="player-time-total">/ {formatDuration(duration)}</span>
          </span>
          <span className="player-spacer" />
          <button
            type="button"
            className="player-button"
            aria-label={muted ? "Activar sonido" : "Silenciar"}
            title={muted ? "Activar sonido" : "Silenciar"}
            onClick={() => setMuted((m) => !m)}
          >
            {muted || volume === 0 ? <SpeakerMute20Regular /> : <Speaker220Regular />}
          </button>
          <input
            className="player-volume"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            aria-label="Volumen"
            style={{ ["--level" as string]: `${(muted ? 0 : volume) * 100}%` }}
            onChange={(e) => {
              const v = Number(e.target.value);
              setVolume(v);
              setMuted(v === 0);
            }}
          />
        </div>
      </div>
      </div>
    </div>
  );
});
