import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Ban,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Link2,
  LoaderCircle,
  Music2,
  Plus,
  Scissors,
  Star,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { saveProjectPatch } from "../../lib/projectStore";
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
  scenes?: number[];
};

type ImportProgress = {
  phase: "scanning" | "processing" | "done";
  current: number;
  total: number;
  name: string;
};

const mediaExtensions = [
  "mp4",
  "mov",
  "mkv",
  "webm",
  "avi",
  "m4v",
  "mpg",
  "mpeg",
  "jpg",
  "jpeg",
  "png",
  "webp",
  "bmp",
  "mp3",
  "wav",
  "flac",
  "m4a",
  "aac",
  "ogg",
];

function meta(item: MediaItem): string {
  const duration = item.duration !== null ? formatTimecode(item.duration, false) : "--:--";
  const resolution = item.width && item.height ? `${item.width}×${item.height}` : "";
  const fps = item.fps ? `${item.fps.toFixed(2)} fps` : "";
  return [duration, resolution, fps].filter(Boolean).join(" · ");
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
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [skipped, setSkipped] = useState<{ name: string; error: string }[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [sceneBusy, setSceneBusy] = useState<string | null>(null);
  const itemsRef = useRef<MediaItem[]>([]);
  const busyRef = useRef(false);
  const loadTokenRef = useRef(0);

  const totalDuration = useMemo(
    () => items.reduce((sum, item) => sum + (item.duration ?? 0), 0),
    [items],
  );

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  async function refreshMissing(next: MediaItem[]) {
    if (!isTauri()) {
      return;
    }
    try {
      const missingPaths = await invoke<string[]>("missing_media", {
        paths: next.map((item) => item.path),
      });
      setMissing(new Set(missingPaths));
    } catch {
      // Missing-file discovery is best-effort and must not block the pool.
    }
  }

  useEffect(() => {
    if (!isTauri()) {
      return;
    }
    let cancelled = false;
    const loadToken = loadTokenRef.current;
    void invoke<{ media?: MediaItem[] } | null>("load_project_state")
      .then((state) => {
        if (cancelled || loadToken !== loadTokenRef.current) {
          return;
        }
        if (state?.media) {
          itemsRef.current = state.media;
          setItems(state.media);
          void refreshMissing(state.media);
        }
      })
      .catch(() => {
        // A missing or stale autosave must not block a fresh session.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const handleProject = (event: Event) => {
      const state = (event as CustomEvent<{ media?: MediaItem[] }>).detail;
      loadTokenRef.current += 1;
      if (state?.media) {
        itemsRef.current = state.media;
        setItems(state.media);
        void refreshMissing(state.media);
      }
    };
    window.addEventListener("lyree:project-loaded", handleProject);
    return () => window.removeEventListener("lyree:project-loaded", handleProject);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isTauri()) {
      return;
    }
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen<ImportProgress>("media-import-progress", (event) => {
      setProgress(event.payload);
    }).then((stop) => {
      if (cancelled) {
        stop();
      } else {
        unlisten = stop;
      }
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) {
      return;
    }
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void listen<{ name: string; error: string }>("media-import-skipped", (event) => {
      setSkipped((current) => [...current, event.payload]);
    }).then((stop) => {
      if (cancelled) {
        stop();
      } else {
        unlisten = stop;
      }
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) {
      return;
    }
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          setDragOver(true);
          window.dispatchEvent(new Event("lyree:show-media"));
        } else if (payload.type === "leave") {
          setDragOver(false);
        } else if (payload.type === "drop") {
          setDragOver(false);
          void importPaths(payload.paths);
        }
      })
      .then((stop) => {
        if (cancelled) {
          stop();
        } else {
          unlisten = stop;
        }
      });
    return () => {
      cancelled = true;
      unlisten?.();
    };
    // The listener uses itemsRef, so it stays mounted across media changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function persist(next: MediaItem[]) {
    if (!isTauri()) {
      return;
    }
    await saveProjectPatch({ media: next });
  }

  async function importPaths(paths: string[]) {
    if (!isTauri()) {
      setError("Импорт доступен в Tauri-приложении.");
      return;
    }
    if (paths.length === 0 || busyRef.current) {
      return;
    }

    busyRef.current = true;
    setBusy(true);
    setError(null);
    setSkipped([]);
    setProgress({ phase: "scanning", current: 0, total: 0, name: "" });
    try {
      const imported = await invoke<MediaItem[]>("import_media", { paths });
      const merged = new Map(itemsRef.current.map((item) => [item.path, item]));
      for (const item of imported) {
        merged.set(item.path, item);
      }
      const next = [...merged.values()];
      itemsRef.current = next;
      setItems(next);
      await persist(next);
      await refreshMissing(next);
    } catch (cause) {
      setError(String(cause));
    } finally {
      busyRef.current = false;
      setBusy(false);
      setProgress(null);
    }
  }

  async function importFolder() {
    if (!isTauri()) {
      setError("Импорт доступен в Tauri-приложении.");
      return;
    }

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
    await importPaths(paths);
  }

  async function relinkItem(item: MediaItem) {
    const selected = await open({
      title: "Перепривязать медиа",
      multiple: false,
      filters: [{ name: "Media", extensions: mediaExtensions }],
    });
    if (!selected) {
      return;
    }
    const path = Array.isArray(selected) ? selected[0] : selected;
    try {
      const replacement = {
        ...(await invoke<MediaItem>("relink_media", { path })),
        scenes: item.scenes,
      };
      const next = itemsRef.current.map((current) =>
        current.id === item.id ? replacement : current,
      );
      itemsRef.current = next;
      setItems(next);
      setFavorites((current) => {
        if (!current.has(item.id)) {
          return current;
        }
        const updated = new Set(current);
        updated.delete(item.id);
        updated.add(replacement.id);
        return updated;
      });
      setBanned((current) => {
        if (!current.has(item.id)) {
          return current;
        }
        const updated = new Set(current);
        updated.delete(item.id);
        updated.add(replacement.id);
        return updated;
      });
      window.dispatchEvent(
        new CustomEvent("lyree:media-relinked", {
          detail: { oldId: item.id, oldPath: item.path, media: replacement },
        }),
      );
      await persist(next);
      await refreshMissing(next);
      setError(null);
    } catch (cause) {
      setError(String(cause));
    }
  }

  async function detectItemScenes(item: MediaItem) {
    if (sceneBusy) {
      return;
    }
    setSceneBusy(item.id);
    setError(null);
    try {
      const scenes = await invoke<number[]>("detect_scenes", {
        path: item.path,
        threshold: 0.3,
      });
      const next = itemsRef.current.map((current) =>
        current.id === item.id ? { ...current, scenes } : current,
      );
      itemsRef.current = next;
      setItems(next);
      await persist(next);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setSceneBusy(null);
    }
  }

  function addToTimeline(item: MediaItem) {
    window.dispatchEvent(new CustomEvent("lyree:add-clip", { detail: { media: item } }));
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
        <span className="mono muted">{items.length}</span>
      </div>

      <button className="primary wide" type="button" onClick={() => void importFolder()} disabled={busy}>
        {busy ? <LoaderCircle size={16} className="spin" /> : <FolderOpen size={16} />}
        {busy ? "Importing…" : "Import folder"}
      </button>

      {busy && (
        <div className="import-progress">
          <div className="import-progress-head">
            <span>
              {progress?.phase === "scanning"
                ? "Сканирование…"
                : progress?.phase === "done"
                  ? "Завершение…"
                  : "Импорт"}
            </span>
            <span className="mono">
              {progress && progress.total > 0 ? `${progress.current}/${progress.total}` : "…"}
            </span>
          </div>
          <div className="import-progress-track">
            <i
              style={{
                width:
                  progress && progress.total > 0
                    ? `${Math.max(4, Math.round((progress.current / progress.total) * 100))}%`
                    : "12%",
              }}
            />
          </div>
          {progress?.name && (
            <span className="import-progress-name mono" title={progress.name}>
              {progress.name}
            </span>
          )}
        </div>
      )}

      {error && <div className="media-error">{error}</div>}
      {skipped.length > 0 && (
        <div className="media-warning" title={skipped.map((item) => `${item.name}: ${item.error}`).join("\n")}>
          Пропущено файлов: {skipped.length}
        </div>
      )}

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
            <span>Import a folder or drop files into the window.</span>
          </div>
        ) : (
          items.map((item) => {
            const isBanned = banned.has(item.id);
            const isFavorite = favorites.has(item.id);
            const isMissing = missing.has(item.path);
            const duration = item.duration ?? 0;
            return (
              <div
                className={`media-item ${isBanned ? "banned" : ""} ${isMissing ? "missing" : ""}`}
                key={item.id}
                onDoubleClick={() => addToTimeline(item)}
              >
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
                  {item.scenes && item.scenes.length > 0 && duration > 0 && (
                    <div className="media-scene-marks" aria-hidden="true">
                      {item.scenes.slice(0, 200).map((time, index) => (
                        <i
                          key={`${item.id}-scene-${index}`}
                          style={{
                            left: `${Math.min(100, Math.max(0, (time / duration) * 100))}%`,
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
                <div className="media-info">
                  <div className="media-name-row">
                    <span className="media-name" title={item.name}>
                      {item.name}
                    </span>
                    {item.vfr && (
                      <span
                        className="media-badge vfr"
                        title="VFR: переменная частота кадров, для превью используется CFR-прокси 30 fps"
                      >
                        VFR
                      </span>
                    )}
                    {isMissing && <span className="media-badge missing">Missing</span>}
                    {item.scenes && item.scenes.length > 0 && (
                      <span className="media-badge scene" title={`${item.scenes.length} сцен`}>
                        {item.scenes.length} cuts
                      </span>
                    )}
                  </div>
                  <span className="media-meta mono">{meta(item)}</span>
                </div>
                <div className="media-actions">
                  {isMissing ? (
                    <button
                      className="icon-button relink"
                      type="button"
                      aria-label={`Перепривязать ${item.name}`}
                      title="Перепривязать файл"
                      onClick={() => void relinkItem(item)}
                    >
                      <Link2 size={13} />
                    </button>
                  ) : (
                    <>
                      <button
                        className="icon-button"
                        type="button"
                        aria-label={`Добавить на таймлайн ${item.name}`}
                        title="Добавить на таймлайн"
                        onClick={() => addToTimeline(item)}
                      >
                        <Plus size={13} />
                      </button>
                      {item.kind === "video" && (
                        <button
                          className="icon-button"
                          type="button"
                          aria-label={`Найти сцены ${item.name}`}
                          title="Найти сцены"
                          onClick={() => void detectItemScenes(item)}
                          disabled={sceneBusy === item.id}
                        >
                          {sceneBusy === item.id ? (
                            <LoaderCircle size={13} className="spin" />
                          ) : (
                            <Scissors size={13} />
                          )}
                        </button>
                      )}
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
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {dragOver && (
        <div className="media-drop-overlay">
          <div className="media-drop-card">
            <FolderOpen size={28} />
            <strong>Отпусти, чтобы импортировать</strong>
            <span>Видео, изображения, аудио и папки</span>
          </div>
        </div>
      )}
    </div>
  );
}
