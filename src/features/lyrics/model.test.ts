import { describe, expect, it } from "vitest";
import {
  addLyricWord,
  emptyLyrics,
  findLine,
  lineAfterClipMove,
  lineAfterClipResize,
  mergeLyricLineWithNext,
  nearestOnset,
  normalizeLyrics,
  rescaleLyricLine,
  roundMs,
  shiftAllLyrics,
  shiftLyricLine,
  snapLineToOnset,
  snapWordToOnset,
  splitLyricLineAtWord,
  updateLyricWord,
  validateLyrics,
  type LyricsDoc,
} from "./model";

function sampleDoc(): LyricsDoc {
  return normalizeLyrics({
    version: 1,
    lines: [
      {
        text: "Я так хочу",
        words: [
          { text: "Я", start: 12.48, end: 12.64 },
          { text: "так", start: 12.64, end: 13.1 },
          { text: "хочу", start: 13.1, end: 14.02 },
        ],
      },
      {
        text: "Бегать по краю",
        words: [
          { text: "Бегать", start: 14.3, end: 14.98 },
          { text: "по", start: 14.98, end: 15.18 },
          { text: "краю", start: 15.18, end: 15.9 },
        ],
      },
    ],
  });
}

describe("lyrics model", () => {
  it("normalizes missing ids, bounds and legacy fields", () => {
    const doc = normalizeLyrics({
      lines: [
        { text: "Без id", words: [{ text: "Без", start: 1, end: 1.5 }, { text: "id", start: 1.5 }] },
        { text: "Только строка", start: 2, end: 3 },
        null,
      ],
    });
    expect(doc.lines).toHaveLength(2);
    expect(doc.lines[0].id).toBeTruthy();
    expect(doc.lines[0].start).toBe(1);
    expect(doc.lines[0].end).toBe(1.5);
    expect(doc.lines[0].text).toBe("Без id");
    expect(doc.lines[1].words).toHaveLength(1);
    expect(doc.lines[1].start).toBe(2);
    expect(doc.lines[1].end).toBe(3);
    expect(normalizeLyrics(undefined)).toEqual(emptyLyrics());
  });

  it("round-trips persisted lyrics without losing ids, text or ms timings", () => {
    const doc = { ...sampleDoc(), language: "ru" };
    const restored = normalizeLyrics(JSON.parse(JSON.stringify(doc)));
    expect(restored).toEqual(doc);
    expect(restored.lines[0].id).toBe(doc.lines[0].id);
    expect(restored.lines[0].words[1].id).toBe(doc.lines[0].words[1].id);
    expect(restored.lines[0].end).toBe(14.02);
  });

  it("does not flag adjacent lines as overlapping", () => {
    const adjacent = normalizeLyrics({
      lines: [
        { text: "a", words: [{ text: "a", start: 0, end: 1 }] },
        { text: "b", words: [{ text: "b", start: 1, end: 2 }] },
      ],
    });
    expect(validateLyrics(adjacent)).toEqual([]);
  });

  it("rounds timings to millisecond precision", () => {
    expect(roundMs(12.4804)).toBe(12.48);
    expect(roundMs(0.0004)).toBe(0);
    expect(Object.is(roundMs(-0.0001), 0)).toBe(true);
  });

  it("updates a word while preserving untouched identities", () => {
    const doc = sampleDoc();
    const line1 = doc.lines[1];
    const word = line1.words[1];
    const next = updateLyricWord(doc, doc.lines[0].id, doc.lines[0].words[0].id, {
      start: 12.5,
    });
    expect(next).not.toBe(doc);
    expect(next.lines[1]).toBe(line1);
    expect(next.lines[1].words[1]).toBe(word);
    expect(next.lines[0].words[0].start).toBe(12.5);
    expect(next.lines[0].start).toBe(12.5);
  });

  it("derives line text when a word changes", () => {
    const doc = sampleDoc();
    const line = doc.lines[0];
    const next = updateLyricWord(doc, line.id, line.words[2].id, { text: "сильно" });
    expect(next.lines[0].text).toBe("Я так сильно");
  });

  it("shifts all lines with a zero clamp and keeps spacing", () => {
    const doc = normalizeLyrics({
      lines: [{ text: "a b", words: [{ text: "a", start: 0.25, end: 0.5 }, { text: "b", start: 0.5, end: 1 }] }],
    });
    const shifted = shiftAllLyrics(doc, 0.5);
    expect(shifted.lines[0].start).toBe(0.75);
    expect(shifted.lines[0].end).toBe(1.5);
    expect(shifted.lines[0].words[0].start).toBe(0.75);
    const clamped = shiftAllLyrics(doc, -2);
    expect(clamped.lines[0].start).toBe(0);
    expect(clamped.lines[0].end).toBe(0.75);
    // Identity is preserved when nothing changes.
    expect(shiftAllLyrics(doc, 0)).toBe(doc);
  });

  it("scales word timings when a line or linked clip stretches", () => {
    const doc = sampleDoc();
    const line = doc.lines[0];
    const stretched = rescaleLyricLine(line, 12.48, 16.02);
    // 3.54s span becomes 1.5x longer.
    expect(stretched.start).toBe(12.48);
    expect(stretched.end).toBe(16.02);
    expect(stretched.words[0].start).toBe(12.48);
    expect(stretched.words[2].end).toBe(16.02);
    expect(stretched.words[2].start).toBeCloseTo(13.905, 3);
    expect(stretched.words[1].start).toBeCloseTo(12.848, 3);
  });

  it("shifts a line when a linked clip moves without going negative", () => {
    const line = sampleDoc().lines[0];
    const moved = lineAfterClipMove(line, 13.48);
    expect(moved.start).toBe(13.48);
    expect(moved.end).toBe(15.02);
    expect(moved.words[0].start).toBe(13.48);
    const clamped = shiftLyricLine(line, -100);
    expect(clamped.start).toBe(0);
    expect(clamped.end).toBeCloseTo(1.54, 3);
    const resized = lineAfterClipResize(line, 12.48, 13.02);
    expect(resized.end).toBe(13.02);
    expect(resized.words[2].end).toBe(13.02);
  });

  it("splits and merges lines while preserving words", () => {
    const doc = sampleDoc();
    const first = doc.lines[0];
    const split = splitLyricLineAtWord(doc, first.id, first.words[1].id);
    expect(split).not.toBeNull();
    expect(split!.doc.lines).toHaveLength(3);
    const left = findLine(split!.doc, first.id)!;
    const right = findLine(split!.doc, split!.newLineId)!;
    expect(left.text).toBe("Я");
    expect(right.text).toBe("так хочу");
    expect(left.end).toBe(12.64);
    expect(right.start).toBe(12.64);
    expect(right.end).toBe(14.02);
    const merged = mergeLyricLineWithNext(split!.doc, first.id)!;
    expect(merged.lines).toHaveLength(2);
    expect(merged.lines[0].words).toHaveLength(3);
    expect(merged.lines[0].text).toBe("Я так хочу");
    // Cannot split at the first word or merge the last line.
    expect(splitLyricLineAtWord(doc, first.id, first.words[0].id)).toBeNull();
    expect(mergeLyricLineWithNext(doc, doc.lines[1].id)).toBeNull();
  });

  it("snaps to the nearest onset with ms precision", () => {
    expect(nearestOnset(12.6, [10.123, 12.55, 13.2])).toBe(12.55);
    expect(nearestOnset(1, [])).toBeNull();
    const doc = sampleDoc();
    const line = doc.lines[0];
    const snapped = snapWordToOnset(doc, line.id, line.words[0].id, [12.501, 20]);
    const word = snapped.lines[0].words[0];
    expect(word.start).toBe(12.501);
    expect(roundMs(word.end - word.start)).toBe(0.16);
    const lineSnapped = snapLineToOnset(doc, line.id, [12.999]);
    expect(lineSnapped.lines[0].start).toBe(12.999);
    expect(roundMs(lineSnapped.lines[0].end - lineSnapped.lines[0].start)).toBe(1.54);
  });

  it("adds a word at ms precision", () => {
    const doc = sampleDoc();
    const line = doc.lines[0];
    const added = addLyricWord(doc, line.id, { text: "ещё", start: 14.02, end: 14.25 });
    expect(added.doc.lines[0].end).toBe(14.25);
    expect(added.doc.lines[0].text).toBe("Я так хочу ещё");
    expect(added.wordId).toBeTruthy();
  });

  it("validates line and word overlaps and zero durations", () => {
    const clean = validateLyrics(sampleDoc());
    expect(clean).toEqual([]);
    const broken = normalizeLyrics({
      lines: [
        {
          text: "a b",
          words: [
            { text: "a", start: 1, end: 2 },
            { text: "b", start: 1.5, end: 2.5 },
          ],
        },
        {
          text: "c",
          words: [{ text: "c", start: 2.2, end: 3 }],
        },
        {
          text: "d",
          words: [{ text: "d", start: 5, end: 5 }],
        },
      ],
    });
    const issues = validateLyrics(broken);
    expect(issues.some((issue) => issue.kind === "word-overlap")).toBe(true);
    expect(issues.some((issue) => issue.kind === "line-overlap")).toBe(true);
    expect(issues.some((issue) => issue.kind === "zero-duration")).toBe(true);
  });

  it("handles 500 words without re-creating untouched objects", () => {
    const lines = Array.from({ length: 50 }, (_, lineIndex) => ({
      text: `line ${lineIndex}`,
      words: Array.from({ length: 10 }, (_, wordIndex) => {
        const base = (lineIndex * 10 + wordIndex) * 0.25;
        return {
          id: `l${lineIndex}-w${wordIndex}`,
          text: `w${wordIndex}`,
          start: base,
          end: base + 0.2,
        };
      }),
    }));
    const doc = normalizeLyrics({ lines: lines.map((line) => ({ id: line.text, ...line })) });
    const total = doc.lines.reduce((count, line) => count + line.words.length, 0);
    expect(total).toBe(500);
    const start = performance.now();
    let next = doc;
    for (let index = 0; index < 100; index += 1) {
      next = updateLyricWord(next, next.lines[25].id, next.lines[25].words[5].id, {
        start: 6.25 + index * 0.001,
      });
    }
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(400);
    expect(next.lines[0]).toBe(doc.lines[0]);
    expect(next.lines[49]).toBe(doc.lines[49]);
    const shifted = shiftAllLyrics(next, 0.5);
    expect(shifted.lines[0].start).toBe(0.5);
  });
});
