import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  Ban,
  Film,
  FolderOpen,
  Image as ImageIcon,
  LoaderCircle,
  Music2,
  Save,
  Star,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { formatTimecode } from "../../lib/time";
import { isTauri } from "../../lib/tauri";

type MediaKind = "video" | "audio" | "image";

type MediaItem = {
  id: string;
  path: string;
  name: string;
  kind: MediaKind;
  duration: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  thumbnail: string | null;
  proxy?: string | null;
  filmstrip?: string[];
  waveform?: number[];
  vfr?: boolean;
};

function meta(item: MediaItem): string {
  const duration = item.duration !== null ? formatTimecode(item.duration, false) : "--:--";
  const resolution = item.width && item.height ? `${item.width}×${item.height}` : "";
  const fps = item.fps ? `${item.fps.toFixed(2)} fps` : "";
  const vfr = item.vfr ? "VFR" : "";
  return [duration, resolution, fps, vfr].filter(Boolean).join(" · ");
}

function kindIcon(kind: MediaKind) {
  if (kind === "audio") {
    return <Music2 size={18} />;
  }
  if (kind === "image") {
    return <ImageIcon size={18} />;
  }
  return <Film size={18} />;
}

export function MediaPanel() {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [banned, setBanned] = useState<Set<string>>(new Set());

  const totalDuration = useMemo(
    () => items.reduce((sum, item) => sum + (item.duration ?? 0), 0),
    [items],
  );

  useEffect(() => {
    if (!isTauri()) {
      return;
    }
    void invoke<{ media?: MediaItem[] } | null>("load_project_state")
      .then((state) => {
        if (state?.media) {
          setItems(state.media);
        }
      })
      .catch(() => {
        // A missing or stale autosave must not block a fresh session.
      });
  }, []);

  async function persist(next: MediaItem[]) {
    if (!isTauri()) {
      return;
    }
    await invoke("save_project_state", {
      state: { version: 1, media: next },
    });
  }

  async function importFolder() {
    if (!isTauri()) {
      setError("Импорт доступен в Tauri-приложении.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const sample = import.meta.env.DEV
        ? new URLSearchParams(window.location.search).get("mediaSample")
        : null;
      const selected = sample
        ? [sample]
        : await open({
            directory: true,
            multiple: true,
            title: "Импорт медиа",
          });
      const paths = selected === null ? [] : Array.isArray(selected) ? selected : [selected];
      if (paths.length === 0) {
        return;
      }

      const imported = await invoke<MediaItem[]>("import_media", { paths });
      const merged = new Map(items.map((item) => [item.path, item]));
      for (const item of imported) {
        merged.set(item.path, item);
      }
      const next = [...merged.values()];
      setItems(next);
      await persist(next);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }

  async function saveProject() {
    const target = await save({
      title: "Сохранить проект",
      defaultPath: "lyree-project.lyrx",
      filters: [{ name: "Lyree X project", extensions: ["lyrx"] }],
    });
    if (!target) {
      return;
    }
    try {
      await invoke("save_project_to", {
        path: target,
        state: { version: 2, media: items },
      });
    } catch (cause) {
      setError(String(cause));
    }
  }

  async function openProject() {
    const source = await open({
      title: "Открыть проект",
      multiple: false,
      filters: [{ name: "Lyree X project", extensions: ["lyrx"] }],
    });
    if (!source) {
      return;
    }
    try {
      const state = await invoke<{ media?: MediaItem[] }>("load_project_from", {
        path: Array.isArray(source) ? source[0] : source,
      });
      if (state.media) {
        setItems(state.media);
      }
    } catch (cause) {
      setError(String(cause));
    }
  }

  function toggle(setter: typeof setFavorites, id: string) {
    setter((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  return (
    <div className="media-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Library</p>
          <h2>Media</h2>
        </div>
        <div className="media-head-actions">
          <button className="icon-button" type="button" title="Открыть проект" onClick={() => void openProject()} aria-label="Открыть проект">
            <FolderOpen size={14} />
          </button>
          <button className="icon-button" type="button" title="Сохранить проект" onClick={() => void saveProject()} aria-label="Сохранить проект">
            <Save size={14} />
          </button>
          <span className="mono muted">{items.length}</span>
        </div>
      </div>

      <button className="primary wide" type="button" onClick={() => void importFolder()} disabled={busy}>
        {busy ? <LoaderCircle size={16} className="spin" /> : <FolderOpen size={16} />}
        {busy ? "Importing…" : "Import folder"}
      </button>

      {error && <div className="media-error">{error}</div>}

      <div className="media-summary">
        <span className="field-label">Pool</span>
        <span className="mono muted">
          {items.length} assets · {formatTimecode(totalDuration, false)}
        </span>
      </div>

      <div className="media-list">
        {items.length === 0 ? (
          <div className="media-empty">
            <Film size={24} />
            <strong>No media yet</strong>
            <span>Import a folder of clips, images or audio.</span>
          </div>
        ) : (
          items.map((item) => {
            const isBanned = banned.has(item.id);
            const isFavorite = favorites.has(item.id);
            return (
              <div className={`media-item ${isBanned ? "banned" : ""}`} key={item.id}>
                <div className="media-thumb">
                  {item.filmstrip && item.filmstrip.length > 0 ? (
                    <div className="media-filmstrip">
                      {item.filmstrip.map((frame) => (
                        <img key={frame} src={convertFileSrc(frame)} alt="" loading="lazy" />
                      ))}
                    </div>
                  ) : item.kind === "audio" && item.waveform && item.waveform.length > 0 ? (
                    <div className="media-waveform" aria-hidden="true">
                      {item.waveform
                        .filter((_, index) => index % 4 === 0)
                        .map((peak, index) => (
                          <i
                            key={`${item.id}-peak-${index}`}
                            style={{ height: `${Math.max(3, peak * 30)}px` }}
                          />
                        ))}
                    </div>
                  ) : item.thumbnail ? (
                    <img src={convertFileSrc(item.thumbnail)} alt="" loading="lazy" />
                  ) : (
                    <span className="media-thumb-icon">{kindIcon(item.kind)}</span>
                  )}
                </div>
                <div className="media-info">
                  <span className="media-name" title={item.name}>
                    {item.name}
                  </span>
                  <span className="media-meta mono">{meta(item)}</span>
                </div>
                <div className="media-actions">
                  <button
                    className={`icon-button ${isFavorite ? "active" : ""}`}
                    type="button"
                    aria-label={`В избранное ${item.name}`}
                    onClick={() => toggle(setFavorites, item.id)}
                  >
                    <Star size={13} />
                  </button>
                  <button
                    className={`icon-button ${isBanned ? "active danger-hover" : "danger-hover"}`}
                    type="button"
                    aria-label={`Исключить ${item.name}`}
                    onClick={() => toggle(setBanned, item.id)}
                  >
                    <Ban size={13} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
