import {
  ArrowRotateClockwise20Regular,
  ArrowRotateCounterclockwise20Regular,
  Copy20Regular,
  Delete20Regular,
  FolderOpen20Regular,
  FullScreenMaximize20Regular,
  FullScreenMinimize20Regular,
  Image24Regular,
  ImageMultiple20Regular,
  Info20Regular,
  MoreHorizontal20Regular,
  Open20Regular,
  Play20Regular,
  Print20Regular,
  Settings20Regular,
  SlideMultiple20Regular,
  ZoomFit20Regular,
  ZoomIn20Regular,
  ZoomOut20Regular,
} from "@fluentui/react-icons";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DialogProvider, useDialog } from "./components/Dialog";
import { Filmstrip } from "./components/Filmstrip";
import { InfoPanel } from "./components/InfoPanel";
import { MenuProvider, useMenu, type MenuEntry } from "./components/Menu";
import { SettingsDialog } from "./components/SettingsDialog";
import { Stage, type MediaMeta, type StageHandle } from "./components/Stage";
import { ToastProvider, useNotify } from "./components/Toasts";
import { setWindowTitle, WindowControls } from "./components/WindowControls";
import { api, errorMessage, fileUrl, runtimeAvailable } from "./lib/api";
import { formatPercent } from "./lib/format";
import { loadPrefs, savePrefs, type Preferences } from "./lib/prefs";
import { parseSort, sortFiles, type SortOrder } from "./lib/sorting";
import { forgetThumbnails } from "./lib/thumbnails";
import type { DefaultStatus, MediaFile } from "./lib/types";
import { neighbor } from "./lib/zoom";

const appWindow = runtimeAvailable ? getCurrentWindow() : null;

const OPEN_EXTENSIONS = [
  "jpg", "jpeg", "jfif", "png", "apng", "gif", "webp", "bmp", "ico", "svg", "avif", "tif", "tiff", "tga", "heic", "heif",
  "jxl", "dng", "cr2", "cr3", "nef", "arw", "orf", "rw2", "raf", "mp4", "m4v", "webm", "mov", "mkv", "ogv", "avi", "wmv", "3gp",
];

export default function App() {
  return (
    <ToastProvider>
      <MenuProvider>
        <DialogProvider>
          <Viewer />
        </DialogProvider>
      </MenuProvider>
    </ToastProvider>
  );
}

function Viewer() {
  const notify = useNotify();
  const ask = useDialog();
  const menu = useMenu();
  const stage = useRef<StageHandle>(null);
  const [prefs, setPrefsState] = useState<Preferences>(loadPrefs);
  const [files, setFiles] = useState<MediaFile[]>([]);
  const [dir, setDir] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  /** Orden que pidió el explorador para esta carpeta (gana a la preferencia). */
  const [launchSort, setLaunchSort] = useState<SortOrder | null>(null);
  const [versions, setVersions] = useState<Record<string, number>>({});
  const [zoom, setZoom] = useState({ scale: 1, fitted: true });
  const [meta, setMeta] = useState<MediaMeta | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [slideshow, setSlideshow] = useState(false);
  const [idle, setIdle] = useState(false);
  const [loading, setLoading] = useState(runtimeAvailable);
  const [defaults, setDefaults] = useState<DefaultStatus | null>(null);
  /** Un clic en la foto oculta la tira (otro clic la vuelve a mostrar), como en Fotos. */
  /** HUD oculto con un clic (en la foto o fuera del centro del vídeo): sin tira,
   *  sin flechas y sin barra de vídeo. Se mantiene al pasar de un archivo a otro. */
  const [hudHidden, setHudHidden] = useState(false);

  const setPrefs = useCallback((patch: Partial<Preferences>) => {
    setPrefsState((p) => {
      const next = { ...p, ...patch };
      savePrefs(next);
      return next;
    });
  }, []);

  const order = launchSort ?? prefs.sort;
  const sorted = useMemo(() => sortFiles(files, order), [files, order]);
  const index = current ? sorted.findIndex((f) => f.path === current) : -1;
  const file = index >= 0 ? sorted[index] : null;
  const version = file ? (versions[file.path] ?? 0) : 0;

  // --- abrir -------------------------------------------------------------------------

  const openPath = useCallback(
    async (path: string, sort: SortOrder | null = null) => {
      try {
        const folder = await api.listFolder(path);
        forgetThumbnails();
        setDir(folder.dir);
        setFiles(folder.files);
        setLaunchSort(sort);
        const asked = folder.files.find((f) => f.path === path);
        setCurrent(asked ? asked.path : (sortFiles(folder.files, sort ?? prefs.sort)[0]?.path ?? null));
      } catch (e) {
        notify(errorMessage(e), "error");
      } finally {
        setLoading(false);
      }
    },
    [notify, prefs.sort],
  );

  useEffect(() => {
    if (!runtimeAvailable) return;
    void api
      .launchRequest()
      .then((l) => {
        if (l.path) void openPath(l.path, parseSort(l.sort));
        else setLoading(false);
      })
      .catch(() => setLoading(false));
    void api.defaultStatus().then(setDefaults).catch(() => {});
    // Arrastrar un archivo a la ventana lo abre.
    const off = getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type === "drop" && e.payload.paths.length) void openPath(e.payload.paths[0]);
    });
    return () => void off.then((f) => f());
    // Solo al arrancar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Al volver a la ventana, la carpeta se relee: fotos nuevas o borradas fuera.
  useEffect(() => {
    if (!dir || !runtimeAvailable) return;
    const onFocus = () => {
      void api
        .listFolder(dir)
        .then((folder) => {
          setFiles(folder.files);
          setCurrent((c) => (c && folder.files.some((f) => f.path === c) ? c : (folder.files[0]?.path ?? null)));
        })
        .catch(() => {});
      void api.defaultStatus().then(setDefaults).catch(() => {});
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [dir]);

  const pickFile = useCallback(async () => {
    if (!runtimeAvailable) return;
    const chosen = await openDialog({
      multiple: false,
      directory: false,
      defaultPath: dir ?? undefined,
      filters: [{ name: "Fotos y vídeos", extensions: OPEN_EXTENSIONS }],
    });
    if (typeof chosen === "string") void openPath(chosen);
  }, [dir, openPath]);

  // --- título --------------------------------------------------------------------------

  useEffect(() => {
    setWindowTitle(file ? `${file.name} — Visor de fotos` : "Visor de fotos");
  }, [file]);

  // --- navegación -----------------------------------------------------------------------

  const go = useCallback(
    (delta: number) => {
      if (index < 0) return;
      const next = neighbor(index, sorted.length, delta, prefs.wrap || slideshow);
      if (next >= 0) setCurrent(sorted[next].path);
    },
    [index, sorted, prefs.wrap, slideshow],
  );
  const goTo = useCallback((i: number) => sorted[i] && setCurrent(sorted[i].path), [sorted]);
  const canPrev = sorted.length > 1 && (prefs.wrap || index > 0);
  const canNext = sorted.length > 1 && (prefs.wrap || index < sorted.length - 1);

  // Las fotos de al lado se precargan: pasar a la siguiente es inmediato.
  useEffect(() => {
    if (index < 0 || sorted.length < 2) return;
    const around = [neighbor(index, sorted.length, 1, true), neighbor(index, sorted.length, -1, true)];
    const imgs = around
      .map((i) => sorted[i])
      .filter((f) => f && f.kind === "image" && f.display === "direct")
      .map((f) => {
        const img = new Image();
        img.decoding = "async";
        img.src = fileUrl(f.path, versions[f.path] ?? 0);
        return img;
      });
    return () => imgs.forEach((img) => (img.src = ""));
  }, [index, sorted, versions]);

  // --- acciones -------------------------------------------------------------------------

  const remove = useCallback(async () => {
    if (!file) return;
    if (prefs.confirmDelete) {
      const answer = await ask({
        title: "¿Enviar a la papelera?",
        message: (
          <p>
            «{file.name}» se moverá a la papelera. Puedes recuperarlo desde allí.
          </p>
        ),
        buttons: [
          { value: "delete", label: "Eliminar", primary: true },
          { value: "cancel", label: "Cancelar" },
        ],
      });
      if (answer !== "delete") return;
    }
    const after = sorted[index + 1] ?? sorted[index - 1] ?? null;
    try {
      await api.trashFile(file.path);
      setFiles((list) => list.filter((f) => f.path !== file.path));
      setCurrent(after?.path ?? null);
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }, [file, prefs.confirmDelete, ask, sorted, index, notify]);

  const rotate = useCallback(
    async (clockwise: boolean) => {
      if (!file || file.kind !== "image") return;
      stage.current?.turn(clockwise);
      try {
        await api.rotateImage(file.path, clockwise);
        // El archivo cambió: se relee (y su miniatura, que depende de la fecha).
        const folder = await api.listFolder(file.path);
        setFiles(folder.files);
        setVersions((v) => ({ ...v, [file.path]: (v[file.path] ?? 0) + 1 }));
      } catch (e) {
        notify(`${errorMessage(e)} Se ve girada solo en pantalla.`, "error");
      }
    },
    [file, notify],
  );

  const copy = useCallback(async () => {
    if (!file) return;
    try {
      await api.copyFile(file.path);
      notify(`«${file.name}» copiado. Pégalo en otra aplicación o carpeta.`);
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }, [file, notify]);

  const reveal = useCallback(() => {
    if (file) api.reveal(file.path).catch((e) => notify(errorMessage(e), "error"));
  }, [file, notify]);

  const openWith = useCallback(() => {
    if (file) api.openWith(file.path).catch((e) => notify(errorMessage(e), "error"));
  }, [file, notify]);

  const wallpaper = useCallback(() => {
    if (!file) return;
    api
      .setWallpaper(file.path)
      .then(() => notify("Fondo de pantalla cambiado."))
      .catch((e) => notify(errorMessage(e), "error"));
  }, [file, notify]);

  const toggleFullscreen = useCallback(async (value?: boolean) => {
    if (!appWindow) return;
    const next = value ?? !(await appWindow.isFullscreen());
    await appWindow.setFullscreen(next);
    setFullscreen(next);
    if (!next) setSlideshow(false);
  }, []);

  const startSlideshow = useCallback(() => {
    if (!file) return;
    setSlideshow(true);
    void toggleFullscreen(true);
  }, [file, toggleFullscreen]);

  // La copia recortada aparece en la carpeta y pasa a verse.
  const showTrimmed = useCallback(
    async (path: string) => {
      try {
        const folder = await api.listFolder(path);
        setFiles(folder.files);
        setCurrent(path);
      } catch (e) {
        notify(errorMessage(e), "error");
      }
    },
    [notify],
  );

  const makeDefault = useCallback(async () => {
    try {
      const status = await api.makeDefault();
      setDefaults(status);
      if (status.needsSettings && !(status.images && status.videos)) {
        notify("En Configuración, escribe el tipo (.jpg, .mp4…) y elige «Visor de fotos». Si no aparece, «Elegir una aplicación en el PC» la primera vez.");
      } else if (status.images) notify("El Visor de fotos ya abre tus fotos y vídeos.");
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  }, [notify]);

  // --- presentación ------------------------------------------------------------------------

  const slideNext = useCallback(() => {
    if (sorted.length < 2) return;
    if (prefs.slideShuffle) {
      let r = index;
      while (r === index) r = Math.floor(Math.random() * sorted.length);
      goTo(r);
    } else go(1);
  }, [sorted.length, prefs.slideShuffle, index, goTo, go]);

  useEffect(() => {
    if (!slideshow || !file || file.kind === "video") return;
    const t = window.setTimeout(slideNext, prefs.slideSeconds * 1000);
    return () => window.clearTimeout(t);
  }, [slideshow, file, prefs.slideSeconds, slideNext]);

  // En pantalla completa los controles se esconden tras unos segundos sin mover el ratón.
  useEffect(() => {
    if (!fullscreen) {
      setIdle(false);
      return;
    }
    let t = window.setTimeout(() => setIdle(true), 2500);
    const wake = () => {
      setIdle(false);
      window.clearTimeout(t);
      t = window.setTimeout(() => setIdle(true), 2500);
    };
    window.addEventListener("pointermove", wake);
    window.addEventListener("pointerdown", wake);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("pointerdown", wake);
    };
  }, [fullscreen]);

  // --- teclado ----------------------------------------------------------------------------

  const onKey = useCallback(
    (e: KeyboardEvent) => {
      if (settingsOpen || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, .menu, .dialog")) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key;
      const handled = () => e.preventDefault();
      if (k === "ArrowRight" || k === "PageDown") (handled(), go(1));
      else if (k === "ArrowLeft" || k === "PageUp") (handled(), go(-1));
      else if (k === "Home") (handled(), goTo(0));
      else if (k === "End") (handled(), goTo(sorted.length - 1));
      else if ((k === "+" || k === "=") && !e.altKey) (handled(), stage.current?.zoomIn());
      else if (k === "-" && !e.altKey) (handled(), stage.current?.zoomOut());
      else if (ctrl && k === "0") (handled(), stage.current?.fit());
      else if (ctrl && k === "1") (handled(), stage.current?.actualSize());
      else if (ctrl && (k === "r" || k === "R")) (handled(), void rotate(!e.shiftKey));
      else if (k === "Delete") (handled(), void remove());
      else if (ctrl && (k === "c" || k === "C")) (handled(), void copy());
      else if (ctrl && (k === "o" || k === "O")) (handled(), void pickFile());
      else if (ctrl && (k === "p" || k === "P")) (handled(), window.print());
      else if (ctrl && (k === "i" || k === "I")) (handled(), setPrefs({ showInfo: !prefs.showInfo }));
      else if (e.altKey && k === "Enter") (handled(), setPrefs({ showInfo: !prefs.showInfo }));
      else if (ctrl && (k === "w" || k === "W")) (handled(), void appWindow?.close());
      else if (k === "F11" || (!ctrl && (k === "f" || k === "F"))) (handled(), void toggleFullscreen());
      else if (k === "F5") (handled(), slideshow ? setSlideshow(false) : startSlideshow());
      else if (k === "Escape" && (fullscreen || slideshow)) (handled(), void toggleFullscreen(false));
      else if (k === " " && file?.kind === "video") (handled(), stage.current?.togglePlay());
      else if (k === " " && slideshow) (handled(), slideNext());
    },
    [settingsOpen, go, goTo, sorted.length, rotate, remove, copy, pickFile, setPrefs, prefs.showInfo, toggleFullscreen, slideshow, startSlideshow, fullscreen, file, slideNext],
  );

  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onKey]);

  // Botones laterales del ratón (atrás/adelante) = anterior/siguiente.
  useEffect(() => {
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3) (e.preventDefault(), go(-1));
      else if (e.button === 4) (e.preventDefault(), go(1));
    };
    window.addEventListener("mouseup", onMouse);
    return () => window.removeEventListener("mouseup", onMouse);
  }, [go]);

  const onScale = useCallback((scale: number, fitted: boolean) => setZoom({ scale, fitted }), []);
  const onMeta = useCallback((m: MediaMeta | null) => setMeta(m), []);
  const onVideoEnded = useCallback(() => slideshow && slideNext(), [slideshow, slideNext]);

  // --- menús -------------------------------------------------------------------------------

  const zoomMenu = (owner: HTMLElement) => {
    const levels = [0.25, 0.5, 1, 2, 4, 8];
    menu.toggle({
      label: "Zoom",
      owner,
      anchor: { type: "below", rect: owner.getBoundingClientRect() },
      entries: [
        { kind: "item", label: "Ajustar a la ventana", shortcut: "Ctrl+0", checked: zoom.fitted, onSelect: () => stage.current?.fit() },
        { kind: "item", label: "Tamaño real", shortcut: "Ctrl+1", checked: !zoom.fitted && Math.abs(zoom.scale - 1) < 0.001, onSelect: () => stage.current?.actualSize() },
        { kind: "separator" },
        ...levels.map<MenuEntry>((l) => ({
          kind: "item",
          label: formatPercent(l),
          checked: !zoom.fitted && Math.abs(zoom.scale - l) < 0.001,
          onSelect: () => stage.current?.setScale(l),
        })),
      ],
    });
  };

  const moreMenu = (owner: HTMLElement) => {
    const disabled = !file;
    menu.toggle({
      label: "Más opciones",
      owner,
      anchor: { type: "below", rect: owner.getBoundingClientRect() },
      entries: [
        { kind: "item", label: "Abrir…", icon: <FolderOpen20Regular />, shortcut: "Ctrl+O", onSelect: () => void pickFile() },
        { kind: "item", label: "Abrir con…", icon: <Open20Regular />, disabled, onSelect: openWith },
        { kind: "item", label: "Mostrar en la carpeta", icon: <FolderOpen20Regular />, disabled, onSelect: reveal },
        { kind: "separator" },
        { kind: "item", label: "Copiar", icon: <Copy20Regular />, shortcut: "Ctrl+C", disabled, onSelect: () => void copy() },
        { kind: "item", label: "Girar a la izquierda", icon: <ArrowRotateCounterclockwise20Regular />, shortcut: "Ctrl+Mayús+R", disabled: file?.kind !== "image", onSelect: () => void rotate(false) },
        { kind: "item", label: "Establecer como fondo", icon: <ImageMultiple20Regular />, disabled: file?.kind !== "image", onSelect: wallpaper },
        { kind: "item", label: "Imprimir…", icon: <Print20Regular />, shortcut: "Ctrl+P", disabled: file?.kind !== "image", onSelect: () => window.print() },
        { kind: "separator" },
        { kind: "item", label: "Tira de miniaturas", checked: prefs.showFilmstrip, onSelect: () => {
            setHudHidden(false);
            setPrefs({ showFilmstrip: !prefs.showFilmstrip });
          } },
        { kind: "item", label: "Opciones", icon: <Settings20Regular />, onSelect: () => setSettingsOpen(true) },
      ],
    });
  };

  // --- interfaz --------------------------------------------------------------------------------

  const chromeHidden = fullscreen && idle;
  const isDefault = defaults ? defaults.images && defaults.videos : true;

  const empty = (
    <div className="empty">
      <Image24Regular className="empty-icon" aria-hidden />
      <h1 className="empty-title">{loading ? "Abriendo…" : dir ? "No quedan fotos ni vídeos en esta carpeta" : "Abre una foto o un vídeo"}</h1>
      {!loading && (
        <>
          <p className="empty-text">También puedes arrastrarlo a esta ventana. Las demás fotos y vídeos de su carpeta aparecen en la tira de abajo.</p>
          <div className="empty-actions">
            <button type="button" className="button button--primary" onClick={() => void pickFile()}>
              Abrir archivo
            </button>
            {!isDefault && (
              <button type="button" className="button" onClick={() => void makeDefault()}>
                Hacer predeterminada
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );

  return (
    <div
      className={`app${fullscreen ? " is-fullscreen" : ""}${chromeHidden ? " is-idle" : ""}${slideshow ? " is-slideshow" : ""}`}
      data-backdrop={prefs.backdrop}
    >
      {!fullscreen && (
        <header className="titlebar">
          <div className="titlebar-title" data-tauri-drag-region>
            <span className="titlebar-mark" aria-hidden />
            <span className="titlebar-name" data-tauri-drag-region>
              {file ? file.name : "Visor de fotos"}
            </span>
            {file && sorted.length > 1 && (
              <span className="titlebar-count num" data-tauri-drag-region>
                {index + 1} / {sorted.length}
              </span>
            )}
          </div>
          <WindowControls />
        </header>
      )}

      {!slideshow && (
        <div className="commandbar" role="toolbar" aria-label="Acciones">
          <button type="button" className="command command--icon" aria-label="Alejar" title="Alejar (−)" disabled={!file || file.kind !== "image"} onClick={() => stage.current?.zoomOut()}>
            <ZoomOut20Regular />
          </button>
          <button
            type="button"
            className="command zoom-level num"
            aria-label="Nivel de zoom"
            title="Nivel de zoom"
            disabled={!file || file.kind !== "image"}
            onClick={(e) => zoomMenu(e.currentTarget)}
          >
            {file?.kind === "image" ? formatPercent(zoom.scale) : "—"}
          </button>
          <button type="button" className="command command--icon" aria-label="Acercar" title="Acercar (+)" disabled={!file || file.kind !== "image"} onClick={() => stage.current?.zoomIn()}>
            <ZoomIn20Regular />
          </button>
          <button type="button" className="command command--icon" aria-label="Ajustar a la ventana" title="Ajustar a la ventana (Ctrl+0)" disabled={!file || file.kind !== "image" || zoom.fitted} onClick={() => stage.current?.fit()}>
            <ZoomFit20Regular />
          </button>
          <span className="commandbar-separator" />
          <button type="button" className="command command--icon" aria-label="Girar" title="Girar a la derecha (Ctrl+R)" disabled={file?.kind !== "image"} onClick={() => void rotate(true)}>
            <ArrowRotateClockwise20Regular />
          </button>
          <button type="button" className="command command--icon command--danger" aria-label="Eliminar" title="Eliminar (Supr)" disabled={!file} onClick={() => void remove()}>
            <Delete20Regular />
          </button>
          <span className="commandbar-spacer" />
          <button
            type="button"
            className={`command command--icon${prefs.showInfo ? " is-pressed" : ""}`}
            aria-label="Información"
            aria-pressed={prefs.showInfo}
            title="Información (Ctrl+I)"
            disabled={!file}
            onClick={() => setPrefs({ showInfo: !prefs.showInfo })}
          >
            <Info20Regular />
          </button>
          <button type="button" className="command command--icon" aria-label="Presentación" title="Presentación (F5)" disabled={!file} onClick={startSlideshow}>
            <SlideMultiple20Regular />
          </button>
          <button
            type="button"
            className="command command--icon"
            aria-label={fullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
            title={fullscreen ? "Salir de pantalla completa (Esc)" : "Pantalla completa (F11)"}
            onClick={() => void toggleFullscreen()}
          >
            {fullscreen ? <FullScreenMinimize20Regular /> : <FullScreenMaximize20Regular />}
          </button>
          <button type="button" className="command command--icon" aria-label="Más opciones" title="Más opciones" onClick={(e) => moreMenu(e.currentTarget)}>
            <MoreHorizontal20Regular />
          </button>
        </div>
      )}

      <main className="workspace">
        <Stage
          ref={stage}
          file={file}
          version={version}
          prefs={prefs}
          canPrev={canPrev}
          canNext={canNext}
          onPrev={() => go(-1)}
          onNext={() => go(1)}
          onScale={onScale}
          onMeta={onMeta}
          onVideoEnded={onVideoEnded}
          onOpenWith={openWith}
          onReveal={reveal}
          hudHidden={hudHidden}
          onToggleHud={() => setHudHidden((h) => !h)}
          fullscreen={fullscreen}
          onToggleFullscreen={() => void toggleFullscreen()}
          onTrimmed={showTrimmed}
          onLoopChange={(videoLoop) => setPrefs({ videoLoop })}
          empty={empty}
        />
        {file && prefs.showInfo && !slideshow && <InfoPanel file={file} meta={meta} onClose={() => setPrefs({ showInfo: false })} onReveal={reveal} />}
      </main>

      {prefs.showFilmstrip && !slideshow && sorted.length > 1 && (
        <div className={`strip-wrap${hudHidden ? " is-hidden" : ""}`} aria-hidden={hudHidden}>
          <div className="strip-inner">
            <Filmstrip files={sorted} index={index} onSelect={goTo} />
          </div>
        </div>
      )}

      {slideshow && (
        <div className="slideshow-bar">
          <Play20Regular aria-hidden />
          <span className="num">
            {index + 1} / {sorted.length}
          </span>
          <button type="button" className="button" onClick={() => void toggleFullscreen(false)}>
            Salir (Esc)
          </button>
        </div>
      )}

      {settingsOpen && <SettingsDialog prefs={prefs} onChange={setPrefs} onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}
