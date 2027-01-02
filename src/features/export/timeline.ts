import { parseTimecode } from "../../lib/time";
import { findLine, type LyricsDoc } from "../lyrics/model";
import type {
  BlendMode,
  Clip,
  ClipWordTiming,
  TimelineDoc,
  Track,
} from "../timeline/types";
import { resolveTransitionType, transitionProgressAt, type TransitionPair } from "./transitions";
import type {
  ExportRange,
  MediaLike,
  ProjectStateLike,
  ProjectTimingLine,
} from "./types";

export type SubtitleCue = {
  start: number;
  end: number;
  text: string;
  words?: ClipWordTiming[];
};

export type AudioScheduleItem = {
  clipId: string;
  path: string;
  /** Start inside the exported range, seconds. */
  startInExport: number;
  /**
   * Source position at the start of the slice, seconds. For `reverse` clips
   * this is the (high) source position at the slice start, descending toward
   * the clip's `offset`.
   */
  sourceOffset: number;
  /** Playback duration on the timeline, seconds. */
  duration: number;
  gain: number;
  /** Playback rate multiplier (Stage 9 `effects.speed`, 0.25..4). */
  speed: number;
  /** Reverse playback (Stage 9 `effects.reverse`). */
  reverse: boolean;
};

export function clipEnd(clip: Clip): number {
  return clip.start + Math.max(0, clip.duration);
}

export function isClipActiveAt(clip: Clip, time: number): boolean {
  const duration = Math.max(0, clip.duration);
  if (duration <= 0) {
    return false;
  }
  return time >= clip.start && time < clip.start + duration;
}

export type ResolvedClipEffects = {
  opacity: number;
  blendMode: BlendMode;
  transform: { x: number; y: number; scale: number; rotation: number };
  color: { brightness: number; contrast: number; saturation: number; tint: number };
  speed: number;
  reverse: boolean;
};

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Normalizes Stage 9 `clip.effects` (with defensive defaults and legacy
 * top-level `clip.opacity` / `clip.transform` / `clip.fit` fallbacks) for the
 * export compositor and native plan builder.
 */
export function resolveClipEffects(clip: Clip): ResolvedClipEffects {
  const effects = clip.effects;
  const legacyTransform = clip.transform;
  const color = effects?.color;
  return {
    opacity: clampNumber(
      finiteOr(effects?.opacity, finiteOr(clip.opacity, 1)),
      0,
      1,
    ),
    blendMode: effects?.blendMode ?? "normal",
    transform: {
      x: finiteOr(effects?.transform?.x, finiteOr(legacyTransform?.x, 0)),
      y: finiteOr(effects?.transform?.y, finiteOr(legacyTransform?.y, 0)),
      scale: clampNumber(
        finiteOr(effects?.transform?.scale, finiteOr(legacyTransform?.scale, 1)),
        0.05,
        8,
      ),
      rotation: finiteOr(
        effects?.transform?.rotation,
        finiteOr(legacyTransform?.rotation, 0),
      ),
    },
    color: {
      brightness: clampNumber(finiteOr(color?.brightness, 0), -100, 100),
      contrast: clampNumber(finiteOr(color?.contrast, 0), -100, 100),
      saturation: clampNumber(finiteOr(color?.saturation, 0), -100, 100),
      tint: clampNumber(finiteOr(color?.tint, 0), -100, 100),
    },
    speed: clampNumber(finiteOr(effects?.speed, 1), 0.25, 4),
    reverse: effects?.reverse ?? false,
  };
}

export function hasNonDefaultClipEffects(clip: Clip): boolean {
  const fx = resolveClipEffects(clip);
  return (
    fx.blendMode !== "normal" ||
    Math.abs(fx.speed - 1) > 1e-6 ||
    fx.reverse ||
    Math.abs(fx.transform.x) > 1e-6 ||
    Math.abs(fx.transform.y) > 1e-6 ||
    Math.abs(fx.transform.scale - 1) > 1e-6 ||
    Math.abs(fx.transform.rotation) > 1e-6 ||
    Math.abs(fx.color.brightness) > 1e-6 ||
    Math.abs(fx.color.contrast) > 1e-6 ||
    Math.abs(fx.color.saturation) > 1e-6 ||
    Math.abs(fx.color.tint) > 1e-6
  );
}

export function clipSourceTime(clip: Clip, timelineTime: number): number {
  const local = Math.max(0, timelineTime - clip.start);
  const { speed, reverse } = resolveClipEffects(clip);
  if (speed === 1 && !reverse) {
    return Math.max(0, clip.offset + local);
  }
  if (reverse) {
    const span = Math.max(0, clip.duration) * speed;
    return Math.max(0, clip.offset + span - local * speed);
  }
  return Math.max(0, clip.offset + local * speed);
}

export function visualTrackMap(doc: TimelineDoc): Map<string, Track> {
  const map = new Map<string, Track>();
  for (const track of doc.tracks ?? []) {
    map.set(track.id, track);
  }
  return map;
}

export function isTrackVisible(track: Track | undefined): boolean {
  return !track || !track.hidden;
}

export function isAudioTrackAudible(track: Track | undefined, tracks: Track[]): boolean {
  if (track?.muted) {
    return false;
  }
  const audioTracks = tracks.filter((candidate) => candidate.kind === "audio");
  const soloActive = audioTracks.some((candidate) => candidate.solo);
  if (soloActive) {
    return Boolean(track?.solo);
  }
  return true;
}

/**
 * Visual clips visible at `time`, in draw order (bottom to top):
 * video/image layers first (track order ascending, then clip start), then
 * text layers on top. Hidden tracks and zero-length clips are skipped.
 */
export function activeVisualClips(doc: TimelineDoc, time: number): Clip[] {
  const tracks = visualTrackMap(doc);
  const index = new Map<string, number>();
  (doc.tracks ?? []).forEach((track, position) => index.set(track.id, position));

  const visible = (doc.clips ?? []).filter((clip) => {
    if (!isClipActiveAt(clip, time)) {
      return false;
    }
    if (clip.kind === "audio") {
      return false;
    }
    return isTrackVisible(tracks.get(clip.trackId));
  });

  const visual = visible
    .filter((clip) => clip.kind === "video" || clip.kind === "image")
    .sort(
      (a, b) =>
        (index.get(a.trackId) ?? 0) - (index.get(b.trackId) ?? 0) ||
        a.start - b.start ||
        a.id.localeCompare(b.id),
    );
  const text = visible
    .filter((clip) => clip.kind === "text")
    .sort(
      (a, b) =>
        (index.get(a.trackId) ?? 0) - (index.get(b.trackId) ?? 0) ||
        a.start - b.start ||
        a.id.localeCompare(b.id),
    );
  return [...visual, ...text];
}

/**
 * Active Stage 9 transitions between overlapping video/image neighbours on
 * the same visible track at `time`. The blend window starts when the incoming
 * clip starts and lasts `transition.duration` (clamped to the overlap); once
 * the blend completes inside a longer overlap `progress` is 1 so the outgoing
 * clip is hidden and the incoming clip is drawn normally.
 */
export function activeTransitionsAt(doc: TimelineDoc, time: number): TransitionPair[] {
  if (!doc || !Number.isFinite(time)) {
    return [];
  }
  const tracks = visualTrackMap(doc);
  const byTrack = new Map<string, { clip: Clip; index: number }[]>();
  (doc.clips ?? []).forEach((clip, index) => {
    if (clip.kind !== "video" && clip.kind !== "image") {
      return;
    }
    if (!(clip.duration > 0) || !isTrackVisible(tracks.get(clip.trackId))) {
      return;
    }
    const list = byTrack.get(clip.trackId) ?? [];
    list.push({ clip, index });
    byTrack.set(clip.trackId, list);
  });

  const pairs: TransitionPair[] = [];
  const used = new Set<string>();
  for (const entries of byTrack.values()) {
    entries.sort(
      (left, right) =>
        left.clip.start - right.clip.start ||
        left.index - right.index,
    );
    for (let index = 0; index < entries.length - 1; index += 1) {
      const previous = entries[index].clip;
      const next = entries[index + 1].clip;
      const previousEnd = clipEnd(previous);
      const nextStart = next.start;
      const overlapEnd = Math.min(previousEnd, nextStart + Math.max(0, next.duration));
      if (nextStart >= previousEnd - 1e-6 || overlapEnd <= nextStart + 1e-9) {
        continue;
      }
      const raw = previous.transition;
      if (!raw) {
        continue;
      }
      const overlap = overlapEnd - nextStart;
      const rawDuration = Number.isFinite(Number(raw.duration))
        ? Number(raw.duration)
        : overlap;
      const duration = Math.min(overlap, Math.max(0, rawDuration));
      if (duration <= 0) {
        continue;
      }
      const blendStart = nextStart;
      const blendEnd = blendStart + duration;
      if (time < blendStart - 1e-9 || time >= overlapEnd - 1e-9) {
        continue;
      }
      if (used.has(previous.id) || used.has(next.id)) {
        continue;
      }
      const progress = transitionProgressAt(time, blendStart, duration) ?? 1;
      used.add(previous.id);
      used.add(next.id);
      pairs.push({
        from: previous,
        to: next,
        type: resolveTransitionType(raw.type),
        progress: Math.min(1, Math.max(0, progress)),
        blendStart,
        blendEnd,
        overlapEnd,
      });
    }
  }
  return pairs;
}

export function activeAudioClips(doc: TimelineDoc, time: number): Clip[] {
  const tracks = doc.tracks ?? [];
  const map = visualTrackMap(doc);
  return (doc.clips ?? [])
    .filter((clip) => {
      if (clip.kind !== "audio" || !isClipActiveAt(clip, time)) {
        return false;
      }
      return isAudioTrackAudible(map.get(clip.trackId), tracks);
    })
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

export function clipsOverlapping(doc: TimelineDoc, range: ExportRange): Clip[] {
  return (doc.clips ?? []).filter(
    (clip) => clip.duration > 0 && clip.start < range.end && clipEnd(clip) > range.start,
  );
}

export function visualClipsInRange(doc: TimelineDoc, range: ExportRange): Clip[] {
  const tracks = visualTrackMap(doc);
  return clipsOverlapping(doc, range).filter(
    (clip) =>
      clip.kind !== "audio" && isTrackVisible(tracks.get(clip.trackId)),
  );
}

export function audioClipsInRange(doc: TimelineDoc, range: ExportRange): Clip[] {
  const tracks = doc.tracks ?? [];
  const map = visualTrackMap(doc);
  return clipsOverlapping(doc, range)
    .filter(
      (clip) =>
        clip.kind === "audio" && isAudioTrackAudible(map.get(clip.trackId), tracks),
    )
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

export function contentEnd(doc: TimelineDoc): number {
  return (doc.clips ?? []).reduce((end, clip) => Math.max(end, clipEnd(clip)), 0);
}

export function contentRange(doc: TimelineDoc): ExportRange {
  return { start: 0, end: contentEnd(doc) };
}

export function mediaById(media: MediaLike[] | undefined): Map<string, MediaLike> {
  const map = new Map<string, MediaLike>();
  for (const item of media ?? []) {
    map.set(item.id, item);
  }
  return map;
}

export function resolveClipPath(
  clip: Clip,
  media: MediaLike[] | Map<string, MediaLike> | undefined,
): string | null {
  if (clip.path && clip.path.trim()) {
    return clip.path;
  }
  const map = media instanceof Map ? media : mediaById(media);
  if (clip.mediaId) {
    const item = map.get(clip.mediaId);
    if (item?.path) {
      return item.path;
    }
  }
  return null;
}

/** Export-relative audio schedule for OfflineAudioContext / mixing. */
export function audioSchedule(
  doc: TimelineDoc,
  range: ExportRange,
  media: MediaLike[] | undefined,
): AudioScheduleItem[] {
  const map = mediaById(media);
  const items: AudioScheduleItem[] = [];
  for (const clip of audioClipsInRange(doc, range)) {
    const path = resolveClipPath(clip, map);
    if (!path) {
      continue;
    }
    const startTime = Math.max(clip.start, range.start);
    const endTime = Math.min(clipEnd(clip), range.end);
    const duration = endTime - startTime;
    if (duration <= 0) {
      continue;
    }
    const fx = resolveClipEffects(clip);
    const localStart = startTime - clip.start;
    const sourceOffset = fx.reverse
      ? Math.max(0, clip.offset + (Math.max(0, clip.duration) - localStart) * fx.speed)
      : Math.max(0, clip.offset + localStart * fx.speed);
    items.push({
      clipId: clip.id,
      path,
      startInExport: startTime - range.start,
      sourceOffset,
      duration,
      gain: clampNumber(finiteOr(clip.volume, 1), 0, 2),
      speed: fx.speed,
      reverse: fx.reverse,
    });
  }
  return items;
}

function toSeconds(value: string | number | undefined | null): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    return parseTimecode(value);
  }
  return null;
}

/**
 * Converts the project timings block (Stage 5 Lines/words with timecode
 * strings) into subtitle cues. Lines without usable timings are skipped.
 */
export function cuesFromTimings(lines: ProjectTimingLine[] | undefined): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  for (const line of lines ?? []) {
    const parsedWords: ClipWordTiming[] = [];
    for (const word of line.words ?? []) {
      const start = toSeconds(word.start);
      const end = toSeconds(word.end);
      if (start === null || end === null || end <= start) {
        continue;
      }
      parsedWords.push({ text: word.text, start, end });
    }
    parsedWords.sort((a, b) => a.start - b.start);

    let start = toSeconds(line.start);
    let end = toSeconds(line.end);
    if (start === null && parsedWords.length > 0) {
      start = parsedWords[0].start;
    }
    if (end === null && parsedWords.length > 0) {
      end = parsedWords[parsedWords.length - 1].end;
    }
    if (start === null || end === null || end <= start) {
      continue;
    }
    const text = line.text?.trim() || parsedWords.map((word) => word.text).join(" ");
    if (!text) {
      continue;
    }
    cues.push({
      start,
      end,
      text,
      words: parsedWords.length > 0 ? parsedWords : undefined,
    });
  }
  return cues.sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * Converts the canonical Stage 5 lyrics document (`TimelineDoc.lyrics`,
 * millisecond-second numbers) into subtitle cues. Invalid/empty lines are
 * skipped defensively.
 */
export function cuesFromLyricsDoc(lyrics: LyricsDoc | undefined): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  for (const line of lyrics?.lines ?? []) {
    const start = line.start;
    const end = line.end;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      continue;
    }
    const words: ClipWordTiming[] = (line.words ?? [])
      .filter(
        (word) =>
          Number.isFinite(word.start) &&
          Number.isFinite(word.end) &&
          word.end > word.start,
      )
      .map((word) => ({ text: word.text, start: word.start, end: word.end }))
      .sort((a, b) => a.start - b.start);
    const text =
      line.text?.trim() || words.map((word) => word.text).join(" ").trim();
    if (!text) {
      continue;
    }
    cues.push({
      start: Math.max(0, start),
      end: Math.max(0, end),
      text,
      words: words.length > 0 ? words : undefined,
    });
  }
  return cues.sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * Word timings for a text clip, in clip-local seconds. Canonical
 * `TimelineDoc.lyrics` (linked via `Clip.lyricLineId`) wins; legacy
 * `Clip.words` is the fallback when no canonical line is linked or it has no
 * words. Returns `undefined` when neither source provides timings.
 */
export function resolveClipWordTimings(
  clip: Clip,
  doc: TimelineDoc,
): ClipWordTiming[] | undefined {
  const line =
    clip.lyricLineId && doc.lyrics ? findLine(doc.lyrics, clip.lyricLineId) : undefined;
  if (line && line.words.length > 0) {
    const local = line.words
      .map((word) => ({
        text: word.text,
        start: Math.max(0, word.start - clip.start),
        end: Math.min(clip.duration, word.end - clip.start),
      }))
      .filter((word) => word.end - word.start > 1e-6)
      .sort((a, b) => a.start - b.start);
    if (local.length > 0) {
      return local;
    }
  }
  if (clip.words && clip.words.length > 0) {
    return clip.words;
  }
  return undefined;
}

function clipCuesToRange(cues: SubtitleCue[], range?: ExportRange): SubtitleCue[] {
  if (!range) {
    return cues;
  }
  return cues
    .map((cue) => ({
      ...cue,
      start: Math.max(cue.start, range.start),
      end: Math.min(cue.end, range.end),
    }))
    .filter((cue) => cue.end - cue.start > 0.0005);
}

/** Text clips as subtitle cues; optionally clipped to an export range. */
export function cuesFromTextClips(doc: TimelineDoc, range?: ExportRange): SubtitleCue[] {
  const tracks = visualTrackMap(doc);
  const cues: SubtitleCue[] = [];
  for (const clip of doc.clips ?? []) {
    if (clip.kind !== "text" || clip.duration <= 0 || !isTrackVisible(tracks.get(clip.trackId))) {
      continue;
    }
    const text = (clip.text ?? clip.name ?? "").trim();
    if (!text) {
      continue;
    }
    let start = clip.start;
    let end = clipEnd(clip);
    if (range) {
      start = Math.max(start, range.start);
      end = Math.min(end, range.end);
    }
    if (end - start <= 0.0005) {
      continue;
    }
    const words = resolveClipWordTimings(clip, doc);
    cues.push({
      start,
      end,
      text,
      words: words?.length
        ? words.map((word) => ({
            text: word.text,
            start: clip.start + word.start,
            end: clip.start + word.end,
          }))
        : undefined,
    });
  }
  return cues.sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * Subtitle source priority: canonical Stage 5 `TimelineDoc.lyrics` first,
 * then legacy project timings (`state.timings.lines`, Stage 5 timings dialog
 * timecode data), then timeline text clips.
 */
export function collectSubtitleCues(
  state: ProjectStateLike,
  range?: ExportRange,
): SubtitleCue[] {
  const canonical = cuesFromLyricsDoc(state.timeline?.lyrics);
  if (canonical.length > 0) {
    return clipCuesToRange(canonical, range);
  }
  const fromTimings = cuesFromTimings(state.timings?.lines);
  if (fromTimings.length > 0) {
    return clipCuesToRange(fromTimings, range);
  }
  return state.timeline ? cuesFromTextClips(state.timeline, range) : [];
}

export function activeWordAt(
  words: ClipWordTiming[] | undefined,
  localTime: number,
): number {
  if (!words || words.length === 0) {
    return -1;
  }
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (localTime >= word.start && localTime < word.end) {
      return index;
    }
  }
  return -1;
}
