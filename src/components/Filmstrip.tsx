import { Image20Regular, Play16Filled, Video20Regular } from "@fluentui/react-icons";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { thumbnailUrl } from "../lib/thumbnails";
import type { MediaFile } from "../lib/types";

const ITEM = 64;
const GAP = 4;
const STEP = ITEM + GAP;
const OVERSCAN = 6;

interface Props {
  files: MediaFile[];
  index: number;
  onSelect: (index: number) => void;
}

/**
 * La tira de miniaturas: solo se pintan las que se ven (una carpeta de miles
 * de fotos se recorre igual de fluida) y la actual queda centrada.
 */
export function Filmstrip({ files, index, onSelect }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ left: 0, width: 0 });

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const update = () => setView({ left: el.scrollLeft, width: el.clientWidth });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    update();
    return () => observer.disconnect();
  }, []);

  // Centrar la actual. Si está lejos, sin animación: cruzar cientos de
  // miniaturas deslizándose marea y tarda.
  useEffect(() => {
    const el = scroller.current;
    if (!el || index < 0) return;
    const target = index * STEP + ITEM / 2 - el.clientWidth / 2 + GAP;
    const far = Math.abs(target - el.scrollLeft) > el.clientWidth * 1.5;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: Math.max(0, target), behavior: far || reduced || document.documentElement.dataset.input === "keyboard" ? "auto" : "smooth" });
  }, [index, files.length]);

  const first = Math.max(0, Math.floor(view.left / STEP) - OVERSCAN);
  const last = Math.min(files.length - 1, Math.ceil((view.left + view.width) / STEP) + OVERSCAN);
  const visible = [];
  for (let i = first; i <= last; i++) visible.push(i);

  return (
    <div
      ref={scroller}
      className="filmstrip"
      role="listbox"
      aria-label="Fotos y vídeos de la carpeta"
      aria-orientation="horizontal"
      onScroll={(e) => setView({ left: e.currentTarget.scrollLeft, width: e.currentTarget.clientWidth })}
      onWheel={(e) => {
        // La rueda vertical desplaza la tira en horizontal.
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
      }}
    >
      <div className="filmstrip-track" style={{ width: files.length * STEP + GAP }}>
        {visible.map((i) => (
          <Thumb key={files[i].path} file={files[i]} left={GAP + i * STEP} selected={i === index} onClick={() => onSelect(i)} />
        ))}
      </div>
    </div>
  );
}

const Thumb = memo(function Thumb({ file, left, selected, onClick }: { file: MediaFile; left: number; selected: boolean; onClick: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    setUrl(null);
    setLoaded(false);
    // Un instante de espera: al pasar rápido por la tira no se piden las que solo cruzan.
    const t = window.setTimeout(() => {
      void thumbnailUrl(file.path, file.modified).then((u) => alive && setUrl(u));
    }, 60);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [file.path, file.modified]);

  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      className={`thumb${selected ? " is-selected" : ""}`}
      style={{ left }}
      title={file.name}
      tabIndex={-1}
      onClick={onClick}
    >
      {url ? (
        <img src={url} alt="" draggable={false} className={loaded ? "is-loaded" : undefined} onLoad={() => setLoaded(true)} onError={() => setUrl(null)} />
      ) : (
        <span className="thumb-fallback" aria-hidden>
          {file.kind === "video" ? <Video20Regular /> : <Image20Regular />}
        </span>
      )}
      {file.kind === "video" && (
        <span className="thumb-play" aria-hidden>
          <Play16Filled />
        </span>
      )}
    </button>
  );
});
