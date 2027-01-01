import { parseTimecode } from "../../lib/time";
import type { LyricsDoc } from "../lyrics/model";
import type { Clip, TimelineDoc } from "../timeline/types";
import type { TextAnimation, TextLineTiming, TextWordTiming } from "./types";
import { normalizeWord, wordTokens } from "./types";

/** Demo line shown when the project has no text clips yet. */
export const DEMO_TEXT = "Я так хочу";
export const DEMO_START = 0.45;
export const DEMO_END = 3.9;
export const DEMO_WORD_START = 0.65;
export const DEMO_WORD_END = 3.55;
/** Loop length of the idle demo animation while the transport is playing. */
export const DEMO_LOOP = 4.65;
/** Posed moment used for the idle still (entrance done, word mid-reveal). */
export const DEMO_STILL_TIME = 1.86;

export type CanonicalLyricLine = {
  id?: string;
  text: string;
  start: number;
  end: number;
  words?: { text: string; start: number; end: number }[];
  styleId?: string;
};

function finite(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Deterministic fallback timings: splits [start, end] between words
 * proportionally to their character length.
 */
export function synthWordTimings(
  text: string,
  start: number,
  end: number,
): TextWordTiming[] {
  const tokens = wordTokens(text);
  if (tokens.length === 0) {
    return [];
  }
  const safeStart = finite(start, 0);
  const safeEnd = Math.max(safeStart + 0.01, finite(end, safeStart + 1));
  const weights = tokens.map((token) => Math.max(1, Array.from(token).length));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const span = safeEnd - safeStart;
  let cursor = safeStart;
  return tokens.map((token, index) => {
    const duration =
      index === tokens.length - 1 ? safeEnd - cursor : (span * weights[index]) / total;
    const word: TextWordTiming = {
      text: token,
      start: cursor,
      end: cursor + Math.max(0.005, duration),
    };
    cursor += duration;
    return word;
  });
}

function clampProvided(
  word: TextWordTiming,
  tokenText: string,
  lineStart: number,
  lineEnd: number,
): TextWordTiming {
  const start = Math.min(lineEnd, Math.max(lineStart, finite(word.start, lineStart)));
  let end = Math.min(lineEnd, Math.max(lineStart, finite(word.end, start + 0.05)));
  if (end <= start) {
    end = Math.min(lineEnd, start + 0.01);
  }
  return { text: tokenText, start, end };
}

/**
 * Aligns word timings to the plain word tokens of `text`. Handles:
 *  - exact count mismatch → sequential text matching;
 *  - missing words → gap fill between matched anchors, proportional to length;
 *  - unusable input → deterministic synthetic timings across the line.
 * Returned timings are absolute, clamped to [start, end], in token order.
 */
export function alignWordTimings(
  text: string,
  provided: TextWordTiming[] | undefined,
  start: number,
  end: number,
): TextWordTiming[] {
  const tokens = wordTokens(text);
  if (tokens.length === 0) {
    return [];
  }
  const lineStart = finite(start, 0);
  const lineEnd = Math.max(lineStart + 0.01, finite(end, lineStart + 1));

  if (!provided || provided.length === 0) {
    return synthWordTimings(text, lineStart, lineEnd).map((word, index) => ({
      ...word,
      text: tokens[index],
    }));
  }

  const sorted = [...provided]
    .filter((word) => typeof word?.text === "string")
    .sort((a, b) => finite(a.start, 0) - finite(b.start, 0));

  if (sorted.length === tokens.length) {
    return sorted.map((word, index) => clampProvided(word, tokens[index], lineStart, lineEnd));
  }

  const matched: (TextWordTiming | null)[] = new Array(tokens.length).fill(null);
  let cursor = 0;
  for (let index = 0; index < tokens.length; index += 1) {
    const target = normalizeWord(tokens[index]);
    if (!target) {
      continue;
    }
    for (let candidate = cursor; candidate < sorted.length; candidate += 1) {
      if (normalizeWord(sorted[candidate].text) === target) {
        matched[index] = clampProvided(sorted[candidate], tokens[index], lineStart, lineEnd);
        cursor = candidate + 1;
        break;
      }
    }
  }

  const matchedCount = matched.filter(Boolean).length;
  if (matchedCount === 0 || matchedCount < Math.ceil(tokens.length / 2)) {
    return synthWordTimings(text, lineStart, lineEnd).map((word, index) => ({
      ...word,
      text: tokens[index],
    }));
  }

  const weights = tokens.map((token) => Math.max(1, Array.from(token).length));
  const result: TextWordTiming[] = matched.map((word) => word as TextWordTiming);
  let index = 0;
  while (index < tokens.length) {
    if (result[index]) {
      index += 1;
      continue;
    }
    let next = index;
    while (next < tokens.length && !result[next]) {
      next += 1;
    }
    const gapStart = index > 0 && result[index - 1] ? result[index - 1].end : lineStart;
    const gapEnd = next < tokens.length && result[next] ? result[next].start : lineEnd;
    const span = Math.max(0.01 * (next - index), gapEnd - gapStart);
    const totalWeight = weights.slice(index, next).reduce((sum, weight) => sum + weight, 0);
    let cursorTime = gapStart;
    for (let slot = index; slot < next; slot += 1) {
      const duration = (span * weights[slot]) / totalWeight;
      result[slot] = {
        text: tokens[slot],
        start: cursorTime,
        end: cursorTime + Math.max(0.005, duration),
      };
      cursorTime += duration;
    }
    index = next;
  }
  return result;
}

/**
 * Converts one timeline text clip into a renderer line. `clip.words` /
 * `clip.wordTimings` are interpreted as seconds relative to `clip.start`, so
 * moving the clip on the timeline shifts its word timings automatically.
 */
export function clipToLine(clip: Clip): TextLineTiming {
  const text = (clip.text ?? clip.name ?? "").trim() || clip.name || "";
  const start = finite(clip.start, 0);
  const end = start + Math.max(0.05, finite(clip.duration, 1));
  const rawWords = clip.words ?? clip.wordTimings;
  const provided = rawWords?.map((word) => ({
    text: word.text,
    start: start + finite(word.start, 0),
    end: start + finite(word.end, 0),
  }));
  return {
    id: clip.id,
    text,
    start,
    end,
    words: alignWordTimings(text, provided, start, end),
    styleId: clip.textStyle,
    sourceClipId: clip.id,
  };
}

/** Text clips of visible text tracks, sorted by start time. */
export function timelineTextLines(doc: TimelineDoc | null | undefined): TextLineTiming[] {
  if (!doc?.clips?.length) {
    return [];
  }
  const hiddenTracks = new Set(
    (doc.tracks ?? []).filter((track) => track.kind === "text" && track.hidden).map((track) => track.id),
  );
  return doc.clips
    .filter(
      (clip) =>
        clip.kind === "text" &&
        typeof clip.text === "string" &&
        clip.text.trim().length > 0 &&
        !hiddenTracks.has(clip.trackId),
    )
    .map(clipToLine)
    .sort((a, b) => a.start - b.start);
}

/**
 * Expands word timings whose text covers several tokens (e.g. "в ночь") into
 * one timing per token, distributed proportionally across the same window.
 */
function expandProvidedWords(words: TextWordTiming[]): TextWordTiming[] {
  const expanded: TextWordTiming[] = [];
  for (const word of words) {
    const parts = wordTokens(word.text);
    if (parts.length <= 1) {
      expanded.push(word);
      continue;
    }
    const distributed = synthWordTimings(word.text, word.start, word.end);
    distributed.forEach((part, index) => {
      expanded.push({
        text: parts[index] ?? part.text,
        start: part.start,
        end: part.end,
      });
    });
  }
  return expanded;
}

/**
 * Stage 5 integration point: canonical lyric lines with absolute seconds
 * (`{ text, start, end, words?: [{ text, start, end }] }`) convert directly
 * into renderer lines.
 */
export function lyricLinesFromCanonical(lines: CanonicalLyricLine[]): TextLineTiming[] {
  return lines.map((line, index) => {
    const start = finite(line.start, 0);
    const end = Math.max(start + 0.05, finite(line.end, start + 1));
    const text = line.text ?? "";
    const provided = line.words ? expandProvidedWords(line.words) : undefined;
    return {
      id: line.id ?? `lyric-${index + 1}`,
      text,
      start,
      end,
      words: alignWordTimings(text, provided, start, end),
      styleId: line.styleId,
    };
  });
}

/**
 * Canonical Stage 5 `LyricsDoc` (stored in `TimelineDoc.lyrics`, absolute
 * seconds) → renderer lines. Preserves line ids, text and word timings.
 */
export function lyricDocLines(doc: LyricsDoc | null | undefined): TextLineTiming[] {
  if (!doc?.lines?.length) {
    return [];
  }
  return lyricLinesFromCanonical(
    doc.lines.map((line) => ({
      id: line.id,
      text: line.text,
      start: line.start,
      end: line.end,
      words: (line.words ?? []).map((word) => ({
        text: word.text,
        start: word.start,
        end: word.end,
      })),
    })),
  ).sort((a, b) => a.start - b.start);
}

/**
 * Preview line source precedence: canonical Stage 5 lyrics when present,
 * otherwise timeline text clips. Empty result means "show the demo line".
 */
export function previewTimelineLines(doc: TimelineDoc | null | undefined): TextLineTiming[] {
  const lyrics = lyricDocLines(doc?.lyrics);
  if (lyrics.length > 0) {
    // A lyric line linked to a text clip inherits that clip's optional preset
    // override (`clip.textStyle`); otherwise the active studio style applies.
    const styleByLine = new Map<string, string>();
    for (const clip of doc?.clips ?? []) {
      if (clip.lyricLineId && clip.textStyle) {
        styleByLine.set(clip.lyricLineId, clip.textStyle);
      }
    }
    if (styleByLine.size === 0) {
      return lyrics;
    }
    return lyrics.map((line) => {
      const styleId = styleByLine.get(line.id);
      return styleId ? { ...line, styleId } : line;
    });
  }
  return timelineTextLines(doc);
}

/** Demo line with timings used when the timeline has no text clips. */
export function demoLine(text: string = DEMO_TEXT, id = "demo-line"): TextLineTiming {
  const start = DEMO_START;
  const end = DEMO_END;
  const provided = synthWordTimings(text, DEMO_WORD_START, DEMO_WORD_END);
  return {
    id,
    text,
    start,
    end,
    words: alignWordTimings(text, provided, start, end),
  };
}

export type StoredTimingWord = {
  text: string;
  start: string | number;
  end: string | number;
};

export type StoredTimingLine = {
  id?: string;
  text: string;
  start?: string | number;
  end?: string | number;
  words?: StoredTimingWord[];
};

function parseTimeValue(value: string | number | undefined): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string" || value.trim() === "") {
    return null;
  }
  if (!value.includes(":")) {
    const numeric = Number(value.replace(",", "."));
    return Number.isFinite(numeric) ? numeric : null;
  }
  const parsed = parseTimecode(value);
  return parsed !== null && Number.isFinite(parsed) ? parsed : null;
}

/**
 * Adapter for the Stage 5 timing editor shape (`timings.lines`): timecodes as
 * strings or seconds, word entries optionally covering several words
 * ("в ночь"). Lines without usable times are dropped.
 */
export function lyricLinesFromStoredTimings(lines: StoredTimingLine[]): TextLineTiming[] {
  const result: TextLineTiming[] = [];
  lines.forEach((line, index) => {
    const text = line.text ?? "";
    const parsedWords: TextWordTiming[] = [];
    for (const word of line.words ?? []) {
      const start = parseTimeValue(word.start);
      const end = parseTimeValue(word.end);
      if (start === null || end === null || end <= start || !word.text.trim()) {
        continue;
      }
      parsedWords.push({ text: word.text, start, end });
    }
    const expanded = expandProvidedWords(parsedWords);
    let start = parseTimeValue(line.start);
    let end = parseTimeValue(line.end);
    if (start === null && expanded.length > 0) {
      start = Math.min(...expanded.map((word) => word.start));
    }
    if (end === null && expanded.length > 0) {
      end = Math.max(...expanded.map((word) => word.end));
    }
    if (start === null || end === null || end <= start) {
      return;
    }
    result.push({
      id: line.id ?? `timing-${index + 1}`,
      text,
      start,
      end,
      words: alignWordTimings(text, expanded, start, end),
    });
  });
  return result.sort((a, b) => a.start - b.start);
}

/**
 * Posed timestamp for the idle demo (transport paused): after the last word's
 * entrance for line/pop/bounce/glitch, mid-reveal for typewriter, mid-fill for
 * karaoke. This keeps every preset's resting frame representative.
 */
export function demoStillTime(animation: TextAnimation, animationDuration: number): number {
  const line = demoLine();
  const words = line.words ?? [];
  const last = words[words.length - 1];
  if (!last) {
    return DEMO_STILL_TIME;
  }
  if (animation === "typewriter") {
    const span = Math.min(
      Math.max(0.02, last.end - last.start),
      Math.max(0.05, animationDuration),
    );
    return last.start + span * 0.62;
  }
  if (animation === "karaoke") {
    return Math.min(line.end - 0.15, last.start + (last.end - last.start) * 0.38);
  }
  const settle = Math.min(0.75, Math.max(0.2, animationDuration));
  return Math.min(line.end - 0.15, last.start + settle + 0.25);
}
