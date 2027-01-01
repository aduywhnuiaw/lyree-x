/**
 * Canonical lyric timing model for Lyree X.
 *
 * All times are seconds stored at millisecond precision (three decimals).
 * A line's bounds are always derived from its words when it has words, so
 * linked timeline text clips can follow the line without drifting.
 */

export const LYRICS_VERSION = 1 as const;

export type LyricWord = {
  id: string;
  text: string;
  start: number;
  end: number;
};

export type LyricLine = {
  id: string;
  text: string;
  start: number;
  end: number;
  words: LyricWord[];
};

export type LyricsDoc = {
  version: 1;
  language?: string;
  lines: LyricLine[];
};

export type LyricIssueKind =
  | "word-overlap"
  | "line-overlap"
  | "zero-duration"
  | "negative-time"
  | "empty-text";

export type LyricIssue = {
  id: string;
  kind: LyricIssueKind;
  lineId: string;
  otherLineId?: string;
  wordId?: string;
  otherWordId?: string;
  start: number;
  end: number;
  message: string;
};

export type LineRange = { start: number; end: number };

let idCounter = 0;

export function lyricId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

/** Round seconds to millisecond precision without negative zero. */
export function roundMs(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const rounded = Math.round(value * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

export function emptyLyrics(): LyricsDoc {
  return { version: LYRICS_VERSION, lines: [] };
}

function toNumber(value: unknown): number {
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number(value.trim().replace(",", "."));
    return parsed;
  }
  return Number.NaN;
}

function sanitizeTime(value: unknown): number {
  const number = toNumber(value);
  if (!Number.isFinite(number) || number < 0) {
    return 0;
  }
  return roundMs(number);
}

export function lineWordText(words: LyricWord[]): string {
  return words
    .map((word) => word.text)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Refresh a line's bounds (and optionally its text) from its words. */
export function reconcileLine(line: LyricLine, syncText = true): LyricLine {
  if (line.words.length === 0) {
    const start = roundMs(Math.max(0, line.start));
    const end = roundMs(Math.max(start, line.end));
    if (start === line.start && end === line.end) {
      return line;
    }
    return { ...line, start, end };
  }
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  for (const word of line.words) {
    if (word.start < start) {
      start = word.start;
    }
    if (word.end > end) {
      end = word.end;
    }
  }
  const nextText = syncText || !line.text.trim() ? lineWordText(line.words) : line.text;
  if (line.start === start && line.end === end && line.text === nextText) {
    return line;
  }
  return { ...line, start, end, text: nextText };
}

function normalizeWord(
  raw: unknown,
  seenIds: Set<string>,
): LyricWord | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const value = raw as Record<string, unknown>;
  const textRaw =
    typeof value.text === "string"
      ? value.text
      : typeof value.word === "string"
        ? value.word
        : "";
  const hasTimes =
    value.start !== undefined ||
    value.end !== undefined ||
    value.begin !== undefined ||
    value.finish !== undefined;
  if (!textRaw && !hasTimes) {
    return null;
  }
  const startRaw = toNumber(value.start ?? value.begin);
  const endRaw = toNumber(value.end ?? value.finish);
  const start = Number.isFinite(startRaw) ? sanitizeTime(startRaw) : 0;
  let end = Number.isFinite(endRaw) ? sanitizeTime(endRaw) : start;
  if (end < start) {
    end = start;
  }
  let id =
    typeof value.id === "string" && value.id.trim() ? value.id : lyricId("word");
  if (seenIds.has(id)) {
    id = lyricId("word");
  }
  seenIds.add(id);
  return { id, text: textRaw, start, end };
}

function normalizeLine(
  raw: unknown,
  seenLineIds: Set<string>,
  seenWordIds: Set<string>,
): LyricLine | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const value = raw as Record<string, unknown>;
  const wordsRaw = Array.isArray(value.words) ? value.words : [];
  const words = wordsRaw
    .map((word) => normalizeWord(word, seenWordIds))
    .filter((word): word is LyricWord => word !== null);
  const explicitText = typeof value.text === "string" ? value.text : "";
  if (words.length === 0) {
    // Tolerate line-level input: synthesize one word spanning the line.
    const startRaw = toNumber(value.start ?? value.begin);
    const endRaw = toNumber(value.end ?? value.finish);
    if (!explicitText && !Number.isFinite(startRaw) && !Number.isFinite(endRaw)) {
      return null;
    }
    const start = Number.isFinite(startRaw) ? sanitizeTime(startRaw) : 0;
    const end = Number.isFinite(endRaw) ? Math.max(start, sanitizeTime(endRaw)) : start;
    const word: LyricWord = {
      id: lyricId("word"),
      text: explicitText,
      start,
      end,
    };
    seenWordIds.add(word.id);
    words.push(word);
  }
  let id =
    typeof value.id === "string" && value.id.trim() ? value.id : lyricId("line");
  if (seenLineIds.has(id)) {
    id = lyricId("line");
  }
  seenLineIds.add(id);
  const line = reconcileLine(
    {
      id,
      text: explicitText || lineWordText(words),
      start: sanitizeTime(value.start),
      end: sanitizeTime(value.end),
      words,
    },
    false,
  );
  return line;
}

/**
 * Tolerant loader for persisted lyrics. Fills missing ids, timestamps, word
 * arrays and line text so old or partially corrupted state still opens.
 */
export function normalizeLyrics(raw: unknown): LyricsDoc {
  if (!raw || typeof raw !== "object") {
    return emptyLyrics();
  }
  const value = raw as Record<string, unknown>;
  const rawLines = Array.isArray(value.lines)
    ? value.lines
    : Array.isArray(raw)
      ? (raw as unknown[])
      : [];
  const seenLineIds = new Set<string>();
  const seenWordIds = new Set<string>();
  const lines = rawLines
    .map((line) => normalizeLine(line, seenLineIds, seenWordIds))
    .filter((line): line is LyricLine => line !== null);
  const language =
    typeof value.language === "string" && value.language.trim()
      ? value.language.trim()
      : undefined;
  return {
    version: LYRICS_VERSION,
    ...(language ? { language } : {}),
    lines,
  };
}

export function wordDuration(word: LyricWord): number {
  return Math.max(0, roundMs(word.end - word.start));
}

export function lineDuration(line: LyricLine): number {
  return Math.max(0, roundMs(line.end - line.start));
}

export function totalWordCount(doc: LyricsDoc): number {
  return doc.lines.reduce((count, line) => count + line.words.length, 0);
}

export function findLine(doc: LyricsDoc, lineId: string | null | undefined): LyricLine | undefined {
  if (!lineId) {
    return undefined;
  }
  return doc.lines.find((line) => line.id === lineId);
}

export function findWord(
  line: LyricLine,
  wordId: string | null | undefined,
): LyricWord | undefined {
  if (!wordId) {
    return undefined;
  }
  return line.words.find((word) => word.id === wordId);
}

export function updateLyricsLine(
  doc: LyricsDoc,
  lineId: string,
  updater: (line: LyricLine) => LyricLine,
): LyricsDoc {
  let changed = false;
  const lines = doc.lines.map((line) => {
    if (line.id !== lineId) {
      return line;
    }
    const next = updater(line);
    if (next !== line) {
      changed = true;
    }
    return next;
  });
  return changed ? { ...doc, lines } : doc;
}

export function updateLyricWord(
  doc: LyricsDoc,
  lineId: string,
  wordId: string,
  patch: { text?: string; start?: number; end?: number },
  options: { textMode?: "sync" | "keep" } = {},
): LyricsDoc {
  return updateLyricsLine(doc, lineId, (line) => {
    let changed = false;
    const words = line.words.map((word) => {
      if (word.id !== wordId) {
        return word;
      }
      let start = patch.start !== undefined ? sanitizeTime(patch.start) : word.start;
      let end = patch.end !== undefined ? sanitizeTime(patch.end) : word.end;
      if (patch.start !== undefined && patch.end === undefined && end < start) {
        end = start;
      }
      if (patch.end !== undefined && patch.start === undefined && end < start) {
        end = start;
      }
      if (end < start) {
        end = start;
      }
      const text = patch.text !== undefined ? patch.text : word.text;
      if (text === word.text && start === word.start && end === word.end) {
        return word;
      }
      changed = true;
      return { ...word, text, start, end };
    });
    if (!changed) {
      return line;
    }
    return reconcileLine({ ...line, words }, options.textMode !== "keep");
  });
}

export function addLyricWord(
  doc: LyricsDoc,
  lineId: string,
  input: { id?: string; text?: string; start: number; end: number },
  index?: number,
): { doc: LyricsDoc; wordId: string } {
  const wordId = input.id && input.id.trim() ? input.id : lyricId("word");
  const start = sanitizeTime(input.start);
  const end = Math.max(start, sanitizeTime(input.end));
  const word: LyricWord = {
    id: wordId,
    text: input.text ?? "",
    start,
    end,
  };
  const next = updateLyricsLine(doc, lineId, (line) => {
    const words = [...line.words];
    const at = index === undefined ? words.length : Math.max(0, Math.min(words.length, index));
    words.splice(at, 0, word);
    return reconcileLine({ ...line, words });
  });
  return { doc: next, wordId };
}

export function removeLyricWord(
  doc: LyricsDoc,
  lineId: string,
  wordId: string,
): LyricsDoc {
  return updateLyricsLine(doc, lineId, (line) => {
    if (!line.words.some((word) => word.id === wordId)) {
      return line;
    }
    const words = line.words.filter((word) => word.id !== wordId);
    return reconcileLine({ ...line, words });
  });
}

export function createLyricLine(input: {
  id?: string;
  text?: string;
  start: number;
  end: number;
  words?: LyricWord[];
}): LyricLine {
  const start = sanitizeTime(input.start);
  const end = Math.max(start, sanitizeTime(input.end));
  const words =
    input.words && input.words.length > 0
      ? input.words.map((word) => ({
          ...word,
          start: sanitizeTime(word.start),
          end: Math.max(sanitizeTime(word.start), sanitizeTime(word.end)),
        }))
      : [
          {
            id: lyricId("word"),
            text: input.text ?? "",
            start,
            end,
          },
        ];
  const line: LyricLine = {
    id: input.id && input.id.trim() ? input.id : lyricId("line"),
    text: input.text ?? lineWordText(words),
    start,
    end,
    words,
  };
  return reconcileLine(line, input.text === undefined);
}

export function addLyricLine(
  doc: LyricsDoc,
  input?: { id?: string; text?: string; start?: number; end?: number; atIndex?: number },
): { doc: LyricsDoc; lineId: string; wordId?: string } {
  const lastEnd = doc.lines.reduce((max, line) => Math.max(max, line.end), 0);
  const start = input?.start !== undefined ? sanitizeTime(input.start) : roundMs(lastEnd > 0 ? lastEnd + 0.25 : 0);
  const end =
    input?.end !== undefined ? Math.max(start, sanitizeTime(input.end)) : roundMs(start + 1);
  const line = createLyricLine({ id: input?.id, text: input?.text, start, end });
  const lines = [...doc.lines];
  const index =
    input?.atIndex === undefined
      ? lines.length
      : Math.max(0, Math.min(lines.length, input.atIndex));
  lines.splice(index, 0, line);
  return { doc: { ...doc, lines }, lineId: line.id, wordId: line.words[0]?.id };
}

export function removeLyricLine(doc: LyricsDoc, lineId: string): LyricsDoc {
  if (!doc.lines.some((line) => line.id === lineId)) {
    return doc;
  }
  return { ...doc, lines: doc.lines.filter((line) => line.id !== lineId) };
}

export function shiftWord(word: LyricWord, delta: number): LyricWord {
  const start = Math.max(0, roundMs(word.start + delta));
  const end = Math.max(start, roundMs(word.end + delta));
  if (start === word.start && end === word.end) {
    return word;
  }
  return { ...word, start, end };
}

/** Shift a whole line, clamping at zero while keeping relative spacing. */
export function shiftLyricLine(line: LyricLine, deltaSeconds: number): LyricLine {
  if (line.words.length === 0) {
    const start = Math.max(0, roundMs(line.start + deltaSeconds));
    const end = Math.max(start, roundMs(line.end + deltaSeconds));
    if (start === line.start && end === line.end) {
      return line;
    }
    return { ...line, start, end };
  }
  let minStart = Number.POSITIVE_INFINITY;
  for (const word of line.words) {
    if (word.start < minStart) {
      minStart = word.start;
    }
  }
  const effective = Math.max(deltaSeconds, -minStart);
  if (Math.abs(effective) < 1e-9) {
    return line;
  }
  let changed = false;
  const words = line.words.map((word) => {
    const next = shiftWord(word, effective);
    if (next !== word) {
      changed = true;
    }
    return next;
  });
  return changed ? reconcileLine({ ...line, words }, false) : line;
}

/**
 * Map a line linearly from its current [start, end] onto [newStart, newEnd].
 * Word timings are remapped proportionally; used when stretching a line or a
 * linked text clip.
 */
export function rescaleLyricLine(
  line: LyricLine,
  newStartSeconds: number,
  newEndSeconds: number,
): LyricLine {
  const newStart = sanitizeTime(newStartSeconds);
  const newEnd = Math.max(newStart, sanitizeTime(newEndSeconds));
  if (line.words.length === 0) {
    if (newStart === line.start && newEnd === line.end) {
      return line;
    }
    return { ...line, start: newStart, end: newEnd };
  }
  const oldStart = line.start;
  const oldEnd = line.end;
  const oldSpan = oldEnd - oldStart;
  const newSpan = newEnd - newStart;
  let changed = false;
  const words = line.words.map((word) => {
    let start: number;
    let end: number;
    if (oldSpan <= 1e-9) {
      const offset = Math.max(0, word.start - oldStart);
      start = roundMs(newStart + offset);
      end = roundMs(newStart + offset + Math.max(0, word.end - word.start));
    } else {
      const ratioStart = (word.start - oldStart) / oldSpan;
      const ratioEnd = (word.end - oldStart) / oldSpan;
      start = roundMs(newStart + ratioStart * newSpan);
      end = roundMs(newStart + ratioEnd * newSpan);
    }
    start = Math.max(0, start);
    end = Math.max(start, Math.min(newEnd, end));
    if (end < start) {
      end = start;
    }
    if (start === word.start && end === word.end) {
      return word;
    }
    changed = true;
    return { ...word, start, end };
  });
  if (!changed && line.start === newStart && line.end === newEnd) {
    return line;
  }
  const rescaled = reconcileLine({ ...line, words }, false);
  // Keep exact clip bounds when there are no words or rounding nibbled an edge.
  if (rescaled.start !== newStart || rescaled.end !== newEnd) {
    return { ...rescaled, start: newStart, end: newEnd };
  }
  return rescaled;
}

export function setLyricLineRange(
  doc: LyricsDoc,
  lineId: string,
  start: number,
  end: number,
): LyricsDoc {
  return updateLyricsLine(doc, lineId, (line) => rescaleLyricLine(line, start, end));
}

export function shiftLyricLineById(
  doc: LyricsDoc,
  lineId: string,
  deltaSeconds: number,
): LyricsDoc {
  return updateLyricsLine(doc, lineId, (line) => shiftLyricLine(line, deltaSeconds));
}

export function rescaleLyricLineById(
  doc: LyricsDoc,
  lineId: string,
  newStart: number,
  newEnd: number,
): LyricsDoc {
  return updateLyricsLine(doc, lineId, (line) => rescaleLyricLine(line, newStart, newEnd));
}

/** Shift every line by the same delta; clamped so the earliest time stays >= 0. */
export function shiftAllLyrics(
  doc: LyricsDoc,
  deltaSeconds: number,
  options: { clampAtZero?: boolean } = {},
): LyricsDoc {
  if (Math.abs(deltaSeconds) < 1e-9 || doc.lines.length === 0) {
    return doc;
  }
  let effective = deltaSeconds;
  if (options.clampAtZero !== false) {
    let minStart = Number.POSITIVE_INFINITY;
    for (const line of doc.lines) {
      for (const word of line.words) {
        if (word.start < minStart) {
          minStart = word.start;
        }
      }
      if (line.words.length === 0 && line.start < minStart) {
        minStart = line.start;
      }
    }
    if (Number.isFinite(minStart)) {
      effective = Math.max(effective, -minStart);
    }
  }
  if (Math.abs(effective) < 1e-9) {
    return doc;
  }
  let changed = false;
  const lines = doc.lines.map((line) => {
    const next = shiftLyricLine(line, effective);
    if (next !== line) {
      changed = true;
    }
    return next;
  });
  return changed ? { ...doc, lines } : doc;
}

export function nudgeLyricWord(
  doc: LyricsDoc,
  lineId: string,
  wordId: string,
  deltaSeconds: number,
): LyricsDoc {
  return updateLyricsLine(doc, lineId, (line) => {
    let changed = false;
    const words = line.words.map((word) => {
      if (word.id !== wordId) {
        return word;
      }
      const duration = Math.max(0, word.end - word.start);
      const start = Math.max(0, roundMs(word.start + deltaSeconds));
      const end = deltaSeconds < 0 && word.start + deltaSeconds < 0 ? roundMs(start + duration) : Math.max(start, roundMs(word.end + deltaSeconds));
      if (start === word.start && end === word.end) {
        return word;
      }
      changed = true;
      return { ...word, start, end };
    });
    return changed ? reconcileLine({ ...line, words }, false) : line;
  });
}

export function nudgeLyricLine(
  doc: LyricsDoc,
  lineId: string,
  deltaSeconds: number,
): LyricsDoc {
  return shiftLyricLineById(doc, lineId, deltaSeconds);
}

export function splitLyricLine(
  doc: LyricsDoc,
  lineId: string,
  atWordIndex: number,
): { doc: LyricsDoc; newLineId: string } | null {
  const index = doc.lines.findIndex((line) => line.id === lineId);
  if (index < 0) {
    return null;
  }
  const line = doc.lines[index];
  if (atWordIndex <= 0 || atWordIndex >= line.words.length) {
    return null;
  }
  const firstWords = line.words.slice(0, atWordIndex);
  const secondWords = line.words.slice(atWordIndex);
  const first = reconcileLine({ ...line, words: firstWords });
  const newLineId = lyricId("line");
  const second = reconcileLine({
    id: newLineId,
    text: lineWordText(secondWords),
    start: 0,
    end: 0,
    words: secondWords,
  });
  const lines = [...doc.lines.slice(0, index), first, second, ...doc.lines.slice(index + 1)];
  return { doc: { ...doc, lines }, newLineId };
}

export function splitLyricLineAtWord(
  doc: LyricsDoc,
  lineId: string,
  wordId: string,
): { doc: LyricsDoc; newLineId: string } | null {
  const line = findLine(doc, lineId);
  if (!line) {
    return null;
  }
  const at = line.words.findIndex((word) => word.id === wordId);
  if (at <= 0) {
    return null;
  }
  return splitLyricLine(doc, lineId, at);
}

export function mergeLyricLineWithNext(
  doc: LyricsDoc,
  lineId: string,
): LyricsDoc | null {
  const index = doc.lines.findIndex((line) => line.id === lineId);
  if (index < 0 || index >= doc.lines.length - 1) {
    return null;
  }
  const line = doc.lines[index];
  const next = doc.lines[index + 1];
  const words = [...line.words, ...next.words];
  const merged: LyricLine =
    words.length > 0
      ? reconcileLine({
          ...line,
          text: "",
          words,
        })
      : {
          ...line,
          text: [line.text, next.text].filter(Boolean).join(" "),
          start: Math.min(line.start, next.start),
          end: Math.max(line.end, next.end),
        };
  const lines = [...doc.lines.slice(0, index), merged, ...doc.lines.slice(index + 2)];
  return { ...doc, lines };
}

export function mergeLyricLineWithPrevious(
  doc: LyricsDoc,
  lineId: string,
): LyricsDoc | null {
  const index = doc.lines.findIndex((line) => line.id === lineId);
  if (index <= 0) {
    return null;
  }
  return mergeLyricLineWithNext(doc, doc.lines[index - 1].id);
}

/** Nearest onset in the supplied list, rounded to ms; null when no onsets exist. */
export function nearestOnset(time: number, onsets: readonly number[]): number | null {
  if (!onsets || onsets.length === 0) {
    return null;
  }
  let best = onsets[0];
  let bestDistance = Math.abs(best - time);
  for (let index = 1; index < onsets.length; index += 1) {
    const candidate = onsets[index];
    const distance = Math.abs(candidate - time);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return roundMs(best);
}

export function snapWordToOnset(
  doc: LyricsDoc,
  lineId: string,
  wordId: string,
  onsets: readonly number[],
): LyricsDoc {
  const line = findLine(doc, lineId);
  const word = line ? findWord(line, wordId) : undefined;
  if (!word) {
    return doc;
  }
  const snapped = nearestOnset(word.start, onsets);
  if (snapped === null || snapped === word.start) {
    return doc;
  }
  const duration = Math.max(0, word.end - word.start);
  return updateLyricWord(doc, lineId, wordId, {
    start: snapped,
    end: roundMs(snapped + duration),
  });
}

export function snapWordEndToOnset(
  doc: LyricsDoc,
  lineId: string,
  wordId: string,
  onsets: readonly number[],
): LyricsDoc {
  const line = findLine(doc, lineId);
  const word = line ? findWord(line, wordId) : undefined;
  if (!word) {
    return doc;
  }
  const snapped = nearestOnset(word.end, onsets);
  if (snapped === null || snapped === word.end) {
    return doc;
  }
  return updateLyricWord(doc, lineId, wordId, {
    start: word.start,
    end: Math.max(word.start, snapped),
  });
}

export function snapLineToOnset(
  doc: LyricsDoc,
  lineId: string,
  onsets: readonly number[],
): LyricsDoc {
  const line = findLine(doc, lineId);
  if (!line) {
    return doc;
  }
  const snapped = nearestOnset(line.start, onsets);
  if (snapped === null || snapped === line.start) {
    return doc;
  }
  const delta = snapped - line.start;
  return updateLyricsLine(doc, lineId, (current) => {
    // Shift without the zero clamp dropping the exact onset target.
    const words = current.words.map((word) => {
      const start = Math.max(0, roundMs(word.start + delta));
      const end = Math.max(start, roundMs(word.end + delta));
      return start === word.start && end === word.end ? word : { ...word, start, end };
    });
    return reconcileLine({ ...current, words }, false);
  });
}

/** Set a line's start to a new time while keeping its duration. */
export function moveLineStart(
  doc: LyricsDoc,
  lineId: string,
  start: number,
): LyricsDoc {
  return updateLyricsLine(doc, lineId, (line) => {
    const nextStart = sanitizeTime(start);
    const duration = line.end - line.start;
    if (nextStart === line.start) {
      return line;
    }
    return rescaleLyricLine(line, nextStart, roundMs(nextStart + duration));
  });
}

/** Set a line's end to a new time while keeping its start. */
export function moveLineEnd(
  doc: LyricsDoc,
  lineId: string,
  end: number,
): LyricsDoc {
  return updateLyricsLine(doc, lineId, (line) => {
    const nextEnd = Math.max(line.start, sanitizeTime(end));
    if (nextEnd === line.end) {
      return line;
    }
    return rescaleLyricLine(line, line.start, nextEnd);
  });
}

const OVERLAP_EPSILON = 0.0005;

/** Validate word/line overlaps and obviously broken timings. */
export function validateLyrics(doc: LyricsDoc, epsilon = OVERLAP_EPSILON): LyricIssue[] {
  const issues: LyricIssue[] = [];

  for (const line of doc.lines) {
    if (line.words.length === 0 && line.end <= line.start + epsilon) {
      issues.push({
        id: `zero-${line.id}`,
        kind: "zero-duration",
        lineId: line.id,
        start: line.start,
        end: line.end,
        message: `Строка «${line.text || "—"}» не имеет длительности`,
      });
    }
    for (const word of line.words) {
      if (word.start < 0) {
        issues.push({
          id: `neg-${line.id}-${word.id}`,
          kind: "negative-time",
          lineId: line.id,
          wordId: word.id,
          start: word.start,
          end: word.end,
          message: `Отрицательное время слова «${word.text}»`,
        });
      }
      if (word.end <= word.start + epsilon) {
        issues.push({
          id: `zero-${line.id}-${word.id}`,
          kind: "zero-duration",
          lineId: line.id,
          wordId: word.id,
          start: word.start,
          end: word.end,
          message: `Слово «${word.text || "—"}» без длительности`,
        });
      }
      if (!word.text.trim()) {
        issues.push({
          id: `empty-${line.id}-${word.id}`,
          kind: "empty-text",
          lineId: line.id,
          wordId: word.id,
          start: word.start,
          end: word.end,
          message: "Пустой текст слова",
        });
      }
    }
    const sortedWords = [...line.words].sort((a, b) => a.start - b.start);
    for (let index = 1; index < sortedWords.length; index += 1) {
      const previous = sortedWords[index - 1];
      const current = sortedWords[index];
      if (current.start < previous.end - epsilon) {
        issues.push({
          id: `word-overlap-${line.id}-${previous.id}-${current.id}`,
          kind: "word-overlap",
          lineId: line.id,
          wordId: previous.id,
          otherWordId: current.id,
          start: current.start,
          end: Math.min(previous.end, current.end),
          message: `Слова «${previous.text}» и «${current.text}» перекрываются`,
        });
      }
    }
  }

  const sortedLines = [...doc.lines].sort((a, b) => a.start - b.start);
  let longest = sortedLines[0];
  for (let index = 1; index < sortedLines.length; index += 1) {
    const current = sortedLines[index];
    if (!longest) {
      longest = current;
      continue;
    }
    if (current.start < longest.end - epsilon) {
      issues.push({
        id: `line-overlap-${longest.id}-${current.id}`,
        kind: "line-overlap",
        lineId: longest.id,
        otherLineId: current.id,
        start: current.start,
        end: Math.min(longest.end, current.end),
        message: `Строки «${longest.text}» и «${current.text}» перекрываются`,
      });
    }
    if (current.end > longest.end) {
      longest = current;
    }
  }

  return issues;
}

export function issuesForLine(issues: readonly LyricIssue[], lineId: string): LyricIssue[] {
  return issues.filter((issue) => issue.lineId === lineId || issue.otherLineId === lineId);
}

/**
 * Determine which line a text clip drag should affect. Kept in the model so
 * both the timeline and tests share the exact behavior.
 */
export function lineAfterClipMove(
  line: LyricLine,
  newStart: number,
): LyricLine {
  const delta = roundMs(newStart - line.start);
  return shiftLyricLine(line, delta);
}

export function lineAfterClipResize(
  line: LyricLine,
  newStart: number,
  newEnd: number,
): LyricLine {
  return rescaleLyricLine(line, newStart, newEnd);
}

export function lineRange(line: LyricLine): LineRange {
  return { start: line.start, end: line.end };
}
