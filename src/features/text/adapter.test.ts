import { describe, expect, it } from "vitest";
import type { TimelineDoc } from "../timeline/types";
import {
  DEMO_END,
  DEMO_START,
  alignWordTimings,
  clipToLine,
  demoLine,
  demoStillTime,
  lyricDocLines,
  lyricLinesFromCanonical,
  lyricLinesFromStoredTimings,
  previewTimelineLines,
  synthWordTimings,
  timelineTextLines,
} from "./adapter";
import { emptyDoc } from "../timeline/types";

describe("synthWordTimings", () => {
  it("splits the window by word length with contiguous timings", () => {
    const words = synthWordTimings("Я так хочу", 1, 9);
    expect(words.map((word) => word.text)).toEqual(["Я", "так", "хочу"]);
    expect(words[0].start).toBe(1);
    expect(words[words.length - 1].end).toBeCloseTo(9, 6);
    for (let index = 1; index < words.length; index += 1) {
      expect(words[index].start).toBeCloseTo(words[index - 1].end, 6);
    }
    const durations = words.map((word) => word.end - word.start);
    // 1, 3 and 4 characters → lengths 1, 3, 4 out of 8.
    expect(durations[0]).toBeCloseTo(1, 6);
    expect(durations[1]).toBeCloseTo(3, 6);
    expect(durations[2]).toBeCloseTo(4, 6);
  });

  it("returns no words for empty text and tolerates bad ranges", () => {
    expect(synthWordTimings("   ", 0, 1)).toEqual([]);
    const words = synthWordTimings("а б", 5, 5);
    expect(words).toHaveLength(2);
    expect(words[1].end).toBeGreaterThan(words[0].start);
  });
});

describe("alignWordTimings", () => {
  it("uses provided timings when the word count matches", () => {
    const aligned = alignWordTimings(
      "Я так хочу",
      [
        { text: "Я", start: 10, end: 10.2 },
        { text: "так", start: 10.2, end: 10.5 },
        { text: "хочу", start: 10.5, end: 11.8 },
      ],
      10,
      12,
    );
    expect(aligned).toEqual([
      { text: "Я", start: 10, end: 10.2 },
      { text: "так", start: 10.2, end: 10.5 },
      { text: "хочу", start: 10.5, end: 11.8 },
    ]);
  });

  it("clamps provided timings to the line window and replaces token text", () => {
    const aligned = alignWordTimings(
      "Раз два",
      [
        { text: "РАЗ!", start: 0.5, end: 1.5 },
        { text: "два", start: 1.5, end: 99 },
      ],
      1,
      3,
    );
    expect(aligned[0]).toEqual({ text: "Раз", start: 1, end: 1.5 });
    expect(aligned[1]).toEqual({ text: "два", start: 1.5, end: 3 });
  });

  it("matches words sequentially when counts differ and fills gaps", () => {
    const aligned = alignWordTimings(
      "Я так хочу",
      [
        { text: "я", start: 0, end: 0.5 },
        { text: "ХОЧУ", start: 1.2, end: 2 },
      ],
      0,
      2.5,
    );
    expect(aligned).toHaveLength(3);
    expect(aligned[0]).toMatchObject({ text: "Я", start: 0, end: 0.5 });
    expect(aligned[2]).toMatchObject({ text: "хочу", start: 1.2, end: 2 });
    expect(aligned[1].text).toBe("так");
    expect(aligned[1].start).toBeCloseTo(0.5, 6);
    expect(aligned[1].end).toBeCloseTo(1.2, 6);
  });

  it("synthesizes all words when provided timings are unusable", () => {
    const aligned = alignWordTimings(
      "Я так хочу",
      [
        { text: "совсем", start: 0, end: 0.5 },
        { text: "другие", start: 0.5, end: 1 },
      ],
      0,
      3,
    );
    expect(aligned).toHaveLength(3);
    expect(aligned.map((word) => word.text)).toEqual(["Я", "так", "хочу"]);
    expect(aligned[0].start).toBe(0);
    expect(aligned[2].end).toBeCloseTo(3, 6);
  });

  it("handles empty or missing input", () => {
    expect(alignWordTimings("", undefined, 0, 1)).toEqual([]);
    const generated = alignWordTimings("Один два", undefined, 2, 4);
    expect(generated.map((word) => word.text)).toEqual(["Один", "два"]);
    expect(generated[0].start).toBeGreaterThanOrEqual(2);
    expect(generated[1].end).toBeLessThanOrEqual(4);
  });
});

describe("timeline clips adapter", () => {
  const baseClip = {
    id: "clip-1",
    trackId: "text",
    kind: "text" as const,
    name: "Clip",
    start: 10,
    duration: 4,
    offset: 0,
  };

  it("treats clip word timings as relative to clip.start", () => {
    const line = clipToLine({
      ...baseClip,
      text: "Я так хочу",
      words: [
        { text: "Я", start: 0, end: 0.5 },
        { text: "так", start: 0.5, end: 1 },
        { text: "хочу", start: 1, end: 2.5 },
      ],
    });
    expect(line.start).toBe(10);
    expect(line.end).toBe(14);
    expect(line.sourceClipId).toBe("clip-1");
    expect(line.words?.map((word) => word.start)).toEqual([10, 10.5, 11]);
    expect(line.words?.[2].end).toBe(12.5);
  });

  it("accepts the wordTimings alias and clamps to clip duration", () => {
    const line = clipToLine({
      ...baseClip,
      text: "Раз два",
      wordTimings: [
        { text: "Раз", start: 0, end: 0.4 },
        { text: "два", start: 3, end: 9 },
      ],
    });
    expect(line.words?.[1].start).toBe(13);
    expect(line.words?.[1].end).toBe(14);
    expect(clipToLine({ ...baseClip, text: "Раз два", words: [] }).words).toHaveLength(2);
  });

  it("synthesizes word timings when a clip has none and keeps styleId", () => {
    const line = clipToLine({ ...baseClip, text: "Я так хочу", textStyle: "karaoke" });
    expect(line.styleId).toBe("karaoke");
    expect(line.words).toHaveLength(3);
    expect(line.words?.[0].start).toBe(10);
    expect(line.words?.[2].end).toBeCloseTo(14, 6);
  });

  it("filters hidden tracks, non-text clips and empty text, sorted by start", () => {
    const doc: TimelineDoc = emptyDoc();
    doc.tracks = doc.tracks.map((track) =>
      track.id === "text" ? { ...track, id: "text" } : track,
    );
    doc.tracks.push({
      id: "text-hidden",
      name: "Hidden",
      kind: "text",
      muted: false,
      solo: false,
      locked: false,
      hidden: true,
    });
    doc.clips = [
      { ...baseClip, id: "late", text: "Позже", start: 20, duration: 2 },
      { ...baseClip, id: "hidden", trackId: "text-hidden", text: "Скрыто", start: 0, duration: 2 },
      { ...baseClip, id: "video", kind: "video", trackId: "video", text: "Видео", start: 0, duration: 2 },
      { ...baseClip, id: "empty", text: "   ", start: 0, duration: 2 },
      { ...baseClip, id: "early", text: "Раньше", start: 1, duration: 2 },
    ];
    const lines = timelineTextLines(doc);
    expect(lines.map((line) => line.id)).toEqual(["early", "late"]);
    expect(timelineTextLines(null)).toEqual([]);
  });
});

describe("canonical lyric lines & demo line", () => {
  it("converts absolute lyric lines, fills missing words and ids", () => {
    const lines = lyricLinesFromCanonical([
      {
        text: "Я так хочу",
        start: 12.48,
        end: 14.02,
        words: [
          { text: "Я", start: 12.48, end: 12.64 },
          { text: "так", start: 12.64, end: 13.1 },
          { text: "хочу", start: 13.1, end: 14.02 },
        ],
      },
      { text: "Бегать по краю", start: 14.3, end: 15.9, styleId: "clean" },
    ]);
    expect(lines[0].id).toBe("lyric-1");
    expect(lines[0].words).toHaveLength(3);
    expect(lines[0].words?.[0].start).toBe(12.48);
    expect(lines[1].id).toBe("lyric-2");
    expect(lines[1].styleId).toBe("clean");
    expect(lines[1].words).toHaveLength(3);
    expect(lines[1].words?.[2].end).toBeLessThanOrEqual(15.9);
  });

  it("builds a demo line with the documented window and word count", () => {
    const line = demoLine();
    expect(line.start).toBe(DEMO_START);
    expect(line.end).toBe(DEMO_END);
    expect(line.words).toHaveLength(3);
    expect(line.words?.map((word) => word.text)).toEqual(["Я", "так", "хочу"]);
    expect(demoLine("").words).toEqual([]);
  });

  it("derives a posed still time per animation type", () => {
    const typewriter = demoStillTime("typewriter", 0.36);
    const karaoke = demoStillTime("karaoke", 0.2);
    const pop = demoStillTime("pop", 0.34);
    expect(typewriter).toBeGreaterThan(2.1);
    expect(typewriter).toBeLessThan(2.6);
    expect(karaoke).toBeGreaterThan(typewriter);
    expect(pop).toBeGreaterThan(karaoke);
    expect(pop).toBeLessThan(DEMO_END);
  });

  it("maps canonical Stage 5 LyricsDoc lines and words to renderer lines", () => {
    const lines = lyricDocLines({
      version: 1,
      language: "ru",
      lines: [
        {
          id: "line-late",
          text: "И снова в ночь",
          start: 16.2,
          end: 17.74,
          words: [
            { id: "w1", text: "И", start: 16.2, end: 16.32 },
            { id: "w2", text: "снова", start: 16.32, end: 16.96 },
            { id: "w3", text: "в ночь", start: 16.96, end: 17.74 },
          ],
        },
        {
          id: "line-early",
          text: "Я так хочу",
          start: 12.48,
          end: 14.02,
          words: [
            { id: "w4", text: "Я", start: 12.48, end: 12.64 },
            { id: "w5", text: "так", start: 12.64, end: 13.1 },
            { id: "w6", text: "хочу", start: 13.1, end: 14.02 },
          ],
        },
      ],
    });
    expect(lines.map((line) => line.id)).toEqual(["line-early", "line-late"]);
    expect(lines[0].start).toBe(12.48);
    expect(lines[0].end).toBe(14.02);
    expect(lines[0].words?.map((word) => word.text)).toEqual(["Я", "так", "хочу"]);
    expect(lines[1].words?.map((word) => word.text)).toEqual(["И", "снова", "в", "ночь"]);
    expect(lines[1].words?.[2].start).toBeCloseTo(16.96, 6);
    expect(lines[1].words?.[3].end).toBeCloseTo(17.74, 6);
    expect(lyricDocLines(null)).toEqual([]);
    expect(lyricDocLines({ version: 1, lines: [] })).toEqual([]);
  });

  it("prefers Stage 5 lyrics over text clips in preview resolution", () => {
    const doc: TimelineDoc = emptyDoc();
    doc.clips = [
      {
        id: "clip-1",
        trackId: "text",
        kind: "text",
        name: "Клип",
        text: "Клип на таймлайне",
        start: 1,
        duration: 3,
        offset: 0,
      },
    ];
    expect(previewTimelineLines(doc).map((line) => line.text)).toEqual(["Клип на таймлайне"]);
    doc.lyrics = {
      version: 1,
      lines: [
        {
          id: "l1",
          text: "Я так хочу",
          start: 2,
          end: 4,
          words: [
            { id: "w1", text: "Я", start: 2, end: 2.4 },
            { id: "w2", text: "так", start: 2.4, end: 3 },
            { id: "w3", text: "хочу", start: 3, end: 4 },
          ],
        },
      ],
    };
    const preview = previewTimelineLines(doc);
    expect(preview).toHaveLength(1);
    expect(preview[0].id).toBe("l1");
    expect(preview[0].text).toBe("Я так хочу");
    expect(preview[0].words).toHaveLength(3);
    expect(preview[0].styleId).toBeUndefined();

    // Linked clip textStyle overrides the style for its lyric line.
    doc.clips = [
      {
        id: "clip-linked",
        trackId: "text",
        kind: "text",
        name: "Я так хочу",
        text: "Я так хочу",
        start: 2,
        duration: 2,
        offset: 0,
        lyricLineId: "l1",
        textStyle: "ref-neon",
      },
    ];
    expect(previewTimelineLines(doc)[0].styleId).toBe("ref-neon");

    const empty: TimelineDoc = emptyDoc();
    empty.clips = [];
    expect(previewTimelineLines(empty)).toEqual([]);
    expect(previewTimelineLines(null)).toEqual([]);
  });

  it("converts stored timing-editor lines with timecode strings", () => {
    const lines = lyricLinesFromStoredTimings([
      {
        id: "l1",
        text: "Я так хочу",
        words: [
          { text: "Я", start: "00:12.480", end: "00:12.640" },
          { text: "так", start: "00:12.640", end: "00:13.100" },
          { text: "хочу", start: "00:13.100", end: "00:14.020" },
        ],
      },
      {
        text: "И снова в ночь",
        words: [
          { text: "И", start: 16.2, end: 16.32 },
          { text: "снова", start: 16.32, end: 16.96 },
          { text: "в ночь", start: "00:16.960", end: "00:17.740" },
        ],
      },
      { text: "Без таймингов" },
      { text: "Кривые", start: "bad", end: "worse" },
    ]);
    expect(lines).toHaveLength(2);
    expect(lines[0].start).toBeCloseTo(12.48, 6);
    expect(lines[0].end).toBeCloseTo(14.02, 6);
    expect(lines[0].words).toHaveLength(3);
    expect(lines[1].text).toBe("И снова в ночь");
    expect(lines[1].words).toHaveLength(4);
    expect(lines[1].words?.[2].text).toBe("в");
    expect(lines[1].words?.[3].text).toBe("ночь");
    expect(lines[1].words?.[2].start).toBeCloseTo(16.96, 6);
    expect(lines[1].words?.[3].end).toBeCloseTo(17.74, 6);
  });
});
