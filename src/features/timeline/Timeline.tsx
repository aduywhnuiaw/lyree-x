import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  Flag,
  Magnet,
  MousePointer2,
  Pause,
  Play,
  Redo2,
  Repeat,
  Scissors,
  SkipBack,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { saveProjectPatch } from "../../lib/projectStore";
import { formatTimecode } from "../../lib/time";
import { isTauri } from "../../lib/tauri";
import {
  LANE_HEIGHT,
  RULER_HEIGHT,
  SNAP_MODES,
  type Clip,
  type MediaLike,
  type SnapMode,
  type TimelineDoc,
  type TimelineSettings,
  type Track,
  barDuration,
  beatDuration,
  contentDuration,
  defaultSettings,
  defaultTracks,
  emptyDoc,
  maxEnd,
  newId,
  overlapsOnTrack,
  snapStep,
  snapTime,
  stressDoc,
} from "./types";

type Tool = "select" | "blade";
type DragMode = "move" | "trim-start" | "trim-end";

type ClipDrag = {
  mode: DragMode;
  clipId: string;
  startX: number;
  originalDoc: TimelineDoc;
  originals: Clip[];
  primary: Clip;
  changed: boolean;
};

type MarqueeRect = { x: number; y: number; width: number; height: number };
type MarqueeDrag = {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  active: boolean;
};

type TimelineProps = {
  onOpenTimings: () => void;
};

const MIN_ZOOM = 8;
const MAX_ZOOM = 240;
const MIN_CLIP = 0.1;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) {
    return false;
  }
  const tag = element.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    element.isContentEditable
  );
}

function isButtonTarget(target: EventTarget | null): boolean {
  return (target as HTMLElement | null)?.tagName === "BUTTON";
}

const Waveform = memo(function Waveform({ peaks }: { peaks?: number[] }) {
  const data = useMemo(() => {
    const source =
      peaks && peaks.length > 1
        ? peaks
        : Array.from({ length: 64 }, (_, index) => 0.3 + 0.35 * Math.abs(Math.sin(index * 0.7)));
    const step = Math.max(1, Math.floor(source.length / 64));
    const sampled = source.filter((_, index) => index % step === 0).slice(0, 64);
    const max = Math.max(0.001, ...sampled);
    return sampled.map((value) => clamp(value / max, 0.04, 1));
  }, [peaks]);

  const width = Math.max(2, data.length);
  const top = data
    .map((value, index) => `${(index / (width - 1)) * 100},${50 - value * 42}`)
    .join(" ");
  const bottom = [...data]
    .reverse()
    .map((value, index) => `${100 - (index / (width - 1)) * 100},${50 + value * 42}`)
    .join(" ");

  return (
    <svg className="tl-wave" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polygon points={`0,50 ${top} 100,50 ${bottom}`} />
    </svg>
  );
});

type ClipViewProps = {
  clip: Clip;
  zoom: number;
  selected: boolean;
  locked: boolean;
  onPointerDown: (event: React.PointerEvent<HTMLElement>, clip: Clip, mode: DragMode) => void;
};

const ClipView = memo(function ClipView({
  clip,
  zoom,
  selected,
  locked,
  onPointerDown,
}: ClipViewProps) {
  const width = Math.max(6, clip.duration * zoom);
  return (
    <div
      className={`tl-clip ${clip.kind} ${selected ? "selected" : ""} ${locked ? "locked" : ""}`}
      style={{ left: clip.start * zoom, width }}
      data-clip-id={clip.id}
      data-media-id={clip.mediaId ?? ""}
      data-start={clip.start}
      data-duration={clip.duration}
      data-track={clip.trackId}
      onPointerDown={(event) => onPointerDown(event, clip, "move")}
    >
      {clip.kind === "video" && clip.filmstrip && clip.filmstrip.length > 0 ? (
        <div className="tl-filmstrip">
          {clip.filmstrip.map((frame) => (
            <img
              key={frame}
              src={convertFileSrc(frame)}
              alt=""
              draggable={false}
              loading="lazy"
            />
          ))}
        </div>
      ) : clip.thumbnail ? (
        <img
          className="tl-clip-image"
          src={convertFileSrc(clip.thumbnail)}
          alt=""
          draggable={false}
          loading="lazy"
        />
      ) : null}

      {clip.kind === "audio" && <Waveform peaks={clip.waveform} />}
      {clip.kind === "text" && <span className="tl-clip-text">{clip.text || clip.name}</span>}
      {clip.kind !== "text" && <span className="tl-clip-label">{clip.name}</span>}

      <span
        className="tl-trim tl-trim-left"
        onPointerDown={(event) => onPointerDown(event, clip, "trim-start")}
      />
      <span
        className="tl-trim tl-trim-right"
        onPointerDown={(event) => onPointerDown(event, clip, "trim-end")}
      />
    </div>
  );
});

export function Timeline({ onOpenTimings }: TimelineProps) {
  const [doc, setDocState] = useState<TimelineDoc>(() => emptyDoc());
  const docRef = useRef(doc);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selectedRef = useRef(selected);
  const [playhead, setPlayheadState] = useState(0);
  const playheadRef = useRef(0);
  const [tool, setTool] = useState<Tool>("select");
  const [playing, setPlaying] = useState(false);
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null);
  const [, setHistoryVersion] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const pastRef = useRef<TimelineDoc[]>([]);
  const futureRef = useRef<TimelineDoc[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lanesRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const dragRef = useRef<ClipDrag | null>(null);
  const marqueeRef = useRef<MarqueeDrag | null>(null);
  const settingsTimer = useRef<number | undefined>(undefined);
  const activeAudioClipRef = useRef<string | null>(null);
  const persistEnabledRef = useRef(true);
  const loadTokenRef = useRef(0);
  const clipPointerRef = useRef<
    (event: React.PointerEvent<HTMLElement>, clip: Clip, mode: DragMode) => void
  >(() => undefined);
  clipPointerRef.current = beginClipPointer;
  const stableClipPointer = useCallback(
    (event: React.PointerEvent<HTMLElement>, clip: Clip, mode: DragMode) => {
      clipPointerRef.current(event, clip, mode);
    },
    [],
  );

  const zoom = doc.settings.zoom;
  const width = contentDuration(doc) * zoom;

  useEffect(() => {
    docRef.current = doc;
  }, [doc]);

  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  useEffect(() => {
    playheadRef.current = playhead;
  }, [playhead]);

  useEffect(() => {
    return () => {
      if (settingsTimer.current !== undefined) {
        window.clearTimeout(settingsTimer.current);
      }
    };
  }, []);

  function setPlayheadSafe(value: number) {
    const next = Math.max(0, value);
    playheadRef.current = next;
    setPlayheadState(next);
  }

  async function persistDoc(next: TimelineDoc) {
    if (!isTauri() || !persistEnabledRef.current) {
      return;
    }
    await saveProjectPatch({ timeline: next });
  }

  function loadDoc(next: TimelineDoc) {
    const normalized: TimelineDoc = {
      ...next,
      markers: next.markers ?? [],
      tracks: next.tracks?.length ? next.tracks : defaultTracks(),
      settings: { ...defaultSettings(), ...(next.settings ?? {}) },
      clips: (next.clips ?? []).map((clip) =>
        clip.kind === "image" ? { ...clip, sourceDuration: undefined } : clip,
      ),
    };
    docRef.current = normalized;
    setDocState(normalized);
    pastRef.current = [];
    futureRef.current = [];
    setHistoryVersion((value) => value + 1);
    const emptySelection = new Set<string>();
    selectedRef.current = emptySelection;
    setSelected(emptySelection);
    setPlayheadSafe(0);
  }

  function previewDoc(next: TimelineDoc) {
    docRef.current = next;
    setDocState(next);
  }

  function commit(next: TimelineDoc) {
    const previous = docRef.current;
    pastRef.current = [...pastRef.current.slice(-99), previous];
    futureRef.current = [];
    docRef.current = next;
    setDocState(next);
    setHistoryVersion((value) => value + 1);
    void persistDoc(next);
  }

  function finishDrag(original: TimelineDoc) {
    pastRef.current = [...pastRef.current.slice(-99), original];
    futureRef.current = [];
    setHistoryVersion((value) => value + 1);
    void persistDoc(docRef.current);
  }

  function undo() {
    const previous = pastRef.current.pop();
    if (!previous) {
      return;
    }
    futureRef.current.push(docRef.current);
    docRef.current = previous;
    setDocState(previous);
    setHistoryVersion((value) => value + 1);
    void persistDoc(previous);
  }

  function redo() {
    const next = futureRef.current.pop();
    if (!next) {
      return;
    }
    pastRef.current.push(docRef.current);
    docRef.current = next;
    setDocState(next);
    setHistoryVersion((value) => value + 1);
    void persistDoc(next);
  }

  function updateSettings(patch: Partial<TimelineSettings>) {
    const next: TimelineDoc = {
      ...docRef.current,
      settings: { ...docRef.current.settings, ...patch },
    };
    docRef.current = next;
    setDocState(next);
    const keys = Object.keys(patch);
    if (keys.length === 1 && keys[0] === "zoom") {
      if (settingsTimer.current !== undefined) {
        window.clearTimeout(settingsTimer.current);
      }
      settingsTimer.current = window.setTimeout(() => {
        // Persist the document as it exists when the timer fires, not a stale snapshot.
        void persistDoc(docRef.current);
      }, 300);
      return;
    }
    if (settingsTimer.current !== undefined) {
      window.clearTimeout(settingsTimer.current);
      settingsTimer.current = undefined;
    }
    void persistDoc(next);
  }

  function addMediaToTimeline(item: MediaLike, at?: number) {
    const current = docRef.current;
    const track = current.tracks.find(
      (candidate) => candidate.kind === (item.kind === "audio" ? "audio" : "video"),
    );
    if (!track || track.locked || track.hidden) {
      return;
    }

    const clipDuration =
      item.kind === "image" ? 3 : Math.max(0.5, item.duration ?? 4);
    const sourceDuration =
      item.kind !== "image" && item.duration !== null && item.duration > 0
        ? item.duration
        : undefined;
    const clip: Clip = {
      id: newId(item.kind),
      trackId: track.id,
      kind: item.kind,
      name: item.name,
      start: Math.max(0, at ?? playheadRef.current),
      duration: clipDuration,
      offset: 0,
      sourceDuration,
      mediaId: item.id,
      path: item.path,
      thumbnail: item.thumbnail,
      filmstrip: item.filmstrip,
      waveform: item.waveform,
    };
    commit({ ...current, clips: [...current.clips, clip] });
    const selection = new Set([clip.id]);
    selectedRef.current = selection;
    setSelected(selection);
  }

  function toggleTrack(trackId: string, key: "muted" | "solo" | "locked" | "hidden") {
    const current = docRef.current;
    const next: TimelineDoc = {
      ...current,
      tracks: current.tracks.map((track) =>
        track.id === trackId ? { ...track, [key]: !track[key] } : track,
      ),
    };
    commit(next);
  }

  function selectAll() {
    const selection = new Set(docRef.current.clips.map((clip) => clip.id));
    selectedRef.current = selection;
    setSelected(selection);
  }

  function addMarker() {
    const current = docRef.current;
    const time = round(playheadRef.current);
    if (current.markers.some((marker) => Math.abs(marker.time - time) < 0.01)) {
      return;
    }
    const nextNumber =
      current.markers.reduce((max, item) => {
        const number = Number.parseInt(item.label.replace(/\D/g, ""), 10);
        return Number.isFinite(number) ? Math.max(max, number) : max;
      }, 0) + 1;
    const marker = {
      id: newId("marker"),
      time,
      label: `M${nextNumber}`,
    };
    commit({
      ...current,
      markers: [...current.markers, marker].sort((a, b) => a.time - b.time),
    });
  }

  function removeMarker(id: string) {
    const current = docRef.current;
    commit({
      ...current,
      markers: current.markers.filter((marker) => marker.id !== id),
    });
  }

  function lockedTrackIds(current: TimelineDoc): Set<string> {
    return new Set(
      current.tracks.filter((track) => track.locked).map((track) => track.id),
    );
  }

  function deleteSelected() {
    const ids = selectedRef.current;
    if (ids.size === 0) {
      return;
    }
    const current = docRef.current;
    const locked = lockedTrackIds(current);
    const remaining = current.clips.filter(
      (clip) => !ids.has(clip.id) || locked.has(clip.trackId),
    );
    if (remaining.length === current.clips.length) {
      return;
    }
    commit({ ...current, clips: remaining });
    const emptySelection = new Set<string>();
    selectedRef.current = emptySelection;
    setSelected(emptySelection);
  }

  function duplicateSelected() {
    const ids = selectedRef.current;
    const current = docRef.current;
    const locked = lockedTrackIds(current);
    const source = current.clips.filter(
      (clip) => ids.has(clip.id) && !locked.has(clip.trackId),
    );
    if (source.length === 0) {
      return;
    }
    const copies = source.map((clip) => ({
      ...clip,
      id: newId(clip.kind),
      start: round(clip.start + clip.duration + 0.05),
    }));
    commit({ ...docRef.current, clips: [...docRef.current.clips, ...copies] });
    const selection = new Set(copies.map((clip) => clip.id));
    selectedRef.current = selection;
    setSelected(selection);
  }

  function splitClipAt(clip: Clip, time: number): boolean {
    const end = clip.start + clip.duration;
    if (time <= clip.start + 0.04 || time >= end - 0.04) {
      return false;
    }
    const leftDuration = time - clip.start;
    const left: Clip = { ...clip, duration: leftDuration };
    const right: Clip = {
      ...clip,
      id: newId(clip.kind),
      start: time,
      duration: end - time,
      offset: clip.offset + leftDuration,
    };
    const next: TimelineDoc = {
      ...docRef.current,
      clips: docRef.current.clips.flatMap((candidate) =>
        candidate.id === clip.id ? [left, right] : [candidate],
      ),
    };
    commit(next);
    return true;
  }

  function splitAtPlayhead() {
    const time = playheadRef.current;
    const current = docRef.current;
    const locked = lockedTrackIds(current);
    const editable = current.clips.filter((clip) => !locked.has(clip.trackId));
    const inside = (clip: Clip) => time > clip.start + 0.04 && time < clip.start + clip.duration - 0.04;
    let targets = editable.filter((clip) => selectedRef.current.has(clip.id) && inside(clip));
    if (targets.length === 0) {
      targets = editable.filter(inside);
    }
    if (targets.length === 0) {
      return;
    }

    const replacements = new Map<string, Clip[]>();
    for (const clip of targets) {
      const leftDuration = time - clip.start;
      replacements.set(clip.id, [
        { ...clip, duration: leftDuration },
        {
          ...clip,
          id: newId(clip.kind),
          start: time,
          duration: clip.start + clip.duration - time,
          offset: clip.offset + leftDuration,
        },
      ]);
    }
    const next: TimelineDoc = {
      ...current,
      clips: current.clips.flatMap((clip) => replacements.get(clip.id) ?? [clip]),
    };
    commit(next);
  }

  function audioClipAt(position: number): Clip | undefined {
    const current = docRef.current;
    const track = audioTrackFor(current);
    if (!track) {
      return undefined;
    }
    return current.clips.find(
      (candidate) =>
        candidate.trackId === track.id &&
        candidate.path &&
        position >= candidate.start - 0.001 &&
        position < candidate.start + candidate.duration,
    );
  }

  function startAudioAt(position: number) {
    const clip = audioClipAt(position);
    const audio = audioRef.current;
    if (!clip?.path || !audio) {
      activeAudioClipRef.current = null;
      return;
    }
    activeAudioClipRef.current = clip.id;
    audio.src = convertFileSrc(clip.path);
    try {
      audio.currentTime = clip.offset + Math.max(0, position - clip.start);
    } catch {
      // The element may still be loading; the playback tick retries.
    }
    void audio.play().catch(() => undefined);
  }

  function togglePlay() {
    if (playing) {
      activeAudioClipRef.current = null;
      setPlaying(false);
      return;
    }
    if (playheadRef.current >= Math.max(0.5, maxEnd(docRef.current)) - 0.02) {
      setPlayheadSafe(0);
    }
    startAudioAt(playheadRef.current);
    setPlaying(true);
  }

  function stopToStart() {
    activeAudioClipRef.current = null;
    setPlaying(false);
    setPlayheadSafe(0);
  }

  function stepFrame(direction: number) {
    activeAudioClipRef.current = null;
    setPlaying(false);
    setPlayheadSafe(playheadRef.current + direction / docRef.current.settings.fps);
  }

  function audioTrackFor(current: TimelineDoc): Track | undefined {
    const solos = current.tracks.some((track) => track.kind === "audio" && track.solo);
    return current.tracks.find(
      (track) => track.kind === "audio" && !track.muted && (!solos || track.solo),
    );
  }

  function followPlayhead(position: number) {
    const scroll = scrollRef.current;
    if (!scroll) {
      return;
    }
    const x = position * docRef.current.settings.zoom;
    const margin = 80;
    if (x < scroll.scrollLeft + 40 || x > scroll.scrollLeft + scroll.clientWidth - margin) {
      scroll.scrollLeft = Math.max(0, x - scroll.clientWidth / 3);
    }
  }

  useEffect(() => {
    if (!playing) {
      audioRef.current?.pause();
      return;
    }

    let frame = 0;
    let last = performance.now();
    let activeClipId: string | null = activeAudioClipRef.current;

    const tick = (now: number) => {
      const current = docRef.current;
      const end = Math.max(0.5, maxEnd(current));
      let position = playheadRef.current;
      const clip = audioClipAt(position);
      const audio = audioRef.current;

      if (clip?.path && audio) {
        if (activeClipId !== clip.id) {
          activeClipId = clip.id;
          activeAudioClipRef.current = clip.id;
          audio.src = convertFileSrc(clip.path);
          try {
            audio.currentTime = clip.offset + Math.max(0, position - clip.start);
          } catch {
            // Metadata may not be ready yet; the next tick retries via play state.
          }
          void audio.play().catch(() => undefined);
        }
        if (!audio.paused && Number.isFinite(audio.currentTime)) {
          position = clip.start + Math.max(0, audio.currentTime - clip.offset);
        } else {
          position += (now - last) / 1000;
        }
      } else {
        activeClipId = null;
        activeAudioClipRef.current = null;
        audio?.pause();
        position += (now - last) / 1000;
      }

      last = now;

      if (position >= end) {
        if (current.settings.loop) {
          position = 0;
          activeClipId = null;
          activeAudioClipRef.current = null;
          audio?.pause();
        } else {
          activeAudioClipRef.current = null;
          setPlayheadSafe(end);
          setPlaying(false);
          return;
        }
      }

      setPlayheadSafe(position);
      if (current.settings.follow) {
        followPlayhead(position);
      }
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      activeAudioClipRef.current = null;
      audioRef.current?.pause();
    };
    // Playback reads docRef and refs; it must not restart on every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll) {
      return;
    }
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) {
        event.preventDefault();
        zoomBy(event.deltaY < 0 ? 1.15 : 1 / 1.15);
        return;
      }
      if (event.shiftKey) {
        event.preventDefault();
        scroll.scrollLeft += event.deltaY;
      }
    };
    scroll.addEventListener("wheel", onWheel, { passive: false });
    return () => scroll.removeEventListener("wheel", onWheel);
    // zoomBy reads docRef/playheadRef and is safe to capture once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) {
        return;
      }
      if (document.querySelector('[data-state="open"][role="dialog"]')) {
        return;
      }
      if (event.key === " " && isButtonTarget(event.target)) {
        return;
      }
      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;

      if (event.key === " ") {
        event.preventDefault();
        togglePlay();
      } else if (mod && key === "z" && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if ((mod && key === "z" && event.shiftKey) || (mod && key === "y")) {
        event.preventDefault();
        redo();
      } else if (mod && key === "a") {
        event.preventDefault();
        selectAll();
      } else if (mod && key === "d") {
        event.preventDefault();
        duplicateSelected();
      } else if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        deleteSelected();
      } else if (key === "m" && !mod) {
        event.preventDefault();
        addMarker();
      } else if (key === "s" && !mod) {
        event.preventDefault();
        splitAtPlayhead();
      } else if (key === "b" && !mod) {
        setTool("blade");
      } else if (key === "v" && !mod) {
        setTool("select");
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        stepFrame(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        stepFrame(1);
      } else if (event.key === "Escape") {
        const emptySelection = new Set<string>();
        selectedRef.current = emptySelection;
        setSelected(emptySelection);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing]);

  useEffect(() => {
    const onProject = (event: Event) => {
      const state = (
        event as CustomEvent<{
          media?: MediaLike[];
          timeline?: TimelineDoc | null;
        }>
      ).detail;
      loadTokenRef.current += 1;
      persistEnabledRef.current = true;
      if (state?.timeline) {
        loadDoc(state.timeline);
      } else {
        const empty = emptyDoc();
        loadDoc(empty);
        void persistDoc(empty);
      }
    };
    const onAdd = (event: Event) => {
      const detail = (event as CustomEvent<{ media?: MediaLike }>).detail;
      if (detail?.media) {
        addMediaToTimeline(detail.media);
      }
    };
    const onRelinked = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          oldId?: string;
          oldPath?: string;
          media?: MediaLike;
        }>
      ).detail;
      if (!detail?.media) {
        return;
      }
      let changed = false;
      const clips = docRef.current.clips.map((clip) => {
        if (
          clip.mediaId !== detail.oldId &&
          clip.path !== detail.oldPath
        ) {
          return clip;
        }
        changed = true;
        return {
          ...clip,
          mediaId: detail.media?.id,
          path: detail.media?.path,
          name: detail.media?.name ?? clip.name,
          thumbnail: detail.media?.thumbnail,
          filmstrip: detail.media?.filmstrip,
          waveform: detail.media?.waveform,
          sourceDuration:
            detail.media && detail.media.duration !== null && detail.media.duration > 0
              ? detail.media.duration
              : undefined,
        };
      });
      if (changed) {
        commit({ ...docRef.current, clips });
      }
    };

    window.addEventListener("lyree:project-loaded", onProject);
    window.addEventListener("lyree:add-clip", onAdd);
    window.addEventListener("lyree:media-relinked", onRelinked);

    const stress = import.meta.env.DEV
      ? Number(new URLSearchParams(window.location.search).get("timelineStress"))
      : 0;
    if (stress > 0) {
      persistEnabledRef.current = false;
      loadDoc(stressDoc(Math.min(300, stress)));
      return () => {
        window.removeEventListener("lyree:project-loaded", onProject);
        window.removeEventListener("lyree:add-clip", onAdd);
        window.removeEventListener("lyree:media-relinked", onRelinked);
      };
    }

    let cancelled = false;
    const loadToken = loadTokenRef.current;
    persistEnabledRef.current = true;
    if (isTauri()) {
      void invoke<{ media?: MediaLike[]; timeline?: TimelineDoc | null } | null>(
        "load_project_state",
      )
        .then((state) => {
          if (cancelled || loadToken !== loadTokenRef.current) {
            return;
          }
          if (state?.timeline) {
            loadDoc(state.timeline);
          } else {
            const empty = emptyDoc();
            loadDoc(empty);
            void persistDoc(empty);
          }
        })
        .catch(() => {
          if (!cancelled) {
            loadDoc(emptyDoc());
          }
        });
    } else {
      loadDoc(emptyDoc());
    }

    return () => {
      cancelled = true;
      window.removeEventListener("lyree:project-loaded", onProject);
      window.removeEventListener("lyree:add-clip", onAdd);
        window.removeEventListener("lyree:media-relinked", onRelinked);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function timeFromClientX(clientX: number): number {
    const lanes = lanesRef.current;
    if (!lanes) {
      return 0;
    }
    const rect = lanes.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left) / docRef.current.settings.zoom);
  }

  function beginScrub(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    setPlaying(false);
    setPlayheadSafe(timeFromClientX(event.clientX));

    const pointerId = event.pointerId;
    const captureTarget = event.currentTarget;
    try {
      captureTarget.setPointerCapture(pointerId);
    } catch {
      // Best-effort.
    }

    const onMove = (moveEvent: PointerEvent) => {
      setPlayheadSafe(timeFromClientX(moveEvent.clientX));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", onUp);
      try {
        captureTarget.releasePointerCapture(pointerId);
      } catch {
        // Capture may already be gone.
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("blur", onUp);
  }

  function buildDragDoc(state: ClipDrag, dx: number, alt: boolean): TimelineDoc | null {
    const { originalDoc, primary, mode } = state;
    const activeZoom = originalDoc.settings.zoom;
    const selectedIds = new Set(state.originals.map((clip) => clip.id));

    if (mode === "move") {
      let start = primary.start + dx;
      const minStart = Math.min(...state.originals.map((clip) => clip.start));
      start = Math.max(0, start);

      if (!alt) {
        const snappedStart = snapTime(originalDoc, start, {
          pxPerSecond: activeZoom,
          excludeClipIds: selectedIds,
          playhead: playheadRef.current,
          markers: originalDoc.markers.map((marker) => marker.time),
        });
        const snappedEnd =
          snapTime(originalDoc, start + primary.duration, {
            pxPerSecond: activeZoom,
            excludeClipIds: selectedIds,
            playhead: playheadRef.current,
            markers: originalDoc.markers.map((marker) => marker.time),
          }) - primary.duration;
        start =
          Math.abs(snappedStart - start) <= Math.abs(snappedEnd - start)
            ? snappedStart
            : snappedEnd;
      }

      let delta = start - primary.start;
      if (minStart + delta < 0) {
        delta = -minStart;
      }
      if (Math.abs(delta) < 0.00001) {
        return null;
      }
      return {
        ...originalDoc,
        clips: originalDoc.clips.map((clip) =>
          selectedIds.has(clip.id)
            ? { ...clip, start: round(Math.max(0, clip.start + delta)) }
            : clip,
        ),
      };
    }

    const end = primary.start + primary.duration;
    if (mode === "trim-start") {
      const minStart = Math.max(0, primary.start - primary.offset);
      let start = clamp(primary.start + dx, minStart, end - MIN_CLIP);
      if (!alt) {
        start = snapTime(originalDoc, start, {
          pxPerSecond: activeZoom,
          excludeClipIds: selectedIds,
          playhead: playheadRef.current,
          markers: originalDoc.markers.map((marker) => marker.time),
        });
      }
      start = clamp(start, minStart, end - MIN_CLIP);
      const duration = Math.max(MIN_CLIP, end - start);
      return {
        ...originalDoc,
        clips: originalDoc.clips.map((clip) =>
          clip.id === primary.id
            ? {
                ...clip,
                start: round(start),
                duration: round(duration),
                offset: round(primary.offset + (start - primary.start)),
              }
            : clip,
        ),
      };
    }

    const sourceLimit = primary.kind === "image" ? undefined : primary.sourceDuration;
    let nextEnd = end + dx;
    if (sourceLimit !== undefined) {
      nextEnd = Math.min(nextEnd, primary.start + sourceLimit - primary.offset);
    }
    nextEnd = Math.max(primary.start + MIN_CLIP, nextEnd);
    if (!alt) {
      nextEnd = snapTime(originalDoc, nextEnd, {
        pxPerSecond: activeZoom,
        excludeClipIds: selectedIds,
        playhead: playheadRef.current,
        markers: originalDoc.markers.map((marker) => marker.time),
      });
    }
    if (sourceLimit !== undefined) {
      nextEnd = Math.min(nextEnd, primary.start + sourceLimit - primary.offset);
    }
    nextEnd = Math.max(primary.start + MIN_CLIP, nextEnd);
    return {
      ...originalDoc,
      clips: originalDoc.clips.map((clip) =>
        clip.id === primary.id
          ? { ...clip, duration: round(nextEnd - primary.start) }
          : clip,
      ),
    };
  }

  function beginClipPointer(
    event: React.PointerEvent<HTMLElement>,
    clip: Clip,
    mode: DragMode,
  ) {
    const track = docRef.current.tracks.find((candidate) => candidate.id === clip.trackId);
    if (!track || track.locked) {
      return;
    }

    if (tool === "blade" && mode === "move") {
      event.preventDefault();
      event.stopPropagation();
      const rect = event.currentTarget.getBoundingClientRect();
      splitClipAt(clip, clip.start + (event.clientX - rect.left) / docRef.current.settings.zoom);
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    if (event.shiftKey && mode === "move") {
      const next = new Set(selectedRef.current);
      if (next.has(clip.id)) {
        next.delete(clip.id);
      } else {
        next.add(clip.id);
      }
      selectedRef.current = next;
      setSelected(next);
      return;
    }

    let selection = selectedRef.current;
    if (!selection.has(clip.id)) {
      selection = mode === "move" && event.shiftKey ? selection : new Set([clip.id]);
      selectedRef.current = selection;
      setSelected(selection);
    }
    if (mode !== "move") {
      selection = new Set([clip.id]);
      selectedRef.current = selection;
      setSelected(selection);
    }

    const originals = docRef.current.clips.filter((candidate) => selection.has(candidate.id));
    const state: ClipDrag = {
      mode,
      clipId: clip.id,
      startX: event.clientX,
      originalDoc: docRef.current,
      originals: mode === "move" ? originals : [clip],
      primary: clip,
      changed: false,
    };
    dragRef.current = state;
    setDragActive(true);

    const pointerId = event.pointerId;
    const captureTarget = event.currentTarget;
    try {
      captureTarget.setPointerCapture(pointerId);
    } catch {
      // Pointer capture is best-effort; window listeners still handle the drag.
    }

    const onMove = (moveEvent: PointerEvent) => {
      const active = dragRef.current;
      if (!active) {
        return;
      }
      const dx = (moveEvent.clientX - active.startX) / active.originalDoc.settings.zoom;
      const next = buildDragDoc(active, dx, moveEvent.altKey);
      if (next) {
        previewDoc(next);
        active.changed = true;
      }
    };
    const onUp = () => {
      const active = dragRef.current;
      dragRef.current = null;
      setDragActive(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", onUp);
      try {
        captureTarget.releasePointerCapture(pointerId);
      } catch {
        // Capture may already be gone after a cancel or blur.
      }
      if (active?.changed) {
        finishDrag(active.originalDoc);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("blur", onUp);
  }

  function normalizeMarquee(drag: MarqueeDrag): MarqueeRect {
    return {
      x: Math.min(drag.startX, drag.currentX),
      y: Math.min(drag.startY, drag.currentY),
      width: Math.abs(drag.currentX - drag.startX),
      height: Math.abs(drag.currentY - drag.startY),
    };
  }

  function beginLanePointer(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || event.target !== event.currentTarget) {
      return;
    }
    event.preventDefault();
    setPlaying(false);
    const lanes = lanesRef.current;
    if (!lanes) {
      return;
    }
    const initialRect = lanes.getBoundingClientRect();
    const startX = event.clientX - initialRect.left;
    const startY = event.clientY - initialRect.top;
    setPlayheadSafe(Math.max(0, startX / docRef.current.settings.zoom));
    const drag: MarqueeDrag = {
      startX,
      startY,
      currentX: startX,
      currentY: startY,
      active: false,
    };
    marqueeRef.current = drag;

    const pointerId = event.pointerId;
    const captureTarget = event.currentTarget;
    try {
      captureTarget.setPointerCapture(pointerId);
    } catch {
      // Best-effort.
    }

    const onMove = (moveEvent: PointerEvent) => {
      const active = marqueeRef.current;
      if (!active) {
        return;
      }
      const moveRect = lanes.getBoundingClientRect();
      const currentX = moveEvent.clientX - moveRect.left;
      const currentY = moveEvent.clientY - moveRect.top;
      const isActive = Math.hypot(currentX - active.startX, currentY - active.startY) > 4;
      const next = { ...active, currentX, currentY, active: isActive };
      marqueeRef.current = next;
      setMarquee(isActive ? normalizeMarquee(next) : null);
    };
    const onUp = () => {
      const active = marqueeRef.current;
      marqueeRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", onUp);
      try {
        captureTarget.releasePointerCapture(pointerId);
      } catch {
        // Capture may already be gone.
      }
      setMarquee(null);
      if (!active) {
        return;
      }
      if (!active.active) {
        if (!event.shiftKey) {
          const emptySelection = new Set<string>();
          selectedRef.current = emptySelection;
          setSelected(emptySelection);
        }
        return;
      }

      const selectionRect = normalizeMarquee(active);
      const current = docRef.current;
      const next = new Set<string>();
      for (const clip of current.clips) {
        const trackIndex = current.tracks.findIndex((track) => track.id === clip.trackId);
        if (trackIndex < 0 || current.tracks[trackIndex].hidden) {
          continue;
        }
        const clipRect = {
          x: clip.start * current.settings.zoom,
          y: trackIndex * LANE_HEIGHT,
          width: clip.duration * current.settings.zoom,
          height: LANE_HEIGHT,
        };
        if (
          clipRect.x < selectionRect.x + selectionRect.width &&
          clipRect.x + clipRect.width > selectionRect.x &&
          clipRect.y < selectionRect.y + selectionRect.height &&
          clipRect.y + clipRect.height > selectionRect.y
        ) {
          next.add(clip.id);
        }
      }
      selectedRef.current = next;
      setSelected(next);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("blur", onUp);
  }

  function zoomBy(factor: number) {
    const current = docRef.current.settings.zoom;
    const next = clamp(current * factor, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(next - current) < 0.001) {
      return;
    }
    const anchor = playheadRef.current;
    updateSettings({ zoom: next });
    requestAnimationFrame(() => {
      const scroll = scrollRef.current;
      if (scroll) {
        scroll.scrollLeft = Math.max(0, anchor * next - scroll.clientWidth * 0.35);
      }
    });
  }

  const rulerMarks = useMemo(() => {
    const bar = barDuration(doc.settings);
    const barPx = bar * zoom;
    const stepBars = barPx >= 56 ? 1 : Math.ceil(56 / Math.max(1, barPx));
    const marks: { bar: number; time: number }[] = [];
    const totalBars = Math.ceil(contentDuration(doc) / bar);
    for (let barIndex = 0; barIndex < totalBars; barIndex += stepBars) {
      marks.push({ bar: barIndex + 1, time: barIndex * bar });
    }
    return marks;
  }, [doc, zoom]);

  const beatPx = beatDuration(doc.settings) * zoom;
  const barPx = barDuration(doc.settings) * zoom;
  const stepPx = Math.max(6, snapStep(doc.settings) * zoom);
  const laneBackground = {
    backgroundImage:
      "linear-gradient(to right, rgba(255,255,255,0.075) 1px, transparent 1px), linear-gradient(to right, rgba(255,255,255,0.026) 1px, transparent 1px)",
    backgroundSize: `${Math.max(12, barPx)}px 100%, ${doc.settings.snap === "off" ? Math.max(12, beatPx) : stepPx}px 100%`,
  };

  return (
    <section className={`timeline tl-timeline ${dragActive ? "dragging" : ""}`}>
      <div className="timeline-toolbar tl-toolbar">
        <div className="tool-group">
          <button
            className="icon-button"
            type="button"
            aria-label="Отменить"
            onClick={undo}
            disabled={pastRef.current.length === 0}
          >
            <Undo2 size={16} />
          </button>
          <button
            className="icon-button"
            type="button"
            aria-label="Повторить"
            onClick={redo}
            disabled={futureRef.current.length === 0}
          >
            <Redo2 size={16} />
          </button>
          <span className="tool-divider" />
          <button
            className={`icon-button ${tool === "select" ? "active" : ""}`}
            type="button"
            aria-label="Выделение"
            onClick={() => setTool("select")}
          >
            <MousePointer2 size={16} />
          </button>
          <button
            className={`icon-button ${tool === "blade" ? "active" : ""}`}
            type="button"
            aria-label="Ножницы"
            onClick={() => setTool("blade")}
          >
            <Scissors size={16} />
          </button>
          <button
            className="icon-button"
            type="button"
            aria-label="Продублировать"
            onClick={duplicateSelected}
            disabled={selected.size === 0}
          >
            <Copy size={16} />
          </button>
          <button
            className="icon-button"
            type="button"
            aria-label="Удалить"
            onClick={deleteSelected}
            disabled={selected.size === 0}
          >
            <Trash2 size={16} />
          </button>
          <span className="tool-divider" />
          <button
            className="icon-button"
            type="button"
            aria-label="Добавить маркер"
            title="Добавить маркер (M)"
            onClick={addMarker}
          >
            <Flag size={15} />
          </button>
        </div>

        <div className="tool-group">
          <label className="tl-snap">
            <Magnet size={14} />
            <select
              value={doc.settings.snap}
              onChange={(event) => updateSettings({ snap: event.target.value as SnapMode })}
              aria-label="Шаг привязки"
            >
              {SNAP_MODES.map((mode) => (
                <option key={mode.value} value={mode.value}>
                  {mode.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="tool-group tl-zoom-group">
          <button className="icon-button" type="button" aria-label="Уменьшить" onClick={() => zoomBy(1 / 1.2)}>
            <ZoomOut size={15} />
          </button>
          <span className="mono tl-zoom-value">{Math.round(zoom)}</span>
          <button className="icon-button" type="button" aria-label="Увеличить" onClick={() => zoomBy(1.2)}>
            <ZoomIn size={15} />
          </button>
        </div>

        <div className="tool-group">
          <button
            className={`tool-pill tl-toggle ${doc.settings.follow ? "active" : ""}`}
            type="button"
            onClick={() => updateSettings({ follow: !doc.settings.follow })}
            title="Следовать за плейхедом"
          >
            <Crosshair size={14} /> Follow
          </button>
          <button
            className={`tool-pill tl-toggle ${doc.settings.loop ? "active" : ""}`}
            type="button"
            onClick={() => updateSettings({ loop: !doc.settings.loop })}
            title="Зациклить воспроизведение"
          >
            <Repeat size={14} /> Loop
          </button>
        </div>

        <div className="tool-group tl-transport">
          <button className="icon-button" type="button" aria-label="В начало" onClick={stopToStart}>
            <SkipBack size={16} />
          </button>
          <button className="icon-button" type="button" aria-label="Кадр назад" onClick={() => stepFrame(-1)}>
            <ChevronLeft size={16} />
          </button>
          <button
            className={`play-button tl-play ${playing ? "playing" : ""}`}
            type="button"
            aria-label={playing ? "Пауза" : "Играть"}
            onClick={togglePlay}
          >
            {playing ? <Pause size={17} /> : <Play size={17} />}
          </button>
          <button className="icon-button" type="button" aria-label="Кадр вперёд" onClick={() => stepFrame(1)}>
            <ChevronRight size={16} />
          </button>
          <span className="mono tl-time">{formatTimecode(playhead)}</span>
        </div>

        <div className="tool-group bpm-group">
          <button className="tool-pill bpm-pill" type="button" aria-label="BPM" title="BPM появится в Stage 4">
            <Activity size={14} />
            <span className="mono">{doc.settings.bpm} BPM</span>
          </button>
          <button className="tool-pill timings-trigger" type="button" onClick={onOpenTimings}>
            <Clock3 size={14} /> Timings
          </button>
        </div>

        <div className="timeline-status">
          <span className="mono">{formatTimecode(playhead, false)}</span>
          <span className="mono muted">{formatTimecode(maxEnd(doc), false)}</span>
          <span className="mono">{doc.settings.beatsPerBar}/4</span>
          <span className="mono muted">{doc.settings.fps} fps</span>
        </div>
      </div>

      <div className="timeline-body tl-body">
        <div className="tl-labels">
          <div className="tl-label-spacer" style={{ height: RULER_HEIGHT }} />
          {doc.tracks.map((track) => {
            const trackClips = doc.clips.filter((clip) => clip.trackId === track.id);
            return (
              <div
                className={`tl-track-label ${track.hidden ? "hidden" : ""}`}
                style={{ height: LANE_HEIGHT }}
                key={track.id}
              >
                <span className={`tl-track-color tl-track-${track.kind}`} />
                <div className="tl-track-copy">
                  <span className="tl-track-name">{track.name}</span>
                  <span className="mono tl-track-count">{trackClips.length}</span>
                </div>
                <div className="tl-track-controls">
                  <button
                    type="button"
                    className={`track-btn ${track.muted ? "active" : ""}`}
                    aria-label={`Mute ${track.name}`}
                    onClick={() => toggleTrack(track.id, "muted")}
                  >
                    M
                  </button>
                  <button
                    type="button"
                    className={`track-btn ${track.solo ? "active" : ""}`}
                    aria-label={`Solo ${track.name}`}
                    onClick={() => toggleTrack(track.id, "solo")}
                  >
                    S
                  </button>
                  <button
                    type="button"
                    className={`track-btn ${track.locked ? "active" : ""}`}
                    aria-label={`Lock ${track.name}`}
                    onClick={() => toggleTrack(track.id, "locked")}
                  >
                    L
                  </button>
                  <button
                    type="button"
                    className={`track-btn ${track.hidden ? "active" : ""}`}
                    aria-label={`Hide ${track.name}`}
                    onClick={() => toggleTrack(track.id, "hidden")}
                  >
                    {track.hidden ? <EyeOff size={11} /> : <Eye size={11} />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="tl-scroll" ref={scrollRef}>
          <div
            className="tl-content"
            style={{ width: Math.max(width, 640), height: RULER_HEIGHT + doc.tracks.length * LANE_HEIGHT }}
          >
            <div className="tl-ruler" onPointerDown={beginScrub}>
              {rulerMarks.map((mark) => (
                <div className="tl-ruler-mark" key={mark.bar} style={{ left: mark.time * zoom }}>
                  <span className="tl-ruler-bar mono">{mark.bar}</span>
                  <span className="tl-ruler-time mono">{formatTimecode(mark.time, false)}</span>
                </div>
              ))}
              {doc.markers.map((marker) => (
                <button
                  className="tl-marker"
                  key={marker.id}
                  type="button"
                  style={{ left: marker.time * zoom }}
                  title={`${marker.label} · ${formatTimecode(marker.time)} · двойной клик удаляет`}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => setPlayheadSafe(marker.time)}
                  onDoubleClick={() => removeMarker(marker.id)}
                >
                  <span className="tl-marker-label mono">{marker.label}</span>
                </button>
              ))}
            </div>

            <div
              className="tl-lanes"
              ref={lanesRef}
              style={{ height: doc.tracks.length * LANE_HEIGHT }}
            >
              {doc.tracks.map((track) => {
                const trackClips = doc.clips.filter((clip) => clip.trackId === track.id);
                return (
                  <div
                    key={track.id}
                    className={`tl-lane tl-${track.kind}`}
                    style={{ height: LANE_HEIGHT, ...laneBackground }}
                    onPointerDown={beginLanePointer}
                  >
                    {!track.hidden &&
                      trackClips.map((clip) => (
                        <ClipView
                          key={clip.id}
                          clip={clip}
                          zoom={zoom}
                          selected={selected.has(clip.id)}
                          locked={track.locked}
                          onPointerDown={stableClipPointer}
                        />
                      ))}
                    {!track.hidden &&
                      overlapsOnTrack(trackClips).map((region, index) => (
                        <div
                          className="tl-overlap"
                          key={`${track.id}-overlap-${index}`}
                          style={{
                            left: region.start * zoom,
                            width: Math.max(3, (region.end - region.start) * zoom),
                          }}
                          title="Transition placeholder"
                        >
                          ×
                        </div>
                      ))}
                  </div>
                );
              })}

              {doc.clips.length === 0 && (
                <div className="tl-empty-hint">
                  Перетащи медиа из пула или нажми <b>+</b> в строке ассета
                </div>
              )}

              {marquee && (
                <div
                  className="tl-marquee"
                  style={{
                    left: marquee.x,
                    top: marquee.y,
                    width: marquee.width,
                    height: marquee.height,
                  }}
                />
              )}

              <div className="tl-playhead" style={{ left: playhead * zoom }}>
                <span className="tl-playhead-grip" />
              </div>
            </div>
          </div>
        </div>
      </div>

      <audio ref={audioRef} className="tl-audio-element" preload="auto" />
    </section>
  );
}
