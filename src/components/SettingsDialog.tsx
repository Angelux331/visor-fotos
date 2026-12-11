import { Add16Regular, Dismiss20Regular, Subtract16Regular } from "@fluentui/react-icons";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  getAppearance,
  getSystemAccent,
  normalizeHex,
  onAppearanceChange,
  parseHex,
  refreshSystemAccent,
  setAppearance,
  SWATCHES,
  type AccentMode,
  type Appearance,
  type ThemeMode,
} from "../lib/appearance";
import { api, errorMessage, runtimeAvailable } from "../lib/api";
import { SKIP_MAX, SKIP_MIN, SKIP_STEPS, SLIDE_MAX, SLIDE_MIN, type Preferences } from "../lib/prefs";
import type { SortDirection, SortKey } from "../lib/sorting";
import type { DefaultStatus } from "../lib/types";

interface Props {
  prefs: Preferences;
  onChange: (patch: Partial<Preferences>) => void;
  onClose: () => void;
}

const MODES: { value: ThemeMode; label: string }[] = [
  { value: "system", label: "Sistema" },
  { value: "light", label: "Claro" },
  { value: "dark", label: "Oscuro" },
];

const SORT_KEYS: { value: SortKey; label: string }[] = [
  { value: "name", label: "Nombre" },
  { value: "modified", label: "Fecha" },
  { value: "size", label: "Tamaño" },
  { value: "type", label: "Tipo" },
];

const SORT_DIRECTIONS: { value: SortDirection; label: string }[] = [
  { value: "asc", label: "Ascendente" },
  { value: "desc", label: "Descendente" },
];

/** Opciones: apariencia (igual que el explorador), el visor y la app predeterminada. */
export function SettingsDialog({ prefs, onChange, onClose }: Props) {
  const [os, setOs] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<Element | null>(null);
  const [appearance, setLocal] = useState<Appearance>(getAppearance());
  const [systemAccent, setSystemAccent] = useState<string | null>(getSystemAccent());
  const [hex, setHex] = useState(appearance.custom);
  const [hexError, setHexError] = useState(false);
  const [status, setStatus] = useState<DefaultStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [defaultError, setDefaultError] = useState<string | null>(null);

  const systemName = os === "windows" ? "Windows" : os === "linux" ? "Linux" : null;
  const accents: { value: AccentMode; label: string }[] = [
    { value: "boreal", label: "Boreal" },
    { value: "system", label: systemName ? `De ${systemName}` : "Del sistema" },
    { value: "custom", label: "Personalizado" },
  ];

  useEffect(() => {
    previousFocus.current = document.activeElement;
    ref.current?.querySelector<HTMLButtonElement>("[aria-checked='true']")?.focus();
    void refreshSystemAccent().then(setSystemAccent);
    if (runtimeAvailable) {
      void api.platformInfo().then((p) => setOs(p.os)).catch(() => {});
      void api.defaultStatus().then(setStatus).catch(() => {});
    }
    const off = onAppearanceChange(() => {
      setLocal(getAppearance());
      setSystemAccent(getSystemAccent());
    });
    // Al volver de Configuración de Windows, el estado puede haber cambiado.
    const onFocus = () => runtimeAvailable && void api.defaultStatus().then(setStatus).catch(() => {});
    window.addEventListener("focus", onFocus);
    return () => {
      off();
      window.removeEventListener("focus", onFocus);
      (previousFocus.current as HTMLElement | null)?.focus?.();
    };
  }, []);

  const update = (patch: Partial<Appearance>) => {
    const next = { ...getAppearance(), ...patch };
    setAppearance(next);
    setLocal(next);
  };

  const commitHex = (value: string) => {
    if (parseHex(value)) {
      const clean = normalizeHex(value);
      setHex(clean);
      setHexError(false);
      update({ accent: "custom", custom: clean });
    } else if (value.trim()) setHexError(true);
  };

  const runDefault = async (action: () => Promise<DefaultStatus | void>) => {
    setBusy(true);
    setDefaultError(null);
    try {
      const next = await action();
      setStatus(next ?? (await api.defaultStatus()));
    } catch (e) {
      setDefaultError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key !== "Tab") return;
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>("button:not(:disabled), input") ?? []).filter(
      (el) => el.tabIndex !== -1,
    );
    if (items.length === 0) return;
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey ? (index <= 0 ? items.length - 1 : index - 1) : (index + 1) % items.length;
    items[next].focus();
    e.preventDefault();
  };

  const systemNote = !runtimeAvailable
    ? "Solo está disponible en la app de escritorio."
    : systemAccent
      ? systemName === "Linux"
        ? "Usa el color de acento del escritorio (GNOME o KDE) y lo sigue cuando lo cambias allí."
        : "Usa el color de énfasis de Windows (Configuración → Personalización → Colores) y lo sigue cuando lo cambias allí."
      : "No se pudo leer el color del sistema: se usa Boreal.";

  const isDefault = status ? status.images && status.videos : false;
  const partly = status ? status.images !== status.videos : false;
  const defaultText = !status
    ? "Comprobando…"
    : isDefault
      ? "Abre las fotos y los vídeos de este equipo, también desde el explorador."
      : partly
        ? status.images
          ? "Abre las fotos, pero no los vídeos."
          : "Abre los vídeos, pero no las fotos."
        : status.registered && status.needsSettings
          ? "Registrado. En Configuración → Aplicaciones predeterminadas, escribe el tipo (.jpg, .png, .mp4…) y elige «Visor de fotos». Si no sale en la lista, usa «Elegir una aplicación en el PC» y busca visor-fotos.exe una vez; después aparece en los demás tipos."
          : "Las fotos y los vídeos se abren hoy con otra aplicación.";

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="dialog options" role="dialog" aria-modal="true" aria-labelledby="options-title" onKeyDown={onKeyDown}>
        <div className="options-head">
          <h2 id="options-title" className="dialog-title">
            Opciones
          </h2>
          <button type="button" className="options-close" aria-label="Cerrar" title="Cerrar (Esc)" onClick={onClose}>
            <Dismiss20Regular />
          </button>
        </div>

        <div className="options-body">
          <h3 className="options-section">Aplicación predeterminada</h3>
          <div className="options-row options-row--stack">
            <div className="options-label">
              <span className={`default-state${isDefault ? " is-on" : ""}`}>
                <span className="default-dot" aria-hidden />
                {isDefault ? "Es la aplicación predeterminada" : "No es la aplicación predeterminada"}
              </span>
              <small>{defaultText}</small>
            </div>
            <div className="options-actions">
              {!isDefault && (
                <button type="button" className="button button--primary" disabled={busy || !runtimeAvailable} onClick={() => runDefault(api.makeDefault)}>
                  {status?.needsSettings ? "Hacer predeterminada…" : "Hacer predeterminada"}
                </button>
              )}
              {status?.needsSettings && status.registered && (
                <button type="button" className="button" disabled={busy} onClick={() => runDefault(api.openDefaultSettings)}>
                  Abrir Configuración
                </button>
              )}
              {status?.registered && (
                <button type="button" className="button button--danger" disabled={busy} onClick={() => runDefault(api.removeDefault)}>
                  Quitar registro
                </button>
              )}
            </div>
          </div>
          {defaultError && <p className="options-error">{defaultError}</p>}

          <h3 className="options-section">Apariencia</h3>

          <div className="options-row">
            <div className="options-label">
              <span>Modo</span>
              <small>Sistema sigue el tema claro u oscuro de {systemName ?? "tu sistema"}.</small>
            </div>
            <Segmented label="Modo" items={MODES} value={appearance.mode} onChange={(mode) => update({ mode })} />
          </div>

          <div className="options-row">
            <div className="options-label">
              <span>Color</span>
              <small>La luz: la foto elegida en la tira, el progreso y los botones principales.</small>
            </div>
            <Segmented label="Color" items={accents} value={appearance.accent} onChange={(accent) => update({ accent })} />
          </div>

          {appearance.accent === "system" && (
            <div className="options-detail">
              <span className="swatch swatch--sample" style={{ background: systemAccent ?? "transparent" }} aria-hidden />
              <span className="options-note">{systemNote}</span>
            </div>
          )}

          {appearance.accent === "custom" && (
            <div className="options-detail options-detail--custom">
              <div className="swatches" role="radiogroup" aria-label="Colores">
                {SWATCHES.map((color) => (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={appearance.custom === color}
                    aria-label={color}
                    title={color}
                    className="swatch"
                    style={{ background: color }}
                    onClick={() => {
                      setHex(color);
                      setHexError(false);
                      update({ accent: "custom", custom: color });
                    }}
                  />
                ))}
              </div>
              <label className="options-hex">
                <span>Código</span>
                <input
                  className="options-input"
                  value={hex}
                  maxLength={7}
                  spellCheck={false}
                  aria-invalid={hexError}
                  onChange={(e) => {
                    setHex(e.target.value);
                    setHexError(false);
                  }}
                  onBlur={(e) => commitHex(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitHex((e.target as HTMLInputElement).value);
                  }}
                />
                <input
                  type="color"
                  className="options-picker"
                  aria-label="Elegir cualquier color"
                  title="Elegir cualquier color"
                  value={parseHex(hex) ? normalizeHex(hex) : appearance.custom}
                  onChange={(e) => commitHex(e.target.value)}
                />
              </label>
              {hexError && <p className="options-error">Escribe un color como #38C8FF.</p>}
            </div>
          )}

          <div className="options-row">
            <div className="options-label">
              <span>Fondo de la foto</span>
              <small>Negro aísla la foto, como en un cine.</small>
            </div>
            <Segmented
              label="Fondo de la foto"
              items={[
                { value: "theme", label: "Del tema" },
                { value: "black", label: "Negro" },
              ]}
              value={prefs.backdrop}
              onChange={(backdrop) => onChange({ backdrop })}
            />
          </div>

          <h3 className="options-section">Ver</h3>

          <div className="options-row">
            <div className="options-label">
              <span>Rueda del ratón</span>
              <small>Con Ctrl, la rueda siempre acerca y aleja.</small>
            </div>
            <Segmented
              label="Rueda del ratón"
              items={[
                { value: "zoom", label: "Zoom" },
                { value: "navigate", label: "Cambiar de foto" },
              ]}
              value={prefs.wheel}
              onChange={(wheel) => onChange({ wheel })}
            />
          </div>

          <SwitchRow label="Volver al principio" note="Después de la última foto viene la primera." checked={prefs.wrap} onChange={(wrap) => onChange({ wrap })} />
          <SwitchRow label="Tira de miniaturas" note="Las fotos y los vídeos de la carpeta, abajo." checked={prefs.showFilmstrip} onChange={(showFilmstrip) => onChange({ showFilmstrip })} />
          <SwitchRow
            label="Ajustar las fotos pequeñas a la ventana"
            note="Las fotos y vídeos más pequeños que la ventana se agrandan hasta llenarla. Desactívalo para verlos a su tamaño real."
            checked={prefs.enlargeSmall}
            onChange={(enlargeSmall) => onChange({ enlargeSmall })}
          />
          <SwitchRow
            label="Confirmar antes de eliminar"
            note="Eliminar manda el archivo a la papelera."
            checked={prefs.confirmDelete}
            onChange={(confirmDelete) => onChange({ confirmDelete })}
          />

          <div className="options-row">
            <div className="options-label">
              <span>Orden</span>
              <small>Al abrir desde el explorador se usa el orden de su vista.</small>
            </div>
            <div className="options-pair">
              <Segmented label="Ordenar por" items={SORT_KEYS} value={prefs.sort.key} onChange={(key) => onChange({ sort: { ...prefs.sort, key } })} />
              <Segmented
                label="Dirección"
                items={SORT_DIRECTIONS}
                value={prefs.sort.direction}
                onChange={(direction) => onChange({ sort: { ...prefs.sort, direction } })}
              />
            </div>
          </div>

          <h3 className="options-section">Vídeo</h3>
          <SwitchRow label="Reproducir al abrir" checked={prefs.videoAutoplay} onChange={(videoAutoplay) => onChange({ videoAutoplay })} />
          <SwitchRow label="Empezar sin sonido" checked={prefs.videoMuted} onChange={(videoMuted) => onChange({ videoMuted })} />
          <SwitchRow label="Repetir" note="También cambia con el botón del reproductor; se recuerda para el próximo vídeo." checked={prefs.videoLoop} onChange={(videoLoop) => onChange({ videoLoop })} />
          <div className="options-row">
            <div className="options-label">
              <span>Retroceder</span>
              <small>Lo que salta hacia atrás el botón del reproductor.</small>
            </div>
            <Stepper label="Segundos que retrocede" value={prefs.skipBack} min={SKIP_MIN} max={SKIP_MAX} steps={SKIP_STEPS} unit="s" onChange={(skipBack) => onChange({ skipBack })} />
          </div>
          <div className="options-row">
            <div className="options-label">
              <span>Avanzar</span>
              <small>Lo que salta hacia delante el botón del reproductor.</small>
            </div>
            <Stepper label="Segundos que avanza" value={prefs.skipForward} min={SKIP_MIN} max={SKIP_MAX} steps={SKIP_STEPS} unit="s" onChange={(skipForward) => onChange({ skipForward })} />
          </div>

          <h3 className="options-section">Presentación</h3>
          <div className="options-row">
            <div className="options-label">
              <span>Tiempo por foto</span>
              <small>Los vídeos se ven enteros antes de pasar al siguiente.</small>
            </div>
            <Stepper
              label="Segundos por foto"
              value={prefs.slideSeconds}
              min={SLIDE_MIN}
              max={SLIDE_MAX}
              unit="s"
              onChange={(slideSeconds) => onChange({ slideSeconds })}
            />
          </div>
          <SwitchRow label="Orden aleatorio" checked={prefs.slideShuffle} onChange={(slideShuffle) => onChange({ slideShuffle })} />
        </div>

        <div className="dialog-actions">
          <button type="button" className="button button--primary" onClick={onClose}>
            Listo
          </button>
        </div>
      </div>
    </div>
  );
}

function SwitchRow({ label, note, checked, onChange }: { label: string; note?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="options-row">
      <div className="options-label">
        <span>{label}</span>
        {note && <small>{note}</small>}
      </div>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)}>
        <span className="switch-knob" aria-hidden />
      </button>
    </div>
  );
}

/** [− valor +] con cifras en JetBrains Mono, como los de Respiro. */
function Stepper({
  label,
  value,
  min,
  max,
  unit,
  steps,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  /** Valores por los que se pasa (si no, de uno en uno). */
  steps?: readonly number[];
  onChange: (v: number) => void;
}) {
  const less = steps ? ([...steps].reverse().find((s) => s < value) ?? min) : Math.max(min, value - 1);
  const more = steps ? (steps.find((s) => s > value) ?? max) : Math.min(max, value + 1);
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" className="stepper-button" aria-label="Menos" disabled={value <= min} onClick={() => onChange(less)}>
        <Subtract16Regular />
      </button>
      <span className="stepper-value num" aria-live="polite">
        {value} {unit}
      </span>
      <button type="button" className="stepper-button" aria-label="Más" disabled={value >= max} onClick={() => onChange(more)}>
        <Add16Regular />
      </button>
    </div>
  )
}

function Segmented<T extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const group = e.currentTarget;
    const i = items.findIndex((it) => it.value === value);
    const next = items[(i + dir + items.length) % items.length];
    onChange(next.value);
    requestAnimationFrame(() => group.querySelector<HTMLButtonElement>(`[data-value='${next.value}']`)?.focus());
  };
  return (
    <div className="segmented" role="radiogroup" aria-label={label} onKeyDown={move}>
      {items.map((it) => (
        <button
          key={it.value}
          type="button"
          role="radio"
          data-value={it.value}
          aria-checked={it.value === value}
          tabIndex={it.value === value ? 0 : -1}
          className="segmented-item"
          onClick={() => onChange(it.value)}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}
