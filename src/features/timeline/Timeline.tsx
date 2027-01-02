import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import {
  Activity,
  ArrowLeftRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Clock3,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  Flag,
  Layers,
  Magnet,
  MousePointer2,
  MoveHorizontal,
  Music2,
  Pause,
  Play,
  Redo2,
  Repeat,
  Scissors,
  SlidersHorizontal,
  SkipBack,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  publishLyricsSnapshot,
  registerLyricsActions,
  type LyricsLoopRange,
} from "../lyrics/bridge";
import {
  emptyLyrics,
  lyricId,
  reconcileLine,
  rescaleLyricLineById,
  roundMs as roundMsValue,
  shiftLyricLineById,
  updateLyricsLine,
  type LyricsDoc,
} from "../lyrics/model";
import { fromLegacyTimings } from "../lyrics/parse";
import { saveProjectPatch } from "../../lib/projectStore";
import { formatTimecode } from "../../lib/time";
import {
  getEnabledMenuItems,
  getFocusableElements,
  handleMenuNavigation,
  menuTabExitTarget,
  trapFocusIndex,
} from "../../lib/focusNavigation";
import { hasOpenDialog, isTypingTarget } from "../../lib/keyboard";
import { pluralizeRu } from "../../lib/plural";
import { isTauri } from "../../lib/tauri";
import { publishTimelineSnapshot } from "../pulse/bridge";
import { getPulsePreset } from "../pulse/presets";
import type { PulseApplyDetail } from "../pulse/types";
import {
  publishTimelineDoc,
  publishTimelinePlayhead,
  publishTimelinePlaying,
  registerTimelineTransport,
  type TimelineTransportActions,
} from "../text/bridge";
import { ClipInspector } from "./ClipInspector";
import {
  addMarkerAt,
  alignClips,
  analysisSectionsInTimeline,
  clearInOutPoints,
  clipSpeed,
  defaultOverlayRange,
  deleteClips,
  expandSelectionWithGroups,
  fitToSection,
  groupClips,
  inOutRange,
  layoutOverlayEffects,
  maxClipDuration,
  maxTransitionOverlap,
  nextClipOnTrack,
  normalizeClip,
  normalizeTimelineDoc,
  overlapRegions,
  overlayKindEnabled,
  quantizeClips,
  regroupClips,
  removeMarkerById,
  removeOverlayEffect,
  resetClipEffects,
  rippleDelete,
  rippleTrimClip,
  selectionRange,
  setClipEffects,
  setClipVolume,
  setInPoint,
  setLoopRegion,
  setLoopRegionFromContext,
  setOutPoint,
  setOverlayEffect,
  setTrackHeight,
  slipClips,
  splitClipAt as splitClipParts,
  toggleOverlayKind,
  ungroupClips,
  unlinkClipLink,
  updateClipTransition,
  validLoopRegion,
  type ClipEffectsPatch,
} from "./operations";
import {
  FX_LANE_HEIGHT,
  LANE_HEIGHT,
  MAX_TRACK_HEIGHT,
  MIN_TRACK_HEIGHT,
  OVERLAY_KINDS,
  RULER_HEIGHT,
  SNAP_MODES,
  TRANSITION_TYPES,
  type Clip,
  type MediaLike,
  type OverlayKind,
  type SnapMode,
  type TimelineDoc,
  type TimelineSettings,
  type Track,
  type Transition,
  barDuration,
  beatDuration,
  contentDuration,
  emptyDoc,
  gridStart,
  maxEnd,
  newId,
  snapStep,
  snapTime,
  stressDoc,
  totalTracksHeight,
  trackHeight,
  trackOffsets,
} from "./types";

type Tool = "select" | "blade" | "slip" | "ripple";
type DragMode =
  | "move"
  | "trim-start"
  | "trim-end"
  | "slip"
  | "ripple-trim-start"
  | "ripple-trim-end";

type ClipDrag = {
  mode: DragMode;
  clipId: string;
  startX: number;
  originalDoc: TimelineDoc;
  originals: Clip[];
  primary: Clip;
  changed: boolean;
  rawDelta: number;
};

type MarqueeRect = { x: number; y: number; width: number; height: number };
type MarqueeDrag = {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
  active: boolean;
};

type ContextMenuState =
  | { kind: "clip"; x: number; y: number; clipId: string }
  | { kind: "marker"; x: number; y: number; markerId: string }
  | { kind: "lane"; x: number; y: number; trackId: string; time: number };

type MediaDragState = {
  media: MediaLike;
  x: number;
  y: number;
  trackId: string | null;
  time: number;
};

type TimelineProps = {
  timingsOpen?: boolean;
  onOpenTimings: () => void;
};

const MIN_ZOOM = 8;
const MAX_ZOOM = 240;
const MIN_CLIP = 0.1;
const PULSE_LANE_HEIGHT = 40;
const EMPTY_CLIPS: Clip[] = [];
const EMPTY_OVERLAPS: ReturnType<typeof overlapRegions> = [];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/**
 * Replaces a lyric line's text from the Text inspector, redistributing the
 * existing line window proportionally across the new words (keeping word ids
 * where possible) so linked timeline clips and the preview stay in sync.
 */
function withUpdatedLyricLineText(
  lyrics: LyricsDoc,
  lineId: string,
  nextText: string,
): LyricsDoc {
  const cleaned = nextText.replace(/\r\n/g, "\n").trim();
  const existing = lyrics.lines.find((line) => line.id === lineId);
  if (!existing || !cleaned || existing.text.trim() === cleaned) {
    return lyrics;
  }
  return updateLyricsLine(lyrics, lineId, (line) => {
    const tokens = cleaned.split(/\s+/u).filter(Boolean);
    if (tokens.length === 0) {
      return line;
    }
    const start = line.start;
    const end = Math.max(line.end, roundMsValue(start + 0.05));
    const weights = tokens.map((token) => Math.max(1, Array.from(token).length));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const span = end - start;
    let cursor = start;
    const words = tokens.map((token, index) => {
      const duration = (span * weights[index]) / total;
      const wordStart = cursor;
      const wordEnd = index === tokens.length - 1 ? end : cursor + duration;
      cursor += duration;
      const roundedStart = roundMsValue(wordStart);
      return {
        id: line.words[index]?.id ?? lyricId("word"),
        text: token,
        start: roundedStart,
        end: Math.max(roundedStart, roundMsValue(wordEnd)),
      };
    });
    return reconcileLine({ ...line, text: tokens.join(" "), words });
  });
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

const TRANSITION_LABELS: Record<string, string> = Object.fromEntries(
  TRANSITION_TYPES.map((type) => [type.value, type.label]),
);

const SHORTCUT_GROUPS: { title: string; items: { keys: string; label: string }[] }[] = [
  {
    title: "Транспорт",
    items: [
      { keys: "Space", label: "Играть / пауза" },
      { keys: "← / →", label: "Шаг на кадр" },
      { keys: "Home / End", label: "В начало / в конец" },
    ],
  },
  {
    title: "Инструменты",
    items: [
      { keys: "V", label: "Выделение" },
      { keys: "B", label: "Ножницы" },
      { keys: "Y", label: "Слип" },
      { keys: "U", label: "Ripple-трим" },
      { keys: "Shift + край клипа", label: "Ripple-трим без смены инструмента" },
      { keys: "Alt при перетаскивании", label: "Отключить привязку" },
    ],
  },
  {
    title: "Правка",
    items: [
      { keys: "S", label: "Разрезать на плейхеде" },
      { keys: "M", label: "Добавить маркер" },
      { keys: "Delete", label: "Удалить" },
      { keys: "Shift + Delete", label: "Ripple-удаление" },
      { keys: "Ctrl + Z / Ctrl + Shift + Z", label: "Отменить / повторить" },
      { keys: "Ctrl + A", label: "Выделить всё" },
      { keys: "Ctrl + C / X / V", label: "Копировать / вырезать / вставить" },
      { keys: "Ctrl + D", label: "Дублировать" },
      { keys: "Ctrl + G / Ctrl + Shift + G", label: "Группировать / разгруппировать" },
      { keys: "Esc", label: "Снять выделение / закрыть" },
    ],
  },
  {
    title: "Регионы и выравнивание",
    items: [
      { keys: "I / O", label: "Точки входа/выхода на плейхеде" },
      { keys: "Shift + I / Shift + O", label: "Очистить точки входа/выхода" },
      { keys: "R", label: "Регион цикла из входа/выхода или выделения" },
      { keys: "Shift + R", label: "Очистить регион цикла" },
      { keys: "Q", label: "Квантовать выделение по сетке" },
      { keys: "F", label: "Вписать выделение в секцию" },
      { keys: "?", label: "Эта справка" },
    ],
  },
];

type ClipViewProps = {
  clip: Clip;
  zoom: number;
  height: number;
  selected: boolean;
  locked: boolean;
  onPointerDown: (event: React.PointerEvent<HTMLElement>, clip: Clip, mode: DragMode) => void;
  onContextMenu: (event: React.MouseEvent<HTMLElement>, clip: Clip) => void;
  onDoubleClick: (clip: Clip) => void;
};

const ClipView = memo(
  function ClipView({
    clip,
    zoom,
    height,
    selected,
    locked,
    onPointerDown,
    onContextMenu,
    onDoubleClick,
  }: ClipViewProps) {
    const width = Math.max(6, clip.duration * zoom);
    const fx = clip.effects;
  const badges: string[] = [];
  if (fx) {
    if (Math.abs((fx.speed ?? 1) - 1) > 0.000001) {
      badges.push(`${Number((fx.speed ?? 1).toFixed(2))}x`);
    }
    if (fx.reverse) {
      badges.push("REV");
    }
    if ((fx.opacity ?? 1) < 0.999) {
      badges.push(`${Math.round((fx.opacity ?? 1) * 100)}%`);
    }
    if ((fx.blendMode ?? "normal") !== "normal") {
      badges.push("BLEND");
    }
    const color = fx.color;
    if (
      color &&
      (color.brightness !== 0 || color.contrast !== 0 || color.saturation !== 0 || color.tint !== 0)
    ) {
      badges.push("CC");
    }
    const transform = fx.transform;
    if (
      transform &&
      (transform.x !== 0 || transform.y !== 0 || transform.scale !== 1 || transform.rotation !== 0)
    ) {
      badges.push("FX");
    }
  }
  return (
    <div
      className={`tl-clip ${clip.kind} ${selected ? "selected" : ""} ${locked ? "locked" : ""} ${
        clip.lyricLineId ? "lyric-linked" : ""
      } ${clip.groupId ? "grouped" : ""} ${clip.transition ? "has-transition" : ""}`}
      style={{ left: clip.start * zoom, width, height }}
      title={clip.lyricLineId ? "Связан со строкой текста" : undefined}
      data-clip-id={clip.id}
      data-media-id={clip.mediaId ?? ""}
      data-start={clip.start}
      data-duration={clip.duration}
      data-offset={clip.offset}
      data-track={clip.trackId}
      data-group={clip.groupId ?? ""}
      onPointerDown={(event) => onPointerDown(event, clip, "move")}
      onContextMenu={(event) => onContextMenu(event, clip)}
      onDoubleClick={(event) => {
        event.stopPropagation();
        onDoubleClick(clip);
      }}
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
      {badges.length > 0 && (
        <div className="tl-clip-badges">
          {badges.map((badge) => (
            <span className="tl-clip-badge mono" key={badge}>
              {badge}
            </span>
          ))}
        </div>
      )}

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
  },
  // Zoom is applied imperatively to `.tl-clip` nodes in zoomBy (one style
  // write per clip, no React commit); skip re-rendering every clip view when
  // only the zoom prop changed. Any other prop change re-renders with the
  // latest zoom closure and keeps inline styles in sync.
  (previous, next) =>
    previous.clip === next.clip &&
    previous.height === next.height &&
    previous.selected === next.selected &&
    previous.locked === next.locked &&
    previous.onPointerDown === next.onPointerDown &&
    previous.onContextMenu === next.onContextMenu &&
    previous.onDoubleClick === next.onDoubleClick,
);

function docFromProjectState(state: {
  timeline?: TimelineDoc | null;
  timings?: unknown;
} | null): TimelineDoc | null {
  const legacy = fromLegacyTimings(state?.timings);
  if (state?.timeline) {
    return legacy && !state.timeline.lyrics
      ? { ...state.timeline, lyrics: legacy }
      : state.timeline;
  }
  if (legacy) {
    return { ...emptyDoc(), lyrics: legacy };
  }
  return null;
}

const SECTION_LABELS: Record<string, string> = {
  intro: "Интро",
  verse: "Куплет",
  chorus: "Припев",
  break: "Брейк",
  outro: "Аутро",
};

const TRACK_NAME_RU: Record<string, string> = {
  text: "Текст",
  video: "Видео",
  audio: "Аудио",
  sfx: "SFX",
};

/** Maps legacy stored English default names to Russian for display only. */
function trackDisplayName(track: Track): string {
  if (
    (track.id === "text" && track.name === "Text") ||
    (track.id === "video" && track.name === "Video") ||
    (track.id === "audio" && track.name === "Audio") ||
    (track.id === "sfx" && track.name === "SFX")
  ) {
    return TRACK_NAME_RU[track.id] ?? track.name;
  }
  return track.name;
}

type RawAnalysis = {
  bpm: number;
  confidence: number;
  offset: number;
  beats_per_bar: number;
  duration: number;
  beats: number[];
  downbeats: number[];
  onsets: number[];
  energy: {
    time: number;
    rms: number;
    low: number;
    mid: number;
    high: number;
    spectral_flux: number;
  }[];
  sections: { start: number; end: number; label: string; energy: number }[];
};

export function Timeline({ timingsOpen = false, onOpenTimings }: TimelineProps) {
  const [doc, setDocState] = useState<TimelineDoc>(() => emptyDoc());
  const docRef = useRef(doc);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selectedRef = useRef(selected);
  const [primaryClipId, setPrimaryClipId] = useState<string | null>(null);
  const [playhead, setPlayheadState] = useState(0);
  const playheadRef = useRef(0);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const selectedLineIdRef = useRef<string | null>(null);
  const [loopRange, setLoopRangeState] = useState<LyricsLoopRange | null>(null);
  const loopRangeRef = useRef<LyricsLoopRange | null>(null);
  const playingRef = useRef(false);
  const [tool, setTool] = useState<Tool>("select");
  const [playing, setPlaying] = useState(false);
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null);
  const [, setHistoryVersion] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [bpmDraft, setBpmDraft] = useState(String(doc.settings.bpm));
  const [snapGuide, setSnapGuide] = useState<number | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [mediaDrag, setMediaDrag] = useState<MediaDragState | null>(null);
  const [bladeHover, setBladeHover] = useState<{
    trackId: string;
    index: number;
    time: number;
  } | null>(null);
  const [clipboardCount, setClipboardCount] = useState(0);
  const [markerMenuOpen, setMarkerMenuOpen] = useState(false);
  const [tempoMenuOpen, setTempoMenuOpen] = useState(false);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [offsetDraft, setOffsetDraft] = useState("0.000");
  const bpmCancelRef = useRef(false);
  const offsetCancelRef = useRef(false);
  const [tapCount, setTapCount] = useState(0);
  const [tempoMenuPos, setTempoMenuPos] = useState<{ left: number; top: number } | null>(
    null,
  );
  const [editMenu, setEditMenu] = useState<{ x: number; y: number } | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const tempoMenuRef = useRef<HTMLDivElement | null>(null);
  const tempoButtonRef = useRef<HTMLButtonElement | null>(null);
  const tempoPopoverRef = useRef<HTMLDivElement | null>(null);
  const tapsRef = useRef<number[]>([]);
  const clickContextRef = useRef<AudioContext | null>(null);
  const clipboardRef = useRef<Clip[]>([]);
  const markerMenuRef = useRef<HTMLDivElement | null>(null);
  const markerMenuElRef = useRef<HTMLDivElement | null>(null);
  const markerButtonRef = useRef<HTMLButtonElement | null>(null);
  const editMenuRef = useRef<HTMLDivElement | null>(null);
  const editMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const timelineSectionRef = useRef<HTMLElement | null>(null);
  const menuReturnFocusRef = useRef<HTMLElement | null>(null);
  const shortcutsDialogRef = useRef<HTMLDivElement | null>(null);
  const shortcutsReturnFocusRef = useRef<HTMLElement | null>(null);
  const pastRef = useRef<TimelineDoc[]>([]);
  const futureRef = useRef<TimelineDoc[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const lanesRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const dragRef = useRef<ClipDrag | null>(null);
  const marqueeRef = useRef<MarqueeDrag | null>(null);
  const settingsTimer = useRef<number | undefined>(undefined);
  const zoomClassTimerRef = useRef<number | undefined>(undefined);
  const transportRef = useRef<TimelineTransportActions>({
    togglePlay: () => undefined,
    stopToStart: () => undefined,
    seek: () => undefined,
    seekToEnd: () => undefined,
  });
  const activeAudioClipRef = useRef<string | null>(null);
  const persistEnabledRef = useRef(true);
  const loadTokenRef = useRef(0);
  const liveEditRef = useRef<TimelineDoc | null>(null);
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
  const clipContextRef = useRef<
    (event: React.MouseEvent<HTMLElement>, clip: Clip) => void
  >(() => undefined);
  clipContextRef.current = openClipMenu;
  const stableClipContextMenu = useCallback(
    (event: React.MouseEvent<HTMLElement>, clip: Clip) => {
      clipContextRef.current(event, clip);
    },
    [],
  );
  const clipDoubleRef = useRef<(clip: Clip) => void>(() => undefined);
  clipDoubleRef.current = openClipProperties;
  const stableClipDoubleClick = useCallback((clip: Clip) => {
    clipDoubleRef.current(clip);
  }, []);

  const zoom = doc.settings.zoom;
  const width = contentDuration(doc) * zoom;

  useEffect(() => {
    docRef.current = doc;
    setBpmDraft(String(doc.settings.bpm));
    setOffsetDraft((doc.settings.offset ?? 0).toFixed(3));
    publishTimelineDoc(doc);
  }, [doc]);

  useEffect(() => {
    publishTimelinePlaying(playing);
  }, [playing]);

  useEffect(() => {
    if (tool !== "blade") {
      setBladeHover(null);
    }
  }, [tool]);

  useEffect(() => {
    if (!markerMenuOpen) {
      return;
    }
    const onPointerDown = (event: MouseEvent) => {
      if (!markerMenuRef.current?.contains(event.target as Node)) {
        setMarkerMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMarkerMenuOpen(false);
        markerButtonRef.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [markerMenuOpen]);

  useEffect(() => {
    if (!markerMenuOpen) {
      return;
    }
    getEnabledMenuItems(markerMenuElRef.current)[0]?.focus?.();
  }, [markerMenuOpen]);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }
    getEnabledMenuItems(contextMenuRef.current)[0]?.focus?.();
  }, [contextMenu]);

  useEffect(() => {
    if (!editMenu) {
      return;
    }
    getEnabledMenuItems(editMenuRef.current)[0]?.focus?.();
  }, [editMenu]);

  useEffect(() => {
    if (!shortcutsOpen) {
      return;
    }
    const previous = document.activeElement;
    shortcutsReturnFocusRef.current =
      previous instanceof HTMLElement && previous !== document.body ? previous : null;
    const dialog = shortcutsDialogRef.current;
    getFocusableElements(dialog)[0]?.focus({ preventScroll: true });
    return () => {
      const target = shortcutsReturnFocusRef.current;
      shortcutsReturnFocusRef.current = null;
      if (target && target.isConnected) {
        target.focus({ preventScroll: true });
      } else {
        timelineSectionRef.current?.focus({ preventScroll: true });
      }
    };
  }, [shortcutsOpen]);

  useEffect(() => {
    if (!tempoMenuOpen) {
      return;
    }
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        !tempoMenuRef.current?.contains(target) &&
        !tempoPopoverRef.current?.contains(target)
      ) {
        setTempoMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      // The first Escape inside the offset field reverts the field and stays
      // in the popover; only a non-input Escape closes the popover.
      if (isTypingTarget(event.target)) {
        return;
      }
      setTempoMenuOpen(false);
      tempoButtonRef.current?.focus();
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [tempoMenuOpen]);

  useLayoutEffect(() => {
    if (!tempoMenuOpen) {
      setTempoMenuPos(null);
      return;
    }
    const place = () => {
      const button = tempoButtonRef.current;
      if (!button) {
        return;
      }
      const rect = button.getBoundingClientRect();
      const menu = tempoPopoverRef.current;
      const menuWidth = menu?.offsetWidth ?? 270;
      const menuHeight = menu?.offsetHeight ?? 380;
      const margin = 8;
      let left = rect.left;
      if (left + menuWidth > window.innerWidth - margin) {
        left = window.innerWidth - menuWidth - margin;
      }
      left = Math.max(margin, left);
      let top = rect.bottom + 8;
      if (top + menuHeight > window.innerHeight - margin) {
        const above = rect.top - 8 - menuHeight;
        top =
          above >= margin
            ? above
            : Math.max(margin, window.innerHeight - menuHeight - margin);
      }
      setTempoMenuPos({ left, top });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [tempoMenuOpen, doc.analysis, analysisError, doc.settings.beatsPerBar]);

  useEffect(() => {
    if (!tempoMenuOpen || !tempoMenuPos) {
      return;
    }
    const popover = tempoPopoverRef.current;
    if (!popover || popover.contains(document.activeElement)) {
      return;
    }
    const first = popover.querySelector<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled])',
    );
    first?.focus({ preventScroll: true });
  }, [tempoMenuOpen, tempoMenuPos]);

  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  useEffect(() => {
    playheadRef.current = playhead;
  }, [playhead]);

  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  useEffect(() => {
    loopRangeRef.current = loopRange;
  }, [loopRange]);

  function setSelectedLine(lineId: string | null) {
    if (selectedLineIdRef.current === lineId) {
      return;
    }
    selectedLineIdRef.current = lineId;
    setSelectedLineId(lineId);
  }

  function updateLoopRange(range: LyricsLoopRange | null) {
    loopRangeRef.current = range;
    setLoopRangeState(range);
  }

  // Pulse automation consumers don't depend on zoom/transport settings; keep
  // the published document reference stable across those edits so zooming a
  // 200-clip timeline doesn't re-render the Generate panel and regenerate
  // its preview variants on every wheel step.
  const pulseBridgeDoc = useMemo(
    () => doc,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      doc.analysis,
      doc.analysisClipId,
      doc.clips,
      doc.tracks,
      doc.lyrics,
      doc.lyricLines,
      doc.generate,
      doc.settings.bpm,
      doc.settings.offset,
      doc.settings.beatsPerBar,
    ],
  );

  useEffect(() => {
    publishTimelineSnapshot(pulseBridgeDoc, selected);
  }, [pulseBridgeDoc, selected]);

  useEffect(() => {
    let disposed = false;
    let chain: Promise<void> = Promise.resolve();
    const onPulseApply = (event: Event) => {
      const detail = (event as CustomEvent<PulseApplyDetail>).detail;
      if (!detail) {
        return;
      }
      // The Pulse generator is code-split; serialize applies so rapid
      // events still land in order on the latest document.
      chain = chain
        .then(async () => {
          const { applyPulseAction } = await import("../pulse/generator");
          if (disposed) {
            return;
          }
          const current = docRef.current;
          const next = applyPulseAction(current, detail);
          if (next && next !== current) {
            commit(next);
          }
        })
        .catch(() => undefined);
    };
    window.addEventListener("lyree:pulse-apply", onPulseApply);
    return () => {
      disposed = true;
      window.removeEventListener("lyree:pulse-apply", onPulseApply);
    };
    // applyPulseAction is pure; commit reads docRef/history refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    return () => {
      if (settingsTimer.current !== undefined) {
        window.clearTimeout(settingsTimer.current);
      }
      if (zoomClassTimerRef.current !== undefined) {
        window.clearTimeout(zoomClassTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const onPointerUp = () => {
      if (liveEditRef.current) {
        endLiveEdit();
      }
    };
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
    // Live edit helpers read refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function setPlayheadSafe(value: number) {
    const next = Math.max(0, value);
    playheadRef.current = next;
    publishTimelinePlayhead(next);
    setPlayheadState(next);
  }

  async function persistDoc(next: TimelineDoc) {
    if (!isTauri() || !persistEnabledRef.current) {
      return;
    }
    await saveProjectPatch({ timeline: next });
  }

  function loadDoc(next: TimelineDoc) {
    const normalized = normalizeTimelineDoc(next);
    docRef.current = normalized;
    setDocState(normalized);
    pastRef.current = [];
    futureRef.current = [];
    liveEditRef.current = null;
    setHistoryVersion((value) => value + 1);
    const emptySelection = new Set<string>();
    selectedRef.current = emptySelection;
    setSelected(emptySelection);
    setPrimaryClipId(null);
    selectedLineIdRef.current = null;
    setSelectedLineId(null);
    loopRangeRef.current = null;
    setLoopRangeState(null);
    clipboardRef.current = [];
    setClipboardCount(0);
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

  function beginLiveEdit() {
    if (!liveEditRef.current) {
      liveEditRef.current = docRef.current;
    }
  }

  function endLiveEdit() {
    const original = liveEditRef.current;
    liveEditRef.current = null;
    if (!original) {
      return;
    }
    if (docRef.current !== original) {
      finishDrag(original);
    }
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

  function syncLinkedTextClips(
    current: TimelineDoc,
    nextLyrics: LyricsDoc,
    options?: { createClips?: boolean },
  ): Clip[] {
    const lineById = new Map(nextLyrics.lines.map((line) => [line.id, line]));
    const seen = new Set<string>();
    let changed = false;
    const clips: Clip[] = [];
    for (const clip of current.clips) {
      if (!clip.lyricLineId) {
        clips.push(clip);
        continue;
      }
      const line = lineById.get(clip.lyricLineId);
      if (!line) {
        changed = true;
        continue;
      }
      seen.add(line.id);
      const start = round(line.start);
      const duration = Math.max(MIN_CLIP, round(line.end - line.start));
      const text = line.text || line.words.map((word) => word.text).join(" ");
      if (
        clip.start === start &&
        clip.duration === duration &&
        clip.text === text &&
        clip.name === text
      ) {
        clips.push(clip);
      } else {
        changed = true;
        clips.push({ ...clip, start, duration, text, name: text });
      }
    }
    if (options?.createClips) {
      const track = current.tracks.find((candidate) => candidate.kind === "text");
      if (track) {
        for (const line of nextLyrics.lines) {
          if (seen.has(line.id)) {
            continue;
          }
          seen.add(line.id);
          const text = line.text || line.words.map((word) => word.text).join(" ");
          clips.push(
            normalizeClip({
              id: newId("text"),
              trackId: track.id,
              kind: "text",
              name: text,
              text,
              start: round(line.start),
              duration: Math.max(MIN_CLIP, round(line.end - line.start)),
              offset: 0,
              lyricLineId: line.id,
            }),
          );
          changed = true;
        }
      }
    }
    return changed ? clips : current.clips;
  }

  function applyLyrics(nextLyrics: LyricsDoc, options?: { createClips?: boolean }) {
    const current = docRef.current;
    const sameLyrics = nextLyrics === (current.lyrics ?? emptyLyrics());
    if (sameLyrics && !options?.createClips) {
      return;
    }
    const clips = syncLinkedTextClips(current, nextLyrics, options);
    if (sameLyrics && clips === current.clips) {
      return;
    }
    const next: TimelineDoc = {
      ...current,
      lyrics: nextLyrics,
      clips,
    };
    commit(next);
    const currentLine = selectedLineIdRef.current;
    if (currentLine && !nextLyrics.lines.some((line) => line.id === currentLine)) {
      setSelectedLine(null);
    }
    if (clips !== current.clips && selectedRef.current.size > 0) {
      const valid = new Set(clips.map((clip) => clip.id));
      const filtered = new Set(
        [...selectedRef.current].filter((clipId) => valid.has(clipId)),
      );
      if (filtered.size !== selectedRef.current.size) {
        selectedRef.current = filtered;
        setSelected(filtered);
      }
    }
  }

  function shiftLyricsForClips(
    lyrics: LyricsDoc,
    clips: Clip[],
    clipIds: Set<string>,
    delta: number,
  ): LyricsDoc {
    if (Math.abs(delta) < 1e-9) {
      return lyrics;
    }
    const lineIds = new Set<string>();
    for (const clip of clips) {
      if (clipIds.has(clip.id) && clip.lyricLineId) {
        lineIds.add(clip.lyricLineId);
      }
    }
    if (lineIds.size === 0) {
      return lyrics;
    }
    let next = lyrics;
    for (const lineId of lineIds) {
      next = shiftLyricLineById(next, lineId, delta);
    }
    return next;
  }

  function rescaleLyricsForClip(
    lyrics: LyricsDoc,
    clip: Clip,
    newStart: number,
    newEnd: number,
  ): LyricsDoc {
    if (!clip.lyricLineId) {
      return lyrics;
    }
    return rescaleLyricLineById(lyrics, clip.lyricLineId, newStart, newEnd);
  }

  function addMediaToTimeline(item: MediaLike, at?: number, trackId?: string) {
    const current = docRef.current;
    const expectedKind = item.kind === "audio" ? "audio" : "video";
    const requested = trackId
      ? current.tracks.find((candidate) => candidate.id === trackId)
      : undefined;
    const track =
      requested && requested.kind === expectedKind
        ? requested
        : current.tracks.find((candidate) => candidate.kind === expectedKind);
    if (!track || track.locked || track.hidden) {
      return;
    }

    const clipDuration =
      item.kind === "image" ? 3 : Math.max(0.5, item.duration ?? 4);
    const sourceDuration =
      item.kind !== "image" && item.duration !== null && item.duration > 0
        ? item.duration
        : undefined;
    const clip: Clip = normalizeClip({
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
    });
    commit({ ...current, clips: [...current.clips, clip] });
    applySelection(new Set([clip.id]), clip.id);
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

  function commitBpm() {
    if (bpmCancelRef.current) {
      bpmCancelRef.current = false;
      setBpmDraft(String(docRef.current.settings.bpm));
      return;
    }
    const parsed = Number(bpmDraft);
    if (!Number.isFinite(parsed)) {
      setBpmDraft(String(docRef.current.settings.bpm));
      return;
    }
    const next = clamp(Math.round(parsed * 100) / 100, 40, 300);
    setBpmDraft(String(next));
    if (next !== docRef.current.settings.bpm) {
      updateSettings({ bpm: next });
    }
  }

  function commitOffset() {
    if (offsetCancelRef.current) {
      offsetCancelRef.current = false;
      setOffsetDraft((docRef.current.settings.offset ?? 0).toFixed(3));
      return;
    }
    const parsed = Number(offsetDraft.replace(",", "."));
    if (!Number.isFinite(parsed) || Math.abs(parsed) > 30) {
      setOffsetDraft((docRef.current.settings.offset ?? 0).toFixed(3));
      return;
    }
    const next = Math.round(parsed * 1000) / 1000;
    setOffsetDraft(next.toFixed(3));
    if (next !== docRef.current.settings.offset) {
      updateSettings({ offset: next });
    }
  }

  function scaleBpm(factor: number) {
    const next = clamp(
      Math.round(docRef.current.settings.bpm * factor * 100) / 100,
      40,
      300,
    );
    setBpmDraft(String(next));
    updateSettings({ bpm: next });
  }

  function tapTempo() {
    const now = performance.now();
    const taps = tapsRef.current.filter((time) => now - time < 2500);
    taps.push(now);
    tapsRef.current = taps;
    setTapCount(taps.length);
    if (taps.length < 2) {
      return;
    }
    const intervals: number[] = [];
    for (let index = 1; index < taps.length; index += 1) {
      intervals.push(taps[index] - taps[index - 1]);
    }
    intervals.sort((a, b) => a - b);
    const median = intervals[Math.floor(intervals.length / 2)];
    if (median < 200) {
      return;
    }
    const bpm = clamp(Math.round((60000 / median) * 10) / 10, 40, 300);
    setBpmDraft(String(bpm));
    updateSettings({ bpm });
  }

  function playClick(accent: boolean) {
    const Constructor = window.AudioContext;
    if (!Constructor) {
      return;
    }
    const context = clickContextRef.current ?? new Constructor();
    clickContextRef.current = context;
    if (context.state === "suspended") {
      void context.resume();
    }
    const now = context.currentTime;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "square";
    oscillator.frequency.value = accent ? 1568 : 1046;
    gain.gain.setValueAtTime(accent ? 0.09 : 0.05, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(now);
    oscillator.stop(now + 0.05);
  }

  function audioClipForAnalysis(): Clip | undefined {
    const clips = docRef.current.clips.filter((clip) => clip.kind === "audio" && clip.path);
    return clips.find((clip) => selectedRef.current.has(clip.id)) ?? clips[0];
  }

  async function runAnalysis() {
    if (!isTauri()) {
      setAnalysisError("Анализ доступен только в приложении");
      return;
    }
    const clip = audioClipForAnalysis();
    if (!clip?.path) {
      setAnalysisError("Добавь аудиоклип на таймлайн");
      return;
    }
    setAnalysisBusy(true);
    setAnalysisError(null);
    try {
      const raw = await invoke<RawAnalysis>("analyze_audio", {
        path: clip.path,
        beatsPerBar: docRef.current.settings.beatsPerBar,
      });
      const current = docRef.current;
      const next: TimelineDoc = {
        ...current,
        analysisClipId: clip.id,
        analysis: {
          bpm: raw.bpm,
          confidence: raw.confidence,
          offset: raw.offset,
          beatsPerBar: raw.beats_per_bar,
          duration: raw.duration,
          beats: raw.beats,
          downbeats: raw.downbeats,
          onsets: raw.onsets,
          energy: raw.energy.map((frame) => ({
            time: frame.time,
            rms: frame.rms,
            low: frame.low,
            mid: frame.mid,
            high: frame.high,
            spectralFlux: frame.spectral_flux,
          })),
          sections: raw.sections,
        },
        settings: {
          ...current.settings,
          bpm: Math.round(raw.bpm * 100) / 100,
          offset: Math.round(raw.offset * 1000) / 1000,
        },
      };
      commit(next);
      setTempoMenuOpen(true);
    } catch (error) {
      setAnalysisError(String(error));
    } finally {
      setAnalysisBusy(false);
    }
  }

  function applySelection(next: Set<string>, preferredPrimary?: string | null) {
    selectedRef.current = next;
    setSelected(next);
    setPrimaryClipId((current) => {
      if (preferredPrimary && next.has(preferredPrimary)) {
        return preferredPrimary;
      }
      if (current && next.has(current)) {
        return current;
      }
      const first = next.values().next().value;
      return typeof first === "string" ? first : null;
    });
  }

  function setSelectionIds(
    ids: Iterable<string>,
    expandGroups = true,
    preferredPrimary?: string | null,
  ): Set<string> {
    const base = new Set(ids);
    const next = expandGroups
      ? expandSelectionWithGroups(docRef.current, base)
      : base;
    applySelection(next, preferredPrimary ?? base.values().next().value ?? null);
    return next;
  }

  function clearSelection() {
    applySelection(new Set<string>(), null);
  }

  function openClipProperties(clip: Clip) {
    setSelectionIds([clip.id], true, clip.id);
    setInspectorOpen(true);
  }

  function captureMenuOpener(fallback?: HTMLElement | null) {
    const active = document.activeElement;
    menuReturnFocusRef.current =
      active instanceof HTMLElement && active !== document.body
        ? active
        : fallback ?? null;
  }

  function restoreMenuFocus(fallback?: HTMLElement | null) {
    const target = menuReturnFocusRef.current ?? fallback ?? null;
    menuReturnFocusRef.current = null;
    if (target && target.isConnected) {
      target.focus({ preventScroll: true });
    } else {
      timelineSectionRef.current?.focus({ preventScroll: true });
    }
  }

  function openClipMenu(event: React.MouseEvent<HTMLElement>, clip: Clip) {
    event.preventDefault();
    event.stopPropagation();
    captureMenuOpener();
    if (!selectedRef.current.has(clip.id)) {
      setSelectionIds([clip.id], true, clip.id);
    } else {
      setPrimaryClipId(clip.id);
    }
    setContextMenu({
      kind: "clip",
      x: event.clientX,
      y: event.clientY,
      clipId: clip.id,
    });
  }

  function openMarkerMenu(event: React.MouseEvent<HTMLElement>, markerId: string) {
    event.preventDefault();
    event.stopPropagation();
    menuReturnFocusRef.current = event.currentTarget;
    setContextMenu({
      kind: "marker",
      x: event.clientX,
      y: event.clientY,
      markerId,
    });
  }

  function openLaneMenu(event: React.MouseEvent<HTMLElement>) {
    const target = event.target as HTMLElement;
    if (target.closest(".tl-clip") || target.closest(".tl-marker")) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const lane = target.closest(".tl-lane") as HTMLElement | null;
    const trackId = lane?.dataset.trackId;
    if (!lane || !trackId) {
      return;
    }
    captureMenuOpener();
    const rect = lane.getBoundingClientRect();
    setContextMenu({
      kind: "lane",
      x: event.clientX,
      y: event.clientY,
      trackId,
      time: Math.max(0, (event.clientX - rect.left) / docRef.current.settings.zoom),
    });
  }

  function contextClip(): Clip | undefined {
    if (contextMenu?.kind !== "clip") {
      return undefined;
    }
    return docRef.current.clips.find((clip) => clip.id === contextMenu.clipId);
  }

  function closeContextMenu(restoreFocus = false) {
    setContextMenu(null);
    if (restoreFocus) {
      restoreMenuFocus();
    } else {
      menuReturnFocusRef.current = null;
    }
  }

  function closeEditMenu(restoreFocus = false) {
    setEditMenu(null);
    if (restoreFocus) {
      editMenuButtonRef.current?.focus({ preventScroll: true });
    }
  }

  function closeMarkerMenu(restoreFocus = false) {
    setMarkerMenuOpen(false);
    if (restoreFocus) {
      markerButtonRef.current?.focus({ preventScroll: true });
    }
  }

  function openEditMenu(button: HTMLElement) {
    const rect = button.getBoundingClientRect();
    menuReturnFocusRef.current = editMenuButtonRef.current ?? null;
    setEditMenu({
      x: Math.min(rect.left, Math.max(8, window.innerWidth - 300)),
      y: rect.bottom + 4,
    });
  }

  function handleTimelineMenuKeyDown(
    event: React.KeyboardEvent<HTMLDivElement>,
    close: () => void,
    anchor?: HTMLElement | null,
    fallback?: HTMLElement | null,
  ) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === "Tab") {
      // Menus close on Tab and hand focus to the adjacent tabbable element
      // (or the opener/fallback) instead of trapping focus inside the menu.
      event.preventDefault();
      event.stopPropagation();
      const opener = anchor ?? menuReturnFocusRef.current;
      const target = menuTabExitTarget(
        event.currentTarget,
        opener,
        event.shiftKey,
        fallback ?? timelineSectionRef.current,
      );
      close();
      const focusTarget = target ?? opener ?? fallback ?? timelineSectionRef.current;
      focusTarget?.focus({ preventScroll: true });
      return;
    }
    if (handleMenuNavigation(event.currentTarget, event.key)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function menuSplitClip() {
    const clip = contextClip();
    if (clip) {
      splitClipAt(clip, playheadRef.current);
    }
    closeContextMenu();
  }

  function menuCopyClip() {
    const clip = contextClip();
    if (clip) {
      applySelection(new Set([clip.id]), clip.id);
      copySelected();
    }
    closeContextMenu();
  }

  function menuCutClip() {
    const clip = contextClip();
    if (clip) {
      applySelection(new Set([clip.id]), clip.id);
      cutSelected();
    }
    closeContextMenu();
  }

  function menuPasteHere() {
    if (contextMenu?.kind === "lane") {
      pasteClips(contextMenu.time, contextMenu.trackId);
    }
    closeContextMenu();
  }

  function menuAddMarkerHere() {
    if (contextMenu?.kind === "lane") {
      addMarker(contextMenu.time);
    }
    closeContextMenu();
  }

  function menuSelectAll() {
    selectAll();
    closeContextMenu();
  }

  function menuClearSelection() {
    clearSelection();
    closeContextMenu();
  }

  function menuDuplicateClip() {
    const clip = contextClip();
    if (clip) {
      applySelection(new Set([clip.id]), clip.id);
      duplicateSelected();
    }
    closeContextMenu();
  }

  function menuDeleteClip() {
    const clip = contextClip();
    if (clip) {
      applySelection(new Set([clip.id]), clip.id);
      deleteSelected();
    }
    closeContextMenu();
  }

  function menuRippleDeleteClip() {
    const clip = contextClip();
    if (clip) {
      setSelectionIds([clip.id]);
      rippleDeleteSelected();
    }
    closeContextMenu();
  }

  function menuToggleClipLock() {
    const clip = contextClip();
    if (clip) {
      toggleTrack(clip.trackId, "locked");
    }
    closeContextMenu();
  }

  function menuToggleClipOnlyLock() {
    const clip = contextClip();
    if (clip) {
      const current = docRef.current;
      const nextClips = current.clips.map((candidate) =>
        candidate.id === clip.id
          ? { ...candidate, locked: !candidate.locked }
          : candidate,
      );
      const next: TimelineDoc = {
        ...current,
        clips: nextClips,
        ...(current.generate
          ? {
              generate: {
                ...current.generate,
                locks: nextClips.filter((candidate) => candidate.locked).map((candidate) => candidate.id),
              },
            }
          : {}),
      };
      commit(next);
    }
    closeContextMenu();
  }

  function menuJumpMarker() {
    if (contextMenu?.kind !== "marker") {
      return;
    }
    const marker = docRef.current.markers.find(
      (candidate) => candidate.id === contextMenu.markerId,
    );
    if (marker) {
      setPlayheadSafe(marker.time);
    }
    closeContextMenu();
  }

  function menuDeleteMarker() {
    if (contextMenu?.kind !== "marker") {
      return;
    }
    removeMarker(contextMenu.markerId);
    closeContextMenu();
  }

  function selectAll() {
    setSelectionIds(docRef.current.clips.map((clip) => clip.id));
  }

  function addMarker(at?: number) {
    const current = docRef.current;
    const next = addMarkerAt(current, at ?? playheadRef.current);
    if (next !== current) {
      commit(next);
    }
  }

  function removeMarker(id: string) {
    const current = docRef.current;
    const next = removeMarkerById(current, id);
    if (next !== current) {
      commit(next);
    }
  }

  function clipIsLocked(current: TimelineDoc, clip: Clip): boolean {
    if (clip.locked) {
      return true;
    }
    return current.tracks.some((track) => track.id === clip.trackId && track.locked);
  }

  function deleteSelected() {
    const current = docRef.current;
    if (selectedRef.current.size === 0) {
      return;
    }
    const next = deleteClips(current, selectedRef.current);
    if (next === current) {
      return;
    }
    commit(next);
    clearSelection();
  }

  function rippleDeleteSelected() {
    const current = docRef.current;
    if (selectedRef.current.size === 0) {
      return;
    }
    const next = rippleDelete(current, selectedRef.current);
    if (next === current) {
      return;
    }
    commit(next);
    clearSelection();
  }

  function groupSelected() {
    const current = docRef.current;
    const next = groupClips(current, selectedRef.current);
    if (next !== current) {
      commit(next);
    }
  }

  function ungroupSelected() {
    const current = docRef.current;
    const next = ungroupClips(current, selectedRef.current);
    if (next !== current) {
      commit(next);
    }
  }

  function quantizeSelected() {
    const current = docRef.current;
    if (selectedRef.current.size === 0) {
      return;
    }
    const next = quantizeClips(current, selectedRef.current);
    if (next !== current) {
      commit(next);
    }
  }

  function alignSelected(mode: "left" | "right" | "playhead") {
    const current = docRef.current;
    if (selectedRef.current.size === 0) {
      return;
    }
    const next = alignClips(current, selectedRef.current, mode, playheadRef.current);
    if (next !== current) {
      commit(next);
    }
  }

  function fitSelectedToSection() {
    const current = docRef.current;
    if (selectedRef.current.size === 0) {
      return;
    }
    const next = fitToSection(current, selectedRef.current, playheadRef.current);
    if (next !== current) {
      commit(next);
    }
  }

  function setInAtPlayhead() {
    const current = docRef.current;
    const next = setInPoint(current, playheadRef.current);
    if (next !== current) {
      commit(next);
    }
  }

  function setOutAtPlayhead() {
    const current = docRef.current;
    const next = setOutPoint(current, playheadRef.current);
    if (next !== current) {
      commit(next);
    }
  }

  function clearInOut() {
    const current = docRef.current;
    const next = clearInOutPoints(current);
    if (next !== current) {
      commit(next);
    }
  }

  function setLoopFromContext() {
    const current = docRef.current;
    const next = setLoopRegionFromContext(current, selectedRef.current);
    if (next !== current) {
      commit(next);
    }
  }

  function clearLoopRegion() {
    const current = docRef.current;
    const next = setLoopRegion(current, null);
    if (next !== current) {
      commit(next);
    }
  }

  function handleToggleOverlay(kind: OverlayKind) {
    const current = docRef.current;
    const range = defaultOverlayRange(current, playheadRef.current, selectedRef.current);
    const next = toggleOverlayKind(current, kind, range);
    if (next !== current) {
      commit(next);
    }
  }

  function handleToggleEffectBlock(id: string) {
    const current = docRef.current;
    const effect = (current.effects ?? []).find((item) => item.id === id);
    if (!effect) {
      return;
    }
    const next = setOverlayEffect(current, id, { enabled: !effect.enabled });
    if (next !== current) {
      commit(next);
    }
  }

  function handleDeleteEffectBlock(id: string) {
    const current = docRef.current;
    const next = removeOverlayEffect(current, id);
    if (next !== current) {
      commit(next);
    }
  }

  function previewClipEffects(clipId: string, patch: ClipEffectsPatch) {
    const next = setClipEffects(docRef.current, clipId, patch);
    if (next !== docRef.current) {
      previewDoc(next);
    }
  }

  function commitClipEffects(clipId: string, patch: ClipEffectsPatch) {
    const next = setClipEffects(docRef.current, clipId, patch);
    if (next !== docRef.current) {
      commit(next);
    }
  }

  function commitResetClipEffects(clipId: string) {
    const next = resetClipEffects(docRef.current, clipId);
    if (next !== docRef.current) {
      commit(next);
    }
  }

  function previewClipVolume(clipId: string, volume: number) {
    const next = setClipVolume(docRef.current, clipId, volume);
    if (next !== docRef.current) {
      previewDoc(next);
    }
  }

  function commitClipTransition(clipId: string, patch: Partial<Transition> | null) {
    const next = updateClipTransition(docRef.current, clipId, patch);
    if (next !== docRef.current) {
      commit(next);
    }
  }

  function previewTransitionOverlap(clipId: string, overlap: number) {
    const next = updateClipTransition(docRef.current, clipId, { overlap });
    if (next !== docRef.current) {
      previewDoc(next);
    }
  }

  function copySelected() {
    const ids = expandSelectionWithGroups(docRef.current, selectedRef.current);
    const source = docRef.current.clips.filter((clip) => ids.has(clip.id));
    if (source.length === 0) {
      return;
    }
    clipboardRef.current = source.map((clip) => ({ ...clip }));
    setClipboardCount(source.length);
  }

  function cutSelected() {
    const ids = expandSelectionWithGroups(docRef.current, selectedRef.current);
    const source = docRef.current.clips.filter((clip) => ids.has(clip.id));
    if (source.length === 0) {
      return;
    }
    clipboardRef.current = source.map((clip) => ({ ...clip }));
    setClipboardCount(source.length);
    deleteSelected();
  }

  function pasteClips(at?: number, trackId?: string) {
    const source = clipboardRef.current;
    if (source.length === 0) {
      return;
    }
    const current = docRef.current;
    const minStart = Math.min(...source.map((clip) => clip.start));
    const targetTime = Math.max(0, at ?? playheadRef.current);
    const target = trackId
      ? current.tracks.find((track) => track.id === trackId)
      : undefined;
    const rawCopies: Clip[] = [];

    for (const clip of source) {
      const expectedKind =
        clip.kind === "audio" ? "audio" : clip.kind === "text" ? "text" : "video";
      let track =
        target && target.kind === expectedKind && !target.locked && !target.hidden
          ? target
          : current.tracks.find((candidate) => candidate.id === clip.trackId);
      if (!track || track.locked || track.hidden) {
        track = current.tracks.find(
          (candidate) =>
            candidate.kind === expectedKind && !candidate.locked && !candidate.hidden,
        );
      }
      if (!track) {
        continue;
      }
      rawCopies.push({
        ...unlinkClipLink(clip),
        id: newId(clip.kind),
        trackId: track.id,
        start: round(targetTime + (clip.start - minStart)),
        locked: false,
      });
    }

    if (rawCopies.length === 0) {
      return;
    }
    const copies = regroupClips(rawCopies);
    commit({ ...current, clips: [...current.clips, ...copies] });
    applySelection(new Set(copies.map((clip) => clip.id)), copies[0]?.id ?? null);
  }

  function duplicateSelected() {
    const current = docRef.current;
    const ids = expandSelectionWithGroups(current, selectedRef.current);
    const source = current.clips.filter(
      (clip) => ids.has(clip.id) && !clipIsLocked(current, clip),
    );
    if (source.length === 0) {
      return;
    }
    const copies = regroupClips(
      source.map((clip) => ({
        ...unlinkClipLink(clip),
        id: newId(clip.kind),
        start: round(clip.start + clip.duration + 0.05),
        locked: false,
      })),
    );
    commit({ ...docRef.current, clips: [...docRef.current.clips, ...copies] });
    applySelection(new Set(copies.map((clip) => clip.id)), copies[0]?.id ?? null);
  }

  function splitClipAt(clip: Clip, time: number): boolean {
    const parts = splitClipParts(clip, time);
    if (!parts) {
      return false;
    }
    const next: TimelineDoc = {
      ...docRef.current,
      clips: docRef.current.clips.flatMap((candidate) =>
        candidate.id === clip.id ? parts : [candidate],
      ),
    };
    commit(next);
    return true;
  }

  function bladeTimeAt(clientX: number, lane: HTMLElement, alt: boolean): number {
    const rect = lane.getBoundingClientRect();
    const raw = Math.max(0, (clientX - rect.left) / docRef.current.settings.zoom);
    if (alt) {
      return raw;
    }
    const step = snapStep(docRef.current.settings);
    return step > 0 ? Math.round(raw / step) * step : raw;
  }

  function cutClipsAtTrack(trackId: string, time: number) {
    const current = docRef.current;
    const targets = current.clips.filter(
      (clip) =>
        clip.trackId === trackId &&
        !clipIsLocked(current, clip) &&
        time > clip.start + 0.04 &&
        time < clip.start + clip.duration - 0.04,
    );
    if (targets.length === 0) {
      return;
    }
    const replacements = new Map<string, Clip[]>();
    for (const clip of targets) {
      const parts = splitClipParts(clip, time);
      if (parts) {
        replacements.set(clip.id, parts);
      }
    }
    if (replacements.size === 0) {
      return;
    }
    commit({
      ...current,
      clips: current.clips.flatMap((clip) => replacements.get(clip.id) ?? [clip]),
    });
  }

  function handleLaneMove(event: React.PointerEvent<HTMLDivElement>) {
    if (tool !== "blade") {
      if (bladeHover) {
        setBladeHover(null);
      }
      return;
    }
    const target = event.target as HTMLElement;
    const lane = target.closest(".tl-lane") as HTMLElement | null;
    const trackId = lane?.dataset.trackId;
    if (!lane || !trackId) {
      setBladeHover(null);
      return;
    }
    const index = docRef.current.tracks.findIndex((track) => track.id === trackId);
    if (index < 0) {
      setBladeHover(null);
      return;
    }
    setBladeHover({
      trackId,
      index,
      time: bladeTimeAt(event.clientX, lane, event.altKey),
    });
  }

  function splitAtPlayhead() {
    const time = playheadRef.current;
    const current = docRef.current;
    const editable = current.clips.filter((clip) => !clipIsLocked(current, clip));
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
      const parts = splitClipParts(clip, time);
      if (parts) {
        replacements.set(clip.id, parts);
      }
    }
    if (replacements.size === 0) {
      return;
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
    audio.volume = Math.min(1, Math.max(0, clip.volume ?? 1));
    audio.playbackRate = clipSpeed(clip);
    try {
      audio.currentTime =
        clip.offset + Math.max(0, position - clip.start) * clipSpeed(clip);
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
    const current = docRef.current;
    const lyricRange = loopRangeRef.current;
    const loopRange =
      !lyricRange && current.settings.loop ? validLoopRegion(current) : null;
    if (
      !lyricRange &&
      loopRange &&
      (playheadRef.current < loopRange.start - 0.001 ||
        playheadRef.current >= loopRange.end - 0.001)
    ) {
      setPlayheadSafe(loopRange.start);
    } else if (
      !lyricRange &&
      playheadRef.current >= Math.max(0.5, maxEnd(current)) - 0.02
    ) {
      setPlayheadSafe(loopRange ? loopRange.start : 0);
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
    const audioTracks = current.tracks.filter((track) => track.kind === "audio");
    const musicTracks = audioTracks.filter((track) => track.role !== "sfx");
    const solos = audioTracks.some((track) => track.solo);
    const pick = (pool: Track[]) =>
      pool.find((track) => !track.muted && (!solos || track.solo));
    const mainPool = musicTracks.length > 0 ? musicTracks : audioTracks;
    return pick(mainPool) ?? (musicTracks.length > 0 ? pick(audioTracks) : undefined);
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
    let lastBeat = -1;
    let activeClipId: string | null = activeAudioClipRef.current;

    const tick = (now: number) => {
      const current = docRef.current;
      const end = Math.max(0.5, maxEnd(current));
      let position = playheadRef.current;
      const clip = audioClipAt(position);
      const audio = audioRef.current;

      if (clip?.path && audio) {
        const speed = clipSpeed(clip);
        audio.volume = Math.min(1, Math.max(0, clip.volume ?? 1));
        if (activeClipId !== clip.id) {
          activeClipId = clip.id;
          activeAudioClipRef.current = clip.id;
          audio.src = convertFileSrc(clip.path);
          audio.playbackRate = speed;
          try {
            audio.currentTime =
              clip.offset + Math.max(0, position - clip.start) * speed;
          } catch {
            // Metadata may not be ready yet; the next tick retries via play state.
          }
          void audio.play().catch(() => undefined);
        }
        if (!audio.paused && Number.isFinite(audio.currentTime)) {
          audio.playbackRate = speed;
          position = clip.start + Math.max(0, audio.currentTime - clip.offset) / speed;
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

      const beatLength = beatDuration(current.settings);
      if (current.settings.metronome && beatLength > 0) {
        const beatIndex = Math.floor(
          (position - current.settings.offset) / beatLength,
        );
        if (beatIndex !== lastBeat) {
          lastBeat = beatIndex;
          playClick(beatIndex % Math.max(1, current.settings.beatsPerBar) === 0);
        }
      }

      const activeRange = loopRangeRef.current;
      const regionRange = current.settings.loop ? validLoopRegion(current) : null;
      if (activeRange && activeRange.end > activeRange.start + 0.01) {
        if (position >= activeRange.end) {
          position = activeRange.start;
          activeClipId = null;
          activeAudioClipRef.current = null;
          audio?.pause();
        }
      } else if (position >= (regionRange ? regionRange.end : end)) {
        if (current.settings.loop) {
          position = regionRange ? regionRange.start : 0;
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
      if (shortcutsOpen) {
        if (event.key === "Escape") {
          event.preventDefault();
          setShortcutsOpen(false);
        } else if (event.key === "?" || (event.shiftKey && event.code === "Slash")) {
          event.preventDefault();
          setShortcutsOpen(false);
        } else if (event.key === "Tab") {
          const dialog = shortcutsDialogRef.current;
          if (!dialog) {
            return;
          }
          const focusables = getFocusableElements(dialog);
          event.preventDefault();
          if (focusables.length === 0) {
            dialog.focus({ preventScroll: true });
            return;
          }
          const current = focusables.indexOf(document.activeElement as HTMLElement);
          const next = trapFocusIndex(current, focusables.length, event.shiftKey);
          focusables[next]?.focus({ preventScroll: true });
        }
        return;
      }
      // Keep native Tab navigation and dialog keyboard handling intact.
      if (event.key === "Tab" || hasOpenDialog() || isTypingTarget(event.target)) {
        return;
      }
      if (event.key === "Escape" && contextMenu) {
        event.preventDefault();
        closeContextMenu(true);
        return;
      }
      if (event.key === "Escape" && editMenu) {
        event.preventDefault();
        closeEditMenu(true);
        return;
      }
      if (contextMenu || editMenu) {
        return;
      }
      // Any other open menu (file/project/media/markers) owns its keys.
      if (markerMenuOpen || document.querySelector('[role="menu"]')) {
        return;
      }
      if (event.key === " ") {
        event.preventDefault();
        togglePlay();
        return;
      }
      const code = event.code;
      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;
      // Physical code makes shortcuts work on a Russian layout; the key
      // fallback keeps AZERTY/Dvorak users covered.
      const has = (letter: string) =>
        code === `Key${letter}` || key === letter.toLowerCase();

      if (!mod && (event.key === "?" || (event.shiftKey && code === "Slash"))) {
        event.preventDefault();
        setShortcutsOpen(true);
      } else if (mod && has("Z") && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if ((mod && has("Z") && event.shiftKey) || (mod && has("Y"))) {
        event.preventDefault();
        redo();
      } else if (mod && has("A")) {
        event.preventDefault();
        selectAll();
      } else if (mod && has("C")) {
        event.preventDefault();
        copySelected();
      } else if (mod && has("X")) {
        event.preventDefault();
        cutSelected();
      } else if (mod && has("V")) {
        event.preventDefault();
        pasteClips();
      } else if (mod && has("D")) {
        event.preventDefault();
        duplicateSelected();
      } else if (mod && has("G")) {
        event.preventDefault();
        if (event.shiftKey) {
          ungroupSelected();
        } else {
          groupSelected();
        }
      } else if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        if (event.shiftKey) {
          rippleDeleteSelected();
        } else {
          deleteSelected();
        }
      } else if (has("M") && !mod) {
        event.preventDefault();
        addMarker();
      } else if (has("S") && !mod) {
        event.preventDefault();
        splitAtPlayhead();
      } else if (has("B") && !mod) {
        setTool("blade");
      } else if (has("V") && !mod) {
        setTool("select");
      } else if (has("Y") && !mod) {
        setTool("slip");
      } else if (has("U") && !mod) {
        setTool("ripple");
      } else if (has("I") && !mod) {
        event.preventDefault();
        if (event.shiftKey) {
          clearInOut();
        } else {
          setInAtPlayhead();
        }
      } else if (has("O") && !mod) {
        event.preventDefault();
        if (event.shiftKey) {
          clearInOut();
        } else {
          setOutAtPlayhead();
        }
      } else if (has("R") && !mod) {
        event.preventDefault();
        if (event.shiftKey) {
          clearLoopRegion();
        } else {
          setLoopFromContext();
        }
      } else if (has("Q") && !mod) {
        event.preventDefault();
        quantizeSelected();
      } else if (has("F") && !mod) {
        event.preventDefault();
        fitSelectedToSection();
      } else if (event.key === "Home") {
        event.preventDefault();
        setPlayheadSafe(0);
      } else if (event.key === "End") {
        event.preventDefault();
        setPlayheadSafe(maxEnd(docRef.current));
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        stepFrame(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        stepFrame(1);
      } else if (event.key === "Escape") {
        clearSelection();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, contextMenu, editMenu, shortcutsOpen, markerMenuOpen]);

  useEffect(() => {
    const onProject = (event: Event) => {
      const state = (
        event as CustomEvent<{
          media?: MediaLike[];
          timeline?: TimelineDoc | null;
          timings?: unknown;
        }>
      ).detail;
      loadTokenRef.current += 1;
      persistEnabledRef.current = true;
      const loaded = docFromProjectState(state ?? null);
      if (state?.timeline && loaded) {
        loadDoc(loaded);
      } else {
        const empty = loaded ?? emptyDoc();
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

    const onRequestPlayhead = () => {
      window.dispatchEvent(
        new CustomEvent("lyree:playhead-value", { detail: playheadRef.current }),
      );
    };
    const onMediaDragStart = (event: Event) => {
      const detail = (
        event as CustomEvent<{ media?: MediaLike; x?: number; y?: number }>
      ).detail;
      if (!detail?.media) {
        return;
      }
      const media = detail.media;
      let last: MediaDragState = {
        media,
        x: detail.x ?? 0,
        y: detail.y ?? 0,
        trackId: null,
        time: 0,
      };
      setMediaDrag(last);

      const onMove = (moveEvent: PointerEvent) => {
        const element = document.elementFromPoint(
          moveEvent.clientX,
          moveEvent.clientY,
        );
        const lane = element?.closest(".tl-lane") as HTMLElement | null;
        const candidateId = lane?.dataset.trackId ?? null;
        const candidate = candidateId
          ? docRef.current.tracks.find((track) => track.id === candidateId)
          : undefined;
        const expectedKind = media.kind === "audio" ? "audio" : "video";
        const trackId =
          candidate && candidate.kind === expectedKind && !candidate.locked && !candidate.hidden
            ? candidate.id
            : null;
        const time = lane
          ? Math.max(
              0,
              (moveEvent.clientX - lane.getBoundingClientRect().left) /
                docRef.current.settings.zoom,
            )
          : 0;
        last = {
          media,
          x: moveEvent.clientX,
          y: moveEvent.clientY,
          trackId,
          time,
        };
        setMediaDrag(last);
      };
      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKey);
        window.removeEventListener("blur", onCancel);
      };
      const onUp = () => {
        cleanup();
        setMediaDrag(null);
        if (last.trackId) {
          addMediaToTimeline(media, last.time, last.trackId);
        }
      };
      const onCancel = () => {
        cleanup();
        setMediaDrag(null);
      };
      const onKey = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === "Escape") {
          onCancel();
        }
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onKey);
      window.addEventListener("blur", onCancel);
    };

    window.addEventListener("lyree:project-loaded", onProject);
    window.addEventListener("lyree:add-clip", onAdd);
    window.addEventListener("lyree:media-relinked", onRelinked);
    window.addEventListener("lyree:request-playhead", onRequestPlayhead);
    window.addEventListener("lyree:media-drag-start", onMediaDragStart);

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
        window.removeEventListener("lyree:request-playhead", onRequestPlayhead);
        window.removeEventListener("lyree:media-drag-start", onMediaDragStart);
      };
    }

    let cancelled = false;
    const loadToken = loadTokenRef.current;
    persistEnabledRef.current = true;
    if (isTauri()) {
      void invoke<{
        media?: MediaLike[];
        timeline?: TimelineDoc | null;
        timings?: unknown;
      } | null>("load_project_state")
        .then((state) => {
          if (cancelled || loadToken !== loadTokenRef.current) {
            return;
          }
          const loaded = docFromProjectState(state ?? null);
          if (state?.timeline && loaded) {
            loadDoc(loaded);
          } else {
            const empty = loaded ?? emptyDoc();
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
        window.removeEventListener("lyree:request-playhead", onRequestPlayhead);
        window.removeEventListener("lyree:media-drag-start", onMediaDragStart);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  transportRef.current = {
    togglePlay,
    stopToStart,
    seek: (time) => setPlayheadSafe(time),
    seekToEnd: () => {
      activeAudioClipRef.current = null;
      setPlaying(false);
      setPlayheadSafe(maxEnd(docRef.current));
    },
  };

  useEffect(() => {
    return registerTimelineTransport({
      togglePlay: () => transportRef.current.togglePlay(),
      stopToStart: () => transportRef.current.stopToStart(),
      seek: (time) => transportRef.current.seek(time),
      seekToEnd: () => transportRef.current.seekToEnd(),
    });
  }, []);

  useEffect(() => {
    const unregister = registerLyricsActions({
      updateLyrics: (updater, options) => {
        const current = docRef.current;
        const lyrics = current.lyrics ?? emptyLyrics();
        const next = updater(lyrics);
        if (next !== lyrics || options?.createClips) {
          applyLyrics(next, options);
        }
      },
      replaceLyrics: (next, options) => {
        applyLyrics(next, options);
      },
      selectLine: (lineId) => {
        setSelectedLine(lineId);
        const current = docRef.current;
        const clip = lineId
          ? current.clips.find((candidate) => candidate.lyricLineId === lineId)
          : undefined;
        applySelection(new Set(clip ? [clip.id] : []), clip?.id ?? null);
      },
      seek: (time) => {
        setPlayheadSafe(Math.max(0, time));
      },
      getPlayhead: () => playheadRef.current,
      isPlaying: () => playingRef.current,
      playRange: (start, end) => {
        const rangeStart = roundMsValue(Math.max(0, start));
        const rangeEnd = Math.max(roundMsValue(rangeStart + 0.05), roundMsValue(end));
        const range = { start: rangeStart, end: rangeEnd };
        updateLoopRange(range);
        if (
          !playingRef.current ||
          playheadRef.current < rangeStart - 0.001 ||
          playheadRef.current >= rangeEnd
        ) {
          activeAudioClipRef.current = null;
          setPlayheadSafe(rangeStart);
          startAudioAt(rangeStart);
          setPlaying(true);
        }
      },
      stop: () => {
        activeAudioClipRef.current = null;
        setPlaying(false);
        updateLoopRange(null);
      },
      setLoopRange: (range) => {
        updateLoopRange(range);
      },
    });
    return unregister;
    // Actions read docRef/playheadRef and stable setters; one registration is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const current = doc;
    const lyrics = current.lyrics ?? emptyLyrics();
    const analysis = current.analysis;
    const analysisClip = current.analysisClipId
      ? current.clips.find((clip) => clip.id === current.analysisClipId)
      : undefined;
    const origin = analysisClip ? analysisClip.start - analysisClip.offset : 0;
    const timelineOnsets = analysis
      ? analysis.onsets.map((time) => round(Math.max(0, origin + time)))
      : [];
    const sections = analysis
      ? analysis.sections.map((section) => ({
          start: round(origin + section.start),
          end: round(origin + section.end),
          label: section.label,
          energy: section.energy,
        }))
      : [];
    const linkedLineIds = Array.from(
      new Set(
        current.clips
          .map((clip) => clip.lyricLineId)
          .filter((lineId): lineId is string => !!lineId),
      ),
    );
    publishLyricsSnapshot({
      lyrics,
      selectedLineId,
      timelineOnsets,
      sections,
      linkedLineIds,
      fps: current.settings.fps,
    });
  }, [doc, selectedLineId]);

  useEffect(() => {
    const linked = doc.clips.filter(
      (clip) => selected.has(clip.id) && clip.lyricLineId,
    );
    if (linked.length > 0) {
      const lineId = linked[linked.length - 1].lyricLineId ?? null;
      if (lineId && lineId !== selectedLineIdRef.current) {
        selectedLineIdRef.current = lineId;
        setSelectedLineId(lineId);
      }
    } else if (selected.size > 0 && selectedLineIdRef.current !== null) {
      selectedLineIdRef.current = null;
      setSelectedLineId(null);
    }
  }, [selected, doc.clips]);

  useEffect(() => {
    // Text inspector edits: update clip text (and optional preset) or a linked
    // Stage 5 lyric line as one undoable commit. Registered once; handlers read
    // refs and setters.
    const onTextClipUpdate = (event: Event) => {
      const detail = (
        event as CustomEvent<{ clipId?: string; text?: string; textStyle?: string }>
      ).detail;
      if (!detail?.clipId) {
        return;
      }
      const current = docRef.current;
      const target = current.clips.find(
        (clip) => clip.id === detail.clipId && clip.kind === "text",
      );
      if (!target) {
        return;
      }
      const lyrics = current.lyrics ?? emptyLyrics();
      const isLinkedToLyric = Boolean(
        target.lyricLineId && lyrics.lines.some((line) => line.id === target.lyricLineId),
      );
      if (isLinkedToLyric && detail.text !== undefined) {
        const nextLyrics = withUpdatedLyricLineText(lyrics, target.lyricLineId!, detail.text);
        if (nextLyrics !== lyrics) {
          applyLyrics(nextLyrics);
        }
        if (detail.textStyle !== undefined && detail.textStyle !== target.textStyle) {
          const latest = docRef.current;
          commit({
            ...latest,
            clips: latest.clips.map((clip) =>
              clip.id === target.id ? { ...clip, textStyle: detail.textStyle } : clip,
            ),
          });
        }
        return;
      }
      let changed = false;
      const clips = current.clips.map((clip) => {
        if (clip.id !== detail.clipId || clip.kind !== "text") {
          return clip;
        }
        const nextText =
          detail.text !== undefined ? detail.text.replace(/\r\n/g, "\n") : clip.text;
        const nextStyle =
          detail.textStyle !== undefined ? detail.textStyle : clip.textStyle;
        if (nextText === clip.text && nextStyle === clip.textStyle) {
          return clip;
        }
        changed = true;
        const trimmed = (nextText ?? "").trim();
        const name = trimmed ? trimmed.split("\n")[0].slice(0, 40) : clip.name;
        return { ...clip, text: nextText, textStyle: nextStyle, name };
      });
      if (changed) {
        commit({ ...current, clips });
      }
    };
    const onLyricLineUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{ lineId?: string; text?: string }>).detail;
      if (!detail?.lineId || detail.text === undefined) {
        return;
      }
      const current = docRef.current;
      const lyrics = current.lyrics ?? emptyLyrics();
      const nextLyrics = withUpdatedLyricLineText(lyrics, detail.lineId, detail.text);
      if (nextLyrics !== lyrics) {
        applyLyrics(nextLyrics);
      }
    };
    window.addEventListener("lyree:text-clip-update", onTextClipUpdate);
    window.addEventListener("lyree:lyric-line-update", onLyricLineUpdate);
    return () => {
      window.removeEventListener("lyree:text-clip-update", onTextClipUpdate);
      window.removeEventListener("lyree:lyric-line-update", onLyricLineUpdate);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function timeFromClientX(clientX: number, alt = false): number {
    const lanes = lanesRef.current;
    if (!lanes) {
      return 0;
    }
    const rect = lanes.getBoundingClientRect();
    const raw = Math.max(0, (clientX - rect.left) / docRef.current.settings.zoom);
    if (alt) {
      return raw;
    }
    const step = snapStep(docRef.current.settings);
    return step > 0 ? Math.round(raw / step) * step : raw;
  }

  function beginScrub(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    setPlaying(false);
    setPlayheadSafe(timeFromClientX(event.clientX, event.altKey));

    const pointerId = event.pointerId;
    const captureTarget = event.currentTarget;
    try {
      captureTarget.setPointerCapture(pointerId);
    } catch {
      // Best-effort.
    }

    const onMove = (moveEvent: PointerEvent) => {
      setPlayheadSafe(timeFromClientX(moveEvent.clientX, moveEvent.altKey));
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

    if (mode === "slip") {
      setSnapGuide(null);
      if (Math.abs(dx) < 0.00001) {
        return null;
      }
      const next = slipClips(originalDoc, selectedIds, dx, { expandGroups: false });
      return next === originalDoc ? null : next;
    }

    if (mode === "ripple-trim-start" || mode === "ripple-trim-end") {
      const edge = mode === "ripple-trim-start" ? "start" : "end";
      const edgeRef = edge === "start" ? primary.start : primary.start + primary.duration;
      const rawEdge = edgeRef + dx;
      if (!alt) {
        const guide = snapTime(originalDoc, rawEdge, {
          pxPerSecond: activeZoom,
          excludeClipId: primary.id,
          playhead: playheadRef.current,
          markers: originalDoc.markers.map((marker) => marker.time),
        });
        const dragged = snapTime(originalDoc, rawEdge, {
          pxPerSecond: activeZoom,
          excludeClipId: primary.id,
          playhead: playheadRef.current,
          markers: originalDoc.markers.map((marker) => marker.time),
          forceGrid: false,
          gridThresholdPx: 6,
        });
        setSnapGuide(originalDoc.settings.snap === "off" ? null : guide);
        const next = rippleTrimClip(originalDoc, primary.id, edge, dragged - edgeRef);
        return next === originalDoc ? null : next;
      }
      setSnapGuide(null);
      const next = rippleTrimClip(originalDoc, primary.id, edge, dx);
      return next === originalDoc ? null : next;
    }

    if (mode === "move") {
      let start = primary.start + dx;
      const minStart = Math.min(...state.originals.map((clip) => clip.start));
      start = Math.max(0, start);

      if (!alt) {
        const guide = Math.max(
          0,
          snapTime(originalDoc, start, {
            pxPerSecond: activeZoom,
            excludeClipIds: selectedIds,
            playhead: playheadRef.current,
            markers: originalDoc.markers.map((marker) => marker.time),
          }),
        );
        start = snapTime(originalDoc, start, {
          pxPerSecond: activeZoom,
          excludeClipIds: selectedIds,
          playhead: playheadRef.current,
          markers: originalDoc.markers.map((marker) => marker.time),
          forceGrid: false,
          gridThresholdPx: 6,
        });
        setSnapGuide(originalDoc.settings.snap === "off" ? null : guide);
      } else {
        setSnapGuide(null);
      }

      let delta = start - primary.start;
      if (minStart + delta < 0) {
        delta = -minStart;
      }
      if (Math.abs(delta) < 0.00001) {
        return null;
      }
      const movedClips = originalDoc.clips.map((clip) =>
        selectedIds.has(clip.id)
          ? {
              ...clip,
              start: clip.lyricLineId
                ? roundMsValue(Math.max(0, clip.start + delta))
                : round(Math.max(0, clip.start + delta)),
            }
          : clip,
      );
      const movedLyrics = shiftLyricsForClips(
        originalDoc.lyrics ?? emptyLyrics(),
        originalDoc.clips,
        selectedIds,
        delta,
      );
      return {
        ...originalDoc,
        clips: movedClips,
        lyrics: movedLyrics,
      };
    }

    const end = primary.start + primary.duration;
    const timeRound = primary.lyricLineId ? roundMsValue : round;
    const speed = clipSpeed(primary);
    if (mode === "trim-start") {
      const minStart = Math.max(0, primary.start - primary.offset / speed);
      let start = clamp(primary.start + dx, minStart, end - MIN_CLIP);
      let guide: number | null = null;
      if (!alt) {
        guide = clamp(
          snapTime(originalDoc, start, {
            pxPerSecond: activeZoom,
            excludeClipIds: selectedIds,
            playhead: playheadRef.current,
            markers: originalDoc.markers.map((marker) => marker.time),
          }),
          minStart,
          end - MIN_CLIP,
        );
        start = snapTime(originalDoc, start, {
          pxPerSecond: activeZoom,
          excludeClipIds: selectedIds,
          playhead: playheadRef.current,
          markers: originalDoc.markers.map((marker) => marker.time),
          forceGrid: false,
          gridThresholdPx: 6,
        });
      }
      start = clamp(start, minStart, end - MIN_CLIP);
      setSnapGuide(originalDoc.settings.snap === "off" ? null : guide);
      const clipStart = timeRound(start);
      const clipDuration = Math.max(MIN_CLIP, timeRound(end - start));
      const clipEnd = timeRound(clipStart + clipDuration);
      const baseLyrics = originalDoc.lyrics ?? emptyLyrics();
      return {
        ...originalDoc,
        clips: originalDoc.clips.map((clip) =>
          clip.id === primary.id
            ? {
                ...clip,
                start: clipStart,
                duration: clipDuration,
                offset: round(primary.offset + (start - primary.start) * speed),
              }
            : clip,
        ),
        lyrics: primary.lyricLineId
          ? rescaleLyricsForClip(baseLyrics, primary, clipStart, clipEnd)
          : baseLyrics,
      };
    }

    const maxDuration = maxClipDuration(primary);
    const maxEnd = Number.isFinite(maxDuration) ? primary.start + maxDuration : Number.POSITIVE_INFINITY;
    let nextEnd = end + dx;
    if (Number.isFinite(maxDuration)) {
      nextEnd = Math.min(nextEnd, maxEnd);
    }
    nextEnd = Math.max(primary.start + MIN_CLIP, nextEnd);
    let guideEnd: number | null = null;
    if (!alt) {
      guideEnd = snapTime(originalDoc, nextEnd, {
        pxPerSecond: activeZoom,
        excludeClipIds: selectedIds,
        playhead: playheadRef.current,
        markers: originalDoc.markers.map((marker) => marker.time),
      });
      if (Number.isFinite(maxDuration)) {
        guideEnd = Math.min(guideEnd, maxEnd);
      }
      guideEnd = Math.max(primary.start + MIN_CLIP, guideEnd);
      nextEnd = snapTime(originalDoc, nextEnd, {
        pxPerSecond: activeZoom,
        excludeClipIds: selectedIds,
        playhead: playheadRef.current,
        markers: originalDoc.markers.map((marker) => marker.time),
        forceGrid: false,
        gridThresholdPx: 6,
      });
    }
    if (Number.isFinite(maxDuration)) {
      nextEnd = Math.min(nextEnd, maxEnd);
    }
    nextEnd = Math.max(primary.start + MIN_CLIP, nextEnd);
    setSnapGuide(originalDoc.settings.snap === "off" ? null : guideEnd);
    const clipDuration = Math.max(MIN_CLIP, timeRound(nextEnd - primary.start));
    const clipStart = timeRound(primary.start);
    const clipEnd = timeRound(clipStart + clipDuration);
    const baseLyrics = originalDoc.lyrics ?? emptyLyrics();
    return {
      ...originalDoc,
      clips: originalDoc.clips.map((clip) =>
        clip.id === primary.id ? { ...clip, duration: clipDuration } : clip,
      ),
      lyrics: primary.lyricLineId
        ? rescaleLyricsForClip(baseLyrics, primary, clipStart, clipEnd)
        : baseLyrics,
    };
  }

  /** Snap the final drag position to the grid/edge/marker target. */
  function snapReleased(active: ClipDrag, current: TimelineDoc): TimelineDoc {
    if (
      active.mode === "slip" ||
      active.mode === "ripple-trim-start" ||
      active.mode === "ripple-trim-end"
    ) {
      return current;
    }
    if (current.settings.snap === "off") {
      return current;
    }
    const primary = current.clips.find((clip) => clip.id === active.primary.id);
    if (!primary) {
      return current;
    }
    const selectedIds = new Set(active.originals.map((clip) => clip.id));
    const options = {
      pxPerSecond: current.settings.zoom,
      excludeClipIds: selectedIds,
      playhead: playheadRef.current,
      markers: current.markers.map((marker) => marker.time),
    };

    if (active.mode === "move") {
      const target = Math.max(0, snapTime(current, primary.start, options));
      let shift = target - primary.start;
      const selected = current.clips.filter((clip) => selectedIds.has(clip.id));
      const earliest = Math.min(...selected.map((clip) => clip.start));
      if (earliest + shift < 0) {
        shift = -earliest;
      }
      if (Math.abs(shift) < 0.000001) {
        return current;
      }
      const movedClips = current.clips.map((clip) =>
        selectedIds.has(clip.id)
          ? {
              ...clip,
              start: clip.lyricLineId
                ? roundMsValue(clip.start + shift)
                : round(clip.start + shift),
            }
          : clip,
      );
      const baseLyrics = current.lyrics ?? emptyLyrics();
      return {
        ...current,
        clips: movedClips,
        lyrics: shiftLyricsForClips(baseLyrics, current.clips, selectedIds, shift),
      };
    }

    const timeRound = primary.lyricLineId ? roundMsValue : round;
    if (active.mode === "trim-start") {
      const end = primary.start + primary.duration;
      const speed = clipSpeed(primary);
      const minStart = Math.max(0, primary.start - primary.offset / speed);
      const target = clamp(
        snapTime(current, primary.start, options),
        minStart,
        end - MIN_CLIP,
      );
      if (Math.abs(target - primary.start) < 0.000001) {
        return current;
      }
      const clipStart = timeRound(target);
      const clipDuration = Math.max(MIN_CLIP, timeRound(end - target));
      const clipEnd = timeRound(clipStart + clipDuration);
      const baseLyrics = current.lyrics ?? emptyLyrics();
      return {
        ...current,
        clips: current.clips.map((clip) =>
          clip.id === primary.id
            ? {
                ...clip,
                start: clipStart,
                duration: clipDuration,
                offset: round(primary.offset + (target - primary.start) * speed),
              }
            : clip,
        ),
        lyrics: primary.lyricLineId
          ? rescaleLyricsForClip(baseLyrics, primary, clipStart, clipEnd)
          : baseLyrics,
      };
    }

    const maxDuration = maxClipDuration(primary);
    let target = snapTime(current, primary.start + primary.duration, options);
    if (Number.isFinite(maxDuration)) {
      target = Math.min(target, primary.start + maxDuration);
    }
    target = Math.max(primary.start + MIN_CLIP, target);
    if (Math.abs(target - (primary.start + primary.duration)) < 0.000001) {
      return current;
    }
    const clipDuration = Math.max(MIN_CLIP, timeRound(target - primary.start));
    const clipStart = primary.lyricLineId ? roundMsValue(primary.start) : primary.start;
    const clipEnd = timeRound(clipStart + clipDuration);
    const baseLyrics = current.lyrics ?? emptyLyrics();
    return {
      ...current,
      clips: current.clips.map((clip) =>
        clip.id === primary.id
          ? {
              ...clip,
              start: primary.lyricLineId ? clipStart : clip.start,
              duration: clipDuration,
            }
          : clip,
      ),
      lyrics: primary.lyricLineId
        ? rescaleLyricsForClip(baseLyrics, primary, clipStart, clipEnd)
        : baseLyrics,
    };
  }

  function sameClips(a: TimelineDoc, b: TimelineDoc): boolean {
    if (a.clips.length !== b.clips.length) {
      return false;
    }
    return a.clips.every((clip, index) => {
      const other = b.clips[index];
      return (
        clip.id === other.id &&
        clip.trackId === other.trackId &&
        Math.abs(clip.start - other.start) < 0.000001 &&
        Math.abs(clip.duration - other.duration) < 0.000001 &&
        Math.abs(clip.offset - other.offset) < 0.000001
      );
    });
  }

  function beginClipPointer(
    event: React.PointerEvent<HTMLElement>,
    clip: Clip,
    mode: DragMode,
  ) {
    if (event.button !== 0) {
      return;
    }
    const track = docRef.current.tracks.find((candidate) => candidate.id === clip.trackId);
    if (!track || track.locked || clip.locked) {
      return;
    }

    if (tool === "blade" && mode === "move") {
      event.preventDefault();
      event.stopPropagation();
      const rect = event.currentTarget.getBoundingClientRect();
      const raw = clip.start + (event.clientX - rect.left) / docRef.current.settings.zoom;
      const step = snapStep(docRef.current.settings);
      const time =
        event.altKey || step <= 0 ? raw : Math.round(raw / step) * step;
      cutClipsAtTrack(clip.trackId, time);
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    let effectiveMode: DragMode = mode;
    if (mode === "move" && tool === "slip") {
      effectiveMode = "slip";
    }
    if (mode === "trim-start" && (tool === "ripple" || event.shiftKey)) {
      effectiveMode = "ripple-trim-start";
    }
    if (mode === "trim-end" && (tool === "ripple" || event.shiftKey)) {
      effectiveMode = "ripple-trim-end";
    }

    const groupSet = expandSelectionWithGroups(docRef.current, [clip.id]);

    if (event.shiftKey && mode === "move") {
      const next = new Set(selectedRef.current);
      const hadClip = next.has(clip.id);
      for (const id of groupSet) {
        if (hadClip) {
          next.delete(id);
        } else {
          next.add(id);
        }
      }
      applySelection(next, hadClip ? null : clip.id);
      return;
    }

    let selection = selectedRef.current;
    if (effectiveMode === "move" || effectiveMode === "slip") {
      if (!selection.has(clip.id)) {
        selection = groupSet;
      } else if (clip.groupId) {
        selection = expandSelectionWithGroups(docRef.current, selection);
      }
    } else {
      selection = new Set([clip.id]);
    }
    if (selection !== selectedRef.current) {
      applySelection(selection, clip.id);
    } else {
      setPrimaryClipId(clip.id);
    }

    const originals = docRef.current.clips.filter(
      (candidate) => selection.has(candidate.id) && !clipIsLocked(docRef.current, candidate),
    );
    const usesSelection = effectiveMode === "move" || effectiveMode === "slip";
    const state: ClipDrag = {
      mode: effectiveMode,
      clipId: clip.id,
      startX: event.clientX,
      originalDoc: docRef.current,
      originals: usesSelection ? originals : [clip],
      primary: clip,
      changed: false,
      rawDelta: 0,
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
      // Ignore sub-pixel jitter so a click never becomes a 1 px edit.
      if (!active.changed && Math.abs(moveEvent.clientX - active.startX) < 3) {
        return;
      }
      const dx = (moveEvent.clientX - active.startX) / active.originalDoc.settings.zoom;
      active.rawDelta = dx;
      const next = buildDragDoc(active, dx, moveEvent.altKey);
      if (next) {
        previewDoc(next);
        active.changed = true;
      } else {
        // Returning to the original snapped position must visually snap back.
        previewDoc(active.originalDoc);
        active.changed = false;
      }
    };
    const onUp = (upEvent?: Event) => {
      const active = dragRef.current;
      dragRef.current = null;
      setDragActive(false);
      setSnapGuide(null);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", onUp);
      try {
        captureTarget.releasePointerCapture(pointerId);
      } catch {
        // Capture may already be gone after a cancel or blur.
      }
      if (!active?.changed) {
        return;
      }
      const alt = upEvent instanceof PointerEvent ? upEvent.altKey : false;
      if (
        active.mode === "ripple-trim-start" ||
        active.mode === "ripple-trim-end"
      ) {
        const edge = active.mode === "ripple-trim-start" ? "start" : "end";
        const base = active.originalDoc;
        const baseClip = base.clips.find((candidate) => candidate.id === active.primary.id);
        if (!baseClip) {
          previewDoc(active.originalDoc);
          return;
        }
        let finalDoc: TimelineDoc;
        if (alt) {
          finalDoc = docRef.current;
        } else {
          const edgeRef =
            edge === "start" ? baseClip.start : baseClip.start + baseClip.duration;
          const rawEdge = edgeRef + active.rawDelta;
          const snapped = snapTime(base, rawEdge, {
            pxPerSecond: base.settings.zoom,
            excludeClipId: baseClip.id,
            playhead: playheadRef.current,
            markers: base.markers.map((marker) => marker.time),
          });
          finalDoc = rippleTrimClip(base, baseClip.id, edge, snapped - edgeRef);
        }
        if (sameClips(finalDoc, active.originalDoc)) {
          previewDoc(active.originalDoc);
          return;
        }
        previewDoc(finalDoc);
        finishDrag(active.originalDoc);
        return;
      }
      const released = alt ? docRef.current : snapReleased(active, docRef.current);
      if (sameClips(released, active.originalDoc)) {
        // A short drag that snaps back to the start is not an edit.
        previewDoc(active.originalDoc);
        return;
      }
      previewDoc(released);
      finishDrag(active.originalDoc);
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
    if (event.button !== 0) {
      return;
    }
    if (tool === "blade") {
      const lane = event.currentTarget;
      const trackId = lane.dataset.trackId;
      if (trackId) {
        event.preventDefault();
        cutClipsAtTrack(trackId, bladeTimeAt(event.clientX, lane, event.altKey));
      }
      return;
    }
    if (event.target !== event.currentTarget) {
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
    setPlayheadSafe(timeFromClientX(event.clientX, event.altKey));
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
      const marqueeTrackTops = trackOffsets(current.tracks);
      for (const clip of current.clips) {
        const trackIndex = current.tracks.findIndex((track) => track.id === clip.trackId);
        if (trackIndex < 0 || current.tracks[trackIndex].hidden) {
          continue;
        }
        const laneHeight = trackHeight(current.tracks[trackIndex]);
        const clipRect = {
          x: clip.start * current.settings.zoom,
          y: FX_LANE_HEIGHT + (marqueeTrackTops[trackIndex] ?? 0),
          width: clip.duration * current.settings.zoom,
          height: laneHeight,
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
      const expanded = expandSelectionWithGroups(current, next);
      applySelection(expanded);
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
    const timeline = timelineSectionRef.current;
    if (timeline) {
      // Suppress clip position transitions while zooming so 200 clips don't
      // each start a 45 ms left/width animation on every wheel step.
      timeline.classList.add("zooming");
      if (zoomClassTimerRef.current !== undefined) {
        window.clearTimeout(zoomClassTimerRef.current);
      }
      zoomClassTimerRef.current = window.setTimeout(() => {
        zoomClassTimerRef.current = undefined;
        timeline.classList.remove("zooming");
      }, 220);
    }
    // Apply clip geometry directly so 200 ClipView components don't have to
    // re-render through React for every wheel step; ClipView skips zoom-only
    // prop changes and catches up whenever any other prop changes.
    const content = contentRef.current;
    if (content) {
      content.style.width = `${Math.max(contentDuration(docRef.current) * next, 640)}px`;
      const nodes = content.querySelectorAll<HTMLElement>(".tl-clip");
      for (const node of nodes) {
        const start = Number(node.dataset.start ?? 0);
        const duration = Number(node.dataset.duration ?? 0);
        node.style.left = `${start * next}px`;
        node.style.width = `${Math.max(6, duration * next)}px`;
      }
    }
    updateSettings({ zoom: next });
    requestAnimationFrame(() => {
      const scroll = scrollRef.current;
      if (scroll) {
        scroll.scrollLeft = Math.max(0, anchor * next - scroll.clientWidth * 0.35);
      }
    });
  }

  function beginTrackResize(event: React.PointerEvent<HTMLElement>, trackId: string) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const original = docRef.current;
    const track = original.tracks.find((candidate) => candidate.id === trackId);
    if (!track) {
      return;
    }
    const startY = event.clientY;
    const startHeight = trackHeight(track);
    let changed = false;
    const onMove = (moveEvent: PointerEvent) => {
      const height = clamp(
        Math.round(startHeight + (moveEvent.clientY - startY)),
        MIN_TRACK_HEIGHT,
        MAX_TRACK_HEIGHT,
      );
      if (height === startHeight) {
        if (changed) {
          previewDoc(original);
          changed = false;
        }
        return;
      }
      previewDoc(setTrackHeight(original, trackId, height));
      changed = true;
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("blur", onUp);
    };
    const onUp = () => {
      cleanup();
      if (!changed) {
        return;
      }
      const finalDoc = docRef.current;
      if (finalDoc === original) {
        return;
      }
      finishDrag(original);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("blur", onUp);
  }

  function resetTrackHeight(trackId: string) {
    const current = docRef.current;
    const next = setTrackHeight(current, trackId, LANE_HEIGHT);
    if (next !== current) {
      commit(next);
    }
  }

  const rulerMarks = useMemo(() => {
    const bar = barDuration(doc.settings);
    const start = gridStart(doc.settings);
    const barPx = bar * zoom;
    const stepBars = barPx >= 56 ? 1 : Math.ceil(56 / Math.max(1, barPx));
    const marks: { bar: number; time: number }[] = [];
    const totalBars = Math.ceil(Math.max(0, contentDuration(doc) - start) / bar);
    for (let barIndex = 0; barIndex < totalBars; barIndex += stepBars) {
      marks.push({ bar: barIndex + 1, time: start + barIndex * bar });
    }
    return marks;
  }, [doc, zoom]);

  const beatPx = beatDuration(doc.settings) * zoom;
  const barPx = barDuration(doc.settings) * zoom;
  const stepPx = Math.max(6, snapStep(doc.settings) * zoom);
  const gridOffsetPx = gridStart(doc.settings) * zoom;
  const laneBackground = useMemo(
    () => ({
      backgroundImage:
        "linear-gradient(to right, rgba(255,255,255,0.075) 1px, transparent 1px), linear-gradient(to right, rgba(255,255,255,0.026) 1px, transparent 1px)",
      backgroundSize: `${Math.max(12, barPx)}px 100%, ${doc.settings.snap === "off" ? Math.max(12, beatPx) : stepPx}px 100%`,
      backgroundPosition: `${gridOffsetPx}px 0, ${gridOffsetPx}px 0`,
    }),
    [barPx, beatPx, doc.settings.snap, gridOffsetPx, stepPx],
  );

  const trackTops = useMemo(() => trackOffsets(doc.tracks), [doc.tracks]);
  const tracksHeight = useMemo(() => totalTracksHeight(doc.tracks), [doc.tracks]);
  const timelineSections = useMemo(() => analysisSectionsInTimeline(doc), [doc]);
  const fxLayout = useMemo(() => layoutOverlayEffects(doc.effects ?? []), [doc.effects]);
  const clipsByTrack = useMemo(() => {
    const map = new Map<string, Clip[]>();
    for (const track of doc.tracks) {
      map.set(track.id, []);
    }
    for (const clip of doc.clips) {
      const list = map.get(clip.trackId);
      if (list) {
        list.push(clip);
      } else {
        map.set(clip.trackId, [clip]);
      }
    }
    return map;
  }, [doc.clips, doc.tracks]);
  const overlapsByTrack = useMemo(() => {
    const map = new Map<string, ReturnType<typeof overlapRegions>>();
    for (const track of doc.tracks) {
      map.set(track.id, overlapRegions(clipsByTrack.get(track.id) ?? EMPTY_CLIPS));
    }
    return map;
  }, [doc.tracks, clipsByTrack]);

  const analysisClip = useMemo(
    () => doc.clips.find((clip) => clip.id === doc.analysisClipId),
    [doc.clips, doc.analysisClipId],
  );

  const analysisOverlay = useMemo(() => {
    const analysis = doc.analysis;
    if (!analysis || !analysisClip || analysisClip.kind !== "audio") {
      return null;
    }
    const laneTrack = doc.tracks.find((track) => track.id === analysisClip.trackId);
    const laneHeight = laneTrack ? trackHeight(laneTrack) : LANE_HEIGHT;
    const origin = analysisClip.start - analysisClip.offset;
    const clipEnd = analysisClip.start + analysisClip.duration;
    const sections = analysis.sections.flatMap((section, index) => {
      const left = Math.max(0, origin + section.start);
      const right = Math.min(clipEnd, origin + section.end);
      if (right - left < 0.08) {
        return [];
      }
      return [
        {
          key: `${section.label}-${index}`,
          label: SECTION_LABELS[section.label] ?? section.label,
          rawLabel: section.label,
          left,
          width: right - left,
          energy: section.energy,
        },
      ];
    });

    const points = analysis.energy
      .filter(
        (frame) =>
          frame.time >= analysisClip.offset &&
          frame.time <= analysisClip.offset + analysisClip.duration,
      )
      .map((frame) => ({
        x: (origin + frame.time) * zoom,
        y: laneHeight - 3 - frame.rms * Math.max(8, laneHeight - 11),
      }));
    const line = points
      .map(
        (point, index) =>
          `${index === 0 ? "M" : "L"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`,
      )
      .join(" ");
    const first = points[0];
    const last = points[points.length - 1];
    const area =
      points.length > 1
        ? `${line} L${last.x.toFixed(1)} ${laneHeight} L${first.x.toFixed(1)} ${laneHeight} Z`
        : "";

    return {
      trackId: analysisClip.trackId,
      sections,
      line,
      area,
      laneHeight,
      width: Math.max(width, 640),
    };
  }, [analysisClip, doc.analysis, doc.tracks, width, zoom]);

  const pulseOverlay = useMemo(() => {
    const pulse = doc.pulse;
    if (!pulse || pulse.points.length === 0) {
      return null;
    }
    const origin =
      pulse.timeBase === "media" && analysisClip
        ? analysisClip.start - analysisClip.offset
        : 0;
    const top = 9;
    const bottom = 6;
    const usable = PULSE_LANE_HEIGHT - top - bottom;
    const points = pulse.points
      .filter((point) => Number.isFinite(point.time) && Number.isFinite(point.value))
      .map((point) => ({
        x: (origin + point.time) * zoom,
        y: top + (1 - clamp(point.value, 0, 1)) * usable,
      }))
      .sort((left, right) => left.x - right.x);
    if (points.length === 0) {
      return null;
    }
    const line = points
      .map(
        (point, index) =>
          `${index === 0 ? "M" : "L"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`,
      )
      .join(" ");
    const first = points[0];
    const last = points[points.length - 1];
    const area =
      points.length > 1
        ? `${line} L${last.x.toFixed(1)} ${PULSE_LANE_HEIGHT} L${first.x.toFixed(1)} ${PULSE_LANE_HEIGHT} Z`
        : "";
    const preset = getPulsePreset(pulse.preset);
    return {
      line,
      area,
      width: Math.max(width, 640),
      points,
      label: preset.label,
      intensity: pulse.intensity,
      preset: pulse.preset,
    };
  }, [analysisClip, doc.pulse, width, zoom]);

  const analysisConfidence = doc.analysis?.confidence ?? 0;
  const confidenceTone =
    analysisConfidence >= 0.65 ? "good" : analysisConfidence >= 0.5 ? "warn" : "low";
  const mediaDropIndex = mediaDrag?.trackId
    ? doc.tracks.findIndex((track) => track.id === mediaDrag.trackId)
    : -1;
  const mediaDropTop = FX_LANE_HEIGHT + (trackTops[mediaDropIndex] ?? 0);
  const mediaDropHeight =
    mediaDropIndex >= 0 ? trackHeight(doc.tracks[mediaDropIndex]) : LANE_HEIGHT;
  const bladeIndex = bladeHover
    ? doc.tracks.findIndex((track) => track.id === bladeHover.trackId)
    : -1;
  const bladeTop =
    RULER_HEIGHT +
    (pulseOverlay ? PULSE_LANE_HEIGHT : 0) +
    FX_LANE_HEIGHT +
    (trackTops[bladeIndex] ?? 0);
  const bladeHeight =
    bladeIndex >= 0 ? trackHeight(doc.tracks[bladeIndex]) : LANE_HEIGHT;
  const selectedClips = useMemo(
    () => doc.clips.filter((clip) => selected.has(clip.id)),
    [doc.clips, selected],
  );
  const primaryClip =
    doc.clips.find((clip) => clip.id === primaryClipId && selected.has(clip.id)) ??
    selectedClips[0];
  const primaryNextClip = primaryClip ? nextClipOnTrack(doc, primaryClip) : undefined;
  const primaryMaxOverlap = primaryClip ? maxTransitionOverlap(doc, primaryClip.id) : 0;
  const hasSelection = selected.size > 0;
  const selectionHasGroup = selectedClips.some((clip) => Boolean(clip.groupId));
  const hasInOut = (doc.inPoint ?? null) !== null || (doc.outPoint ?? null) !== null;
  const canLoopFromContext =
    inOutRange(doc) !== null || selectionRange(doc, selected) !== null;
  const menuClip =
    contextMenu?.kind === "clip"
      ? doc.clips.find((clip) => clip.id === contextMenu.clipId)
      : undefined;
  const menuTrack = menuClip
    ? doc.tracks.find((track) => track.id === menuClip.trackId)
    : undefined;
  const menuLocked = !!menuTrack?.locked || !!menuClip?.locked;
  const menuLaneTrack =
    contextMenu?.kind === "lane"
      ? doc.tracks.find((track) => track.id === contextMenu.trackId)
      : undefined;
  const menuPasteDisabled =
    clipboardCount === 0 || !!menuLaneTrack?.locked || !!menuLaneTrack?.hidden;
  const menuCanSplit =
    !!menuClip &&
    !menuLocked &&
    playhead > menuClip.start + 0.04 &&
    playhead < menuClip.start + menuClip.duration - 0.04;
  const menuMarker =
    contextMenu?.kind === "marker"
      ? doc.markers.find((marker) => marker.id === contextMenu.markerId)
      : undefined;
  const menuPosition = contextMenu
    ? {
        left: Math.min(contextMenu.x, Math.max(8, window.innerWidth - 224)),
        top: Math.min(contextMenu.y, Math.max(8, window.innerHeight - 340)),
      }
    : { left: 0, top: 0 };
  const editMenuAction = (action: () => void) => {
    setEditMenu(null);
    action();
    editMenuButtonRef.current?.focus({ preventScroll: true });
  };

  return (
    <section
      ref={timelineSectionRef}
      tabIndex={-1}
      className={`timeline tl-timeline tool-${tool} ${dragActive ? "dragging" : ""}`}
    >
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
            className={`icon-button ${tool === "slip" ? "active" : ""}`}
            type="button"
            aria-label="Слип"
            title="Слип: сдвиг содержимого клипа без изменения позиции (Y)"
            onClick={() => setTool("slip")}
          >
            <MoveHorizontal size={16} />
          </button>
          <button
            className={`icon-button ${tool === "ripple" ? "active" : ""}`}
            type="button"
            aria-label="Ripple-трим"
            title="Ripple-трим: тяни края клипа, следующие клипы сдвигаются (U)"
            onClick={() => setTool("ripple")}
          >
            <ArrowLeftRight size={16} />
          </button>
          <button
            className="icon-button"
            type="button"
            aria-label="Копировать"
            title="Копировать (Ctrl+C)"
            onClick={copySelected}
            disabled={selected.size === 0}
          >
            <Copy size={16} />
          </button>
          <button
            className="icon-button"
            type="button"
            aria-label="Вставить"
            title="Вставить (Ctrl+V)"
            onClick={() => pasteClips()}
            disabled={clipboardCount === 0}
          >
            <ClipboardPaste size={16} />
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
            onClick={() => addMarker()}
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

        <div className="tool-group tl-edit-group">
          <button
            ref={editMenuButtonRef}
            className={`tool-pill ${editMenu ? "active" : ""}`}
            type="button"
            aria-label="Меню правки"
            aria-haspopup="menu"
            aria-expanded={Boolean(editMenu)}
            title="Правка, регионы, выравнивание"
            onClick={(event) => {
              if (editMenu) {
                closeEditMenu();
                return;
              }
              openEditMenu(event.currentTarget);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" && !editMenu) {
                event.preventDefault();
                openEditMenu(event.currentTarget);
              }
            }}
          >
            <Layers size={14} /> Правка
          </button>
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
            className={`tool-pill tl-toggle icon-toggle ${doc.settings.follow ? "active" : ""}`}
            type="button"
            aria-label="Следовать за плейхедом"
            aria-pressed={doc.settings.follow}
            onClick={() => updateSettings({ follow: !doc.settings.follow })}
            title="Следовать за плейхедом"
          >
            <Crosshair size={14} />
          </button>
          <button
            className={`tool-pill tl-toggle icon-toggle ${doc.settings.loop ? "active" : ""}`}
            type="button"
            aria-label="Зациклить воспроизведение"
            aria-pressed={doc.settings.loop}
            onClick={() => updateSettings({ loop: !doc.settings.loop })}
            title="Зациклить воспроизведение"
          >
            <Repeat size={14} />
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
          <label className="tool-pill bpm-pill bpm-editable" title="BPM">
            <Activity size={14} />
            <input
              className="bpm-input"
              type="number"
              min={40}
              max={300}
              step={0.01}
              aria-label="BPM"
              value={bpmDraft}
              onChange={(event) => setBpmDraft(event.target.value)}
              onBlur={commitBpm}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  bpmCancelRef.current = true;
                  setBpmDraft(String(docRef.current.settings.bpm));
                  event.currentTarget.blur();
                }
              }}
            />
            <span className="mono bpm-unit">BPM</span>
          </label>
          <button
            className={`tool-pill timings-trigger ${timingsOpen ? "active" : ""}`}
            type="button"
            onClick={onOpenTimings}
            aria-expanded={timingsOpen}
            aria-controls="lyrics-panel"
            title={timingsOpen ? "Скрыть редактор таймингов" : "Открыть редактор таймингов"}
          >
            <Clock3 size={14} /> Тайминги
          </button>
        </div>

        <div className="tool-group tempo-group" ref={tempoMenuRef}>
          <button
            className="tool-pill analyze-pill"
            type="button"
            disabled={analysisBusy}
            onClick={() => void runAnalysis()}
            title={analysisError ?? "Анализ BPM, сетки, секций и энергии"}
          >
            <Music2 size={14} /> {analysisBusy ? "Анализ…" : "Анализ"}
          </button>
          <button
            ref={tempoButtonRef}
            className={`tool-pill tempo-pill ${tempoMenuOpen ? "active" : ""}`}
            type="button"
            onClick={() => setTempoMenuOpen((open) => !open)}
            aria-expanded={tempoMenuOpen}
            aria-haspopup="dialog"
            title="Темп, офсет, размер, метроном"
          >
            <SlidersHorizontal size={14} /> Темп
            {doc.analysis && (
              <span
                className={`tl-confidence-dot ${confidenceTone}`}
                title={`Уверенность анализа ${Math.round(analysisConfidence * 100)}%`}
              />
            )}
          </button>

          {tempoMenuOpen &&
            createPortal(
              <div
                ref={tempoPopoverRef}
                className="tl-tempo-menu"
                role="dialog"
                aria-label="Темп и сетка"
                style={{
                  left: tempoMenuPos?.left ?? 0,
                  top: tempoMenuPos?.top ?? 0,
                  visibility: tempoMenuPos ? "visible" : "hidden",
                }}
              >
              <div className="tl-tempo-head">
                <span>Темп и сетка</span>
                <span className={`tl-confidence ${confidenceTone}`}>
                  {doc.analysis
                    ? `${Math.round(analysisConfidence * 100)}%`
                    : "нет анализа"}
                </span>
              </div>

              {analysisError && (
                <div className="tl-tempo-error" role="alert">
                  {analysisError}
                </div>
              )}
              {doc.analysis && confidenceTone !== "good" && (
                <div className="tl-tempo-warn">
                  {confidenceTone === "warn"
                    ? "Средняя уверенность анализа — проверь сетку и при необходимости поправь BPM."
                    : "Низкая уверенность анализа — проверь BPM вручную или кнопками ÷2 / ×2."}
                </div>
              )}

              <div className="tl-tempo-row">
                <button className="tl-tempo-tap" type="button" onClick={tapTempo}>
                  <Music2 size={13} /> TAP
                  {tapCount > 0 && <span className="mono">{tapCount}</span>}
                </button>
                <button
                  className="tl-tempo-step"
                  type="button"
                  title="Половинный темп"
                  onClick={() => scaleBpm(0.5)}
                >
                  ÷2
                </button>
                <button
                  className="tl-tempo-step"
                  type="button"
                  title="Двойной темп"
                  onClick={() => scaleBpm(2)}
                >
                  ×2
                </button>
              </div>

              <label className="tl-tempo-row">
                <span>Смещение</span>
                <input
                  className="mono tl-tempo-input"
                  value={offsetDraft}
                  aria-label="Смещение сетки в секундах"
                  onChange={(event) => setOffsetDraft(event.target.value)}
                  onBlur={commitOffset}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      event.currentTarget.blur();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      offsetCancelRef.current = true;
                      setOffsetDraft((docRef.current.settings.offset ?? 0).toFixed(3));
                      event.currentTarget.blur();
                    }
                  }}
                />
                <span className="mono muted">с</span>
              </label>

              <label className="tl-tempo-row">
                <span>Размер</span>
                <select
                  className="tl-tempo-select"
                  value={doc.settings.beatsPerBar}
                  aria-label="Музыкальный размер"
                  onChange={(event) =>
                    updateSettings({ beatsPerBar: Number(event.target.value) })
                  }
                >
                  {[2, 3, 4, 6, 8].map((beats) => (
                    <option key={beats} value={beats}>
                      {beats}/4
                    </option>
                  ))}
                </select>
              </label>

              <button
                className={`tl-tempo-row tl-tempo-toggle ${doc.settings.metronome ? "on" : ""}`}
                type="button"
                onClick={() => updateSettings({ metronome: !doc.settings.metronome })}
              >
                {doc.settings.metronome ? <Volume2 size={14} /> : <VolumeX size={14} />}
                <span>Метроном</span>
                <span className="mono muted">
                  {doc.settings.metronome ? "вкл" : "выкл"}
                </span>
              </button>

              <div className="tl-tempo-foot">
                <button
                  className="tl-tempo-reset"
                  type="button"
                  onClick={() => {
                    updateSettings({ offset: 0 });
                    setOffsetDraft("0.000");
                  }}
                >
                  Сбросить офсет
                </button>
                <span className="mono muted">
                  {doc.analysis
                    ? pluralizeRu(doc.analysis.sections.length, "секция", "секции", "секций")
                    : "не анализировался"}
                </span>
              </div>
            </div>,
            document.body,
          )}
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
          <div
            className="tl-label-spacer"
            style={{ height: RULER_HEIGHT }}
            ref={markerMenuRef}
          >
            <button
              ref={markerButtonRef}
              className="tl-marker-list-button"
              type="button"
              onClick={() => {
                if (markerMenuOpen) {
                  closeMarkerMenu();
                } else {
                  setMarkerMenuOpen(true);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown" && !markerMenuOpen) {
                  event.preventDefault();
                  setMarkerMenuOpen(true);
                }
              }}
              aria-label={`Список маркеров: ${doc.markers.length}`}
              aria-haspopup="menu"
              aria-expanded={markerMenuOpen}
              title="Список маркеров"
            >
              <Flag size={12} />
              <span className="mono">{doc.markers.length}</span>
              <ChevronDown size={11} />
            </button>

            {markerMenuOpen && (
              <div
                ref={markerMenuElRef}
                className="tl-marker-menu"
                role="menu"
                aria-label="Список маркеров"
                onKeyDown={(event) =>
                  handleTimelineMenuKeyDown(
                    event,
                    () => closeMarkerMenu(true),
                    markerButtonRef.current,
                  )
                }
              >
                <div className="tl-marker-menu-head">
                  <span>Маркеры</span>
                  <button
                    className="icon-button"
                    type="button"
                    role="menuitem"
                    aria-label="Добавить маркер"
                    title="Добавить маркер на плейхеде"
                    onClick={() => addMarker()}
                  >
                    <Flag size={12} />
                  </button>
                </div>
                {doc.markers.length === 0 ? (
                  <div className="tl-marker-menu-empty">Маркеров пока нет</div>
                ) : (
                  doc.markers.map((marker) => (
                    <div className="tl-marker-row" key={marker.id}>
                      <button
                        className="tl-marker-jump"
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setPlayheadSafe(marker.time);
                          closeMarkerMenu(true);
                        }}
                      >
                        <span>{marker.label}</span>
                        <span className="mono">{formatTimecode(marker.time)}</span>
                      </button>
                      <button
                        className="tl-marker-remove"
                        type="button"
                        role="menuitem"
                        aria-label={`Удалить маркер ${marker.label}`}
                        onClick={() => {
                          removeMarker(marker.id);
                          closeMarkerMenu(true);
                        }}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
          {pulseOverlay && (
            <div
              className="tl-pulse-label"
              style={{ height: PULSE_LANE_HEIGHT }}
              title={`Автоматизация Pulse · ${pulseOverlay.label}`}
            >
              <span className="tl-track-color tl-track-pulse" />
              <div className="tl-track-copy">
                <span className="tl-track-name">Pulse</span>
                <span className="mono tl-track-count">
                  {pulseOverlay.label} · {Math.round(pulseOverlay.intensity * 100)}%
                </span>
              </div>
            </div>
          )}
          <div className="tl-fx-label" style={{ height: FX_LANE_HEIGHT }}>
            <div className="tl-fx-toggles" role="group" aria-label="Оверлейные эффекты">
              {OVERLAY_KINDS.map((kind) => {
                const active = overlayKindEnabled(doc, kind.value);
                return (
                  <button
                    key={kind.value}
                    type="button"
                    className={`tl-fx-toggle tl-fx-${kind.value} ${active ? "active" : ""}`}
                    aria-pressed={active}
                    aria-label={kind.title}
                    title={`${kind.title}: ${active ? "вкл" : "выкл"} — клик переключает эффект`}
                    onClick={() => handleToggleOverlay(kind.value)}
                  >
                    {kind.label}
                  </button>
                );
              })}
            </div>
          </div>
          {doc.tracks.map((track) => {
            const trackClips = clipsByTrack.get(track.id) ?? EMPTY_CLIPS;
            const displayName = trackDisplayName(track);
            return (
              <div
                className={`tl-track-label ${track.hidden ? "hidden" : ""}`}
                style={{ height: trackHeight(track) }}
                key={track.id}
              >
                <span className={`tl-track-color tl-track-${track.kind}`} />
                <div className="tl-track-copy">
                  <span className="tl-track-name" title={displayName}>
                    {displayName}
                  </span>
                  <span className="mono tl-track-count">{trackClips.length}</span>
                </div>
                <div className="tl-track-controls">
                  <button
                    type="button"
                    className={`track-btn ${track.muted ? "active" : ""}`}
                    aria-label={`Звук: ${displayName}`}
                    aria-pressed={track.muted}
                    title={track.muted ? `Включить звук: ${displayName}` : `Выключить звук: ${displayName}`}
                    onClick={() => toggleTrack(track.id, "muted")}
                  >
                    M
                  </button>
                  <button
                    type="button"
                    className={`track-btn ${track.solo ? "active" : ""}`}
                    aria-label={`Соло: ${displayName}`}
                    aria-pressed={track.solo}
                    title={`Соло: ${displayName}`}
                    onClick={() => toggleTrack(track.id, "solo")}
                  >
                    S
                  </button>
                  <button
                    type="button"
                    className={`track-btn ${track.locked ? "active" : ""}`}
                    aria-label={`Блокировка: ${displayName}`}
                    aria-pressed={track.locked}
                    title={track.locked ? `Разблокировать: ${displayName}` : `Заблокировать: ${displayName}`}
                    onClick={() => toggleTrack(track.id, "locked")}
                  >
                    L
                  </button>
                  <button
                    type="button"
                    className={`track-btn ${track.hidden ? "active" : ""}`}
                    aria-label={`Видимость: ${displayName}`}
                    aria-pressed={track.hidden}
                    title={track.hidden ? `Показать дорожку: ${displayName}` : `Скрыть дорожку: ${displayName}`}
                    onClick={() => toggleTrack(track.id, "hidden")}
                  >
                    {track.hidden ? <EyeOff size={11} /> : <Eye size={11} />}
                  </button>
                </div>
                <div
                  className="tl-track-resize"
                  role="separator"
                  aria-label={`Высота дорожки ${displayName}`}
                  title="Потяни, чтобы изменить высоту дорожки; двойной клик — сброс"
                  onPointerDown={(event) => beginTrackResize(event, track.id)}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    resetTrackHeight(track.id);
                  }}
                />
              </div>
            );
          })}
        </div>

        <div className="tl-scroll" ref={scrollRef}>
          <div
            ref={contentRef}
            className="tl-content"
            style={{
              width: Math.max(width, 640),
              height:
                RULER_HEIGHT +
                (pulseOverlay ? PULSE_LANE_HEIGHT : 0) +
                FX_LANE_HEIGHT +
                tracksHeight,
            }}
          >
            <div className="tl-ruler" onPointerDown={beginScrub}>
              {rulerMarks.map((mark) => (
                <div className="tl-ruler-mark" key={mark.bar} style={{ left: mark.time * zoom }}>
                  <span className="tl-ruler-bar mono">{mark.bar}</span>
                  <span className="tl-ruler-time mono">{formatTimecode(mark.time, false)}</span>
                </div>
              ))}
              {doc.loopRegion && (
                <div
                  className={`tl-loop-region ${doc.settings.loop ? "active" : ""}`}
                  style={{
                    left: doc.loopRegion.start * zoom,
                    width: Math.max(2, (doc.loopRegion.end - doc.loopRegion.start) * zoom),
                  }}
                  title={`Регион цикла: ${formatTimecode(doc.loopRegion.start)} – ${formatTimecode(doc.loopRegion.end)}`}
                />
              )}
              {doc.inPoint !== null && doc.inPoint !== undefined && (
                <div
                  className="tl-inout in"
                  style={{ left: doc.inPoint * zoom }}
                  title={`Вход: ${formatTimecode(doc.inPoint)}`}
                >
                  <span className="tl-inout-flag mono">IN</span>
                </div>
              )}
              {doc.outPoint !== null && doc.outPoint !== undefined && (
                <div
                  className="tl-inout out"
                  style={{ left: doc.outPoint * zoom }}
                  title={`Выход: ${formatTimecode(doc.outPoint)}`}
                >
                  <span className="tl-inout-flag mono">OUT</span>
                </div>
              )}
              {doc.markers.map((marker) => (
                <button
                  className="tl-marker"
                  key={marker.id}
                  type="button"
                  style={{ left: marker.time * zoom }}
                  title={`${marker.label} · ${formatTimecode(marker.time)} · правый клик — меню`}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => setPlayheadSafe(marker.time)}
                  onDoubleClick={() => removeMarker(marker.id)}
                  onContextMenu={(event) => openMarkerMenu(event, marker.id)}
                >
                  <span className="tl-marker-label mono">{marker.label}</span>
                </button>
              ))}
            </div>

            {pulseOverlay && (
              <div className="tl-pulse-row" style={{ height: PULSE_LANE_HEIGHT }}>
                <svg
                  className="tl-pulse-curve"
                  width={pulseOverlay.width}
                  height={PULSE_LANE_HEIGHT}
                  aria-hidden="true"
                >
                  {pulseOverlay.area && (
                    <path className="tl-pulse-area" d={pulseOverlay.area} />
                  )}
                  <path className="tl-pulse-line" d={pulseOverlay.line} />
                  {pulseOverlay.points.map((point, index) =>
                    index % Math.max(1, Math.floor(pulseOverlay.points.length / 48)) === 0 ? (
                      <circle
                        key={`pulse-dot-${index}`}
                        className="tl-pulse-dot"
                        cx={point.x}
                        cy={point.y}
                        r={1.4}
                      />
                    ) : null,
                  )}
                </svg>
                <span className="mono tl-pulse-row-label">
                  {pulseOverlay.label} pulse · {Math.round(pulseOverlay.intensity * 100)}%
                </span>
                <div
                  className="tl-pulse-playhead"
                  style={{ left: playhead * zoom }}
                />
              </div>
            )}

            <div
              className="tl-lanes"
              ref={lanesRef}
              style={{ height: FX_LANE_HEIGHT + tracksHeight }}
              onPointerMove={handleLaneMove}
              onPointerLeave={() => setBladeHover(null)}
              onContextMenu={openLaneMenu}
            >
              <div
                className="tl-lane tl-fx-lane"
                style={{ height: FX_LANE_HEIGHT, ...laneBackground }}
                onPointerDown={(event) => {
                  if (event.button !== 0) {
                    return;
                  }
                  event.stopPropagation();
                  setPlaying(false);
                  setPlayheadSafe(timeFromClientX(event.clientX, event.altKey));
                }}
              >
                {(doc.effects ?? []).map((effect) => {
                  const row = fxLayout.rowsById[effect.id] ?? 0;
                  const rowGap = 2;
                  const pad = 2;
                  const blockHeight = Math.max(
                    4,
                    (FX_LANE_HEIGHT - pad * 2 - (fxLayout.rows - 1) * rowGap) / fxLayout.rows,
                  );
                  return (
                    <button
                      key={effect.id}
                      type="button"
                      className={`tl-effect-block tl-fx-${effect.kind} ${
                        effect.enabled ? "" : "off"
                      } ${blockHeight < 20 ? "compact" : ""}`}
                      style={{
                        left: effect.start * zoom,
                        width: Math.max(12, effect.duration * zoom),
                        top: pad + row * (blockHeight + rowGap),
                        height: blockHeight,
                      }}
                      title={`${effect.kind}: ${formatTimecode(effect.start)}–${formatTimecode(
                        effect.start + effect.duration,
                      )} · ${effect.enabled ? "вкл" : "выкл"} · клик — переключить, двойной клик — удалить`}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        handleToggleEffectBlock(effect.id);
                      }}
                      onDoubleClick={(event) => {
                        event.stopPropagation();
                        handleDeleteEffectBlock(effect.id);
                      }}
                    >
                      <span>{effect.kind}</span>
                      {blockHeight >= 20 && (
                        <span className="mono tl-effect-intensity">
                          {Math.round(effect.intensity * 100)}%
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {doc.tracks.map((track, trackIndex) => {
                const trackClips = clipsByTrack.get(track.id) ?? EMPTY_CLIPS;
                const laneHeight = trackHeight(track);
                const laneTop = FX_LANE_HEIGHT + (trackTops[trackIndex] ?? 0);
                return (
                  <div
                    key={track.id}
                    data-track-id={track.id}
                    data-lane-top={laneTop}
                    className={`tl-lane tl-${track.kind} ${
                      mediaDrag?.trackId === track.id ? "drop-target" : ""
                    }`}
                    style={{ height: laneHeight, ...laneBackground }}
                    onPointerDown={beginLanePointer}
                  >
                    {!track.hidden &&
                      trackClips.map((clip) => (
                        <ClipView
                          key={clip.id}
                          clip={clip}
                          zoom={zoom}
                          height={Math.max(12, laneHeight - 8)}
                          selected={selected.has(clip.id)}
                          locked={track.locked || !!clip.locked}
                          onPointerDown={stableClipPointer}
                          onContextMenu={stableClipContextMenu}
                          onDoubleClick={stableClipDoubleClick}
                        />
                      ))}
                    {!track.hidden &&
                      (overlapsByTrack.get(track.id) ?? EMPTY_OVERLAPS).map((region, index) =>
                        region.transition ? (
                          <button
                            type="button"
                            className={`tl-transition tl-transition-${region.transition.type}`}
                            key={`${track.id}-transition-${index}`}
                            style={{
                              left: region.start * zoom,
                              width: Math.max(8, (region.end - region.start) * zoom),
                              height: Math.max(12, laneHeight - 8),
                            }}
                            title={`Переход: ${
                              TRANSITION_LABELS[region.transition.type] ?? region.transition.type
                            } · ${region.transition.duration.toFixed(2)} с`}
                            onPointerDown={(event) => event.stopPropagation()}
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectionIds([region.fromClipId], false);
                              setInspectorOpen(true);
                            }}
                          >
                            <span>
                              {TRANSITION_LABELS[region.transition.type] ?? region.transition.type}
                            </span>
                          </button>
                        ) : (
                          <div
                            className="tl-overlap"
                            key={`${track.id}-overlap-${index}`}
                            style={{
                              left: region.start * zoom,
                              width: Math.max(3, (region.end - region.start) * zoom),
                              height: Math.max(12, laneHeight - 8),
                            }}
                            title="Перекрытие без перехода — выбери клип и задай переход в инспекторе"
                          >
                            ×
                          </div>
                        ),
                      )}
                    {!track.hidden &&
                      analysisOverlay &&
                      analysisOverlay.trackId === track.id && (
                        <div className="tl-analysis-layer" aria-hidden="true">
                          {analysisOverlay.sections.map((section) => (
                            <div
                              key={section.key}
                              className={`tl-section-band tl-section-${section.rawLabel}`}
                              style={{
                                left: section.left * zoom,
                                width: section.width * zoom,
                              }}
                              title={`${section.label} · ${Math.round(section.energy * 100)}% энергии`}
                            >
                              <span className="tl-section-chip">
                                {section.label}
                              </span>
                            </div>
                          ))}
                          {analysisOverlay.line && (
                            <svg
                              className="tl-energy-curve"
                              width={analysisOverlay.width}
                              height={analysisOverlay.laneHeight}
                            >
                              <path
                                className="tl-energy-area"
                                d={analysisOverlay.area}
                              />
                              <path
                                className="tl-energy-line"
                                d={analysisOverlay.line}
                              />
                            </svg>
                          )}
                        </div>
                      )}
                  </div>
                );
              })}

              {snapGuide !== null && (
                <div className="tl-snap-guide" style={{ left: snapGuide * zoom }} />
              )}

              {mediaDropIndex >= 0 && mediaDrag && (
                <div
                  className="tl-drop-line"
                  style={{
                    left: mediaDrag.time * zoom,
                    top: mediaDropTop,
                    height: mediaDropHeight,
                  }}
                />
              )}

              {doc.inPoint !== null && doc.inPoint !== undefined && (
                <div className="tl-inout-line in" style={{ left: doc.inPoint * zoom }} />
              )}
              {doc.outPoint !== null && doc.outPoint !== undefined && (
                <div className="tl-inout-line out" style={{ left: doc.outPoint * zoom }} />
              )}

              {doc.clips.length === 0 && (
                <div className="tl-empty-hint">
                  Перетащи медиа из пула на таймлайн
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

            {tool === "blade" && bladeHover && (
              <div
                className="tl-blade-line"
                style={{
                  left: bladeHover.time * zoom,
                  top: bladeTop,
                  height: bladeHeight,
                }}
              >
                <svg
                  className="tl-blade-cap top"
                  width="7"
                  height="6"
                  viewBox="0 0 7 6"
                  aria-hidden="true"
                >
                  <path d="M1 1 L3.5 5 L6 1" />
                </svg>
                <svg
                  className="tl-blade-cap bottom"
                  width="7"
                  height="6"
                  viewBox="0 0 7 6"
                  aria-hidden="true"
                >
                  <path d="M1 5 L3.5 1 L6 5" />
                </svg>
              </div>
            )}
          </div>
        </div>
      </div>

      {inspectorOpen && (
        <ClipInspector
          key={primaryClip?.id ?? "none"}
          clip={primaryClip}
          nextClip={primaryNextClip}
          maxOverlap={primaryMaxOverlap}
          selectedCount={selectedClips.length}
          onClose={() => setInspectorOpen(false)}
          onBeginLive={beginLiveEdit}
          onEndLive={endLiveEdit}
          onEffectsPreview={(patch) => {
            if (primaryClip) {
              previewClipEffects(primaryClip.id, patch);
            }
          }}
          onEffectsCommit={(patch) => {
            if (primaryClip) {
              commitClipEffects(primaryClip.id, patch);
            }
          }}
          onResetEffects={() => {
            if (primaryClip) {
              commitResetClipEffects(primaryClip.id);
            }
          }}
          onVolumePreview={(value) => {
            if (primaryClip) {
              previewClipVolume(primaryClip.id, value);
            }
          }}
          onTransition={(patch) => {
            if (primaryClip) {
              commitClipTransition(primaryClip.id, patch);
            }
          }}
          onOverlapPreview={(overlap) => {
            if (primaryClip) {
              previewTransitionOverlap(primaryClip.id, overlap);
            }
          }}
        />
      )}

      {editMenu && (
        <>
          <div
            className="tl-menu-backdrop"
            onMouseDown={() => setEditMenu(null)}
            onContextMenu={(event) => event.preventDefault()}
          />
          <div
            ref={editMenuRef}
            className="tl-edit-menu"
            role="menu"
            aria-label="Меню правки"
            style={{
              left: Math.min(editMenu.x, Math.max(8, window.innerWidth - 300)),
              top: Math.min(editMenu.y, Math.max(8, window.innerHeight - 540)),
            }}
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={(event) =>
              handleTimelineMenuKeyDown(
                event,
                () => closeEditMenu(true),
                editMenuButtonRef.current,
              )
            }
          >
            <div className="file-menu-caption">Правка</div>
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              onClick={() => editMenuAction(() => setInspectorOpen((open) => !open))}
            >
              <span>{inspectorOpen ? "Скрыть инспектор клипа" : "Показать инспектор клипа"}</span>
            </button>
            <div className="tl-menu-sep" role="separator" />
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              disabled={!hasSelection}
              onClick={() => editMenuAction(rippleDeleteSelected)}
            >
              <span>Ripple-удаление</span>
              <kbd>Shift+Del</kbd>
            </button>
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              disabled={selectedClips.length < 2}
              onClick={() => editMenuAction(groupSelected)}
            >
              <span>Сгруппировать</span>
              <kbd>Ctrl+G</kbd>
            </button>
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              disabled={!selectionHasGroup}
              onClick={() => editMenuAction(ungroupSelected)}
            >
              <span>Разгруппировать</span>
              <kbd>Ctrl+Shift+G</kbd>
            </button>
            <div className="tl-menu-sep" role="separator" />
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              disabled={!hasSelection || doc.settings.snap === "off"}
              onClick={() => editMenuAction(quantizeSelected)}
            >
              <span>Квантовать по сетке</span>
              <kbd>Q</kbd>
            </button>
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              disabled={selectedClips.length < 2}
              onClick={() => editMenuAction(() => alignSelected("left"))}
            >
              <span>Выровнять по левому краю</span>
            </button>
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              disabled={selectedClips.length < 2}
              onClick={() => editMenuAction(() => alignSelected("right"))}
            >
              <span>Выровнять по правому краю</span>
            </button>
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              disabled={!hasSelection}
              onClick={() => editMenuAction(() => alignSelected("playhead"))}
            >
              <span>Выровнять по плейхеду</span>
            </button>
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              disabled={!hasSelection || timelineSections.length === 0}
              onClick={() => editMenuAction(fitSelectedToSection)}
            >
              <span>Вписать в секцию</span>
              <kbd>F</kbd>
            </button>
            <div className="tl-menu-sep" role="separator" />
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              onClick={() => editMenuAction(setInAtPlayhead)}
            >
              <span>Точка входа на плейхеде</span>
              <kbd>I</kbd>
            </button>
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              onClick={() => editMenuAction(setOutAtPlayhead)}
            >
              <span>Точка выхода на плейхеде</span>
              <kbd>O</kbd>
            </button>
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              disabled={!hasInOut}
              onClick={() => editMenuAction(clearInOut)}
            >
              <span>Очистить вход/выход</span>
              <kbd>Shift+I/O</kbd>
            </button>
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              disabled={!canLoopFromContext}
              onClick={() => editMenuAction(setLoopFromContext)}
            >
              <span>Регион цикла из входа/выхода или выделения</span>
              <kbd>R</kbd>
            </button>
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              disabled={!doc.loopRegion}
              onClick={() => editMenuAction(clearLoopRegion)}
            >
              <span>Очистить регион цикла</span>
              <kbd>Shift+R</kbd>
            </button>
            <div className="tl-menu-sep" role="separator" />
            <button
              className="tl-menu-item"
              type="button"
              role="menuitem"
              onClick={() => editMenuAction(() => setShortcutsOpen(true))}
            >
              <span>Горячие клавиши</span>
              <kbd>?</kbd>
            </button>
          </div>
        </>
      )}

      {shortcutsOpen && (
        <div
          className="tl-dialog-backdrop"
          role="presentation"
          onMouseDown={() => setShortcutsOpen(false)}
        >
          <div
            ref={shortcutsDialogRef}
            className="tl-shortcuts"
            role="dialog"
            aria-modal="true"
            aria-label="Горячие клавиши"
            tabIndex={-1}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="tl-shortcuts-head">
              <span>Горячие клавиши</span>
              <button
                type="button"
                className="icon-button"
                aria-label="Закрыть справку"
                onClick={() => setShortcutsOpen(false)}
              >
                <X size={14} />
              </button>
            </div>
            <div className="tl-shortcuts-grid">
              {SHORTCUT_GROUPS.map((group) => (
                <section className="tl-shortcuts-group" key={group.title}>
                  <h4>{group.title}</h4>
                  {group.items.map((item) => (
                    <div className="tl-shortcut-row" key={`${item.keys}-${item.label}`}>
                      <kbd>{item.keys}</kbd>
                      <span>{item.label}</span>
                    </div>
                  ))}
                </section>
              ))}
            </div>
          </div>
        </div>
      )}

      {contextMenu && (
        <>
          <div
            className="tl-menu-backdrop"
            onMouseDown={() => closeContextMenu()}
            onContextMenu={(event) => event.preventDefault()}
          />
          <div
            ref={contextMenuRef}
            className="tl-context-menu"
            role="menu"
            aria-label={contextMenu.kind === "clip" ? "Меню клипа" : contextMenu.kind === "marker" ? "Меню маркера" : "Меню дорожки"}
            style={menuPosition}
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={(event) =>
              handleTimelineMenuKeyDown(event, () => closeContextMenu(true))
            }
          >
            {contextMenu.kind === "clip" ? (
              <>
                <button className="tl-menu-item" type="button" role="menuitem" onClick={menuCopyClip}>
                  Копировать
                </button>
                <button
                  className="tl-menu-item"
                  type="button"
                  role="menuitem"
                  disabled={menuLocked}
                  onClick={menuCutClip}
                >
                  Вырезать
                </button>
                <button
                  className="tl-menu-item"
                  type="button"
                  role="menuitem"
                  disabled={menuLocked}
                  onClick={menuDuplicateClip}
                >
                  Дублировать
                </button>
                <button
                  className="tl-menu-item"
                  type="button"
                  role="menuitem"
                  disabled={menuLocked}
                  onClick={menuRippleDeleteClip}
                >
                  Ripple-удаление
                </button>
                <div className="tl-menu-sep" role="separator" />
                <button
                  className="tl-menu-item"
                  type="button"
                  role="menuitem"
                  disabled={!menuCanSplit}
                  onClick={menuSplitClip}
                >
                  Разрезать на плейхеде
                </button>
                <button
                  className="tl-menu-item"
                  type="button"
                  role="menuitem"
                  disabled={menuLocked}
                  onClick={menuDeleteClip}
                >
                  Удалить
                </button>
                <div className="tl-menu-sep" role="separator" />
                <button
                  className="tl-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={menuToggleClipOnlyLock}
                >
                  {menuClip?.locked ? "Разблокировать клип" : "Заблокировать клип"}
                </button>
                <button
                  className="tl-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    openClipProperties(menuClip ?? docRef.current.clips[0]);
                    closeContextMenu();
                  }}
                  disabled={!menuClip}
                >
                  Свойства клипа…
                </button>
                <button
                  className="tl-menu-item"
                  type="button"
                  role="menuitem"
                  disabled={selectedClips.length < 2}
                  onClick={() => {
                    groupSelected();
                    closeContextMenu();
                  }}
                >
                  Сгруппировать выделенное
                </button>
                <button
                  className="tl-menu-item"
                  type="button"
                  role="menuitem"
                  disabled={!selectionHasGroup}
                  onClick={() => {
                    ungroupSelected();
                    closeContextMenu();
                  }}
                >
                  Разгруппировать
                </button>
                <div className="tl-menu-sep" role="separator" />
                <button
                  className="tl-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={menuToggleClipLock}
                >
                  {menuTrack?.locked ? "Разблокировать дорожку" : "Заблокировать дорожку"}
                </button>
              </>
            ) : contextMenu.kind === "marker" ? (
              <>
                <button className="tl-menu-item" type="button" role="menuitem" onClick={menuJumpMarker}>
                  Перейти к {menuMarker?.label ?? "маркеру"}
                </button>
                <button
                  className="tl-menu-item danger"
                  type="button"
                  role="menuitem"
                  onClick={menuDeleteMarker}
                >
                  Удалить маркер
                </button>
              </>
            ) : (
              <>
                <div className="file-menu-caption">
                  {formatTimecode(contextMenu.time)}
                </div>
                <button
                  className="tl-menu-item"
                  type="button"
                  role="menuitem"
                  disabled={menuPasteDisabled}
                  onClick={menuPasteHere}
                >
                  Вставить сюда
                </button>
                <button
                  className="tl-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={menuAddMarkerHere}
                >
                  Добавить маркер сюда
                </button>
                <div className="tl-menu-sep" role="separator" />
                <button className="tl-menu-item" type="button" role="menuitem" onClick={menuSelectAll}>
                  Выделить всё
                </button>
                <button
                  className="tl-menu-item"
                  type="button"
                  role="menuitem"
                  onClick={menuClearSelection}
                >
                  Снять выделение
                </button>
              </>
            )}
          </div>
        </>
      )}

      {mediaDrag && (
        <div
          className="media-drag-ghost"
          style={{ left: mediaDrag.x + 14, top: mediaDrag.y + 14 }}
        >
          {mediaDrag.media.thumbnail ? (
            <img src={convertFileSrc(mediaDrag.media.thumbnail)} alt="" />
          ) : null}
          <span>{mediaDrag.media.name}</span>
        </div>
      )}

      <audio ref={audioRef} className="tl-audio-element" preload="auto" />
    </section>
  );
}
