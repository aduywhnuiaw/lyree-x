import { formatTimecode } from "../../lib/time";
import {
  lineWordText,
  normalizeLyrics,
  reconcileLine,
  roundMs,
  type LyricLine,
  type LyricWord,
  type LyricsDoc,
} from "../lyrics/model";
import type {
  TimingResult,
  TimingSource,
  TimingWord,
  WhisperProjectBlock,
} from "./types";

export const LOW_CONFIDENCE_THRESHOLD = 0.55;
export const TIMING_SOURCES: TimingSource[] = [
  "whisper",
  "aligned",
  "substituted",
  "interpolated",
];

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function asTimingSource(value: unknown): TimingSource | undefined {
  return typeof value === "string" && (TIMING_SOURCES as string[]).includes(value)
    ? (value as TimingSource)
    : undefined;
}

function clampConfidence(value: unknown, fallback = 0): number {
  if (!isFiniteNumber(value)) {
    return fallback;
  }
  return Math.min(1, Math.max(0, value));
}

/**
 * Sanitizes persisted / external JSON into a `TimingResult`. Accepts the
 * minimal generic shape (without version/language/line confidence/source).
 * Returns null when the input has no usable lines.
 */
export function sanitizeTimingResult(value: unknown): TimingResult | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const record = value as Record<string, unknown>;
  const rawLines = Array.isArray(record.lines) ? record.lines : [];
  const lines: TimingResult["lines"] = [];

  for (const rawLine of rawLines) {
    if (!rawLine || typeof rawLine !== "object") {
      continue;
    }
    const lineRecord = rawLine as Record<string, unknown>;
    const rawWords = Array.isArray(lineRecord.words) ? lineRecord.words : [];
    const words: TimingWord[] = [];
    for (const rawWord of rawWords) {
      if (!rawWord || typeof rawWord !== "object") {
        continue;
      }
      const wordRecord = rawWord as Record<string, unknown>;
      const text =
        typeof wordRecord.text === "string"
          ? wordRecord.text.replace(/^\uFEFF/, "")
          : "";
      if (!text.trim()) {
        continue;
      }
      const start = isFiniteNumber(wordRecord.start) ? Math.max(0, wordRecord.start) : 0;
      const end = isFiniteNumber(wordRecord.end) ? Math.max(start, wordRecord.end) : start;
      words.push({
        text,
        start,
        end,
        confidence: clampConfidence(wordRecord.confidence),
        ...(asTimingSource(wordRecord.source)
          ? { source: asTimingSource(wordRecord.source) }
          : {}),
      });
    }
    if (words.length === 0) {
      continue;
    }
    const start = words[0].start;
    const end = Math.max(start, ...words.map((word) => word.end));
    const lineText =
      typeof lineRecord.text === "string" && lineRecord.text.trim()
        ? lineRecord.text.replace(/^\uFEFF/, "").trim().replace(/\s+/g, " ")
        : words.map((word) => word.text).join(" ");
    lines.push({
      text: lineText,
      start,
      end,
      confidence: isFiniteNumber(lineRecord.confidence)
        ? clampConfidence(lineRecord.confidence)
        : meanConfidence(words),
      words,
    });
  }

  if (lines.length === 0) {
    return null;
  }
  const version = isFiniteNumber(record.version) ? record.version : 1;
  const language = typeof record.language === "string" ? record.language : null;
  return { version, language, lines };
}

export function meanConfidence(words: Pick<TimingWord, "confidence">[]): number {
  if (words.length === 0) {
    return 0;
  }
  const sum = words.reduce(
    (total, word) => total + clampConfidence(word.confidence),
    0,
  );
  return sum / words.length;
}

/** Normalized lowercase text without punctuation; used to match lines/words. */
export function normalizeWordText(text: string): string {
  return Array.from(text.toLowerCase())
    .map((ch) => (ch === "ё" ? "е" : ch))
    .filter((ch) => /[\p{L}\p{N}]/u.test(ch))
    .join("");
}

export function normalizeLineKey(text: string): string {
  return text
    .trim()
    .split(/\s+/)
    .map((token) => normalizeWordText(token))
    .filter(Boolean)
    .join(" ");
}

export function formatSeconds(seconds: number): string {
  return formatTimecode(Number.isFinite(seconds) ? Math.max(0, seconds) : 0);
}

function uniqueId(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  const id = `${base}-${suffix}`;
  used.add(id);
  return id;
}

/**
 * Converts a Whisper `TimingResult` into the canonical Stage 5 `LyricsDoc`:
 * absolute seconds rounded to milliseconds (`roundMs`), deterministic word
 * ids, line bounds derived from words, and monotonic non-overlapping times
 * clamped at 0. Confidence/source are intentionally kept in `state.whisper`
 * (`result`) because the canonical Stage 5 `LyricWord` model has no fields
 * for them.
 */
export function timingResultToLyrics(result: TimingResult): LyricsDoc {
  const usedLineIds = new Set<string>();
  const usedWordIds = new Set<string>();
  const lines: LyricLine[] = [];
  let previousEnd = 0;

  for (const [lineIndex, line] of result.lines.entries()) {
    const words: LyricWord[] = [];
    for (const [wordIndex, word] of line.words.entries()) {
      const text = word.text.replace(/^\uFEFF/, "").trim();
      if (!text) {
        continue;
      }
      const rawStart = isFiniteNumber(word.start) ? Math.max(0, word.start) : 0;
      const rawEnd = isFiniteNumber(word.end) ? Math.max(rawStart, word.end) : rawStart;
      // Monotonic, non-overlapping, clamped at 0 and rounded to ms.
      const start = roundMs(Math.max(rawStart, previousEnd));
      const end = Math.max(start, roundMs(Math.max(rawEnd, rawStart)));
      previousEnd = end;
      words.push({
        id: uniqueId(`whisper-w-${lineIndex}-${wordIndex}`, usedWordIds),
        text,
        start,
        end,
      });
    }
    if (words.length === 0) {
      continue;
    }
    const lineId = uniqueId(`whisper-l-${lineIndex}`, usedLineIds);
    const canonical = reconcileLine(
      {
        id: lineId,
        text: lineWordText(words),
        start: words[0].start,
        end: words[words.length - 1].end,
        words,
      },
      true,
    );
    lines.push(canonical);
  }

  const language =
    typeof result.language === "string" && result.language.trim()
      ? result.language.trim()
      : undefined;
  return normalizeLyrics({
    version: 1,
    ...(language ? { language } : {}),
    lines,
  });
}

export type LyricsMergeResult = {
  doc: LyricsDoc;
  /** Line ids in the applied document that came from the Whisper result. */
  whisperLineIds: string[];
};

/**
 * Applies a Whisper result to the canonical Stage 5 lyrics document.
 * - `replace`: lyrics become the converted Whisper result.
 * - `merge`: existing lines whose normalized text matches a result line are
 *   updated in place (line id kept; word ids reused when the normalized word
 *   matches at the same index); existing lines that do not match any result
 *   line are preserved untouched with their ids; unmatched result lines are
 *   appended with unique ids. Nothing from the existing lyrics is dropped.
 */
export function mergeLyricsWithResult(
  existing: LyricsDoc | null | undefined,
  result: TimingResult,
  mode: "replace" | "merge",
): LyricsMergeResult {
  const converted = timingResultToLyrics(result);
  if (
    mode === "replace" ||
    !existing ||
    !Array.isArray(existing.lines) ||
    existing.lines.length === 0
  ) {
    return {
      doc: converted,
      whisperLineIds: converted.lines.map((line) => line.id),
    };
  }

  const base = normalizeLyrics(existing);
  const usedLineIds = new Set(base.lines.map((line) => line.id));
  const usedWordIds = new Set(base.lines.flatMap((line) => line.words.map((word) => word.id)));
  const resultBuckets = new Map<string, number[]>();
  converted.lines.forEach((line, index) => {
    const key = normalizeLineKey(line.text || lineWordText(line.words));
    const bucket = resultBuckets.get(key) ?? [];
    bucket.push(index);
    resultBuckets.set(key, bucket);
  });

  const matched = new Set<number>();
  const whisperLineIds: string[] = [];
  const outputLines: LyricLine[] = base.lines.map((existingLine) => {
    const key = normalizeLineKey(existingLine.text || lineWordText(existingLine.words));
    const convertedIndex = resultBuckets.get(key)?.shift();
    if (convertedIndex === undefined) {
      return {
        ...existingLine,
        words: existingLine.words.map((word) => ({ ...word })),
      };
    }
    matched.add(convertedIndex);
    const sourceLine = converted.lines[convertedIndex];
    const words: LyricWord[] = sourceLine.words.map((word, wordIndex) => {
      const existingWord = existingLine.words[wordIndex];
      let id: string;
      if (
        existingWord &&
        normalizeWordText(existingWord.text) === normalizeWordText(word.text)
      ) {
        id = existingWord.id;
      } else if (usedWordIds.has(word.id)) {
        id = uniqueId(word.id, usedWordIds);
      } else {
        usedWordIds.add(word.id);
        id = word.id;
      }
      return { ...word, id };
    });
    whisperLineIds.push(existingLine.id);
    return reconcileLine(
      {
        ...existingLine,
        text: sourceLine.text,
        start: sourceLine.start,
        end: sourceLine.end,
        words,
      },
      true,
    );
  });

  converted.lines.forEach((line, index) => {
    if (matched.has(index)) {
      return;
    }
    const lineId = uniqueId(line.id, usedLineIds);
    const words = line.words.map((word) => ({
      ...word,
      id: uniqueId(word.id, usedWordIds),
    }));
    const appended = reconcileLine({ ...line, id: lineId, words }, true);
    outputLines.push(appended);
    whisperLineIds.push(appended.id);
  });

  const language = converted.language ?? base.language;
  const doc = normalizeLyrics({
    version: 1,
    ...(language ? { language } : {}),
    lines: outputLines,
  });
  return { doc, whisperLineIds };
}

/** Builds lyric text from canonical lyrics so the user can align to it. */
export function lyricsDocToLyricsText(doc: LyricsDoc | null | undefined): string {
  if (!doc || !Array.isArray(doc.lines)) {
    return "";
  }
  return doc.lines
    .map((line) => {
      if (typeof line.text === "string" && line.text.trim()) {
        return line.text.replace(/^\uFEFF/, "").trim();
      }
      return lineWordText(line.words ?? []);
    })
    .filter(Boolean)
    .join("\n");
}

/** Normalizes `state.whisper.previousTimings` for the restore action. */
export function previousLyricsFromBlock(
  block: WhisperProjectBlock | null | undefined,
): LyricsDoc | null {
  const raw = block?.previousTimings;
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as LyricsDoc).lines)) {
    return null;
  }
  const doc = normalizeLyrics(raw);
  return doc.lines.length > 0 ? doc : null;
}

export type TimingStats = {
  lines: number;
  words: number;
  aligned: number;
  substituted: number;
  interpolated: number;
  lowConfidence: number;
  averageConfidence: number;
};

export function isLowConfidence(word: Pick<TimingWord, "confidence" | "source">): boolean {
  return (
    word.confidence < LOW_CONFIDENCE_THRESHOLD ||
    word.source === "interpolated" ||
    word.source === "substituted"
  );
}

export function confidenceTone(confidence: number): "high" | "medium" | "low" {
  if (confidence >= 0.75) {
    return "high";
  }
  if (confidence >= LOW_CONFIDENCE_THRESHOLD) {
    return "medium";
  }
  return "low";
}

export function resultStats(result: TimingResult): TimingStats {
  let words = 0;
  let aligned = 0;
  let substituted = 0;
  let interpolated = 0;
  let lowConfidence = 0;
  let confidenceSum = 0;
  for (const line of result.lines) {
    for (const word of line.words) {
      words += 1;
      confidenceSum += clampConfidence(word.confidence);
      if (word.source === "aligned") {
        aligned += 1;
      } else if (word.source === "substituted") {
        substituted += 1;
      } else if (word.source === "interpolated") {
        interpolated += 1;
      }
      if (isLowConfidence(word)) {
        lowConfidence += 1;
      }
    }
  }
  return {
    lines: result.lines.length,
    words,
    aligned,
    substituted,
    interpolated,
    lowConfidence,
    averageConfidence: words === 0 ? 0 : confidenceSum / words,
  };
}

/** Immutably patches one word and recomputes its line bounds/confidence. */
export function updateWordInResult(
  result: TimingResult,
  lineIndex: number,
  wordIndex: number,
  patch: Partial<Pick<TimingWord, "text" | "start" | "end" | "confidence" | "source">>,
): TimingResult {
  return {
    ...result,
    lines: result.lines.map((line, li) => {
      if (li !== lineIndex) {
        return line;
      }
      const words = line.words.map((word, wi) => {
        if (wi !== wordIndex) {
          return word;
        }
        const start =
          patch.start !== undefined && Number.isFinite(patch.start)
            ? roundMs(Math.max(0, patch.start))
            : word.start;
        const endCandidate =
          patch.end !== undefined && Number.isFinite(patch.end)
            ? roundMs(Math.max(0, patch.end))
            : word.end;
        return {
          ...word,
          ...patch,
          start,
          end: Math.max(start, endCandidate),
          confidence:
            patch.confidence !== undefined ? clampConfidence(patch.confidence) : word.confidence,
        };
      });
      return {
        ...line,
        words,
        start: words[0]?.start ?? line.start,
        end: Math.max(line.start, ...words.map((word) => word.end)),
        confidence: meanConfidence(words),
      };
    }),
  };
}

export function describeSource(source: TimingSource | undefined): string {
  switch (source) {
    case "aligned":
      return "выровнено";
    case "substituted":
      return "замена";
    case "interpolated":
      return "заполнено";
    case "whisper":
      return "whisper";
    default:
      return "—";
  }
}
