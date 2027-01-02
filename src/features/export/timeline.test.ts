import { describe, expect, it } from "vitest";
import { emptyDoc, type Clip, type TimelineDoc } from "../timeline/types";
import {
  activeAudioClips,
  activeTransitionsAt,
  activeVisualClips,
  activeWordAt,
  audioSchedule,
  clipSourceTime,
  collectSubtitleCues,
  contentRange,
  cuesFromLyricsDoc,
  cuesFromTextClips,
  cuesFromTimings,
  resolveClipEffects,
  resolveClipPath,
  resolveClipWordTimings,
  visualClipsInRange,
} from "./timeline";

function clip(partial: Partial<Clip> & Pick<Clip, "id" | "trackId" | "kind">): Clip {
  return {
    name: partial.id,
    start: 0,
    duration: 2,
    offset: 0,
    ...partial,
  };
}

function docWith(clips: Clip[]): TimelineDoc {
  const doc = emptyDoc();
  doc.clips = clips;
  return doc;
}

describe("active clips at a timestamp", () => {
  it("returns visual clips in draw order: video then text", () => {
    const doc = docWith([
      clip({ id: "text", trackId: "text", kind: "text", text: "A", start: 0, duration: 5 }),
      clip({ id: "video", trackId: "video", kind: "video", start: 0, duration: 5 }),
      clip({ id: "audio", trackId: "audio", kind: "audio", start: 0, duration: 5 }),
    ]);
    const active = activeVisualClips(doc, 1);
    expect(active.map((item) => item.id)).toEqual(["video", "text"]);
  });

  it("uses half-open clip intervals and sorts layers by track order", () => {
    const doc = docWith([
      clip({ id: "later", trackId: "video", kind: "video", start: 2, duration: 2 }),
      clip({ id: "earlier", trackId: "video", kind: "video", start: 0, duration: 2 }),
    ]);
    expect(activeVisualClips(doc, 2).map((item) => item.id)).toEqual(["later"]);
    expect(activeVisualClips(doc, 1.999).map((item) => item.id)).toEqual(["earlier"]);

    doc.tracks.push({
      id: "video2",
      name: "Video 2",
      kind: "video",
      muted: false,
      solo: false,
      locked: false,
      hidden: false,
    });
    doc.clips.push(clip({ id: "top", trackId: "video2", kind: "video", start: 0, duration: 2 }));
    expect(activeVisualClips(doc, 1).map((item) => item.id)).toEqual(["earlier", "top"]);
  });

  it("skips hidden tracks", () => {
    const doc = docWith([
      clip({ id: "text", trackId: "text", kind: "text", start: 0, duration: 2 }),
      clip({ id: "video", trackId: "video", kind: "video", start: 0, duration: 2 }),
    ]);
    doc.tracks = doc.tracks.map((track) =>
      track.id === "text" ? { ...track, hidden: true } : track,
    );
    expect(activeVisualClips(doc, 1).map((item) => item.id)).toEqual(["video"]);
  });

  it("respects mute and solo on audio tracks", () => {
    const doc = docWith([
      clip({ id: "a1", trackId: "audio", kind: "audio", path: "C:\\a.wav" }),
    ]);
    expect(activeAudioClips(doc, 1).map((item) => item.id)).toEqual(["a1"]);
    doc.tracks = doc.tracks.map((track) =>
      track.id === "audio" ? { ...track, muted: true } : track,
    );
    expect(activeAudioClips(doc, 1)).toEqual([]);

    const doc2 = docWith([
      clip({ id: "a1", trackId: "audio", kind: "audio", path: "C:\\a.wav" }),
    ]);
    doc2.tracks.push({
      id: "audio2",
      name: "Audio 2",
      kind: "audio",
      muted: false,
      solo: true,
      locked: false,
      hidden: false,
    });
    doc2.clips.push(
      clip({ id: "a2", trackId: "audio2", kind: "audio", path: "C:\\b.wav" }),
    );
    expect(activeAudioClips(doc2, 1).map((item) => item.id)).toEqual(["a2"]);
  });
});

describe("clip source mapping and audio schedule", () => {
  it("maps timeline time to source time with offset", () => {
    const item = clip({ id: "v", trackId: "video", kind: "video", start: 5, offset: 1.5 });
    expect(clipSourceTime(item, 5)).toBeCloseTo(1.5, 12);
    expect(clipSourceTime(item, 6.25)).toBeCloseTo(2.75, 12);
  });

  it("honors Stage 9 speed/reverse in source-time mapping", () => {
    const fast = clip({
      id: "v",
      trackId: "video",
      kind: "video",
      start: 2,
      duration: 4,
      offset: 1,
      effects: {
        opacity: 1,
        blendMode: "normal",
        transform: { x: 0, y: 0, scale: 1, rotation: 0 },
        color: { brightness: 0, contrast: 0, saturation: 0, tint: 0 },
        speed: 2,
        reverse: false,
      },
    });
    expect(clipSourceTime(fast, 2)).toBeCloseTo(1, 12);
    expect(clipSourceTime(fast, 3)).toBeCloseTo(3, 12);
    expect(clipSourceTime(fast, 4)).toBeCloseTo(5, 12);

    const reversed = clip({
      id: "r",
      trackId: "video",
      kind: "video",
      start: 2,
      duration: 4,
      offset: 1,
      effects: { ...fast.effects!, speed: 1, reverse: true },
    });
    expect(clipSourceTime(reversed, 2)).toBeCloseTo(5, 12);
    expect(clipSourceTime(reversed, 4)).toBeCloseTo(3, 12);
    expect(clipSourceTime(reversed, 6)).toBeCloseTo(1, 12);
  });

  it("resolves Stage 9 clip.effects with legacy export fallbacks", () => {
    const stage9 = clip({
      id: "fx",
      trackId: "video",
      kind: "video",
      effects: {
        opacity: 0.4,
        blendMode: "screen",
        transform: { x: 0.1, y: -0.2, scale: 1.5, rotation: 30 },
        color: { brightness: 10, contrast: 20, saturation: -5, tint: 15 },
        speed: 1.5,
        reverse: true,
      },
    });
    expect(resolveClipEffects(stage9)).toEqual({
      opacity: 0.4,
      blendMode: "screen",
      transform: { x: 0.1, y: -0.2, scale: 1.5, rotation: 30 },
      color: { brightness: 10, contrast: 20, saturation: -5, tint: 15 },
      speed: 1.5,
      reverse: true,
    });

    const legacy = clip({
      id: "old",
      trackId: "video",
      kind: "video",
      opacity: 0.6,
      transform: { x: 0.25, scale: 2 },
    });
    const resolved = resolveClipEffects(legacy);
    expect(resolved.opacity).toBe(0.6);
    expect(resolved.transform).toEqual({ x: 0.25, y: 0, scale: 2, rotation: 0 });
    expect(resolved.speed).toBe(1);
    expect(resolved.blendMode).toBe("normal");

    const defaultEffects = resolveClipEffects(
      clip({ id: "plain", trackId: "video", kind: "video" }),
    );
    expect(defaultEffects.opacity).toBe(1);
    expect(defaultEffects.transform).toEqual({ x: 0, y: 0, scale: 1, rotation: 0 });
  });

  it("uses clip volume as audio schedule gain", () => {
    const doc = docWith([
      clip({
        id: "a1",
        trackId: "audio",
        kind: "audio",
        start: 0,
        duration: 4,
        offset: 0,
        path: "C:\\a.wav",
        volume: 0.5,
      }),
      clip({
        id: "a2",
        trackId: "audio",
        kind: "audio",
        start: 0,
        duration: 4,
        offset: 0,
        path: "C:\\b.wav",
      }),
    ]);
    const schedule = audioSchedule(doc, { start: 0, end: 4 }, []);
    expect(schedule.find((item) => item.clipId === "a1")?.gain).toBe(0.5);
    expect(schedule.find((item) => item.clipId === "a2")?.gain).toBe(1);
  });

  it("schedules audio clipped to the export range", () => {
    const doc = docWith([
      clip({
        id: "a1",
        trackId: "audio",
        kind: "audio",
        start: 1,
        duration: 4,
        offset: 10,
        path: "C:\\music\\a.wav",
      }),
      clip({
        id: "a2",
        trackId: "audio",
        kind: "audio",
        start: 3,
        duration: 3,
        offset: 0,
        path: "C:\\music\\b.wav",
      }),
      clip({
        id: "a3",
        trackId: "audio",
        kind: "audio",
        start: 0,
        duration: 5,
        path: "C:\\music\\c.wav",
      }),
    ]);
    const schedule = audioSchedule(doc, { start: 2, end: 6 }, []);
    expect(schedule).toHaveLength(3);
    expect(schedule.find((item) => item.clipId === "a1")).toMatchObject({
      clipId: "a1",
      startInExport: 0,
      sourceOffset: 11, // 10 + (2 - 1)
      duration: 3, // 1..5 clipped to 2..5
      gain: 1,
      speed: 1,
      reverse: false,
    });
    expect(schedule.find((item) => item.clipId === "a2")).toMatchObject({
      startInExport: 1,
      sourceOffset: 0,
      duration: 3,
    });
    expect(schedule.find((item) => item.clipId === "a3")).toMatchObject({
      startInExport: 0,
      sourceOffset: 2,
      duration: 3, // 0..5 clipped to 2..5
    });
  });

  it("maps audio speed, reverse and volume into the schedule", () => {
    const effects = (speed: number, reverse: boolean) => ({
      opacity: 1,
      blendMode: "normal" as const,
      transform: { x: 0, y: 0, scale: 1, rotation: 0 },
      color: { brightness: 0, contrast: 0, saturation: 0, tint: 0 },
      speed,
      reverse,
    });
    const doc = docWith([
      clip({
        id: "fast",
        trackId: "audio",
        kind: "audio",
        start: 1,
        duration: 4,
        offset: 10,
        path: "C:\\music\\fast.wav",
        volume: 1.5,
        effects: effects(2, false),
      }),
      clip({
        id: "rev",
        trackId: "audio",
        kind: "audio",
        start: 1,
        duration: 4,
        offset: 10,
        path: "C:\\music\\rev.wav",
        effects: effects(2, true),
      }),
    ]);
    const full = audioSchedule(doc, { start: 0, end: 6 }, []);
    expect(full.find((item) => item.clipId === "fast")).toMatchObject({
      startInExport: 1,
      sourceOffset: 10,
      duration: 4,
      gain: 1.5,
      speed: 2,
      reverse: false,
    });
    // Reverse slice starts at offset 10 at clip start -> high point 10 + 4*2 = 18.
    expect(full.find((item) => item.clipId === "rev")).toMatchObject({
      startInExport: 1,
      sourceOffset: 18,
      duration: 4,
      speed: 2,
      reverse: true,
    });

    // Range-clipped forward speed consumes source proportionally to the
    // timeline offset: slice starts 1 s into the clip -> 10 + 1*2 = 12.
    const clipped = audioSchedule(doc, { start: 2, end: 4 }, []);
    expect(clipped.find((item) => item.clipId === "fast")).toMatchObject({
      startInExport: 0,
      sourceOffset: 12,
      duration: 2,
      speed: 2,
    });
    // Reverse slice clipped at range start 2 (local 1 s): descending source
    // position is 10 + (4 - 1)*2 = 16.
    expect(clipped.find((item) => item.clipId === "rev")).toMatchObject({
      startInExport: 0,
      sourceOffset: 16,
      duration: 2,
      speed: 2,
      reverse: true,
    });
  });

  it("resolves paths from clip or media pool", () => {
    const item = clip({ id: "v", trackId: "video", kind: "video", mediaId: "m1" });
    expect(resolveClipPath(item, [])).toBeNull();
    expect(
      resolveClipPath(item, [{ id: "m1", name: "a", kind: "video", path: "C:\\m.mp4", duration: 1 }]),
    ).toBe("C:\\m.mp4");
    expect(resolveClipPath({ ...item, path: "C:\\direct.mp4" }, [])).toBe("C:\\direct.mp4");
  });

  it("returns content range from all clips", () => {
    const doc = docWith([
      clip({ id: "a", trackId: "video", kind: "video", start: 1, duration: 2 }),
      clip({ id: "b", trackId: "text", kind: "text", start: 4, duration: 1.5 }),
    ]);
    expect(contentRange(doc)).toEqual({ start: 0, end: 5.5 });
  });

  it("filters visual clips overlapping the range including text", () => {
    const doc = docWith([
      clip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 2 }),
      clip({ id: "b", trackId: "text", kind: "text", start: 3, duration: 2 }),
      clip({ id: "c", trackId: "audio", kind: "audio", start: 0, duration: 10 }),
    ]);
    expect(visualClipsInRange(doc, { start: 2, end: 3 }).map((item) => item.id)).toEqual([]);
    expect(visualClipsInRange(doc, { start: 1, end: 4 }).map((item) => item.id)).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("subtitle cue extraction", () => {
  it("parses timing lines with timecode strings and words", () => {
    const cues = cuesFromTimings([
      {
        id: "l1",
        text: "Я так хочу",
        words: [
          { text: "Я", start: "00:12.480", end: "00:12.640" },
          { text: "так", start: "00:12.640", end: "00:13.100" },
          { text: "хочу", start: "00:13.100", end: "00:14.020" },
        ],
      },
      { text: "Без слов", start: "01:00.000", end: "01:02.500" },
      { text: "Битое", words: [{ text: "x", start: "bad", end: "00:01.000" }] },
    ]);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toMatchObject({ start: 12.48, end: 14.02, text: "Я так хочу" });
    expect(cues[0].words).toHaveLength(3);
    expect(cues[1]).toMatchObject({ start: 60, end: 62.5, text: "Без слов" });
  });

  it("falls back to text clips and clips to range", () => {
    const doc = docWith([
      clip({
        id: "t1",
        trackId: "text",
        kind: "text",
        text: "Первая строка",
        start: 1,
        duration: 2,
      }),
      clip({
        id: "t2",
        trackId: "text",
        kind: "text",
        name: "Вторая",
        start: 4,
        duration: 2,
      }),
      clip({ id: "v", trackId: "video", kind: "video", start: 0, duration: 10 }),
    ]);
    const all = cuesFromTextClips(doc);
    expect(all.map((cue) => cue.text)).toEqual(["Первая строка", "Вторая"]);
    const clipped = cuesFromTextClips(doc, { start: 2, end: 5 });
    expect(clipped).toEqual([
      { start: 2, end: 3, text: "Первая строка", words: undefined },
      { start: 4, end: 5, text: "Вторая", words: undefined },
    ]);
  });

  it("prefers project timings over text clips", () => {
    const doc = docWith([
      clip({ id: "t1", trackId: "text", kind: "text", text: "Clip", start: 0, duration: 2 }),
    ]);
    const fromTimings = collectSubtitleCues({
      timeline: doc,
      timings: { lines: [{ text: "Timing", start: 1, end: 2 }] },
    });
    expect(fromTimings.map((cue) => cue.text)).toEqual(["Timing"]);
    const fromClips = collectSubtitleCues({ timeline: doc, timings: { lines: [] } });
    expect(fromClips.map((cue) => cue.text)).toEqual(["Clip"]);
  });

  it("prefers canonical TimelineDoc.lyrics over timings and text clips", () => {
    const doc = docWith([
      clip({ id: "t1", trackId: "text", kind: "text", text: "Clip", start: 0, duration: 2 }),
    ]);
    doc.lyrics = {
      version: 1,
      language: "ru",
      lines: [
        {
          id: "line-1",
          text: "Я так хочу",
          start: 12.48,
          end: 14.02,
          words: [
            { id: "w1", text: "Я", start: 12.48, end: 12.64 },
            { id: "w2", text: "так", start: 12.64, end: 13.1 },
            { id: "w3", text: "хочу", start: 13.1, end: 14.02 },
          ],
        },
        {
          id: "line-2",
          text: "Без слов",
          start: 20,
          end: 21.5,
          words: [],
        },
        {
          id: "line-empty",
          text: "   ",
          start: 30,
          end: 31,
          words: [],
        },
      ],
    };
    const state = {
      timeline: doc,
      timings: { lines: [{ text: "Legacy timing", start: 1, end: 2 }] },
    };
    const cues = collectSubtitleCues(state);
    expect(cues.map((cue) => cue.text)).toEqual(["Я так хочу", "Без слов"]);
    expect(cues[0]).toMatchObject({ start: 12.48, end: 14.02 });
    expect(cues[0].words).toHaveLength(3);
    expect(cues[1].words).toBeUndefined();

    const clipped = collectSubtitleCues(state, { start: 13, end: 20.5 });
    expect(clipped).toHaveLength(2);
    expect(clipped[0]).toMatchObject({ start: 13, end: 14.02, text: "Я так хочу" });
    expect(clipped[1]).toMatchObject({ start: 20, end: 20.5, text: "Без слов" });
  });

  it("converts canonical lyrics defensively", () => {
    expect(cuesFromLyricsDoc(undefined)).toEqual([]);
    const cues = cuesFromLyricsDoc({
      version: 1,
      lines: [
        {
          id: "broken",
          text: "Плохая",
          start: 5,
          end: 4,
          words: [],
        },
        {
          id: "words-only",
          text: "",
          start: 1,
          end: 2,
          words: [{ id: "w", text: "Слово", start: 1, end: 2 }],
        },
      ],
    });
    expect(cues).toHaveLength(1);
    expect(cues[0]).toMatchObject({ start: 1, end: 2, text: "Слово" });
  });

  it("resolves canonical lyric word timings for linked clips with fallback", () => {
    const doc = docWith([]);
    doc.lyrics = {
      version: 1,
      lines: [
        {
          id: "line-1",
          text: "Я так хочу",
          start: 5,
          end: 7,
          words: [
            { id: "w1", text: "Я", start: 5, end: 5.4 },
            { id: "w2", text: "так", start: 5.4, end: 6.2 },
            { id: "w3", text: "хочу", start: 6.2, end: 7 },
          ],
        },
      ],
    };
    const linked = clip({
      id: "t1",
      trackId: "text",
      kind: "text",
      text: "Я так хочу",
      start: 5.4,
      duration: 1.3,
      lyricLineId: "line-1",
      words: [{ text: "legacy", start: 0, end: 1 }],
    });
    const resolved = resolveClipWordTimings(linked, doc) ?? [];
    expect(resolved.map((word) => word.text)).toEqual(["так", "хочу"]);
    expect(resolved[0].start).toBeCloseTo(0, 9);
    expect(resolved[0].end).toBeCloseTo(0.8, 9);
    expect(resolved[1].start).toBeCloseTo(0.8, 9);
    expect(resolved[1].end).toBeCloseTo(1.3, 9);

    const legacyOnly = clip({
      id: "t2",
      trackId: "text",
      kind: "text",
      start: 0,
      duration: 2,
      lyricLineId: "missing",
      words: [{ text: "legacy", start: 0, end: 1 }],
    });
    expect(resolveClipWordTimings(legacyOnly, doc)).toEqual([
      { text: "legacy", start: 0, end: 1 },
    ]);
    expect(
      resolveClipWordTimings(clip({ id: "t3", trackId: "text", kind: "text" }), doc),
    ).toBeUndefined();
  });

  it("finds the active word at a clip-local time", () => {
    const words = [
      { text: "Я", start: 0, end: 0.2 },
      { text: "ТАК", start: 0.2, end: 0.6 },
    ];
    expect(activeWordAt(words, 0.1)).toBe(0);
    expect(activeWordAt(words, 0.2)).toBe(1);
    expect(activeWordAt(words, 0.9)).toBe(-1);
    expect(activeWordAt(undefined, 0.1)).toBe(-1);
  });
});

describe("active transitions at a timestamp", () => {
  function transitionDoc(overrides: Partial<Clip> = {}): TimelineDoc {
    return docWith([
      clip({
        id: "a",
        trackId: "video",
        kind: "video",
        start: 0,
        duration: 4,
        transition: { type: "crossfade", duration: 1, overlap: 1 },
      }),
      clip({
        id: "b",
        trackId: "video",
        kind: "video",
        start: 3,
        duration: 3,
        ...overrides,
      }),
    ]);
  }

  it("maps the blend window frame-accurately", () => {
    const doc = transitionDoc();
    expect(activeTransitionsAt(doc, 2.999)).toEqual([]);
    const start = activeTransitionsAt(doc, 3);
    expect(start).toHaveLength(1);
    expect(start[0]).toMatchObject({
      type: "crossfade",
      progress: 0,
      blendStart: 3,
      blendEnd: 4,
    });
    expect(start[0].from.id).toBe("a");
    expect(start[0].to.id).toBe("b");

    expect(activeTransitionsAt(doc, 3.25)[0].progress).toBeCloseTo(0.25, 9);
    expect(activeTransitionsAt(doc, 3.5)[0].progress).toBeCloseTo(0.5, 9);
    expect(activeTransitionsAt(doc, 3.999)[0].progress).toBeCloseTo(0.999, 6);
    // At the overlap end the transition is over and the pair is no longer active.
    expect(activeTransitionsAt(doc, 4)).toEqual([]);
    expect(activeTransitionsAt(doc, 5)).toEqual([]);
  });

  it("reaches progress 1 inside an overlap longer than the blend duration", () => {
    const doc = docWith([
      clip({
        id: "a",
        trackId: "video",
        kind: "video",
        start: 0,
        duration: 5,
        transition: { type: "dip-black", duration: 1, overlap: 3 },
      }),
      clip({ id: "b", trackId: "video", kind: "video", start: 2, duration: 4 }),
    ]);
    expect(activeTransitionsAt(doc, 2)[0].progress).toBe(0);
    expect(activeTransitionsAt(doc, 2.5)[0].progress).toBeCloseTo(0.5, 9);
    // Blend done at 3 s, but both clips still overlap until 5 s.
    expect(activeTransitionsAt(doc, 3)[0].progress).toBe(1);
    expect(activeTransitionsAt(doc, 4.5)[0].progress).toBe(1);
    expect(activeTransitionsAt(doc, 5)).toEqual([]);
  });

  it("skips transitions without overlap, without transition data or on hidden tracks", () => {
    const buttCut = docWith([
      clip({
        id: "a",
        trackId: "video",
        kind: "video",
        start: 0,
        duration: 2,
        transition: { type: "crossfade", duration: 0.5, overlap: 0.5 },
      }),
      clip({ id: "b", trackId: "video", kind: "video", start: 2, duration: 2 }),
    ]);
    expect(activeTransitionsAt(buttCut, 2)).toEqual([]);

    const noTransition = docWith([
      clip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 4 }),
      clip({ id: "b", trackId: "video", kind: "video", start: 3, duration: 3 }),
    ]);
    expect(activeTransitionsAt(noTransition, 3.5)).toEqual([]);

    const hidden = transitionDoc();
    hidden.tracks = hidden.tracks.map((track) =>
      track.id === "video" ? { ...track, hidden: true } : track,
    );
    expect(activeTransitionsAt(hidden, 3.5)).toEqual([]);

    const visible = transitionDoc();
    visible.clips[0] = {
      ...visible.clips[0],
      transition: { type: "unknown" as never, duration: 99, overlap: 1 },
    };
    const pair = activeTransitionsAt(visible, 3.5)[0];
    expect(pair.type).toBe("crossfade");
    expect(pair.progress).toBeCloseTo(0.5, 9);
  });
});
