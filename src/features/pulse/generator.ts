import { parseTimecode } from "../../lib/time";
import type { Clip, TimelineDoc, Track } from "../timeline/types";
import { deriveShotMetadata, scoreShotCandidate } from "./metadata";
import { buildPulseCurve, getPulsePreset, samplePulse } from "./presets";
import { createRng, deriveSeed, nextSeed, normalizeSeed, type PulseRng } from "./random";
import type {
  GenerateRequest,
  GenerateSettings,
  GenerationMode,
  LyricLine,
  PulseCandidate,
  PulseCurve,
  PulseMedia,
  PulsePlan,
  PulsePreset,
  PulsePresetId,
  PulseRange,
  PulseSlot,
  PulseVariant,
  PulseWord,
  ResolvedGenerationMode,
  ShotMetadata,
} from "./types";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const clamp01 = (value: number) => clamp(value, 0, 1);
const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

type ResolvedRequest = {
  preset: PulsePreset;
  intensity: number;
  minShot: number;
  maxShot: number;
  requestedMode: GenerationMode;
};

type CutGridLevel = "bar" | "beat" | "half" | "none";

type CutCandidate = {
  time: number;
  grid: CutGridLevel;
  onset: boolean;
  section: boolean;
  line: boolean;
  word: boolean;
};

type DraftSlot = {
  start: number;
  duration: number;
  intensity: number;
};

const GRID_RANK: Record<CutGridLevel, number> = {
  none: 0,
  half: 1,
  beat: 2,
  bar: 3,
};

// ---------------------------------------------------------------------------
// Timings / lyrics
// ---------------------------------------------------------------------------

function toSeconds(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    const parsed = parseTimecode(trimmed);
    return parsed !== null && Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function normalizeWords(raw: unknown, offset = 0): PulseWord[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const words: PulseWord[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const item = entry as { id?: unknown; text?: unknown; start?: unknown; end?: unknown };
    const start = toSeconds(item.start);
    const end = toSeconds(item.end);
    if (start === null || end === null) {
      continue;
    }
    const shiftedStart = start + offset;
    const shiftedEnd = end + offset;
    if (shiftedStart < -0.001 || shiftedEnd - shiftedStart <= 0.001) {
      continue;
    }
    words.push({
      ...(typeof item.id === "string" && item.id ? { id: item.id } : {}),
      text: typeof item.text === "string" ? item.text : "",
      start: round6(Math.max(0, shiftedStart)),
      end: round6(shiftedEnd),
    });
  }
  words.sort((left, right) => left.start - right.start || left.end - right.end);
  return words;
}

/** Defensive parser for canonical lyric lines (doc field, Stage 5 timings). */
export function normalizeLyricLines(raw: unknown): LyricLine[] {
  let list: unknown = raw;
  if (raw && !Array.isArray(raw) && typeof raw === "object") {
    const container = raw as { lines?: unknown; lyricLines?: unknown };
    list = container.lines ?? container.lyricLines;
  }
  if (!Array.isArray(list)) {
    return [];
  }
  const lines: LyricLine[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const item = entry as {
      id?: unknown;
      text?: unknown;
      start?: unknown;
      end?: unknown;
      words?: unknown;
    };
    const words = normalizeWords(item.words);
    const text =
      typeof item.text === "string" && item.text.trim()
        ? item.text
        : words.map((word) => word.text).join(" ").trim();
    const rawStart = toSeconds(item.start);
    const rawEnd = toSeconds(item.end);
    let start = rawStart ?? (words.length > 0 ? words[0].start : null);
    let end = rawEnd ?? (words.length > 0 ? words[words.length - 1].end : null);
    if (start === null || end === null) {
      continue;
    }
    if (words.length > 0) {
      start = Math.min(start, words[0].start);
      end = Math.max(end, words[words.length - 1].end);
    }
    start = Math.max(0, start);
    if (end - start < 0.02) {
      continue;
    }
    const line: LyricLine = {
      text,
      start: round6(start),
      end: round6(end),
      ...(words.length > 0 ? { words } : {}),
    };
    if (typeof item.id === "string") {
      line.id = item.id;
    }
    lines.push(line);
  }
  lines.sort((left, right) => left.start - right.start || left.end - right.end);
  return lines;
}

function clipWords(clip: Clip): PulseWord[] {
  const raw = (clip as Clip & { words?: unknown }).words;
  const absolute = normalizeWords(raw);
  if (absolute.length === 0) {
    return [];
  }
  // Relative word timings (0..clip.duration) are shifted to timeline time.
  const minStart = Math.min(...absolute.map((word) => word.start));
  const maxEnd = Math.max(...absolute.map((word) => word.end));
  const looksRelative =
    clip.start > 0.01 &&
    minStart >= -0.001 &&
    maxEnd <= clip.duration + 0.02 &&
    absolute.every((word) => word.start >= 0);
  if (looksRelative) {
    return absolute.map((word) => ({
      ...word,
      start: round6(word.start + clip.start),
      end: round6(Math.min(clip.start + clip.duration, word.end + clip.start)),
    }));
  }
  return absolute;
}

/**
 * Lyric lines resolution order:
 * 1. `doc.lyrics` — canonical Stage 5 LyricsDoc (lines with words in absolute seconds);
 * 2. `doc.lyricLines` — optional defensive doc field;
 * 3. `extra` — timings passed by the UI (legacy project `timings.lines`);
 * 4. text clips on the timeline (with optional absolute/relative word timings).
 */
export function collectLyricLines(doc: TimelineDoc, extra?: LyricLine[]): LyricLine[] {
  const canonical = normalizeLyricLines(doc.lyrics);
  if (canonical.length > 0) {
    return canonical;
  }
  const docLines = normalizeLyricLines((doc as TimelineDoc & { lyricLines?: unknown }).lyricLines);
  if (docLines.length > 0) {
    return docLines;
  }
  const extraLines = normalizeLyricLines(extra);
  if (extraLines.length > 0) {
    return extraLines;
  }
  const lines: LyricLine[] = [];
  for (const clip of doc.clips) {
    if (clip.kind !== "text") {
      continue;
    }
    const words = clipWords(clip);
    const text = clip.text ?? clip.name ?? "";
    const start = clip.start;
    const end = clip.start + clip.duration;
    if (end - start < 0.02) {
      continue;
    }
    lines.push({
      id: clip.id,
      text,
      start: round6(start),
      end: round6(end),
      ...(words.length > 0 ? { words } : {}),
    });
  }
  lines.sort((left, right) => left.start - right.start || left.end - right.end);
  return lines;
}

function allWords(lines: LyricLine[]): PulseWord[] {
  const words: PulseWord[] = [];
  for (const line of lines) {
    if (line.words) {
      words.push(...line.words);
    }
  }
  words.sort((left, right) => left.start - right.start || left.end - right.end);
  return words;
}

function isMidWord(time: number, words: PulseWord[], eps = 0.015): boolean {
  for (const word of words) {
    if (word.start >= time) {
      break;
    }
    if (time > word.start + eps && time < word.end - eps) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Range / analysis mapping
// ---------------------------------------------------------------------------

export function analysisOrigin(doc: TimelineDoc): number {
  const clip =
    doc.clips.find((candidate) => candidate.id === doc.analysisClipId) ??
    doc.clips.find((candidate) => candidate.kind === "audio" && candidate.path) ??
    doc.clips.find((candidate) => candidate.kind === "audio");
  return clip ? clip.start - clip.offset : 0;
}

export function resolvePulseRange(doc: TimelineDoc, request: GenerateRequest): PulseRange {
  const audioClip =
    doc.clips.find((candidate) => candidate.id === doc.analysisClipId) ??
    doc.clips.find((candidate) => candidate.kind === "audio" && candidate.path) ??
    doc.clips.find((candidate) => candidate.kind === "audio");
  const origin = analysisOrigin(doc);

  const sectionIndex = request.sectionIndex;
  if (
    sectionIndex !== undefined &&
    sectionIndex !== null &&
    doc.analysis &&
    Array.isArray(doc.analysis.sections) &&
    doc.analysis.sections[sectionIndex]
  ) {
    const section = doc.analysis.sections[sectionIndex];
    const start = Math.max(0, origin + section.start);
    let end = origin + section.end;
    if (audioClip) {
      end = Math.min(end, audioClip.start + audioClip.duration);
    }
    if (end - start >= 0.15) {
      return { start: round6(start), end: round6(end) };
    }
  }

  if (
    typeof request.targetStart === "number" &&
    typeof request.targetEnd === "number" &&
    Number.isFinite(request.targetStart) &&
    Number.isFinite(request.targetEnd)
  ) {
    const start = Math.max(0, request.targetStart);
    const end = request.targetEnd;
    if (end - start >= 0.1) {
      return { start: round6(start), end: round6(end) };
    }
  }

  if (audioClip && audioClip.duration > 0) {
    return {
      start: round6(Math.max(0, audioClip.start)),
      end: round6(audioClip.start + audioClip.duration),
    };
  }
  if (doc.analysis && doc.analysis.duration > 0) {
    return { start: 0, end: round6(doc.analysis.duration) };
  }
  let end = 0;
  for (const clip of doc.clips) {
    end = Math.max(end, clip.start + clip.duration);
  }
  if (end > 0.2) {
    return { start: 0, end: round6(end) };
  }
  return { start: 0, end: 30 };
}

function resolveRequest(request: GenerateRequest): ResolvedRequest {
  const preset = getPulsePreset(request.preset);
  const intensity = clamp01(
    typeof request.intensity === "number" && Number.isFinite(request.intensity)
      ? request.intensity
      : preset.intensity,
  );
  const rawMin =
    typeof request.minShot === "number" && Number.isFinite(request.minShot)
      ? request.minShot
      : preset.minShot;
  const minShot = Math.max(0.1, rawMin);
  const rawMax =
    typeof request.maxShot === "number" && Number.isFinite(request.maxShot)
      ? request.maxShot
      : preset.maxShot;
  const maxShot = Math.max(minShot, rawMax);
  const requestedMode: GenerationMode =
    request.mode === "scenes" || request.mode === "beat-slice" || request.mode === "auto"
      ? request.mode
      : "auto";
  return { preset, intensity, minShot, maxShot, requestedMode };
}

// ---------------------------------------------------------------------------
// Shot candidates
// ---------------------------------------------------------------------------

function hasSceneMedia(request: GenerateRequest): boolean {
  const banned = new Set(request.bannedIds ?? []);
  return (request.media ?? []).some(
    (asset) =>
      asset.kind === "video" &&
      !asset.banned &&
      !banned.has(asset.id) &&
      Array.isArray(asset.scenes) &&
      asset.scenes.length > 0,
  );
}

function cleanScenes(scenes: number[] | undefined, duration: number): number[] {
  if (!Array.isArray(scenes)) {
    return [];
  }
  const sorted = scenes
    .filter((time) => Number.isFinite(time) && time > 0.05 && time < duration - 0.05)
    .sort((left, right) => left - right);
  const unique: number[] = [];
  for (const time of sorted) {
    if (unique.length === 0 || time - unique[unique.length - 1] > 0.02) {
      unique.push(time);
    }
  }
  return unique;
}

/**
 * Extract usable source slices from the media pool. Scene mode uses
 * `media.scenes`; beat-slicing cuts long videos into beat-length chunks.
 */
export function buildPulseCandidates(
  doc: TimelineDoc,
  request: GenerateRequest,
  mode: ResolvedGenerationMode,
  minShot: number,
  maxShot: number,
): PulseCandidate[] {
  const bannedIds = new Set(request.bannedIds ?? []);
  const favoriteIds = new Set(request.favoriteIds ?? []);
  const assets = [...(request.media ?? [])]
    .filter(
      (asset) =>
        (asset.kind === "video" || asset.kind === "image") &&
        !asset.banned &&
        !bannedIds.has(asset.id),
    )
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));

  const bpm = doc.settings.bpm > 0 && Number.isFinite(doc.settings.bpm) ? doc.settings.bpm : 120;
  const beat = 60 / Math.max(1, bpm);
  const sliceLen = clamp(2 * beat, minShot, maxShot);
  const candidates: PulseCandidate[] = [];

  for (const asset of assets) {
    const override = request.metadata?.[asset.id];
    const metaSource = {
      ...asset,
      metadata: { ...(asset.metadata ?? {}), ...(override ?? {}) },
    };
    const favorite = Boolean(asset.favorite) || favoriteIds.has(asset.id);
    const base = {
      assetId: asset.id,
      name: asset.name,
      path: asset.path,
      thumbnail: asset.thumbnail ?? null,
      filmstrip: asset.filmstrip,
      favorite,
    };

    if (asset.kind === "image") {
      candidates.push({
        ...base,
        id: `${asset.id}:still`,
        kind: "image",
        sourceStart: 0,
        sourceDuration: 3600,
        assetDuration: 3600,
        sliceIndex: 0,
        metadata: deriveShotMetadata(metaSource, 0, 1),
      });
      continue;
    }

    const duration =
      typeof asset.duration === "number" && Number.isFinite(asset.duration) && asset.duration > 0.05
        ? asset.duration
        : 0;
    if (duration <= 0) {
      continue;
    }
    const scenes = cleanScenes(asset.scenes, duration);

    if (mode === "scenes" && scenes.length > 0) {
      const bounds = [0, ...scenes, duration];
      const slices: Array<{ start: number; end: number }> = [];
      for (let index = 0; index < bounds.length - 1; index += 1) {
        if (bounds[index + 1] - bounds[index] >= 0.12) {
          slices.push({ start: bounds[index], end: bounds[index + 1] });
        }
      }
      const limited = slices.slice(0, 400);
      limited.forEach((slice, index) => {
        candidates.push({
          ...base,
          id: `${asset.id}:scene:${index}`,
          kind: "video",
          sourceStart: round6(slice.start),
          sourceDuration: round6(slice.end - slice.start),
          assetDuration: duration,
          sliceIndex: index,
          metadata: deriveShotMetadata(metaSource, index, limited.length),
        });
      });
      continue;
    }

    const asWhole =
      (mode === "scenes" && scenes.length === 0 && duration <= maxShot * 2 + 1e-6) ||
      (mode === "beat-slice" && duration <= sliceLen * 1.5 + 1e-6);
    if (asWhole) {
      candidates.push({
        ...base,
        id: `${asset.id}:whole`,
        kind: "video",
        sourceStart: 0,
        sourceDuration: round6(duration),
        assetDuration: duration,
        sliceIndex: 0,
        metadata: deriveShotMetadata(metaSource, 0, 1),
      });
      continue;
    }

    // Long video: uniform beat-length slices (also used for scene-less long
    // videos in scene mode).
    const count = Math.min(400, Math.max(1, Math.ceil(duration / Math.max(0.1, sliceLen))));
    const chunk = duration / count;
    for (let index = 0; index < count; index += 1) {
      candidates.push({
        ...base,
        id: `${asset.id}:slice:${index}`,
        kind: "video",
        sourceStart: round6(index * chunk),
        sourceDuration: round6(chunk),
        assetDuration: duration,
        sliceIndex: index,
        metadata: deriveShotMetadata(metaSource, index, count),
      });
    }
  }

  return candidates;
}

// ---------------------------------------------------------------------------
// Intervals / cut planning
// ---------------------------------------------------------------------------

function mergeIntervals(intervals: PulseRange[]): PulseRange[] {
  const sorted = intervals
    .filter((interval) => interval.end - interval.start > 0.001)
    .sort((left, right) => left.start - right.start || left.end - right.end);
  const merged: PulseRange[] = [];
  for (const interval of sorted) {
    const last = merged[merged.length - 1];
    if (last && interval.start <= last.end + 1e-6) {
      last.end = Math.max(last.end, interval.end);
    } else {
      merged.push({ start: interval.start, end: interval.end });
    }
  }
  return merged;
}

function subtractIntervals(range: PulseRange, blocked: PulseRange[]): PulseRange[] {
  const cuts = mergeIntervals(blocked);
  const result: PulseRange[] = [];
  let cursor = range.start;
  for (const block of cuts) {
    const start = Math.max(range.start, block.start);
    const end = Math.min(range.end, block.end);
    if (end <= cursor + 1e-6) {
      continue;
    }
    if (start > cursor + 0.001) {
      const gapEnd = Math.min(start, range.end);
      if (gapEnd - cursor >= 0.05) {
        result.push({ start: round6(cursor), end: round6(gapEnd) });
      }
    }
    cursor = Math.max(cursor, end);
    if (cursor >= range.end - 1e-6) {
      break;
    }
  }
  if (range.end - cursor >= 0.05) {
    result.push({ start: round6(cursor), end: round6(range.end) });
  }
  return result;
}

function lockedVideoIntervals(doc: TimelineDoc, range: PulseRange): PulseRange[] {
  const videoTrack = doc.tracks.find((track) => track.kind === "video");
  if (!videoTrack) {
    return [];
  }
  if (videoTrack.locked) {
    return [{ ...range }];
  }
  const blocked: PulseRange[] = [];
  for (const clip of doc.clips) {
    if (clip.trackId !== videoTrack.id || !clip.locked) {
      continue;
    }
    const start = Math.max(range.start, clip.start);
    const end = Math.min(range.end, clip.start + clip.duration);
    if (end - start > 0.01) {
      blocked.push({ start: round6(start), end: round6(end) });
    }
  }
  return mergeIntervals(blocked);
}

function buildCutCandidates(
  doc: TimelineDoc,
  range: PulseRange,
  preset: PulsePreset,
  lyrics: LyricLine[],
): CutCandidate[] {
  const map = new Map<string, CutCandidate>();
  const add = (
    rawTime: number,
    patch: Partial<Omit<CutCandidate, "time">>,
  ): void => {
    if (!Number.isFinite(rawTime)) {
      return;
    }
    let time = clamp(rawTime, range.start, range.end);
    if (Math.abs(time - range.start) < 0.025) {
      time = range.start;
    }
    if (Math.abs(time - range.end) < 0.025) {
      time = range.end;
    }
    time = round6(time);
    const key = time.toFixed(6);
    const existing = map.get(key);
    if (existing) {
      if (patch.grid && GRID_RANK[patch.grid] > GRID_RANK[existing.grid]) {
        existing.grid = patch.grid;
      }
      if (patch.onset) existing.onset = true;
      if (patch.section) existing.section = true;
      if (patch.line) existing.line = true;
      if (patch.word) existing.word = true;
      return;
    }
    map.set(key, {
      time,
      grid: patch.grid ?? "none",
      onset: Boolean(patch.onset),
      section: Boolean(patch.section),
      line: Boolean(patch.line),
      word: Boolean(patch.word),
    });
  };

  const settings = doc.settings;
  const bpm = settings.bpm > 0 && Number.isFinite(settings.bpm) ? settings.bpm : 120;
  const beatsPerBar = settings.beatsPerBar > 0 ? settings.beatsPerBar : 4;
  const beat = 60 / bpm;
  const bar = beat * beatsPerBar;
  const offset = Number.isFinite(settings.offset) ? settings.offset : 0;
  const gridStep = preset.id === "hype" ? beat / 2 : beat;

  if (gridStep > 0.01) {
    let k = Math.ceil((range.start - offset - 1e-6) / gridStep);
    for (let count = 0; count < 20000; count += 1, k += 1) {
      const time = offset + k * gridStep;
      if (time > range.end + 1e-6) {
        break;
      }
      if (time < range.start - 0.05) {
        continue;
      }
      const barDistance = Math.abs((time - offset) / bar - Math.round((time - offset) / bar)) * bar;
      const beatDistance = Math.abs((time - offset) / beat - Math.round((time - offset) / beat)) * beat;
      const grid: CutGridLevel =
        barDistance < 0.012 ? "bar" : beatDistance < 0.012 ? "beat" : "half";
      add(time, { grid });
    }
  }

  const analysis = doc.analysis;
  if (analysis) {
    const origin = analysisOrigin(doc);
    for (const onset of analysis.onsets ?? []) {
      if (Number.isFinite(onset)) {
        add(origin + onset, { onset: true });
      }
    }
    for (const section of analysis.sections ?? []) {
      if (!section) {
        continue;
      }
      add(origin + section.start, { section: true });
      add(origin + section.end, { section: true });
    }
  }

  for (const line of lyrics) {
    add(line.start, { line: true, word: true });
    add(line.end, { line: true, word: true });
    for (const word of line.words ?? []) {
      add(word.start, { word: true });
      add(word.end, { word: true });
    }
  }

  return [...map.values()].sort((left, right) => left.time - right.time);
}

function sampleIntensityAt(curve: PulseCurve, timelineTime: number, origin: number): number {
  const sampleTime = curve.timeBase === "media" ? timelineTime - origin : timelineTime;
  return samplePulse(curve, sampleTime);
}

function desiredShotDuration(
  t: number,
  minShot: number,
  maxShot: number,
  intensity: number,
  curve: PulseCurve,
  origin: number,
  rng: PulseRng,
): number {
  const durationAt = (time: number) => {
    const local = sampleIntensityAt(curve, time, origin);
    const shaped = clamp01(local * (0.65 + 0.55 * intensity));
    return maxShot - (maxShot - minShot) * shaped;
  };
  const rough = durationAt(t);
  const middle = durationAt(t + rough / 2);
  const jitter = 0.9 + rng.next() * 0.2;
  return clamp(middle * jitter, minShot, Math.max(minShot, maxShot));
}

function planCutsForInterval(
  interval: PulseRange,
  candidates: CutCandidate[],
  words: PulseWord[],
  settings: {
    preset: PulsePreset;
    intensity: number;
    minShot: number;
    maxShot: number;
    curve: PulseCurve;
    origin: number;
    beat: number;
    offset: number;
    fineStep: number;
  },
  rng: PulseRng,
): number[] {
  const { preset, intensity, minShot, maxShot, curve, origin, beat, offset, fineStep } = settings;
  const start = round6(interval.start);
  const end = round6(interval.end);
  const cuts: number[] = [start];
  if (end - start <= 0.05) {
    return [start, end];
  }

  const eps = 0.001;
  const acceptable = (cut: number, t: number): boolean => {
    if (cut <= t + 0.05) {
      return false;
    }
    if (cut > end + eps) {
      return false;
    }
    const remaining = end - cut;
    if (remaining > 0.02 && remaining < minShot - 0.02) {
      return false;
    }
    if (cut < end - 0.02 && isMidWord(cut, words)) {
      return false;
    }
    return true;
  };

  let t = start;
  for (let iteration = 0; iteration < 5000 && t < end - 1e-6; iteration += 1) {
    const remaining = end - t;
    if (remaining <= maxShot + eps) {
      cuts.push(end);
      break;
    }

    const targetDuration = desiredShotDuration(
      t,
      minShot,
      maxShot,
      intensity,
      curve,
      origin,
      rng,
    );
    const desired = t + targetDuration;
    const low = t + minShot - 0.001;
    const high = t + maxShot + 0.001;

    let best: CutCandidate | null = null;
    let bestScore = -Infinity;
    for (const candidate of candidates) {
      if (candidate.time < low || candidate.time > high) {
        continue;
      }
      if (!acceptable(candidate.time, t)) {
        continue;
      }
      const distance = Math.abs(candidate.time - desired);
      let score = -(distance / Math.max(0.25, beat)) * 0.6;
      if (candidate.grid === "bar") {
        score += 0.32;
      } else if (candidate.grid === "beat") {
        score += 0.18;
      } else if (candidate.grid === "half") {
        score += 0.06;
      }
      if (candidate.onset) {
        score += preset.onsetBias;
      }
      if (candidate.section) {
        score += 0.45;
      }
      if (candidate.line) {
        score += preset.lineBias * 0.85;
      }
      if (candidate.word) {
        score += 0.08;
      }
      score += rng.next() * 0.12;
      if (
        score > bestScore ||
        (score === bestScore && best !== null && candidate.time < best.time)
      ) {
        best = candidate;
        bestScore = score;
      }
    }

    let cut: number | null = best ? best.time : null;

    if (cut === null) {
      // Fallback 1: finer grid inside the allowed window.
      let fallback: number | null = null;
      let fallbackDistance = Infinity;
      const firstK = Math.ceil((low - offset) / fineStep);
      const lastK = Math.floor((high - offset) / fineStep);
      for (let k = firstK; k <= lastK && k - firstK < 5000; k += 1) {
        const time = round6(offset + k * fineStep);
        if (time < low || time > high || !acceptable(time, t)) {
          continue;
        }
        const distance = Math.abs(time - desired);
        if (distance < fallbackDistance) {
          fallback = time;
          fallbackDistance = distance;
        }
      }
      cut = fallback;
    }

    if (cut === null) {
      // Fallback 2: any candidate boundary that is not mid-word, nearest desired.
      let fallback: number | null = null;
      let fallbackDistance = Infinity;
      for (const candidate of candidates) {
        if (candidate.time < low || candidate.time > high) {
          continue;
        }
        if (candidate.time <= t + 0.05 || candidate.time >= end - 0.01) {
          continue;
        }
        const after = end - candidate.time;
        if (after > 0.02 && after < minShot - 0.02) {
          continue;
        }
        if (isMidWord(candidate.time, words)) {
          continue;
        }
        const distance = Math.abs(candidate.time - desired);
        if (distance < fallbackDistance) {
          fallback = candidate.time;
          fallbackDistance = distance;
        }
      }
      cut = fallback;
    }

    if (cut === null) {
      // Fallback 3: clamp to max length and nudge out of a word if needed.
      let guess = Math.min(end, t + maxShot);
      if (guess < end - 0.02 && isMidWord(guess, words)) {
        const word = words.find(
          (candidate) => guess > candidate.start + 0.015 && guess < candidate.end - 0.015,
        );
        if (word) {
          const options = [word.start, word.end].filter((option) => {
            if (option < low || option > high) {
              return false;
            }
            if (option <= t + 0.05 || option >= end - 0.01) {
              return false;
            }
            const after = end - option;
            if (after > 0.02 && after < minShot - 0.02) {
              return false;
            }
            return !isMidWord(option, words);
          });
          if (options.length > 0) {
            guess = options.reduce((left, right) =>
              Math.abs(right - desired) < Math.abs(left - desired) ? right : left,
            );
          }
          // If the word covers the whole allowed window (e.g. a line without
          // word timings), keep the clamped guess so min/max shot length holds.
        }
      }
      cut = guess;
    }

    if (cut === null || cut <= t + 0.05) {
      cuts.push(end);
      break;
    }
    if (cut >= end - 0.02) {
      cuts.push(end);
      break;
    }
    const rounded = round6(cut);
    cuts.push(rounded);
    t = rounded;
  }

  if (cuts[cuts.length - 1] < end - 1e-6) {
    cuts.push(end);
  }
  // Guarantee strictly increasing times.
  const clean: number[] = [];
  for (const cut of cuts) {
    if (clean.length === 0 || cut > clean[clean.length - 1] + 1e-6) {
      clean.push(cut);
    }
  }
  if (clean.length === 1) {
    clean.push(end);
  }
  return clean;
}

// ---------------------------------------------------------------------------
// Plan generation
// ---------------------------------------------------------------------------

function buildPlan(
  doc: TimelineDoc,
  request: GenerateRequest,
  resolved: ResolvedRequest,
  range: PulseRange,
  intervals: PulseRange[],
  lockedIntervals: PulseRange[],
  lyrics: LyricLine[],
): PulsePlan {
  const { preset, intensity, minShot, maxShot, requestedMode } = resolved;
  const mode: ResolvedGenerationMode =
    requestedMode === "auto" ? (hasSceneMedia(request) ? "scenes" : "beat-slice") : requestedMode;
  const pool = buildPulseCandidates(doc, request, mode, minShot, maxShot);
  const origin = analysisOrigin(doc);
  const curve = buildPulseCurve(doc.analysis ?? null, request.preset, intensity, range);
  const words = allWords(lyrics);
  const bpm = doc.settings.bpm > 0 && Number.isFinite(doc.settings.bpm) ? doc.settings.bpm : 120;
  const beat = 60 / bpm;
  const offset = Number.isFinite(doc.settings.offset) ? doc.settings.offset : 0;
  const candidates = buildCutCandidates(doc, range, preset, lyrics);
  const cutRng = createRng(deriveSeed(request.seed, "cuts"));
  const fineStep = Math.max(0.05, beat / (preset.id === "hype" ? 4 : 2));

  const intervalCuts: number[][] = [];
  const drafts: DraftSlot[] = [];
  for (const interval of intervals) {
    const cuts = planCutsForInterval(
      interval,
      candidates,
      words,
      { preset, intensity, minShot, maxShot, curve, origin, beat, offset, fineStep },
      cutRng,
    );
    intervalCuts.push(cuts);
    for (let index = 0; index < cuts.length - 1; index += 1) {
      const start = cuts[index];
      const end = cuts[index + 1];
      const duration = round6(end - start);
      if (duration < 0.04) {
        continue;
      }
      const local = sampleIntensityAt(curve, start + duration / 2, origin);
      drafts.push({ start, duration: round6(duration), intensity: local });
    }
  }

  const slots: PulseSlot[] = [];
  if (pool.length > 0) {
    const shotRng = createRng(deriveSeed(request.seed, "shots"));
    const recentAssets: string[] = [];
    const recentMeta: ShotMetadata[] = [];
    const usage = new Map<string, number>();
    const assetsById = new Map<string, PulseMedia>();
    for (const asset of request.media ?? []) {
      assetsById.set(asset.id, asset);
    }

    drafts.forEach((draft, index) => {
      const feasible = pool.filter(
        (candidate) => candidate.kind === "image" || candidate.assetDuration >= draft.duration - 1e-4,
      );
      const usable = feasible.length > 0 ? feasible : pool;
      const scored = usable.map((candidate) => ({
        candidate,
        score:
          scoreShotCandidate(candidate, {
            intensity: draft.intensity,
            preset,
            recentAssets: recentAssets.slice(-2),
            recentMeta: recentMeta.slice(-2),
            usageCount: usage.get(candidate.assetId) ?? 0,
          }) +
          shotRng.next() * 0.35,
      }));
      scored.sort((left, right) =>
        right.score !== left.score
          ? right.score - left.score
          : left.candidate.id < right.candidate.id
            ? -1
            : 1,
      );
      const best = scored[0];
      const chosen = best.candidate;
      const asset = assetsById.get(chosen.assetId);
      let sourceStart = 0;
      if (chosen.kind === "video") {
        const maxOffset = Math.max(0, chosen.assetDuration - draft.duration);
        sourceStart = clamp(chosen.sourceStart, 0, maxOffset);
      }
      slots.push({
        index,
        start: round6(draft.start),
        duration: round6(draft.duration),
        intensity: round6(clamp01(draft.intensity)),
        assetId: chosen.assetId,
        name: asset?.name ?? chosen.name,
        kind: chosen.kind,
        sourceStart: round6(sourceStart),
        sourceDuration: chosen.kind === "image" ? 0 : round6(chosen.assetDuration),
        metadata: chosen.metadata,
        score: Math.round(best.score * 1000) / 1000,
        favorite: chosen.favorite,
      });
      recentAssets.push(chosen.assetId);
      if (recentAssets.length > 3) {
        recentAssets.shift();
      }
      recentMeta.push(chosen.metadata);
      if (recentMeta.length > 3) {
        recentMeta.shift();
      }
      usage.set(chosen.assetId, (usage.get(chosen.assetId) ?? 0) + 1);
    });
  }

  const cutsSet = new Set<number>();
  for (const cuts of intervalCuts) {
    for (const cut of cuts) {
      cutsSet.add(round6(cut));
    }
  }

  return {
    seed: normalizeSeed(request.seed),
    preset: request.preset,
    intensity,
    minShot,
    maxShot,
    requestedMode,
    mode,
    range,
    intervals,
    lockedIntervals,
    cuts: [...cutsSet].sort((left, right) => left - right),
    slots,
    pulse: curve,
    lyrics,
    candidateCount: pool.length,
  };
}

export function generatePulsePlan(doc: TimelineDoc, request: GenerateRequest): PulsePlan {
  const resolved = resolveRequest(request);
  const range = resolvePulseRange(doc, request);
  const lyrics = collectLyricLines(doc, request.lyricLines);
  const locked = lockedVideoIntervals(doc, range);
  const intervals = subtractIntervals(range, locked);
  return buildPlan(doc, request, resolved, range, intervals, locked, lyrics);
}

export function generateVariants(
  doc: TimelineDoc,
  request: GenerateRequest,
  count = 4,
): PulseVariant[] {
  const variants: PulseVariant[] = [];
  const base = normalizeSeed(request.seed);
  const total = Math.max(1, Math.min(12, Math.floor(count)));
  for (let index = 0; index < total; index += 1) {
    const seed = nextSeed(base, index);
    const plan = generatePulsePlan(doc, { ...request, seed });
    variants.push({ index, seed, plan });
  }
  return variants;
}

// ---------------------------------------------------------------------------
// Applying a plan to a normal TimelineDoc
// ---------------------------------------------------------------------------

function makeUniqueId(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let suffix = 1;
  let candidate = `${base}-${suffix}`;
  while (used.has(candidate)) {
    suffix += 1;
    candidate = `${base}-${suffix}`;
  }
  used.add(candidate);
  return candidate;
}

function buildGeneratedVideoClips(
  plan: PulsePlan,
  media: PulseMedia[],
  trackId: string,
  seed: number,
  usedIds: Set<string>,
): Clip[] {
  const assets = new Map<string, PulseMedia>();
  for (const asset of media) {
    assets.set(asset.id, asset);
  }
  const clips: Clip[] = [];
  for (const slot of plan.slots) {
    const asset = assets.get(slot.assetId);
    const id = makeUniqueId(
      `pulse-v-${normalizeSeed(seed).toString(36)}-${slot.index.toString(36)}-${Math.round(slot.start * 1000).toString(36)}`,
      usedIds,
    );
    const clip: Clip = {
      id,
      trackId,
      kind: slot.kind,
      name: asset?.name ?? slot.name,
      start: round6(slot.start),
      duration: round6(slot.duration),
      offset: slot.kind === "image" ? 0 : round6(slot.sourceStart),
      mediaId: slot.assetId,
      path: asset?.path,
      thumbnail: asset?.thumbnail ?? null,
      filmstrip: asset?.filmstrip,
    };
    if (slot.kind === "video") {
      const duration =
        asset && typeof asset.duration === "number" && asset.duration > 0
          ? asset.duration
          : slot.sourceDuration;
      if (Number.isFinite(duration) && duration > 0) {
        clip.sourceDuration = round6(duration);
      }
    }
    clips.push(clip);
  }
  return clips;
}

function buildGeneratedTextClips(
  plan: PulsePlan,
  trackId: string,
  seed: number,
  usedIds: Set<string>,
  canonicalLineIds: Set<string>,
  existingTextClips: Clip[],
): Clip[] {
  const clips: Clip[] = [];
  let index = 0;
  for (const line of plan.lyrics) {
    if (line.end <= plan.range.start + 1e-6 || line.start >= plan.range.end - 1e-6) {
      continue;
    }
    const start = Math.max(line.start, plan.range.start);
    const end = Math.min(line.end, plan.range.end);
    if (end - start < 0.05) {
      continue;
    }
    const isCanonical = Boolean(line.id && canonicalLineIds.has(line.id));
    if (
      isCanonical &&
      existingTextClips.some((clip) => clip.lyricLineId === line.id)
    ) {
      // Existing linked clip (with its Stage 6 style fields) already covers the line.
      continue;
    }
    if (
      existingTextClips.some(
        (clip) =>
          clip.start < end - 1e-4 && clip.start + clip.duration > start + 1e-4,
      )
    ) {
      // Preserve existing text clips and avoid overlapping duplicates.
      continue;
    }
    const words = line.words ?? [];
    const text = line.text || words.map((word) => word.text).join(" ").trim() || "Lyrics";
    const id = makeUniqueId(
      `pulse-t-${normalizeSeed(seed).toString(36)}-${index.toString(36)}`,
      usedIds,
    );
    const clipStart = round6(start);
    const clipDuration = round6(end - start);
    const clip: Clip = {
      id,
      trackId,
      kind: "text",
      name: text,
      text,
      start: clipStart,
      duration: clipDuration,
      offset: 0,
    };
    if (isCanonical && line.id) {
      // Link to canonical Stage 5 lyrics so the text clip follows lyric edits.
      clip.lyricLineId = line.id;
    } else if (words.length > 0) {
      // Stage 6 adapter expects `clip.words` relative to `clip.start`.
      const relativeWords = words
        .map((word) => ({
          text: word.text,
          start: round6(Math.max(0, word.start - clipStart)),
          end: round6(Math.min(clipDuration, word.end - clipStart)),
        }))
        .filter((word) => word.end > word.start + 1e-4);
      if (relativeWords.length > 0) {
        clip.words = relativeWords;
      }
    }
    clips.push(clip);
    index += 1;
  }
  return clips;
}

function makeGenerateSettings(
  doc: TimelineDoc,
  plan: PulsePlan,
  request: GenerateRequest | undefined,
  clips: Clip[],
): GenerateSettings {
  const settings: GenerateSettings = {
    seed: plan.seed,
    preset: plan.preset,
    intensity: plan.intensity,
    mode: plan.requestedMode,
    minShot: plan.minShot,
    maxShot: plan.maxShot,
    sectionIndex:
      request && request.sectionIndex !== undefined
        ? request.sectionIndex
        : doc.generate?.sectionIndex ?? null,
    targetStart: plan.range.start,
    targetEnd: plan.range.end,
    locks: clips.filter((clip) => clip.locked).map((clip) => clip.id),
  };
  return settings;
}

export function applyGeneratePlan(
  doc: TimelineDoc,
  plan: PulsePlan,
  media: PulseMedia[],
  request?: GenerateRequest,
): TimelineDoc {
  if (plan.candidateCount === 0) {
    return doc;
  }
  const tracks: Track[] = [...doc.tracks];
  let videoTrack = tracks.find((track) => track.kind === "video");
  if (!videoTrack) {
    videoTrack = {
      id: "video",
      name: "Video",
      kind: "video",
      muted: false,
      solo: false,
      locked: false,
      hidden: false,
    };
    tracks.push(videoTrack);
  }
  const textTrack = tracks.find((track) => track.kind === "text");

  if (videoTrack.locked) {
    return {
      ...doc,
      tracks,
      pulse: plan.pulse,
      generate: makeGenerateSettings(doc, plan, request, doc.clips),
    };
  }

  const rangeStart = plan.range.start;
  const rangeEnd = plan.range.end;
  const baseClips: Clip[] = [];
  const usedIds = new Set<string>();
  for (const clip of doc.clips) {
    usedIds.add(clip.id);
  }

  for (const clip of doc.clips) {
    if (clip.trackId !== videoTrack.id) {
      baseClips.push(clip);
      continue;
    }
    const clipEnd = clip.start + clip.duration;
    const intersects = clip.start < rangeEnd - 1e-6 && clipEnd > rangeStart + 1e-6;
    if (!intersects || clip.locked) {
      baseClips.push(clip);
      continue;
    }
    // Carve an unlocked clip that straddles the target range boundaries so
    // material outside the range is preserved.
    if (clip.start < rangeStart - 1e-6) {
      const leftDuration = round6(rangeStart - clip.start);
      if (leftDuration >= 0.05) {
        baseClips.push({ ...clip, duration: leftDuration });
      }
    }
    if (clipEnd > rangeEnd + 1e-6) {
      const rightDuration = round6(clipEnd - rangeEnd);
      if (rightDuration >= 0.05) {
        baseClips.push({
          ...clip,
          id: makeUniqueId(`${clip.id}-r`, usedIds),
          start: round6(rangeEnd),
          duration: rightDuration,
          offset: round6(clip.offset + (rangeEnd - clip.start)),
        });
      }
    }
  }

  const generatedVideo = buildGeneratedVideoClips(plan, media, videoTrack.id, plan.seed, usedIds);
  const canonicalLineIds = new Set((doc.lyrics?.lines ?? []).map((line) => line.id));
  const existingTextClips = textTrack
    ? doc.clips.filter((clip) => clip.trackId === textTrack.id)
    : [];

  let generatedText: Clip[] = [];
  if (textTrack && !textTrack.locked && plan.lyrics.length > 0) {
    generatedText = buildGeneratedTextClips(
      plan,
      textTrack.id,
      plan.seed,
      usedIds,
      canonicalLineIds,
      existingTextClips,
    );
  } else if (!textTrack && plan.lyrics.length > 0) {
    const newTextTrack: Track = {
      id: "text",
      name: "Text",
      kind: "text",
      muted: false,
      solo: false,
      locked: false,
      hidden: false,
    };
    tracks.push(newTextTrack);
    generatedText = buildGeneratedTextClips(
      plan,
      newTextTrack.id,
      plan.seed,
      usedIds,
      canonicalLineIds,
      [],
    );
  }

  const nextClips = [...baseClips, ...generatedVideo, ...generatedText];
  return {
    ...doc,
    tracks,
    clips: nextClips,
    pulse: plan.pulse,
    generate: makeGenerateSettings(doc, plan, request, nextClips),
  };
}

export function applyPulseGeneration(doc: TimelineDoc, request: GenerateRequest): TimelineDoc {
  const plan = generatePulsePlan(doc, request);
  return applyGeneratePlan(doc, plan, request.media, request);
}

export function fillVideoGaps(doc: TimelineDoc, request: GenerateRequest): TimelineDoc {
  const videoTrack = doc.tracks.find((track) => track.kind === "video");
  if (!videoTrack || videoTrack.locked) {
    return doc;
  }
  const resolved = resolveRequest(request);
  const range = resolvePulseRange(doc, request);
  const existing = doc.clips
    .filter((clip) => clip.trackId === videoTrack.id)
    .map((clip) => ({
      start: Math.max(range.start, clip.start),
      end: Math.min(range.end, clip.start + clip.duration),
    }))
    .filter((interval) => interval.end - interval.start > 0.005);
  const gaps = subtractIntervals(range, mergeIntervals(existing));
  if (gaps.length === 0) {
    return doc;
  }
  const lyrics = collectLyricLines(doc, request.lyricLines);
  const plan = buildPlan(doc, request, resolved, range, gaps, [], lyrics);
  if (plan.candidateCount === 0) {
    return doc;
  }
  const usedIds = new Set(doc.clips.map((clip) => clip.id));
  const newClips = buildGeneratedVideoClips(plan, request.media, videoTrack.id, plan.seed, usedIds);
  if (newClips.length === 0) {
    return doc;
  }
  const nextClips = [...doc.clips, ...newClips];
  return {
    ...doc,
    clips: nextClips,
    pulse: plan.pulse,
    generate: makeGenerateSettings(doc, plan, request, nextClips),
  };
}

export function regeneratePulseSelection(
  doc: TimelineDoc,
  selection: string[],
  request: GenerateRequest,
): TimelineDoc {
  const videoTrack = doc.tracks.find((track) => track.kind === "video");
  if (!videoTrack || videoTrack.locked) {
    return doc;
  }
  const ids = new Set(selection);
  const targets = doc.clips
    .filter(
      (clip) => ids.has(clip.id) && clip.trackId === videoTrack.id && !clip.locked,
    )
    .sort(
      (left, right) =>
        left.start - right.start || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
    );
  if (targets.length === 0) {
    return doc;
  }
  const resolved = resolveRequest(request);
  const { preset, intensity, minShot, maxShot, requestedMode } = resolved;
  const range = resolvePulseRange(doc, request);
  const curve = buildPulseCurve(doc.analysis ?? null, request.preset, intensity, range);
  const origin = analysisOrigin(doc);
  const mode: ResolvedGenerationMode =
    requestedMode === "auto" ? (hasSceneMedia(request) ? "scenes" : "beat-slice") : requestedMode;
  const pool = buildPulseCandidates(doc, request, mode, minShot, maxShot);
  if (pool.length === 0) {
    return doc;
  }
  const assets = new Map(request.media.map((asset) => [asset.id, asset]));
  const updates = new Map<string, Clip>();

  for (const clip of targets) {
    const rng = createRng(deriveSeed(request.seed, `regenerate:${clip.id}:${clip.start.toFixed(3)}`));
    const localIntensity = clamp01(
      sampleIntensityAt(curve, clip.start + clip.duration / 2, origin),
    );
    const feasible = pool.filter(
      (candidate) => candidate.kind === "image" || candidate.assetDuration >= clip.duration - 1e-4,
    );
    const usable = feasible.length > 0 ? feasible : pool;
    const scored = usable.map((candidate) => {
      let score =
        scoreShotCandidate(candidate, {
          intensity: localIntensity,
          preset,
          recentAssets: [],
          recentMeta: [],
          usageCount: 0,
        }) +
        rng.next() * 0.35;
      if (candidate.assetId === clip.mediaId) {
        const sameSlice = Math.abs(candidate.sourceStart - clip.offset) < 0.02;
        score -= sameSlice ? 8 : 2.5;
      }
      return { candidate, score };
    });
    scored.sort((left, right) =>
      right.score !== left.score
        ? right.score - left.score
        : left.candidate.id < right.candidate.id
          ? -1
          : 1,
    );
    const chosen = scored[0].candidate;
    const asset = assets.get(chosen.assetId);
    let offset = 0;
    if (chosen.kind === "video") {
      const maxOffset = Math.max(0, chosen.assetDuration - clip.duration);
      offset = clamp(chosen.sourceStart, 0, maxOffset);
    }
    updates.set(clip.id, {
      ...clip,
      kind: chosen.kind,
      name: asset?.name ?? chosen.name,
      mediaId: chosen.assetId,
      path: asset?.path,
      thumbnail: asset?.thumbnail ?? null,
      filmstrip: asset?.filmstrip,
      offset: round6(offset),
      sourceDuration:
        chosen.kind === "video" ? round6(chosen.assetDuration) : undefined,
    });
  }

  const nextClips = doc.clips.map((clip) => updates.get(clip.id) ?? clip);
  const planLike: PulsePlan = {
    seed: normalizeSeed(request.seed),
    preset: request.preset,
    intensity,
    minShot,
    maxShot,
    requestedMode,
    mode,
    range,
    intervals: [{ start: Math.min(...targets.map((clip) => clip.start)), end: Math.max(...targets.map((clip) => clip.start + clip.duration)) }],
    lockedIntervals: [],
    cuts: [],
    slots: [],
    pulse: curve,
    lyrics: collectLyricLines(doc, request.lyricLines),
    candidateCount: pool.length,
  };
  return {
    ...doc,
    clips: nextClips,
    pulse: curve,
    generate: makeGenerateSettings(doc, planLike, request, nextClips),
  };
}

export function togglePulseClipLock(doc: TimelineDoc, clipId: string): TimelineDoc {
  const target = doc.clips.find((clip) => clip.id === clipId);
  if (!target) {
    return doc;
  }
  const nextClips = doc.clips.map((clip) =>
    clip.id === clipId ? { ...clip, locked: !clip.locked } : clip,
  );
  const next: TimelineDoc = { ...doc, clips: nextClips };
  if (doc.generate) {
    next.generate = {
      ...doc.generate,
      locks: nextClips.filter((clip) => clip.locked).map((clip) => clip.id),
    };
  }
  return next;
}

/** Apply a PulseApplyDetail action to the current doc (one undo step). */
export function applyPulseAction(
  doc: TimelineDoc,
  detail:
    | { action: "generate"; request: GenerateRequest }
    | { action: "fill-gaps"; request: GenerateRequest }
    | { action: "regenerate-selection"; request: GenerateRequest; selection: string[] }
    | { action: "toggle-lock"; clipId: string },
): TimelineDoc {
  switch (detail.action) {
    case "generate":
      return applyPulseGeneration(doc, detail.request);
    case "fill-gaps":
      return fillVideoGaps(doc, detail.request);
    case "regenerate-selection":
      return regeneratePulseSelection(doc, detail.selection, detail.request);
    case "toggle-lock":
      return togglePulseClipLock(doc, detail.clipId);
    default:
      return doc;
  }
}

/** Convenience: build a request from persisted settings and library inputs. */
export function requestFromSettings(
  settings: Partial<GenerateSettings>,
  media: PulseMedia[],
  lyricLines?: LyricLine[],
  seedOverride?: number,
): GenerateRequest {
  const presetId: PulsePresetId =
    settings.preset === "calm" || settings.preset === "hype" || settings.preset === "balanced"
      ? settings.preset
      : "balanced";
  const preset = getPulsePreset(presetId);
  const mode: GenerationMode =
    settings.mode === "scenes" || settings.mode === "beat-slice" || settings.mode === "auto"
      ? settings.mode
      : "auto";
  return {
    seed: normalizeSeed(seedOverride ?? settings.seed ?? 4821),
    preset: presetId,
    intensity:
      typeof settings.intensity === "number" && Number.isFinite(settings.intensity)
        ? settings.intensity
        : preset.intensity,
    mode,
    minShot: settings.minShot ?? preset.minShot,
    maxShot: settings.maxShot ?? preset.maxShot,
    sectionIndex: settings.sectionIndex ?? null,
    media,
    lyricLines,
  };
}
