import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Film,
  FolderOpen,
  Image as ImageIcon,
  LoaderCircle,
  Music2,
  Star,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  getEnabledMenuItems,
  handleMenuNavigation,
  menuTabExitTarget,
} from "../../lib/focusNavigation";
import { saveProjectPatch } from "../../lib/projectStore";
import { formatTimecode } from "../../lib/time";
import { isTauri } from "../../lib/tauri";
import { pluralRu, pluralizeRu } from "../../lib/plural";
import { mediaRowKeyAction, mediaRowLabel } from "./mediaRowKeys";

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
  const [favorites, setFavorites] = useState<string[]>([]);
  const [banned, setBanned] = useState<Set<string>>(new Set());
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [skipped, setSkipped] = useState<{ name: string; error: string }[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [sceneBusy, setSceneBusy] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mediaMenu, setMediaMenu] = useState<{ x: number; y: number; item: MediaItem } | null>(
    null,
  );
  const itemsRef = useRef<MediaItem[]>([]);
  const busyRef = useRef(false);
  const loadTokenRef = useRef(0);
  const mediaPanelRef = useRef<HTMLDivElement | null>(null);
  const mediaMenuRef = useRef<HTMLDivElement | null>(null);
  const mediaMenuReturnFocusRef = useRef<HTMLElement | null>(null);

  function closeMediaMenu(restoreFocus = false) {
    setMediaMenu(null);
    if (!restoreFocus) {
      mediaMenuReturnFocusRef.current = null;
      return;
    }
    const target = mediaMenuReturnFocusRef.current;
    mediaMenuReturnFocusRef.current = null;
    if (target && target.isConnected) {
      target.focus({ preventScroll: true });
    } else {
      mediaPanelRef.current?.focus({ preventScroll: true });
    }
  }

  function openMediaMenu(
    item: MediaItem,
    x: number,
    y: number,
    opener: HTMLElement | null,
  ) {
    mediaMenuReturnFocusRef.current =
      opener && opener !== document.body ? opener : null;
    setMediaMenu({ x, y, item });
  }

  const totalDuration = useMemo(
    () => items.reduce((sum, item) => sum + (item.duration ?? 0), 0),
    [items],
  );

  const favoriteIds = useMemo(() => new Set(favorites), [favorites]);

  const orderedItems = useMemo(
    () =>
      [...items].sort((left, right) => {
        const leftIndex = favorites.indexOf(left.id);
        const rightIndex = favorites.indexOf(right.id);
        if (leftIndex >= 0 && rightIndex >= 0) {
          return leftIndex - rightIndex;
        }
        if (leftIndex >= 0) {
          return -1;
        }
        if (rightIndex >= 0) {
          return 1;
        }
        return 0;
      }),
    [items, favorites],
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
    void invoke<{
      media?: MediaItem[];
      favorites?: string[];
      banned?: string[];
    } | null>("load_project_state")
      .then((state) => {
        if (cancelled || loadToken !== loadTokenRef.current) {
          return;
        }
        if (state?.media) {
          itemsRef.current = state.media;
          setItems(state.media);
          setFavorites(state.favorites ?? []);
          setBanned(new Set(state.banned ?? []));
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
      const state = (
        event as CustomEvent<{
          media?: MediaItem[];
          favorites?: string[];
          banned?: string[];
        }>
      ).detail;
      loadTokenRef.current += 1;
      if (state?.media) {
        itemsRef.current = state.media;
        setItems(state.media);
        setFavorites(state.favorites ?? []);
        setBanned(new Set(state.banned ?? []));
        void refreshMissing(state.media);
      }
    };
    window.addEventListener("lyree:project-loaded", handleProject);
    return () => window.removeEventListener("lyree:project-loaded", handleProject);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!mediaMenu) {
      return;
    }
    getEnabledMenuItems(mediaMenuRef.current)[0]?.focus?.();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMediaMenu(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mediaMenu]);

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
    window.dispatchEvent(new Event("lyree:media-changed"));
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
      filters: [{ name: "Медиа", extensions: mediaExtensions }],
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
      const nextFavorites = favorites.map((id) =>
        id === item.id ? replacement.id : id,
      );
      const nextBanned = new Set(banned);
      if (nextBanned.has(item.id)) {
        nextBanned.delete(item.id);
        nextBanned.add(replacement.id);
      }
      setFavorites(nextFavorites);
      setBanned(nextBanned);
      persistLists(nextFavorites, nextBanned);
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

  function beginMediaDrag(event: React.PointerEvent<HTMLDivElement>, item: MediaItem) {
    if (event.button !== 0) {
      return;
    }
    const target = event.target as HTMLElement;
    if (target.closest("button")) {
      return;
    }
    const startX = event.clientX;
    const startY = event.clientY;
    let started = false;
    let onMove: (moveEvent: PointerEvent) => void = () => undefined;
    let onUp: () => void = () => undefined;
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    onMove = (moveEvent: PointerEvent) => {
      if (started || Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 5) {
        return;
      }
      started = true;
      cleanup();
      window.dispatchEvent(
        new CustomEvent("lyree:media-drag-start", {
          detail: { media: item, x: moveEvent.clientX, y: moveEvent.clientY },
        }),
      );
    };
    onUp = () => cleanup();
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function persistLists(nextFavorites: string[], nextBanned: Set<string>) {
    if (!isTauri()) {
      return;
    }
    void saveProjectPatch({
      favorites: nextFavorites,
      banned: [...nextBanned],
    }).then(() => window.dispatchEvent(new Event("lyree:media-changed")));
  }

  function toggleFavorite(id: string) {
    const next = favorites.includes(id)
      ? favorites.filter((favorite) => favorite !== id)
      : [id, ...favorites];
    setFavorites(next);
    persistLists(next, banned);
  }

  function toggleBanned(id: string) {
    const next = new Set(banned);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setBanned(next);
    persistLists(favorites, next);
  }

  return (
    <div ref={mediaPanelRef} tabIndex={-1} className="media-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Библиотека</p>
          <h2>Медиа</h2>
        </div>
        <span className="mono muted">{items.length}</span>
      </div>

      <button className="primary wide" type="button" onClick={() => void importFolder()} disabled={busy}>
        {busy ? <LoaderCircle size={16} className="spin" /> : <FolderOpen size={16} />}
        {busy ? "Импорт…" : "Импорт папки"}
      </button>

      {busy && (
        <div className="import-progress" role="status" aria-live="polite">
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

      {error && (
        <div className="media-error" role="alert">
          {error}
        </div>
      )}
      {skipped.length > 0 && (
        <div
          className="media-warning"
          role="status"
          aria-live="polite"
          title={skipped.map((item) => `${item.name}: ${item.error}`).join("\n")}
        >
          Пропущено файлов: {skipped.length}
        </div>
      )}

      <div className="media-summary">
        <span className="field-label">Пул</span>
        <span className="mono muted">
          {pluralizeRu(items.length, "актив", "актива", "активов")} ·{" "}
          {formatTimecode(totalDuration, false)}
        </span>
      </div>

      <div className="media-list" role={items.length > 0 ? "list" : undefined}>
        {items.length === 0 ? (
          <div className="media-empty">
            <Film size={24} />
            <strong>Медиа пока нет</strong>
            <span>
              Импортируйте папку, перетащите файлы или перетащите активы на
              таймлайн. Правый клик по активу — действия.
            </span>
          </div>
        ) : (
          orderedItems.map((item) => {
            const isBanned = banned.has(item.id);
            const isFavorite = favoriteIds.has(item.id);
            const isMissing = missing.has(item.path);
            const duration = item.duration ?? 0;
            return (
              <div
                role="listitem"
                tabIndex={0}
                aria-label={mediaRowLabel(item.name, meta(item), {
                  banned: isBanned,
                  missing: isMissing,
                })}
                aria-current={selectedId === item.id ? "true" : undefined}
                title="Enter — добавить на таймлайн · Пробел — выбрать · Shift+F10 — действия"
                className={`media-item ${isBanned ? "banned" : ""} ${isMissing ? "missing" : ""} ${
                  selectedId === item.id ? "selected" : ""
                }`}
                key={item.id}
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest("button")) {
                    return;
                  }
                  setSelectedId(item.id);
                }}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) {
                    return;
                  }
                  const action = mediaRowKeyAction(event.key, event.shiftKey);
                  if (!action) {
                    return;
                  }
                  // Keep Space/Enter/context keys from reaching the global
                  // timeline hotkeys (Space toggles playback on window).
                  event.preventDefault();
                  event.stopPropagation();
                  if (action === "menu") {
                    const rect = event.currentTarget.getBoundingClientRect();
                    openMediaMenu(
                      item,
                      rect.left + 24,
                      Math.min(rect.bottom, window.innerHeight - 8),
                      event.currentTarget,
                    );
                  } else if (action === "add") {
                    addToTimeline(item);
                  } else {
                    setSelectedId(item.id);
                  }
                }}
                onPointerDown={(event) => {
                  if (!isMissing) {
                    beginMediaDrag(event, item);
                  }
                }}
                onDoubleClick={() => addToTimeline(item)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const active = document.activeElement;
                  const opener =
                    active instanceof HTMLElement && active !== document.body
                      ? active
                      : (event.currentTarget as HTMLElement);
                  openMediaMenu(item, event.clientX, event.clientY, opener);
                }}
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
                    {isMissing && <span className="media-badge missing">Нет файла</span>}
                    {item.scenes && item.scenes.length > 0 && (
                      <span
                        className="media-badge scene"
                        title={pluralizeRu(item.scenes.length, "сцена", "сцены", "сцен")}
                      >
                        {item.scenes.length}{" "}
                        {pluralRu(item.scenes.length, "сцена", "сцены", "сцен")}
                      </span>
                    )}
                  </div>
                  <span className="media-meta mono">{meta(item)}</span>
                </div>
                <div className="media-actions">
                  <button
                    className={`icon-button ${isFavorite ? "active" : ""}`}
                    type="button"
                    aria-label={`В избранное ${item.name}`}
                    title={isFavorite ? "Убрать из избранного" : "В избранное"}
                    onClick={() => toggleFavorite(item.id)}
                  >
                    <Star size={13} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {mediaMenu && (
        <>
          <div
            className="tl-menu-backdrop"
            onMouseDown={() => closeMediaMenu()}
            onContextMenu={(event) => event.preventDefault()}
          />
          <div
            ref={mediaMenuRef}
            className="tl-context-menu"
            role="menu"
            aria-label="Действия с активом"
            style={{
              left: Math.min(mediaMenu.x, Math.max(8, window.innerWidth - 224)),
              top: Math.min(mediaMenu.y, Math.max(8, window.innerHeight - 260)),
            }}
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                closeMediaMenu(true);
              } else if (event.key === "Tab") {
                // Close on Tab and continue to the adjacent tabbable control
                // instead of trapping focus inside the menu.
                event.preventDefault();
                event.stopPropagation();
                const opener = mediaMenuReturnFocusRef.current;
                const target = menuTabExitTarget(
                  event.currentTarget,
                  opener,
                  event.shiftKey,
                  mediaPanelRef.current,
                );
                closeMediaMenu(true);
                (target ?? opener)?.focus({ preventScroll: true });
              } else if (handleMenuNavigation(event.currentTarget, event.key)) {
                event.preventDefault();
                event.stopPropagation();
              }
            }}
          >
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              disabled={missing.has(mediaMenu.item.path)}
              onClick={() => {
                addToTimeline(mediaMenu.item);
                closeMediaMenu(true);
              }}
            >
              Добавить на таймлайн
            </button>
            {mediaMenu.item.kind === "video" && (
              <button
                className="tl-menu-item"
                type="button"
                role="menuitem"
                disabled={missing.has(mediaMenu.item.path) || sceneBusy === mediaMenu.item.id}
                onClick={() => {
                  void detectItemScenes(mediaMenu.item);
                  closeMediaMenu(true);
                }}
              >
                {sceneBusy === mediaMenu.item.id ? "Поиск сцен…" : "Найти сцены"}
              </button>
            )}
            <div className="tl-menu-sep" role="separator" />
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              onClick={() => {
                toggleFavorite(mediaMenu.item.id);
                closeMediaMenu(true);
              }}
            >
              {favoriteIds.has(mediaMenu.item.id) ? "Убрать из избранного" : "В избранное"}
            </button>
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              onClick={() => {
                toggleBanned(mediaMenu.item.id);
                closeMediaMenu(true);
              }}
            >
              {banned.has(mediaMenu.item.id) ? "Вернуть в пул" : "Исключить"}
            </button>
            {missing.has(mediaMenu.item.path) && (
              <>
                <div className="tl-menu-sep" role="separator" />
                <button
                  className="tl-menu-item danger"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    void relinkItem(mediaMenu.item);
                    closeMediaMenu(true);
                  }}
                >
                  Перепривязать файл…
                </button>
              </>
            )}
          </div>
        </>
      )}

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
