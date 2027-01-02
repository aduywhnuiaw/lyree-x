import {
  emptyLyrics,
  normalizeLyrics,
  rescaleLyricLineById,
  roundMs as roundMsValue,
  shiftLyricLineById,
  type LyricsDoc,
} from "../lyrics/model";
import {
  LANE_HEIGHT,
  MIN_CLIP_DURATION,
  OVERLAY_KINDS,
  TRANSITION_TYPES,
  barDuration,
  defaultClipEffects,
  defaultSettings,
  defaultTracks,
  newId,
  snapStep,
  trackHeight,
  type AnalysisSection,
  type BlendMode,
  type Clip,
  type ClipColor,
  type ClipEffects,
  type ClipTransform,
  type Marker,
  type OverlayKind,
  type TimeRange,
  type TimelineDoc,
  type TimelineEffect,
  type Track,
  type Transition,
  type TransitionType,
} from "./types";

const EPS = 1e-6;

function r6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const numeric =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(numeric)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, numeric));
}

function isTransitionType(value: unknown): value is TransitionType {
  return TRANSITION_TYPES.some((entry) => entry.value === value);
}

function isBlendMode(value: unknown): value is BlendMode {
  return (
    value === "normal" ||
    value === "multiply" ||
    value === "screen" ||
    value === "overlay" ||
    value === "soft-light" ||
    value === "lighten" ||
    value === "darken" ||
    value === "add"
  );
}

function isOverlayKind(value: unknown): value is OverlayKind {
  return OVERLAY_KINDS.some((entry) => entry.value === value);
}

function lockedTracks(doc: TimelineDoc): Set<string> {
  return new Set(doc.tracks.filter((track) => track.locked).map((track) => track.id));
}

/** Stage 8 clip lock or a locked track both make a clip non-editable manually. */
function isLockedClip(lockedTracks: Set<string>, clip: Clip): boolean {
  return clip.locked === true || lockedTracks.has(clip.trackId);
}

/** Lyric-linked clip timing keeps millisecond precision, matching the lyrics model. */
function clipTimeRound(clip: Pick<Clip, "lyricLineId">, value: number): number {
  return clip.lyricLineId ? roundMsValue(value) : r6(value);
}

/**
 * Lyric binding fields dropped from copies/split tails. Stage 6 text styling
 * (`textStyle`) and alternate word timing aliases stay with the copy.
 */
export const LINKED_CLIP_FIELDS = ["lyricLineId", "words"] as const;

/**
 * Adapter for Stage 5 linked text clips: copies made from a linked clip
 * (paste, duplicate, split tail) become independent by dropping the lyric
 * bindings while keeping Stage 6 text fields (`textStyle`, `wordTimings`) and
 * every Stage 9 field intact.
 */
export function unlinkClipLink(clip: Clip): Clip {
  const copy: Record<string, unknown> = { ...clip };
  for (const field of LINKED_CLIP_FIELDS) {
    delete copy[field];
  }
  return copy as unknown as Clip;
}

function shiftLyricForClip(
  lyrics: LyricsDoc,
  clip: Clip,
  delta: number,
): { lyrics: LyricsDoc; changed: boolean } {
  if (!clip.lyricLineId || Math.abs(delta) < EPS) {
    return { lyrics, changed: false };
  }
  const next = shiftLyricLineById(lyrics, clip.lyricLineId, delta);
  return { lyrics: next, changed: next !== lyrics };
}

function rescaleLyricForClip(
  lyrics: LyricsDoc,
  clip: Clip,
  newStart: number,
  newEnd: number,
): { lyrics: LyricsDoc; changed: boolean } {
  if (!clip.lyricLineId) {
    return { lyrics, changed: false };
  }
  const next = rescaleLyricLineById(lyrics, clip.lyricLineId, newStart, newEnd);
  return { lyrics: next, changed: next !== lyrics };
}

export type ClipEffectsPatch = Partial<Omit<ClipEffects, "transform" | "color">> & {
  transform?: Partial<ClipTransform>;
  color?: Partial<ClipColor>;
};

/* ------------------------------------------------------------------ */
/* Normalization                                                       */
/* ------------------------------------------------------------------ */

export function normalizeClipEffects(input?: Partial<ClipEffects> | null): ClipEffects {
  const raw = input ?? {};
  const transform = (raw.transform ?? {}) as Partial<ClipTransform>;
  const color = (raw.color ?? {}) as Partial<ClipColor>;
  return {
    opacity: clampNumber(raw.opacity, 0, 1, 1),
    blendMode: isBlendMode(raw.blendMode) ? raw.blendMode : "normal",
    transform: {
      x: clampNumber(transform.x, -1, 1, 0),
      y: clampNumber(transform.y, -1, 1, 0),
      scale: clampNumber(transform.scale, 0.1, 4, 1),
      rotation: clampNumber(transform.rotation, -180, 180, 0),
    },
    color: {
      brightness: clampNumber(color.brightness, -100, 100, 0),
      contrast: clampNumber(color.contrast, -100, 100, 0),
      saturation: clampNumber(color.saturation, -100, 100, 0),
      tint: clampNumber(color.tint, -100, 100, 0),
    },
    speed: clampNumber(raw.speed, 0.25, 4, 1),
    reverse: raw.reverse === true,
  };
}

export function normalizeTransition(
  input?: Partial<Transition> | null,
  maxOverlap = Number.POSITIVE_INFINITY,
): Transition | undefined {
  if (!input || typeof input !== "object") {
    return undefined;
  }
  const type: TransitionType = isTransitionType(input.type) ? input.type : "crossfade";
  const rawDuration = Number(input.duration);
  const rawOverlap =
    input.overlap === undefined
      ? Number.isFinite(rawDuration)
        ? rawDuration
        : Number.NaN
      : Number(input.overlap);
  let overlap = Number.isFinite(rawOverlap) ? Math.max(0, rawOverlap) : 0;
  if (Number.isFinite(maxOverlap)) {
    overlap = Math.min(overlap, Math.max(0, maxOverlap));
  }
  overlap = r6(overlap);
  if (overlap <= 0) {
    return undefined;
  }
  const duration = clampNumber(
    Number.isFinite(rawDuration) ? rawDuration : overlap,
    0,
    overlap,
    overlap,
  );
  if (duration <= 0) {
    return undefined;
  }
  return { type, duration: r6(duration), overlap };
}

export function normalizeClip(clip: Clip): Clip {
  const next: Clip = {
    ...clip,
    effects: normalizeClipEffects(clip.effects),
    volume: clampNumber(clip.volume, 0, 2, 1),
  };
  if (clip.kind === "image") {
    delete next.sourceDuration;
  }
  const transition = normalizeTransition(clip.transition);
  if (transition) {
    next.transition = transition;
  } else {
    delete next.transition;
  }
  if (typeof next.groupId !== "string" || next.groupId.length === 0) {
    delete next.groupId;
  }
  return next;
}

export function normalizeTrack(track: Track): Track {
  const next: Track = { ...track, height: trackHeight(track) };
  if (track.kind === "audio") {
    next.role = track.role === "sfx" || (!track.role && track.id === "sfx") ? "sfx" : "music";
  } else {
    delete next.role;
  }
  return next;
}

export function normalizeOverlayEffect(input: TimelineEffect): TimelineEffect | null {
  if (!input || typeof input !== "object" || !isOverlayKind(input.kind)) {
    return null;
  }
  const start = Math.max(0, Number.isFinite(Number(input.start)) ? Number(input.start) : 0);
  const rawDuration = Number(input.duration);
  const duration = Math.max(
    MIN_CLIP_DURATION,
    Number.isFinite(rawDuration) ? rawDuration : 4,
  );
  return {
    id: typeof input.id === "string" && input.id ? input.id : newId("fx"),
    kind: input.kind,
    start: r6(start),
    duration: r6(duration),
    intensity: clampNumber(input.intensity, 0, 1, 0.5),
    enabled: input.enabled !== false,
  };
}

function normalizePoint(value: unknown): number | null {
  const n = Number(value);
  if (value === null || value === undefined || !Number.isFinite(n)) {
    return null;
  }
  return r6(Math.max(0, n));
}

function normalizeRange(value: unknown): TimeRange | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const raw = value as Partial<TimeRange>;
  const start = Number(raw.start);
  const end = Number(raw.end);
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return null;
  }
  const safeStart = r6(Math.max(0, start));
  const safeEnd = r6(end);
  if (safeEnd <= safeStart + 0.01) {
    return null;
  }
  return { start: safeStart, end: safeEnd };
}

function normalizeMarker(input: Marker): Marker | null {
  if (!input || typeof input !== "object") {
    return null;
  }
  const time = Number(input.time);
  if (!Number.isFinite(time)) {
    return null;
  }
  return {
    id: typeof input.id === "string" && input.id ? input.id : newId("marker"),
    time: r6(Math.max(0, time)),
    label: typeof input.label === "string" && input.label ? input.label : "M",
  };
}

/**
 * Fills new Stage 9 fields with safe defaults while preserving old projects.
 * Unknown extra fields are kept as-is.
 */
export function normalizeTimelineDoc(input: Partial<TimelineDoc> | null | undefined): TimelineDoc {
  const source = input ?? {};
  const base = defaultTracks();
  let tracks =
    Array.isArray(source.tracks) && source.tracks.length > 0
      ? source.tracks.filter(Boolean).map(normalizeTrack)
      : base;
  if (!tracks.some((track) => track.kind === "audio" && (track.role === "sfx" || track.id === "sfx"))) {
    tracks = [
      ...tracks,
      {
        id: "sfx",
        name: "SFX",
        kind: "audio",
        muted: false,
        solo: false,
        locked: false,
        hidden: false,
        role: "sfx",
        height: LANE_HEIGHT,
      },
    ];
  }

  const clips = (Array.isArray(source.clips) ? source.clips : [])
    .filter(Boolean)
    .map((clip) => normalizeClip(clip));
  const markers = (Array.isArray(source.markers) ? source.markers : [])
    .map(normalizeMarker)
    .filter((marker): marker is Marker => marker !== null)
    .sort((a, b) => a.time - b.time);
  const effects = (Array.isArray(source.effects) ? source.effects : [])
    .map(normalizeOverlayEffect)
    .filter((effect): effect is TimelineEffect => effect !== null)
    .sort((a, b) => a.start - b.start);

  const doc: TimelineDoc = {
    ...source,
    version: 1,
    tracks,
    clips,
    markers,
    settings: { ...defaultSettings(), ...(source.settings ?? {}) },
    lyrics: normalizeLyrics(source.lyrics),
    effects,
    inPoint: normalizePoint(source.inPoint),
    outPoint: normalizePoint(source.outPoint),
    loopRegion: normalizeRange(source.loopRegion),
  };
  if (!source.analysis) {
    delete doc.analysis;
  }
  if (typeof source.analysisClipId !== "string" || source.analysisClipId.length === 0) {
    delete doc.analysisClipId;
  }
  return doc;
}

/* ------------------------------------------------------------------ */
/* Clip helpers                                                        */
/* ------------------------------------------------------------------ */

export function clipSpeed(clip: Pick<Clip, "effects">): number {
  const speed = Number(clip.effects?.speed);
  if (!Number.isFinite(speed)) {
    return 1;
  }
  return Math.min(4, Math.max(0.25, speed));
}

/** Source seconds consumed by the clip at its current speed. */
export function clipSourceSpan(clip: Pick<Clip, "duration" | "effects">): number {
  return clip.duration * clipSpeed(clip);
}

/** Longest duration the clip can reach from its current offset. */
export function maxClipDuration(clip: Clip): number {
  if (clip.kind === "image" || clip.sourceDuration === undefined) {
    return Number.POSITIVE_INFINITY;
  }
  const available = Math.max(0, clip.sourceDuration - clip.offset);
  return Math.max(MIN_CLIP_DURATION, available / clipSpeed(clip));
}

export function maxOffsetForClip(clip: Clip): number {
  if (clip.sourceDuration === undefined) {
    return 0;
  }
  return Math.max(0, r6(clip.sourceDuration - clipSourceSpan(clip)));
}

export function clipHasEffectAdjustments(clip: Clip): boolean {
  const fx = normalizeClipEffects(clip.effects);
  const defaults = defaultClipEffects();
  return (
    fx.opacity !== defaults.opacity ||
    fx.blendMode !== defaults.blendMode ||
    fx.speed !== defaults.speed ||
    fx.reverse !== defaults.reverse ||
    fx.transform.x !== defaults.transform.x ||
    fx.transform.y !== defaults.transform.y ||
    fx.transform.scale !== defaults.transform.scale ||
    fx.transform.rotation !== defaults.transform.rotation ||
    fx.color.brightness !== defaults.color.brightness ||
    fx.color.contrast !== defaults.color.contrast ||
    fx.color.saturation !== defaults.color.saturation ||
    fx.color.tint !== defaults.color.tint
  );
}

function mapClips(doc: TimelineDoc, updater: (clip: Clip) => Clip): TimelineDoc {
  let changed = false;
  const clips = doc.clips.map((clip) => {
    const next = updater(clip);
    if (next !== clip) {
      changed = true;
    }
    return next;
  });
  return changed ? { ...doc, clips } : doc;
}

export function setClipEffects(doc: TimelineDoc, clipId: string, patch: ClipEffectsPatch): TimelineDoc {
  const locked = lockedTracks(doc);
  return mapClips(doc, (clip) => {
    if (clip.id !== clipId || isLockedClip(locked, clip)) {
      return clip;
    }
    const current = normalizeClipEffects(clip.effects);
    const merged = normalizeClipEffects({
      ...current,
      ...patch,
      transform: { ...current.transform, ...(patch.transform ?? {}) },
      color: { ...current.color, ...(patch.color ?? {}) },
    });
    if (JSON.stringify(merged) === JSON.stringify(current)) {
      return clip;
    }
    return { ...clip, effects: merged };
  });
}

export function resetClipEffects(doc: TimelineDoc, clipId: string): TimelineDoc {
  const locked = lockedTracks(doc);
  return mapClips(doc, (clip) => {
    if (clip.id !== clipId || isLockedClip(locked, clip)) {
      return clip;
    }
    const current = normalizeClipEffects(clip.effects);
    const defaults = defaultClipEffects();
    if (JSON.stringify(current) === JSON.stringify(defaults)) {
      return clip;
    }
    return { ...clip, effects: defaults };
  });
}

export function setClipVolume(doc: TimelineDoc, clipId: string, volume: number): TimelineDoc {
  const locked = lockedTracks(doc);
  const nextVolume = r6(clampNumber(volume, 0, 2, 1));
  return mapClips(doc, (clip) => {
    if (clip.id !== clipId || isLockedClip(locked, clip)) {
      return clip;
    }
    const current = clampNumber(clip.volume, 0, 2, 1);
    if (Math.abs(current - nextVolume) < 1e-6) {
      return clip;
    }
    return { ...clip, volume: nextVolume };
  });
}

export function splitClipAt(clip: Clip, time: number): [Clip, Clip] | null {
  const end = clip.start + clip.duration;
  if (time <= clip.start + 0.04 || time >= end - 0.04) {
    return null;
  }
  const leftDuration = time - clip.start;
  const speed = clipSpeed(clip);
  const left: Clip = { ...clip, duration: leftDuration };
  if (left.transition) {
    delete left.transition;
  }
  const rightBase = unlinkClipLink(clip);
  const right: Clip = {
    ...rightBase,
    id: newId(clip.kind),
    start: time,
    duration: end - time,
    offset: r6(clip.offset + leftDuration * speed),
  };
  return [left, right];
}

/* ------------------------------------------------------------------ */
/* Selection, groups and movement                                      */
/* ------------------------------------------------------------------ */

export function expandSelectionWithGroups(doc: TimelineDoc, ids: Iterable<string>): Set<string> {
  const direct = new Set(ids);
  const groups = new Set<string>();
  for (const clip of doc.clips) {
    if (direct.has(clip.id) && clip.groupId) {
      groups.add(clip.groupId);
    }
  }
  const expanded = new Set(direct);
  if (groups.size === 0) {
    return expanded;
  }
  for (const clip of doc.clips) {
    if (clip.groupId && groups.has(clip.groupId)) {
      expanded.add(clip.id);
    }
  }
  return expanded;
}

export function groupClips(doc: TimelineDoc, ids: Iterable<string>): TimelineDoc {
  const locked = lockedTracks(doc);
  const expanded = expandSelectionWithGroups(doc, ids);
  const editable = doc.clips.filter((clip) => expanded.has(clip.id) && !isLockedClip(locked, clip));
  if (editable.length < 2) {
    return doc;
  }
  const groupId = newId("grp");
  const target = new Set(editable.map((clip) => clip.id));
  return mapClips(doc, (clip) => (target.has(clip.id) ? { ...clip, groupId } : clip));
}

export function ungroupClips(doc: TimelineDoc, ids: Iterable<string>): TimelineDoc {
  const locked = lockedTracks(doc);
  const expanded = expandSelectionWithGroups(doc, ids);
  const groups = new Set<string>();
  for (const clip of doc.clips) {
    if (expanded.has(clip.id) && clip.groupId && !isLockedClip(locked, clip)) {
      groups.add(clip.groupId);
    }
  }
  if (groups.size === 0) {
    return doc;
  }
  return mapClips(doc, (clip) => {
    if (!clip.groupId || !groups.has(clip.groupId) || isLockedClip(locked, clip)) {
      return clip;
    }
    const next = { ...clip };
    delete next.groupId;
    return next;
  });
}

export function moveClips(
  doc: TimelineDoc,
  ids: Iterable<string>,
  delta: number,
  options: { expandGroups?: boolean; clampStart?: boolean } = {},
): TimelineDoc {
  if (!Number.isFinite(delta) || Math.abs(delta) < EPS) {
    return doc;
  }
  const locked = lockedTracks(doc);
  const target =
    options.expandGroups === false ? new Set(ids) : expandSelectionWithGroups(doc, ids);
  const movable = doc.clips.filter((clip) => target.has(clip.id) && !isLockedClip(locked, clip));
  if (movable.length === 0) {
    return doc;
  }
  let shift = delta;
  if (options.clampStart !== false) {
    const minStart = Math.min(...movable.map((clip) => clip.start));
    if (minStart + shift < 0) {
      shift = -minStart;
    }
  }
  if (Math.abs(shift) < EPS) {
    return doc;
  }
  const movableIds = new Set(movable.map((clip) => clip.id));
  let lyrics = doc.lyrics ?? emptyLyrics();
  let lyricsChanged = false;
  const clips = doc.clips.map((clip) => {
    if (!movableIds.has(clip.id)) {
      return clip;
    }
    const nextStart = clipTimeRound(clip, Math.max(0, clip.start + shift));
    const shifted = shiftLyricForClip(lyrics, clip, nextStart - clip.start);
    if (shifted.changed) {
      lyrics = shifted.lyrics;
      lyricsChanged = true;
    }
    return { ...clip, start: nextStart };
  });
  return lyricsChanged ? { ...doc, clips, lyrics } : { ...doc, clips };
}

/** Gives duplicated/pasted group members fresh shared group ids. */
export function regroupClips(clips: Clip[]): Clip[] {
  const map = new Map<string, string>();
  return clips.map((clip) => {
    if (!clip.groupId) {
      return clip;
    }
    let nextId = map.get(clip.groupId);
    if (!nextId) {
      nextId = newId("grp");
      map.set(clip.groupId, nextId);
    }
    return { ...clip, groupId: nextId };
  });
}

/* ------------------------------------------------------------------ */
/* Slip, ripple delete, ripple trim                                    */
/* ------------------------------------------------------------------ */

export function slipClips(
  doc: TimelineDoc,
  ids: Iterable<string>,
  delta: number,
  options: { expandGroups?: boolean } = {},
): TimelineDoc {
  if (!Number.isFinite(delta) || Math.abs(delta) < EPS) {
    return doc;
  }
  const locked = lockedTracks(doc);
  const target =
    options.expandGroups === false ? new Set(ids) : expandSelectionWithGroups(doc, ids);
  return mapClips(doc, (clip) => {
    if (!target.has(clip.id) || isLockedClip(locked, clip) || clip.sourceDuration === undefined) {
      return clip;
    }
    const maxOffset = maxOffsetForClip(clip);
    const nextOffset = r6(Math.min(maxOffset, Math.max(0, clip.offset + delta)));
    if (Math.abs(nextOffset - clip.offset) < EPS) {
      return clip;
    }
    return { ...clip, offset: nextOffset };
  });
}

export function deleteClips(doc: TimelineDoc, ids: Iterable<string>): TimelineDoc {
  const locked = lockedTracks(doc);
  const expanded = expandSelectionWithGroups(doc, ids);
  const remaining = doc.clips.filter(
    (clip) => !expanded.has(clip.id) || isLockedClip(locked, clip),
  );
  if (remaining.length === doc.clips.length) {
    return doc;
  }
  return { ...doc, clips: remaining };
}

export function rippleDelete(doc: TimelineDoc, ids: Iterable<string>): TimelineDoc {
  const locked = lockedTracks(doc);
  const expanded = expandSelectionWithGroups(doc, ids);
  let removedAny = false;
  const removedByTrack = new Map<string, Clip[]>();
  for (const clip of doc.clips) {
    if (expanded.has(clip.id) && !isLockedClip(locked, clip)) {
      removedAny = true;
      const list = removedByTrack.get(clip.trackId) ?? [];
      list.push(clip);
      removedByTrack.set(clip.trackId, list);
    }
  }
  if (!removedAny) {
    return doc;
  }
  const clips: Clip[] = [];
  let lyrics = doc.lyrics ?? emptyLyrics();
  let lyricsChanged = false;
  for (const clip of doc.clips) {
    if (expanded.has(clip.id) && !isLockedClip(locked, clip)) {
      continue;
    }
    const removed = removedByTrack.get(clip.trackId);
    if (!removed || removed.length === 0 || isLockedClip(locked, clip)) {
      clips.push(clip);
      continue;
    }
    let shift = 0;
    for (const gap of removed) {
      if (gap.start + gap.duration <= clip.start + 1e-5) {
        shift += gap.duration;
      }
    }
    if (shift > 0) {
      const nextStart = clipTimeRound(clip, Math.max(0, clip.start - shift));
      const shifted = shiftLyricForClip(lyrics, clip, nextStart - clip.start);
      if (shifted.changed) {
        lyrics = shifted.lyrics;
        lyricsChanged = true;
      }
      clips.push({ ...clip, start: nextStart });
    } else {
      clips.push(clip);
    }
  }
  return lyricsChanged ? { ...doc, clips, lyrics } : { ...doc, clips };
}

/**
 * Ripple-trims a clip edge.
 * - end: changes duration and shifts every following clip on the track by the delta.
 * - start: trims the head (delta > 0) or extends it (delta < 0) while the clip
 *   keeps its timeline start; following clips slide by -delta.
 */
export function rippleTrimClip(
  doc: TimelineDoc,
  clipId: string,
  edge: "start" | "end",
  delta: number,
): TimelineDoc {
  if (!Number.isFinite(delta) || Math.abs(delta) < EPS) {
    return doc;
  }
  const locked = lockedTracks(doc);
  const clip = doc.clips.find((candidate) => candidate.id === clipId);
  if (!clip || isLockedClip(locked, clip)) {
    return doc;
  }
  const oldEnd = clip.start + clip.duration;
  const speed = clipSpeed(clip);

  if (edge === "end") {
    const maxDuration = maxClipDuration(clip);
    const nextDuration = clampNumber(
      clip.duration + delta,
      MIN_CLIP_DURATION,
      Number.isFinite(maxDuration) ? maxDuration : Number.MAX_SAFE_INTEGER,
      clip.duration,
    );
    const newDuration = clipTimeRound(clip, nextDuration);
    const actual = newDuration - clip.duration;
    if (Math.abs(actual) < EPS) {
      return doc;
    }
    let lyrics = doc.lyrics ?? emptyLyrics();
    let lyricsChanged = false;
    const rescaled = rescaleLyricForClip(
      lyrics,
      clip,
      clip.start,
      clip.start + newDuration,
    );
    if (rescaled.changed) {
      lyrics = rescaled.lyrics;
      lyricsChanged = true;
    }
    const clips = doc.clips.map((candidate) => {
      if (candidate.id === clip.id) {
        return { ...candidate, duration: newDuration };
      }
      if (
        candidate.trackId === clip.trackId &&
        candidate.start >= oldEnd - 1e-5 &&
        !isLockedClip(locked, candidate)
      ) {
        const nextStart = clipTimeRound(candidate, Math.max(0, candidate.start + actual));
        const shifted = shiftLyricForClip(lyrics, candidate, nextStart - candidate.start);
        if (shifted.changed) {
          lyrics = shifted.lyrics;
          lyricsChanged = true;
        }
        return { ...candidate, start: nextStart };
      }
      return candidate;
    });
    return lyricsChanged ? { ...doc, clips, lyrics } : { ...doc, clips };
  }

  // Head ripple: d > 0 removes head, d < 0 restores head.
  const maxTrimIn = clip.duration - MIN_CLIP_DURATION;
  const maxExtend = clip.offset / speed;
  const d = clampNumber(delta, -maxExtend, maxTrimIn, 0);
  if (Math.abs(d) < EPS) {
    return doc;
  }
  const newDuration = clipTimeRound(clip, clip.duration - d);
  const actual = newDuration - clip.duration;
  if (Math.abs(actual) < EPS) {
    return doc;
  }
  let lyrics = doc.lyrics ?? emptyLyrics();
  let lyricsChanged = false;
  const rescaled = rescaleLyricForClip(
    lyrics,
    clip,
    clip.start,
    clip.start + newDuration,
  );
  if (rescaled.changed) {
    lyrics = rescaled.lyrics;
    lyricsChanged = true;
  }
  const clips = doc.clips.map((candidate) => {
    if (candidate.id === clip.id) {
      return {
        ...candidate,
        duration: newDuration,
        offset: r6(clip.offset + d * speed),
      };
    }
    if (
      candidate.trackId === clip.trackId &&
      candidate.start >= oldEnd - 1e-5 &&
      !isLockedClip(locked, candidate)
    ) {
      const nextStart = clipTimeRound(candidate, Math.max(0, candidate.start + actual));
      const shifted = shiftLyricForClip(lyrics, candidate, nextStart - candidate.start);
      if (shifted.changed) {
        lyrics = shifted.lyrics;
        lyricsChanged = true;
      }
      return { ...candidate, start: nextStart };
    }
    return candidate;
  });
  return lyricsChanged ? { ...doc, clips, lyrics } : { ...doc, clips };
}

/* ------------------------------------------------------------------ */
/* Transitions                                                         */
/* ------------------------------------------------------------------ */

function sortedTrackClips(doc: TimelineDoc, trackId: string): Clip[] {
  return doc.clips
    .map((candidate, index) => ({ candidate, index }))
    .filter((entry) => entry.candidate.trackId === trackId)
    .sort((a, b) =>
      a.candidate.start - b.candidate.start || a.index - b.index,
    )
    .map((entry) => entry.candidate);
}

export function nextClipOnTrack(doc: TimelineDoc, clip: Clip): Clip | undefined {
  const sorted = sortedTrackClips(doc, clip.trackId);
  const index = sorted.findIndex((candidate) => candidate.id === clip.id);
  if (index < 0) {
    return undefined;
  }
  return sorted[index + 1];
}

/** Tolerance for clips that still count as contiguous when a transition ripples. */
const RIPPLE_TOLERANCE = 0.001;

type TransitionRipple = {
  /** New start times for the moved neighbour and every rippled downstream clip. */
  starts: Map<string, number>;
  /** Effective delta after clamping against the first stationary downstream clip. */
  delta: number;
};

/**
 * Plans the starts for a transition overlap move. The next clip always moves;
 * later clips on the same track move by the same delta only while they were
 * contiguous (or overlapping) with the previous clip's old end. A gap larger
 * than 1 ms or a locked clip stops the chain, and forward movement is clamped
 * so the moving chain never overlaps the first stationary clip.
 */
function planTransitionRipple(
  doc: TimelineDoc,
  next: Clip,
  requestedTargetStart: number,
  locked: Set<string>,
): TransitionRipple {
  const requestedDelta = requestedTargetStart - next.start;
  if (Math.abs(requestedDelta) < EPS) {
    return { starts: new Map(), delta: 0 };
  }
  const ordered = sortedTrackClips(doc, next.trackId);
  const nextIndex = ordered.findIndex((candidate) => candidate.id === next.id);
  const chain: Clip[] = [];
  let cursorEnd = next.start + next.duration;
  let following: Clip | undefined;
  if (nextIndex >= 0) {
    for (let index = nextIndex + 1; index < ordered.length; index += 1) {
      const candidate = ordered[index];
      if (candidate.start > cursorEnd + RIPPLE_TOLERANCE) {
        following = candidate;
        break;
      }
      if (isLockedClip(locked, candidate)) {
        following = candidate;
        break;
      }
      chain.push(candidate);
      cursorEnd = Math.max(cursorEnd, candidate.start + candidate.duration);
    }
  }
  let delta = requestedDelta;
  if (delta > EPS && following) {
    const forwardRoom = Math.max(0, following.start - cursorEnd);
    if (delta > forwardRoom) {
      delta = forwardRoom;
    }
  }
  const targetNextStart = clipTimeRound(next, Math.max(0, next.start + delta));
  const actualDelta = targetNextStart - next.start;
  if (Math.abs(actualDelta) < EPS) {
    return { starts: new Map(), delta: 0 };
  }
  const starts = new Map<string, number>();
  starts.set(next.id, targetNextStart);
  for (const candidate of chain) {
    const newStart = clipTimeRound(
      candidate,
      Math.max(0, candidate.start + actualDelta),
    );
    if (Math.abs(newStart - candidate.start) > EPS) {
      starts.set(candidate.id, newStart);
    }
  }
  return { starts, delta: actualDelta };
}

export function maxTransitionOverlap(doc: TimelineDoc, clipId: string): number {
  const clip = doc.clips.find((candidate) => candidate.id === clipId);
  if (!clip) {
    return 0;
  }
  const next = nextClipOnTrack(doc, clip);
  if (!next) {
    return 0;
  }
  return r6(Math.max(0, Math.min(clip.duration, next.duration) - MIN_CLIP_DURATION));
}

/**
 * Creates, updates or removes the transition from a clip to the next clip
 * on the same track. `overlap` moves the next clip so that the two clips
 * overlap by exactly that many seconds; overlap 0 places a butt cut.
 * Contiguous (within 1 ms) unlocked downstream clips ripple with the moved
 * neighbour; gaps and locked clips stop the chain, and forward motion is
 * clamped so the moving chain never overlaps the first stationary clip.
 */
export function updateClipTransition(
  doc: TimelineDoc,
  clipId: string,
  patch: Partial<Transition> | null,
): TimelineDoc {
  const locked = lockedTracks(doc);
  const clip = doc.clips.find((candidate) => candidate.id === clipId);
  if (!clip || isLockedClip(locked, clip)) {
    return doc;
  }
  if (patch === null) {
    if (!clip.transition) {
      return doc;
    }
    return mapClips(doc, (candidate) => {
      if (candidate.id !== clip.id) {
        return candidate;
      }
      const next = { ...candidate };
      delete next.transition;
      return next;
    });
  }
  const next = nextClipOnTrack(doc, clip);
  if (!next) {
    return doc;
  }
  const maxOverlap = maxTransitionOverlap(doc, clipId);
  const actualOverlap = Math.max(0, clip.start + clip.duration - next.start);
  const current = clip.transition ? normalizeTransition(clip.transition, maxOverlap) : undefined;

  let baseOverlap: number;
  if (patch.overlap !== undefined) {
    baseOverlap = Number.isFinite(Number(patch.overlap)) ? Number(patch.overlap) : 0;
  } else if (current) {
    baseOverlap = current.overlap;
  } else {
    baseOverlap = actualOverlap;
  }
  const creating = !current && (patch.type !== undefined || patch.overlap !== undefined);
  if (baseOverlap <= 0 && creating && patch.overlap === undefined) {
    baseOverlap = Math.min(0.5, maxOverlap);
  }
  const requestedOverlap = r6(clampNumber(baseOverlap, 0, maxOverlap, 0));

  const shouldMove = patch.overlap !== undefined || creating;
  const requestedTarget = shouldMove
    ? Math.max(0, clipTimeRound(next, clip.start + clip.duration - requestedOverlap))
    : next.start;
  const requestedDelta = requestedTarget - next.start;
  if (shouldMove && Math.abs(requestedDelta) > EPS && isLockedClip(locked, next)) {
    return doc;
  }
  const ripple =
    shouldMove && Math.abs(requestedDelta) > EPS
      ? planTransitionRipple(doc, next, requestedTarget, locked)
      : { starts: new Map<string, number>(), delta: 0 };
  const movingNext = ripple.starts.has(next.id);
  const effectiveTarget = ripple.starts.get(next.id) ?? next.start;
  // If the neighbor moved (or was blocked from moving), the stored overlap must
  // match the real geometry rather than the raw requested slider value.
  const overlap =
    shouldMove && Math.abs(requestedDelta) > EPS
      ? r6(
          clampNumber(
            clip.start + clip.duration - effectiveTarget,
            0,
            maxOverlap,
            requestedOverlap,
          ),
        )
      : requestedOverlap;

  if (overlap <= 0) {
    let changed = false;
    let lyrics = doc.lyrics ?? emptyLyrics();
    let lyricsChanged = false;
    const nextClips = doc.clips.map((candidate) => {
      if (candidate.id === clip.id && candidate.transition) {
        changed = true;
        const copy = { ...candidate };
        delete copy.transition;
        return copy;
      }
      if (!movingNext) {
        return candidate;
      }
      const newStart = ripple.starts.get(candidate.id);
      if (newStart === undefined || Math.abs(newStart - candidate.start) < EPS) {
        return candidate;
      }
      changed = true;
      const shifted = shiftLyricForClip(lyrics, candidate, newStart - candidate.start);
      if (shifted.changed) {
        lyrics = shifted.lyrics;
        lyricsChanged = true;
      }
      return { ...candidate, start: newStart };
    });
    if (!changed) {
      return doc;
    }
    return lyricsChanged ? { ...doc, clips: nextClips, lyrics } : { ...doc, clips: nextClips };
  }

  const type: TransitionType = isTransitionType(patch.type)
    ? patch.type
    : current?.type ?? "crossfade";
  const rawDuration =
    patch.duration !== undefined
      ? Number(patch.duration)
      : current?.duration ?? overlap;
  const minDuration = Math.min(0.01, overlap);
  const duration = r6(
    clampNumber(Number.isFinite(rawDuration) ? rawDuration : overlap, minDuration, overlap, overlap),
  );
  const transition: Transition = { type, duration, overlap };

  const unchangedTransition =
    current &&
    current.type === transition.type &&
    Math.abs(current.duration - transition.duration) < EPS &&
    Math.abs(current.overlap - transition.overlap) < EPS;
  if (unchangedTransition && !movingNext) {
    return doc;
  }
  let lyrics = doc.lyrics ?? emptyLyrics();
  let lyricsChanged = false;
  const updated = mapClips(doc, (candidate) => {
    if (candidate.id === clip.id) {
      return { ...candidate, transition };
    }
    if (!movingNext) {
      return candidate;
    }
    const newStart = ripple.starts.get(candidate.id);
    if (newStart === undefined || Math.abs(newStart - candidate.start) < EPS) {
      return candidate;
    }
    const shifted = shiftLyricForClip(lyrics, candidate, newStart - candidate.start);
    if (shifted.changed) {
      lyrics = shifted.lyrics;
      lyricsChanged = true;
    }
    return { ...candidate, start: newStart };
  });
  return lyricsChanged ? { ...updated, lyrics } : updated;
}

export function removeClipTransition(doc: TimelineDoc, clipId: string): TimelineDoc {
  return updateClipTransition(doc, clipId, null);
}

export type OverlapRegion = {
  start: number;
  end: number;
  overlap: number;
  fromClipId: string;
  toClipId: string;
  transition?: Transition;
};

/** Overlapping neighbour pairs on one track, annotated with their transition. */
export function overlapRegions(clips: Clip[]): OverlapRegion[] {
  const sorted = [...clips].sort((a, b) => a.start - b.start);
  const regions: OverlapRegion[] = [];
  for (let index = 0; index < sorted.length - 1; index += 1) {
    const previous = sorted[index];
    const next = sorted[index + 1];
    const previousEnd = previous.start + previous.duration;
    if (next.start < previousEnd - 0.001) {
      const end = Math.min(previousEnd, next.start + next.duration);
      const overlap = Math.max(0, end - next.start);
      const rawTransition = previous.transition
        ? normalizeTransition(previous.transition, overlap)
        : undefined;
      regions.push({
        start: next.start,
        end,
        overlap,
        fromClipId: previous.id,
        toClipId: next.id,
        transition: rawTransition
          ? { ...rawTransition, duration: Math.min(rawTransition.duration, overlap) }
          : undefined,
      });
    }
  }
  return regions;
}

/* ------------------------------------------------------------------ */
/* Markers, in/out points and loop region                              */
/* ------------------------------------------------------------------ */

export function addMarkerAt(doc: TimelineDoc, time: number, label?: string): TimelineDoc {
  if (!Number.isFinite(time)) {
    return doc;
  }
  const at = r6(Math.max(0, time));
  if (doc.markers.some((marker) => Math.abs(marker.time - at) < 0.01)) {
    return doc;
  }
  let text = typeof label === "string" ? label.trim() : "";
  if (!text) {
    const nextNumber =
      doc.markers.reduce((max, marker) => {
        const number = Number.parseInt(marker.label.replace(/\D/g, ""), 10);
        return Number.isFinite(number) ? Math.max(max, number) : max;
      }, 0) + 1;
    text = `M${nextNumber}`;
  }
  const marker: Marker = { id: newId("marker"), time: at, label: text };
  return {
    ...doc,
    markers: [...doc.markers, marker].sort((a, b) => a.time - b.time),
  };
}

export function removeMarkerById(doc: TimelineDoc, id: string): TimelineDoc {
  const markers = doc.markers.filter((marker) => marker.id !== id);
  if (markers.length === doc.markers.length) {
    return doc;
  }
  return { ...doc, markers };
}

export function renameMarker(doc: TimelineDoc, id: string, label: string): TimelineDoc {
  const trimmed = label.trim();
  if (!trimmed) {
    return doc;
  }
  const target = doc.markers.find((marker) => marker.id === id);
  if (!target || target.label === trimmed) {
    return doc;
  }
  return {
    ...doc,
    markers: doc.markers.map((marker) =>
      marker.id === id ? { ...marker, label: trimmed } : marker,
    ),
  };
}

export function setInPoint(doc: TimelineDoc, time: number): TimelineDoc {
  if (!Number.isFinite(time)) {
    return doc;
  }
  const at = r6(Math.max(0, time));
  if (doc.inPoint === at) {
    return doc;
  }
  return { ...doc, inPoint: at };
}

export function setOutPoint(doc: TimelineDoc, time: number): TimelineDoc {
  if (!Number.isFinite(time)) {
    return doc;
  }
  const at = r6(Math.max(0, time));
  if (doc.outPoint === at) {
    return doc;
  }
  return { ...doc, outPoint: at };
}

export function clearInOutPoints(doc: TimelineDoc): TimelineDoc {
  if ((doc.inPoint ?? null) === null && (doc.outPoint ?? null) === null) {
    return doc;
  }
  return { ...doc, inPoint: null, outPoint: null };
}

export function inOutRange(doc: TimelineDoc): TimeRange | null {
  const start = doc.inPoint;
  const end = doc.outPoint;
  if (
    typeof start !== "number" ||
    typeof end !== "number" ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end <= start + 0.001
  ) {
    return null;
  }
  return { start, end };
}

export function setLoopRegion(doc: TimelineDoc, region: TimeRange | null): TimelineDoc {
  if (!region) {
    if ((doc.loopRegion ?? null) === null) {
      return doc;
    }
    return { ...doc, loopRegion: null };
  }
  const next = normalizeRange(region);
  if (!next) {
    if ((doc.loopRegion ?? null) === null) {
      return doc;
    }
    return { ...doc, loopRegion: null };
  }
  const current = doc.loopRegion ?? null;
  if (
    current &&
    Math.abs(current.start - next.start) < EPS &&
    Math.abs(current.end - next.end) < EPS
  ) {
    return doc;
  }
  return { ...doc, loopRegion: next };
}

export function validLoopRegion(doc: TimelineDoc): TimeRange | null {
  return normalizeRange(doc.loopRegion ?? null);
}

export function selectionRange(doc: TimelineDoc, ids: Iterable<string>): TimeRange | null {
  const target = new Set(ids);
  const selected = doc.clips.filter((clip) => target.has(clip.id));
  if (selected.length === 0) {
    return null;
  }
  const start = Math.min(...selected.map((clip) => clip.start));
  const end = Math.max(...selected.map((clip) => clip.start + clip.duration));
  if (!(end > start)) {
    return null;
  }
  return { start, end };
}

/** In/out wins when it is a valid range; otherwise the selection bounds. */
export function setLoopRegionFromContext(doc: TimelineDoc, ids: Iterable<string>): TimelineDoc {
  const range = inOutRange(doc) ?? selectionRange(doc, ids);
  if (!range) {
    return doc;
  }
  return setLoopRegion(doc, range);
}

/* ------------------------------------------------------------------ */
/* Effect / overlay lane                                               */
/* ------------------------------------------------------------------ */

export function analysisSectionsInTimeline(doc: TimelineDoc): AnalysisSection[] {
  const analysis = doc.analysis;
  if (!analysis || !Array.isArray(analysis.sections) || analysis.sections.length === 0) {
    return [];
  }
  const clip = doc.clips.find((candidate) => candidate.id === doc.analysisClipId);
  const origin = clip ? clip.start - clip.offset : 0;
  return analysis.sections
    .flatMap((section) => {
      const rawStart = Number(section.start);
      const rawEnd = Number(section.end);
      if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) {
        return [];
      }
      const start = Math.max(0, r6(origin + rawStart));
      const end = r6(origin + rawEnd);
      if (end - start < 0.05) {
        return [];
      }
      return [{ ...section, start, end }];
    })
    .sort((a, b) => a.start - b.start);
}

export function addOverlayEffect(
  doc: TimelineDoc,
  kind: OverlayKind,
  range: TimeRange,
  options: { intensity?: number; enabled?: boolean; id?: string } = {},
): TimelineDoc {
  if (!isOverlayKind(kind)) {
    return doc;
  }
  const start = r6(Math.max(0, Number.isFinite(range.start) ? range.start : 0));
  const end = Number.isFinite(range.end) ? range.end : start;
  const duration = r6(Math.max(MIN_CLIP_DURATION, end - start));
  const effect: TimelineEffect = {
    id: options.id ?? newId("fx"),
    kind,
    start,
    duration,
    intensity: r6(clampNumber(options.intensity, 0, 1, 0.5)),
    enabled: options.enabled !== false,
  };
  const effects = [...(doc.effects ?? []), effect].sort((a, b) => a.start - b.start);
  return { ...doc, effects };
}

export function overlayKindEnabled(doc: TimelineDoc, kind: OverlayKind): boolean {
  return (doc.effects ?? []).some((effect) => effect.kind === kind && effect.enabled);
}

/**
 * Toggles an effect kind: if any block of that kind is enabled, all blocks of
 * that kind are disabled; if only disabled blocks exist they are re-enabled;
 * otherwise a new enabled block is added over `range`.
 */
export function toggleOverlayKind(doc: TimelineDoc, kind: OverlayKind, range: TimeRange): TimelineDoc {
  const effects = doc.effects ?? [];
  const ofKind = effects.filter((effect) => effect.kind === kind);
  const enabled = ofKind.filter((effect) => effect.enabled);
  if (enabled.length > 0) {
    return {
      ...doc,
      effects: effects.map((effect) =>
        effect.kind === kind && effect.enabled ? { ...effect, enabled: false } : effect,
      ),
    };
  }
  const disabled = ofKind.filter((effect) => !effect.enabled);
  if (disabled.length > 0) {
    return {
      ...doc,
      effects: effects.map((effect) =>
        effect.kind === kind && !effect.enabled ? { ...effect, enabled: true } : effect,
      ),
    };
  }
  return addOverlayEffect(doc, kind, range);
}

export function setOverlayEffect(
  doc: TimelineDoc,
  id: string,
  patch: Partial<Omit<TimelineEffect, "id" | "kind">>,
): TimelineDoc {
  const effects = doc.effects ?? [];
  const target = effects.find((effect) => effect.id === id);
  if (!target) {
    return doc;
  }
  const start =
    patch.start !== undefined && Number.isFinite(Number(patch.start))
      ? r6(Math.max(0, Number(patch.start)))
      : target.start;
  const duration =
    patch.duration !== undefined && Number.isFinite(Number(patch.duration))
      ? r6(Math.max(MIN_CLIP_DURATION, Number(patch.duration)))
      : target.duration;
  const intensity =
    patch.intensity !== undefined
      ? r6(clampNumber(patch.intensity, 0, 1, target.intensity))
      : target.intensity;
  const enabled = patch.enabled !== undefined ? patch.enabled === true : target.enabled;
  if (
    start === target.start &&
    duration === target.duration &&
    intensity === target.intensity &&
    enabled === target.enabled
  ) {
    return doc;
  }
  return {
    ...doc,
    effects: effects
      .map((effect) =>
        effect.id === id ? { ...effect, start, duration, intensity, enabled } : effect,
      )
      .sort((a, b) => a.start - b.start),
  };
}

export function removeOverlayEffect(doc: TimelineDoc, id: string): TimelineDoc {
  const effects = doc.effects ?? [];
  const next = effects.filter((effect) => effect.id !== id);
  if (next.length === effects.length) {
    return doc;
  }
  return { ...doc, effects: next };
}

/** Greedy interval rows so overlapping overlay blocks stay visible in the FX lane. */
export function layoutOverlayEffects(effects: TimelineEffect[]): {
  rows: number;
  rowsById: Record<string, number>;
} {
  const sorted = [...effects].sort(
    (a, b) => a.start - b.start || a.id.localeCompare(b.id),
  );
  const rowEnds: number[] = [];
  const rowsById: Record<string, number> = {};
  for (const effect of sorted) {
    let row = rowEnds.findIndex((end) => end <= effect.start + 1e-6);
    if (row < 0) {
      row = rowEnds.length;
      rowEnds.push(0);
    }
    rowEnds[row] = effect.start + effect.duration;
    rowsById[effect.id] = row;
  }
  return { rows: Math.max(1, rowEnds.length), rowsById };
}

export function activeOverlaysAt(doc: TimelineDoc, time: number): TimelineEffect[] {
  return (doc.effects ?? []).filter(
    (effect) =>
      effect.enabled && time >= effect.start - 1e-9 && time < effect.start + effect.duration - 1e-9,
  );
}

/** Range for a new overlay block: selection, section at playhead, or 4 bars. */
export function defaultOverlayRange(
  doc: TimelineDoc,
  playhead: number,
  ids: Iterable<string> = [],
): TimeRange {
  const selected = selectionRange(doc, ids);
  if (selected) {
    return selected;
  }
  const position = Number.isFinite(playhead) ? Math.max(0, playhead) : 0;
  const sections = analysisSectionsInTimeline(doc);
  const hitting = sections.find(
    (section) => position >= section.start - 1e-9 && position < section.end - 1e-9,
  );
  if (hitting) {
    return { start: hitting.start, end: hitting.end };
  }
  const bar = Math.max(0.05, barDuration(doc.settings));
  const origin = Number.isFinite(doc.settings.offset) ? doc.settings.offset : 0;
  let start = origin + Math.floor((position - origin) / bar) * bar;
  if (!Number.isFinite(start) || start < 0) {
    start = 0;
  }
  start = Math.max(0, r6(start));
  return { start, end: r6(start + bar * 4) };
}

/* ------------------------------------------------------------------ */
/* Track height                                                        */
/* ------------------------------------------------------------------ */

export function setTrackHeight(doc: TimelineDoc, trackId: string, height: number): TimelineDoc {
  const track = doc.tracks.find((candidate) => candidate.id === trackId);
  if (!track) {
    return doc;
  }
  const nextHeight = trackHeight({ height });
  if (track.height === nextHeight) {
    return doc;
  }
  return {
    ...doc,
    tracks: doc.tracks.map((candidate) =>
      candidate.id === trackId ? { ...candidate, height: nextHeight } : candidate,
    ),
  };
}

/* ------------------------------------------------------------------ */
/* Align, quantize, fit to section                                     */
/* ------------------------------------------------------------------ */

export function quantizeClips(
  doc: TimelineDoc,
  ids: Iterable<string>,
  stepOverride?: number,
  originOverride?: number,
): TimelineDoc {
  const target = expandSelectionWithGroups(doc, ids);
  const locked = lockedTracks(doc);
  const step = stepOverride ?? snapStep(doc.settings);
  if (!(step > 0) || !Number.isFinite(step)) {
    return doc;
  }
  const origin =
    originOverride ??
    (Number.isFinite(doc.settings.offset) ? doc.settings.offset : 0);
  let lyrics = doc.lyrics ?? emptyLyrics();
  let lyricsChanged = false;
  let clipsChanged = false;
  const clips = doc.clips.map((clip) => {
    if (!target.has(clip.id) || isLockedClip(locked, clip)) {
      return clip;
    }
    const snapped = Math.max(
      0,
      origin + Math.round((clip.start - origin) / step) * step,
    );
    const start = clipTimeRound(clip, snapped);
    if (Math.abs(start - clip.start) < EPS) {
      return clip;
    }
    clipsChanged = true;
    const shifted = shiftLyricForClip(lyrics, clip, start - clip.start);
    if (shifted.changed) {
      lyrics = shifted.lyrics;
      lyricsChanged = true;
    }
    return { ...clip, start };
  });
  if (!clipsChanged) {
    return doc;
  }
  return lyricsChanged ? { ...doc, clips, lyrics } : { ...doc, clips };
}

export function alignClips(
  doc: TimelineDoc,
  ids: Iterable<string>,
  mode: "left" | "right" | "playhead",
  playhead = 0,
): TimelineDoc {
  const target = expandSelectionWithGroups(doc, ids);
  const locked = lockedTracks(doc);
  const editable = doc.clips.filter(
    (clip) => target.has(clip.id) && !isLockedClip(locked, clip),
  );
  if (editable.length === 0) {
    return doc;
  }
  let anchor = 0;
  if (mode === "left") {
    anchor = Math.min(...editable.map((clip) => clip.start));
  } else if (mode === "right") {
    anchor = Math.max(...editable.map((clip) => clip.start + clip.duration));
  } else {
    anchor = Number.isFinite(playhead) ? Math.max(0, playhead) : 0;
  }
  const editableIds = new Set(editable.map((clip) => clip.id));
  let lyrics = doc.lyrics ?? emptyLyrics();
  let lyricsChanged = false;
  let clipsChanged = false;
  const clips = doc.clips.map((clip) => {
    if (!editableIds.has(clip.id)) {
      return clip;
    }
    const nextStart =
      mode === "right"
        ? Math.max(0, anchor - clip.duration)
        : Math.max(0, anchor);
    const start = clipTimeRound(clip, nextStart);
    if (Math.abs(start - clip.start) < EPS) {
      return clip;
    }
    clipsChanged = true;
    const shifted = shiftLyricForClip(lyrics, clip, start - clip.start);
    if (shifted.changed) {
      lyrics = shifted.lyrics;
      lyricsChanged = true;
    }
    return { ...clip, start };
  });
  if (!clipsChanged) {
    return doc;
  }
  return lyricsChanged ? { ...doc, clips, lyrics } : { ...doc, clips };
}

export function fitToSection(
  doc: TimelineDoc,
  ids: Iterable<string>,
  playhead?: number,
): TimelineDoc {
  const sections = analysisSectionsInTimeline(doc);
  if (sections.length === 0) {
    return doc;
  }
  const target = expandSelectionWithGroups(doc, ids);
  const locked = lockedTracks(doc);
  const editable = doc.clips.filter(
    (clip) => target.has(clip.id) && !isLockedClip(locked, clip),
  );
  if (editable.length === 0) {
    return doc;
  }
  const selStart = Math.min(...editable.map((clip) => clip.start));
  const selEnd = Math.max(...editable.map((clip) => clip.start + clip.duration));
  const span = selEnd - selStart;
  if (!(span > 0)) {
    return doc;
  }
  const selMid = (selStart + selEnd) / 2;
  const playheadSection =
    playhead !== undefined
      ? sections.find(
          (section) => playhead >= section.start - 1e-9 && playhead <= section.end + 1e-9,
        )
      : undefined;
  const section =
    sections.find((candidate) => selMid >= candidate.start && selMid <= candidate.end) ??
    playheadSection ??
    sections.find((candidate) => candidate.start >= selStart) ??
    sections[sections.length - 1];
  const targetSpan = section.end - section.start;
  if (!(targetSpan > 0)) {
    return doc;
  }
  const scale = targetSpan / span;
  const editableIds = new Set(editable.map((clip) => clip.id));
  let lyrics = doc.lyrics ?? emptyLyrics();
  let lyricsChanged = false;
  let clipsChanged = false;
  const clips = doc.clips.map((clip) => {
    if (!editableIds.has(clip.id)) {
      return clip;
    }
    const start = clipTimeRound(clip, section.start + (clip.start - selStart) * scale);
    const duration = clipTimeRound(
      clip,
      Math.max(MIN_CLIP_DURATION, clip.duration * scale),
    );
    if (
      Math.abs(start - clip.start) < EPS &&
      Math.abs(duration - clip.duration) < EPS
    ) {
      return clip;
    }
    clipsChanged = true;
    const rescaled = rescaleLyricForClip(lyrics, clip, start, start + duration);
    if (rescaled.changed) {
      lyrics = rescaled.lyrics;
      lyricsChanged = true;
    }
    return { ...clip, start, duration };
  });
  if (!clipsChanged) {
    return doc;
  }
  return lyricsChanged ? { ...doc, clips, lyrics } : { ...doc, clips };
}
