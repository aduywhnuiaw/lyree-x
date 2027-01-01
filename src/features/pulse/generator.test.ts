import { describe, expect, it } from "vitest";
import {
  applyGeneratePlan,
  applyPulseGeneration,
  buildPulseCandidates,
  collectLyricLines,
  fillVideoGaps,
  generatePulsePlan,
  generateVariants,
  regeneratePulseSelection,
  togglePulseClipLock,
} from "./generator";
import { PULSE_PRESETS } from "./presets";
import { clipToLine } from "../text/adapter";
import type {
  GenerateRequest,
  LyricLine,
  PulseMedia,
  PulsePlan,
} from "./types";
import {
  defaultSettings,
  defaultTracks,
  emptyDoc,
  type Clip,
  type TimelineDoc,
} from "../timeline/types";

function makeDoc(): TimelineDoc {
  const doc = emptyDoc();
  doc.settings = { ...defaultSettings(), bpm: 120, beatsPerBar: 4, offset: 0, fps: 30 };
  doc.tracks = defaultTracks();
  doc.clips = [
    {
      id: "audio-1",
      trackId: "audio",
      kind: "audio",
      name: "track.mp3",
      path: "C:/media/track.mp3",
      start: 0,
      duration: 32,
      offset: 0,
      sourceDuration: 32,
      waveform: [0.1, 0.4, 0.2],
    },
  ];
  const sections = [
    { start: 0, end: 8, label: "intro", energy: 0.25 },
    { start: 8, end: 16, label: "verse", energy: 0.55 },
    { start: 16, end: 24, label: "chorus", energy: 0.92 },
    { start: 24, end: 32, label: "outro", energy: 0.38 },
  ];
  const energy = Array.from({ length: 64 }, (_, index) => {
    const time = index * 0.5;
    let rms = 0.3;
    if (time < 8) rms = 0.12 + 0.03 * Math.sin(index);
    else if (time < 16) rms = 0.35 + 0.08 * Math.cos(index / 2);
    else if (time < 24) rms = 0.8 + 0.12 * Math.sin(index);
    else rms = 0.28 + 0.05 * Math.cos(index);
    return {
      time,
      rms,
      low: rms * 0.8,
      mid: rms * 0.6,
      high: rms * 0.4,
      spectralFlux: rms * 0.2,
    };
  });
  doc.analysisClipId = "audio-1";
  doc.analysis = {
    bpm: 120,
    confidence: 0.91,
    offset: 0,
    beatsPerBar: 4,
    duration: 32,
    beats: Array.from({ length: 64 }, (_, index) => index * 0.5),
    downbeats: Array.from({ length: 16 }, (_, index) => index * 2),
    onsets: [1.25, 4.5, 7.25, 10.0, 13.75, 16.5, 20.25, 24.0, 28.25],
    energy,
    sections,
  };
  return doc;
}

function makeMedia(): PulseMedia[] {
  return [
    {
      id: "a-dark-slow",
      name: "dark_calm_tripod_01.mp4",
      kind: "video",
      path: "C:/media/a.mp4",
      duration: 20,
      scenes: [4, 9, 14],
      thumbnail: "a.jpg",
    },
    {
      id: "b-bright-sport",
      name: "bright_sport_run_02.mp4",
      kind: "video",
      path: "C:/media/b.mp4",
      duration: 24,
      scenes: [3, 6.5, 10, 15, 20],
      favorite: true,
    },
    {
      id: "c-warm-sunset",
      name: "warm_sunset_gold_03.mp4",
      kind: "video",
      path: "C:/media/c.mp4",
      duration: 18,
      scenes: [5, 11],
    },
    {
      id: "d-cool-blue",
      name: "cool_blue_water_slow_04.mp4",
      kind: "video",
      path: "C:/media/d.mp4",
      duration: 30,
      scenes: [4, 8, 12, 16, 20, 25],
    },
    {
      id: "e-night-fast",
      name: "night_fast_action_05.mp4",
      kind: "video",
      path: "C:/media/e.mp4",
      duration: 22,
      scenes: [3, 7, 12, 18],
    },
    {
      id: "f-still",
      name: "white_day_photo.png",
      kind: "image",
      path: "C:/media/f.png",
      duration: null,
      thumbnail: "f.png",
    },
    {
      id: "g-banned",
      name: "banned_clip.mp4",
      kind: "video",
      path: "C:/media/g.mp4",
      duration: 15,
      scenes: [5, 10],
      banned: true,
    },
  ];
}

function baseRequest(overrides: Partial<GenerateRequest> = {}): GenerateRequest {
  return {
    seed: 4821,
    preset: "balanced",
    mode: "auto",
    media: makeMedia(),
    ...overrides,
  };
}

function videoClips(doc: TimelineDoc): Clip[] {
  const video = doc.tracks.find((track) => track.kind === "video");
  if (!video) {
    return [];
  }
  return doc.clips
    .filter((clip) => clip.trackId === video.id)
    .sort((left, right) => left.start - right.start);
}

function expectContiguous(clips: Clip[], start: number, end: number): void {
  expect(clips.length).toBeGreaterThan(0);
  expect(clips[0].start).toBeCloseTo(start, 4);
  let cursor = clips[0].start;
  for (const clip of clips) {
    expect(clip.start).toBeCloseTo(cursor, 4);
    expect(clip.duration).toBeGreaterThan(0);
    cursor = clip.start + clip.duration;
  }
  expect(cursor).toBeCloseTo(end, 4);
}

function signature(plan: PulsePlan): string {
  return plan.slots
    .map((slot) => `${slot.start.toFixed(2)}@${slot.assetId}:${slot.sourceStart.toFixed(2)}`)
    .join("|");
}

function canonicalLyricsFixture(lines: LyricLine[]) {
  return {
    version: 1 as const,
    lines: lines.map((line, lineIndex) => ({
      id: `line-${lineIndex}`,
      text: line.text,
      start: line.start,
      end: line.end,
      words: (line.words ?? []).map((word, wordIndex) => ({
        id: `w-${lineIndex}-${wordIndex}`,
        text: word.text,
        start: word.start,
        end: word.end,
      })),
    })),
  };
}

function lyricFixture(): LyricLine[] {
  const lines: LyricLine[] = [
    {
      text: "Я так хочу",
      start: 2.0,
      end: 4.2,
      words: [
        { text: "Я", start: 2.0, end: 2.45 },
        { text: "так", start: 2.45, end: 3.05 },
        { text: "хочу", start: 3.05, end: 4.2 },
      ],
    },
    {
      text: "Бегать по краю",
      start: 5.9,
      end: 8.35,
      words: [
        { text: "Бегать", start: 5.9, end: 6.7 },
        { text: "по", start: 6.7, end: 7.15 },
        { text: "краю", start: 7.15, end: 8.35 },
      ],
    },
    {
      text: "И снова в ночь",
      start: 10.45,
      end: 12.9,
      words: [
        { text: "И", start: 10.45, end: 10.8 },
        { text: "снова", start: 10.8, end: 11.65 },
        { text: "в ночь", start: 11.65, end: 12.9 },
      ],
    },
    {
      text: "Я так хочу",
      start: 14.6,
      end: 17.1,
      words: [
        { text: "Я", start: 14.6, end: 15.0 },
        { text: "так", start: 15.0, end: 15.7 },
        { text: "хочу", start: 15.7, end: 17.1 },
      ],
    },
    {
      text: "Город спит",
      start: 19.35,
      end: 21.9,
      words: [
        { text: "Город", start: 19.35, end: 20.3 },
        { text: "спит", start: 20.3, end: 21.9 },
      ],
    },
    {
      text: "А мы горим",
      start: 24.2,
      end: 26.8,
      words: [
        { text: "А", start: 24.2, end: 24.5 },
        { text: "мы", start: 24.5, end: 25.0 },
        { text: "горим", start: 25.0, end: 26.8 },
      ],
    },
  ];
  return lines;
}

describe("pulse generator — determinism and validity", () => {
  it("same seed + same inputs yields identical plan and clips", () => {
    const doc = makeDoc();
    const request = baseRequest();
    const planA = generatePulsePlan(doc, request);
    const planB = generatePulsePlan(doc, request);
    expect(planA).toEqual(planB);
    expect(planA.slots.length).toBeGreaterThan(4);

    const docA = applyGeneratePlan(doc, planA, request.media, request);
    const docB = applyGeneratePlan(doc, planB, request.media, request);
    expect(docA.clips).toEqual(docB.clips);
    expect(docA.pulse).toEqual(docB.pulse);
    expect(docA.generate).toEqual(docB.generate);
  });

  it("different seeds change the structure", () => {
    const doc = makeDoc();
    const a = generatePulsePlan(doc, baseRequest({ seed: 100 }));
    const b = generatePulsePlan(doc, baseRequest({ seed: 101 }));
    expect(signature(a)).not.toBe(signature(b));
  });

  it("produces a valid editable TimelineDoc with normal clips on normal tracks", () => {
    const doc = makeDoc();
    const request = baseRequest({ lyricLines: lyricFixture() });
    const next = applyPulseGeneration(doc, request);

    const trackIds = new Set(next.tracks.map((track) => track.id));
    const clipIds = new Set<string>();
    for (const clip of next.clips) {
      expect(trackIds.has(clip.trackId)).toBe(true);
      expect(Number.isFinite(clip.start)).toBe(true);
      expect(Number.isFinite(clip.duration)).toBe(true);
      expect(clip.start).toBeGreaterThanOrEqual(0);
      expect(clip.duration).toBeGreaterThan(0);
      expect(clipIds.has(clip.id)).toBe(false);
      clipIds.add(clip.id);
      const track = next.tracks.find((candidate) => candidate.id === clip.trackId);
      if (track?.kind === "video") {
        expect(["video", "image"]).toContain(clip.kind);
      } else if (track?.kind === "text") {
        expect(clip.kind).toBe("text");
      } else if (track?.kind === "audio") {
        expect(clip.kind).toBe("audio");
      }
    }
    // Audio track is preserved untouched.
    const audio = next.clips.find((clip) => clip.kind === "audio");
    expect(audio).toEqual(doc.clips[0]);
    // Text clips were generated from lyric lines (empty text track).
    const textClips = next.clips.filter((clip) => clip.kind === "text");
    expect(textClips.length).toBeGreaterThan(3);
    expect(textClips.some((clip) => clip.text === "Я так хочу")).toBe(true);
    expect(textClips[0].words?.length).toBeGreaterThan(0);
    // Serializes to plain JSON (project save compatibility).
    const roundTrip = JSON.parse(JSON.stringify(next)) as TimelineDoc;
    expect(roundTrip.clips.length).toBe(next.clips.length);
    expect(next.pulse?.points.length).toBeGreaterThan(0);
    expect(next.generate?.seed).toBe(request.seed);
    expect(next.generate?.preset).toBe("balanced");
  });

  it("writes Stage 6-compatible relative word timings on fallback text clips", () => {
    const doc = makeDoc();
    const lyrics = lyricFixture();
    const next = applyPulseGeneration(
      doc,
      baseRequest({ seed: 48, lyricLines: lyrics }),
    );
    const firstLine = lyrics[0];
    const clip = next.clips.find(
      (candidate) => candidate.kind === "text" && candidate.text === firstLine.text,
    );
    expect(clip).toBeDefined();
    if (!clip) {
      return;
    }
    expect(clip.lyricLineId).toBeUndefined();
    expect(clip.words?.length).toBe(firstLine.words?.length);
    // Stage 6 interprets clip.words relative to clip.start and within duration.
    for (const word of clip.words ?? []) {
      expect(word.start).toBeGreaterThanOrEqual(0);
      expect(word.end).toBeLessThanOrEqual(clip.duration + 1e-4);
      expect(word.end).toBeGreaterThan(word.start);
    }
    expect(clip.words).toEqual([
      { text: "Я", start: 0, end: 0.45 },
      { text: "так", start: 0.45, end: 1.05 },
      { text: "хочу", start: 1.05, end: 2.2 },
    ]);
    // Round-trips through Stage 6's adapter to the original absolute timings.
    const line = clipToLine(clip);
    expect(line.words?.map((word) => ({ text: word.text, start: Math.round(word.start * 1000) / 1000, end: Math.round(word.end * 1000) / 1000 }))).toEqual(
      firstLine.words,
    );
  });

  it("keeps existing text clips instead of regenerating them", () => {
    const doc = makeDoc();
    doc.clips.push({
      id: "existing-text",
      trackId: "text",
      kind: "text",
      name: "Existing line",
      text: "Existing line",
      start: 3,
      duration: 2,
      offset: 0,
    });
    const next = applyPulseGeneration(doc, baseRequest());
    const textClips = next.clips.filter((clip) => clip.kind === "text");
    expect(textClips).toHaveLength(1);
    expect(textClips[0].id).toBe("existing-text");
  });

  it("links generated text clips to canonical lyrics and preserves styled existing clips", () => {
    const doc = makeDoc();
    const canonical = canonicalLyricsFixture(lyricFixture());
    doc.lyrics = canonical;

    const next = applyPulseGeneration(doc, baseRequest({ seed: 33 }));
    const textClips = next.clips.filter((clip) => clip.kind === "text");
    const canonicalIds = new Set(canonical.lines.map((line) => line.id));
    expect(textClips.length).toBeGreaterThan(3);
    for (const clip of textClips) {
      expect(clip.lyricLineId).toBeDefined();
      expect(canonicalIds.has(clip.lyricLineId ?? "")).toBe(true);
      // Linked clips follow Stage 5 lyrics; no duplicated word list is stored.
      expect(clip.words).toBeUndefined();
    }
    const firstLineClip = textClips.find((clip) => clip.lyricLineId === "line-0");
    expect(firstLineClip?.start).toBeCloseTo(2, 4);
    expect(firstLineClip?.duration).toBeCloseTo(2.2, 4);
    expect(firstLineClip?.text).toBe("Я так хочу");

    // Existing text clips keep Stage 5 links and unknown Stage 6 style fields.
    const styledClip = {
      id: "styled-text",
      trackId: "text",
      kind: "text",
      name: "Styled line",
      text: "Styled line",
      start: 2,
      duration: 2.2,
      offset: 0,
      lyricLineId: "line-0",
      locked: false,
      textStyle: "neon",
      wordTimings: [
        { text: "Styled", start: 0, end: 0.9 },
        { text: "line", start: 0.9, end: 2.2 },
      ],
      customStage6Field: "keep-me",
    } as unknown as Clip;
    doc.clips.push(styledClip);
    const preservedDoc = applyPulseGeneration(doc, baseRequest({ seed: 34 }));
    const styled = preservedDoc.clips.find((clip) => clip.id === "styled-text");
    expect(styled).toEqual(styledClip);
    expect((styled as Clip).textStyle).toBe("neon");
    expect((styled as Clip).wordTimings).toEqual([
      { text: "Styled", start: 0, end: 0.9 },
      { text: "line", start: 0.9, end: 2.2 },
    ]);
    expect((styled as unknown as { customStage6Field?: unknown }).customStage6Field).toBe(
      "keep-me",
    );
    const preservedTextClips = preservedDoc.clips.filter((clip) => clip.kind === "text");
    // The styled clip is kept as-is and missing canonical lines get linked clips;
    // the already-linked line-0 is not duplicated.
    expect(preservedTextClips).toHaveLength(canonical.lines.length);
    expect(preservedTextClips.filter((clip) => clip.lyricLineId === "line-0")).toHaveLength(1);
    for (const clip of preservedTextClips) {
      if (clip.id === "styled-text") {
        continue;
      }
      expect(clip.lyricLineId).toBeDefined();
      expect(canonicalIds.has(clip.lyricLineId ?? "")).toBe(true);
    }
    // Canonical lyrics themselves are untouched by generation.
    expect(preservedDoc.lyrics).toEqual(canonical);
  });
});

describe("pulse generator — cut placement", () => {
  it("leaves no gaps and no overlaps across the target range", () => {
    const doc = makeDoc();
    for (const preset of ["calm", "balanced", "hype"] as const) {
      const request = baseRequest({ preset, seed: 77 });
      const plan = generatePulsePlan(doc, request);
      const next = applyGeneratePlan(doc, plan, request.media, request);
      expectContiguous(videoClips(next), plan.range.start, plan.range.end);
      // Slots themselves are contiguous too.
      expectContiguous(
        plan.slots.map((slot) => ({
          id: `s${slot.index}`,
          trackId: "video",
          kind: slot.kind,
          name: slot.name,
          start: slot.start,
          duration: slot.duration,
          offset: 0,
        })),
        plan.range.start,
        plan.range.end,
      );
    }
  });

  it("places internal cuts on the grid or on onsets/section boundaries", () => {
    const doc = makeDoc();
    const plan = generatePulsePlan(doc, baseRequest({ preset: "balanced", seed: 42 }));
    const beat = 0.5;
    const onsets = doc.analysis?.onsets ?? [];
    const boundaries = (doc.analysis?.sections ?? []).map((section) => section.start);
    const internal = plan.slots.slice(1).map((slot) => slot.start);
    expect(internal.length).toBeGreaterThan(5);
    for (const cut of internal) {
      const onGrid = Math.abs(cut / (beat / 2) - Math.round(cut / (beat / 2))) * (beat / 2) < 0.02;
      const onOnset = onsets.some((onset) => Math.abs(onset - cut) < 0.02);
      const onSection = boundaries.some((boundary) => Math.abs(boundary - cut) < 0.02);
      expect(onGrid || onOnset || onSection).toBe(true);
    }
  });

  it("respects min/max shot lengths across presets and seeds", () => {
    const doc = makeDoc();
    for (const preset of ["calm", "balanced", "hype"] as const) {
      const bounds = PULSE_PRESETS[preset];
      for (const seed of [1, 7, 19, 4821, 99000]) {
        const plan = generatePulsePlan(doc, baseRequest({ preset, seed }));
        expect(plan.minShot).toBe(bounds.minShot);
        expect(plan.maxShot).toBe(bounds.maxShot);
        expect(plan.slots.length).toBeGreaterThan(2);
        for (const slot of plan.slots) {
          expect(slot.duration).toBeGreaterThanOrEqual(plan.minShot - 0.03);
          expect(slot.duration).toBeLessThanOrEqual(plan.maxShot + 0.03);
        }
      }
    }
  });

  it("uses higher cut density for Hype than Calm and follows energy", () => {
    const doc = makeDoc();
    const calm = generatePulsePlan(doc, baseRequest({ preset: "calm", seed: 55 }));
    const hype = generatePulsePlan(doc, baseRequest({ preset: "hype", seed: 55 }));
    expect(hype.slots.length).toBeGreaterThan(calm.slots.length * 2);
    expect(hype.slots.length).toBeGreaterThan(15);
    // Chorus (16..24s) is cut denser than intro (0..8s) for Balanced.
    const balanced = generatePulsePlan(doc, baseRequest({ preset: "balanced", seed: 55 }));
    const introShots = balanced.slots.filter((slot) => slot.start < 8).length;
    const chorusShots = balanced.slots.filter((slot) => slot.start >= 16 && slot.start < 24).length;
    expect(chorusShots / 8).toBeGreaterThan(introShots / 8);
  });

  it("can target a single analysis section", () => {
    const doc = makeDoc();
    // Chorus = section index 2 -> 16..24s.
    const plan = generatePulsePlan(doc, baseRequest({ sectionIndex: 2, seed: 8 }));
    expect(plan.range.start).toBeCloseTo(16, 4);
    expect(plan.range.end).toBeCloseTo(24, 4);
    expect(plan.slots[0].start).toBeCloseTo(16, 3);
    const last = plan.slots[plan.slots.length - 1];
    expect(last.start + last.duration).toBeCloseTo(24, 3);
  });

  it("never cuts mid-word and prefers lyric line boundaries", () => {
    const doc = makeDoc();
    const lyrics = lyricFixture();
    for (const preset of ["calm", "balanced", "hype"] as const) {
      for (const seed of [3, 4821, 90210]) {
        const plan = generatePulsePlan(
          doc,
          baseRequest({ preset, seed, lyricLines: lyrics }),
        );
        const words = lyrics.flatMap((line) => line.words ?? []);
        for (const slot of plan.slots) {
          const cut = slot.start;
          if (cut <= plan.range.start + 0.01) {
            continue;
          }
          for (const word of words) {
            const inside =
              cut > word.start + 0.02 && cut < word.end - 0.02;
            expect(inside, `${preset}/${seed} cut ${cut} inside ${word.text}`).toBe(false);
          }
        }
      }
    }

    // With lines placed near expected cuts, some cuts land on line boundaries.
    const plan = generatePulsePlan(
      doc,
      baseRequest({ preset: "balanced", seed: 4821, lyricLines: lyrics }),
    );
    const lineBoundaries = lyrics.flatMap((line) => [line.start, line.end]);
    const internalCuts = plan.slots.slice(1).map((slot) => slot.start);
    const onLine = internalCuts.filter((cut) =>
      lineBoundaries.some((boundary) => Math.abs(boundary - cut) < 0.005),
    );
    expect(onLine.length).toBeGreaterThanOrEqual(3);
  });

  it("reads canonical Stage 5 doc.lyrics first, before defensive fallbacks", () => {
    const doc = makeDoc();
    const canonical = canonicalLyricsFixture(lyricFixture());
    doc.lyrics = canonical;
    const extra: LyricLine[] = [
      {
        text: "Fallback line",
        start: 0,
        end: 1,
        words: [{ text: "Fallback", start: 0, end: 1 }],
      },
    ];

    const lines = collectLyricLines(doc, extra);
    expect(lines).toHaveLength(canonical.lines.length);
    expect(lines[0].id).toBe("line-0");
    expect(lines[0].text).toBe("Я так хочу");
    expect(lines[0].start).toBeCloseTo(2, 6);
    expect(lines[0].end).toBeCloseTo(4.2, 6);
    expect(lines[0].words?.[0]).toEqual({
      id: "w-0-0",
      text: "Я",
      start: 2,
      end: 2.45,
    });

    // The fallback timings are ignored when canonical lyrics exist.
    const plan = generatePulsePlan(
      doc,
      baseRequest({ seed: 4821, lyricLines: extra }),
    );
    const words = canonical.lines.flatMap((line) => line.words);
    for (const slot of plan.slots.slice(1)) {
      for (const word of words) {
        expect(
          slot.start > word.start + 0.02 && slot.start < word.end - 0.02,
          `cut ${slot.start} inside canonical word ${word.text}`,
        ).toBe(false);
      }
    }
    const lineBoundaries = canonical.lines.flatMap((line) => [line.start, line.end]);
    const onLine = plan.slots
      .slice(1)
      .filter((slot) =>
        lineBoundaries.some((boundary) => Math.abs(boundary - slot.start) < 0.005),
      );
    expect(onLine.length).toBeGreaterThanOrEqual(3);
  });

  it("handles canonical line-only timings without freezing min/max shot length", () => {
    const doc = makeDoc();
    doc.lyrics = {
      version: 1,
      lines: [
        {
          id: "long-line",
          text: "Очень длинная строка без слов",
          start: 2,
          end: 22,
          words: [
            {
              id: "long-word",
              text: "Очень длинная строка без слов",
              start: 2,
              end: 22,
            },
          ],
        },
      ],
    };
    const plan = generatePulsePlan(doc, baseRequest({ seed: 10 }));
    expect(plan.slots.length).toBeGreaterThan(5);
    for (const slot of plan.slots) {
      expect(slot.duration).toBeGreaterThanOrEqual(plan.minShot - 0.03);
      expect(slot.duration).toBeLessThanOrEqual(plan.maxShot + 0.03);
    }
    const next = applyPulseGeneration(doc, baseRequest({ seed: 10 }));
    expectContiguous(videoClips(next), 0, 32);
  });

  it("reads text clips and optional words defensively", () => {
    const doc = makeDoc();
    doc.clips.push({
      id: "t1",
      trackId: "text",
      kind: "text",
      name: "Line one",
      text: "Line one",
      start: 4,
      duration: 3,
      offset: 0,
      words: [
        { text: "Line", start: 0, end: 1.2 },
        { text: "one", start: 1.2, end: 2.8 },
      ],
    });
    const lines = collectLyricLines(doc);
    expect(lines).toHaveLength(1);
    expect(lines[0].start).toBe(4);
    expect(lines[0].end).toBe(7);
    expect(lines[0].words).toEqual([
      { text: "Line", start: 4, end: 5.2 },
      { text: "one", start: 5.2, end: 6.8 },
    ]);

    // Explicit doc.lyricLines take precedence and never cut mid-word.
    doc.lyricLines = lyricFixture();
    const plan = generatePulsePlan(doc, baseRequest({ seed: 5 }));
    const words = (doc.lyricLines ?? []).flatMap((line) => line.words ?? []);
    for (const slot of plan.slots.slice(1)) {
      for (const word of words) {
        expect(slot.start > word.start + 0.02 && slot.start < word.end - 0.02).toBe(false);
      }
    }
  });
});

describe("pulse generator — shot matching and diversity", () => {
  it("never selects banned media and honors favorite ids", () => {
    const doc = makeDoc();
    const plan = generatePulsePlan(
      doc,
      baseRequest({ seed: 31, mode: "scenes" }),
    );
    expect(plan.slots.some((slot) => slot.assetId === "g-banned")).toBe(false);
    const pool = buildPulseCandidates(doc, baseRequest({ mode: "scenes" }), "scenes", 1.2, 3.5);
    expect(pool.every((candidate) => candidate.assetId !== "g-banned")).toBe(true);
    expect(pool.some((candidate) => candidate.favorite)).toBe(true);

    const bannedViaRequest = generatePulsePlan(
      doc,
      baseRequest({ seed: 31, bannedIds: ["b-bright-sport"] }),
    );
    expect(bannedViaRequest.slots.some((slot) => slot.assetId === "b-bright-sport")).toBe(false);
  });

  it("avoids repeating the same asset on adjacent shots when alternatives exist", () => {
    const doc = makeDoc();
    for (const preset of ["calm", "balanced", "hype"] as const) {
      const plan = generatePulsePlan(doc, baseRequest({ preset, seed: 12 }));
      for (let index = 1; index < plan.slots.length; index += 1) {
        expect(plan.slots[index].assetId).not.toBe(plan.slots[index - 1].assetId);
      }
    }
  });

  it("matches high-motion footage to high-energy sections", () => {
    const doc = makeDoc();
    const media: PulseMedia[] = [
      { id: "low-1", name: "still_a.mp4", kind: "video", duration: 30, metadata: { motion: 0.05, brightness: 0.4, color: 0.4 } },
      { id: "low-2", name: "still_b.mp4", kind: "video", duration: 30, metadata: { motion: 0.1, brightness: 0.45, color: 0.45 } },
      { id: "high-1", name: "fast_a.mp4", kind: "video", duration: 30, metadata: { motion: 0.95, brightness: 0.75, color: 0.6 } },
      { id: "high-2", name: "fast_b.mp4", kind: "video", duration: 30, metadata: { motion: 0.9, brightness: 0.8, color: 0.55 } },
    ];
    const average = (values: number[]) =>
      values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
    const hype = generatePulsePlan(doc, baseRequest({ preset: "hype", seed: 21, media }));
    const calm = generatePulsePlan(doc, baseRequest({ preset: "calm", seed: 21, media }));
    expect(average(hype.slots.map((slot) => slot.metadata.motion))).toBeGreaterThan(
      average(calm.slots.map((slot) => slot.metadata.motion)),
    );
  });
});

describe("pulse generator — long video modes", () => {
  it("beat-slices a long video without scenes and varies source offsets", () => {
    const doc = makeDoc();
    const media: PulseMedia[] = [
      { id: "long", name: "long_mix.mp4", kind: "video", duration: 60 },
    ];
    const request = baseRequest({ media, mode: "auto", seed: 9 });
    const plan = generatePulsePlan(doc, request);
    expect(plan.mode).toBe("beat-slice");
    expect(plan.candidateCount).toBeGreaterThan(10);
    expect(plan.slots.length).toBeGreaterThan(8);
    const offsets = new Set(plan.slots.map((slot) => slot.sourceStart.toFixed(2)));
    expect(offsets.size).toBeGreaterThan(2);
    // All clips stay inside the source duration.
    for (const slot of plan.slots) {
      expect(slot.sourceStart + slot.duration).toBeLessThanOrEqual(60 + 0.05);
    }
  });

  it("uses scenes when present in auto and explicit scenes mode", () => {
    const doc = makeDoc();
    const media: PulseMedia[] = [
      { id: "long", name: "long_scenes.mp4", kind: "video", duration: 40, scenes: [5, 12, 20, 28] },
    ];
    const autoPlan = generatePulsePlan(doc, baseRequest({ media, mode: "auto" }));
    expect(autoPlan.mode).toBe("scenes");
    const pool = buildPulseCandidates(doc, baseRequest({ media }), "scenes", 1.2, 3.5);
    expect(pool.map((candidate) => candidate.sourceStart)).toEqual([0, 5, 12, 20, 28]);

    const slicePlan = generatePulsePlan(doc, baseRequest({ media, mode: "beat-slice" }));
    expect(slicePlan.mode).toBe("beat-slice");
    expect(slicePlan.candidateCount).toBeGreaterThan(pool.length);
  });
});

describe("pulse generator — locks, variants, gaps, selection", () => {
  it("preserves locked clips and regenerates around them with no gaps", () => {
    const doc = makeDoc();
    const firstRequest = baseRequest({ seed: 500 });
    const firstPlan = generatePulsePlan(doc, firstRequest);
    const firstDoc = applyGeneratePlan(doc, firstPlan, firstRequest.media, firstRequest);
    const clips = videoClips(firstDoc);
    expect(clips.length).toBeGreaterThan(4);
    const lockedClip = clips[Math.floor(clips.length / 2)];
    const lockedDoc = togglePulseClipLock(firstDoc, lockedClip.id);
    expect(lockedDoc.clips.find((clip) => clip.id === lockedClip.id)?.locked).toBe(true);

    const secondRequest = baseRequest({ seed: 501 });
    const secondPlan = generatePulsePlan(lockedDoc, secondRequest);
    expect(secondPlan.lockedIntervals).toHaveLength(1);
    const secondDoc = applyGeneratePlan(lockedDoc, secondPlan, secondRequest.media, secondRequest);

    const preserved = secondDoc.clips.find((clip) => clip.id === lockedClip.id);
    expect(preserved).toEqual({ ...lockedClip, locked: true });
    const regenerated = videoClips(secondDoc);
    expectContiguous(regenerated, 0, 32);
    const lockedStart = lockedClip.start;
    const lockedEnd = lockedClip.start + lockedClip.duration;
    for (const clip of regenerated) {
      if (clip.id === lockedClip.id) {
        continue;
      }
      const clipEnd = clip.start + clip.duration;
      const overlaps = clip.start < lockedEnd - 1e-4 && clipEnd > lockedStart + 1e-4;
      expect(overlaps).toBe(false);
    }
    // Adjacent generated shots still meet the locked clip exactly.
    const before = regenerated.filter((clip) => clip.id !== lockedClip.id && clip.start < lockedStart);
    const after = regenerated.filter((clip) => clip.id !== lockedClip.id && clip.start >= lockedEnd);
    if (before.length > 0) {
      const lastBefore = before[before.length - 1];
      expect(lastBefore.start + lastBefore.duration).toBeCloseTo(lockedStart, 3);
    }
    if (after.length > 0) {
      expect(after[0].start).toBeCloseTo(lockedEnd, 3);
    }
  });

  it("generates distinct variants for successive seeds", () => {
    const doc = makeDoc();
    const variants = generateVariants(doc, baseRequest({ seed: 700 }), 4);
    expect(variants).toHaveLength(4);
    expect(variants.map((variant) => variant.seed)).toEqual([700, 701, 702, 703]);
    const signatures = new Set(variants.map((variant) => signature(variant.plan)));
    expect(signatures.size).toBeGreaterThanOrEqual(3);
    expect(variants[0].plan).toEqual(generatePulsePlan(doc, baseRequest({ seed: 700 })));
  });

  it("fills video gaps without touching existing clips", () => {
    const doc = makeDoc();
    const request = baseRequest({ seed: 800 });
    const firstPlan = generatePulsePlan(doc, request);
    const firstDoc = applyGeneratePlan(doc, firstPlan, request.media, request);
    const clips = videoClips(firstDoc);
    expect(clips.length).toBeGreaterThan(4);
    // Remove two clips in the middle to create gaps.
    const removed = [clips[2].id, clips[3].id];
    const gapStart = clips[2].start;
    const gapEnd = clips[3].start + clips[3].duration;
    const gapped: TimelineDoc = {
      ...firstDoc,
      clips: firstDoc.clips.filter((clip) => !removed.includes(clip.id)),
    };
    expect(videoClips(gapped)).toHaveLength(clips.length - 2);

    const filled = fillVideoGaps(gapped, baseRequest({ seed: 801 }));
    const after = videoClips(filled);
    expectContiguous(after, 0, 32);
    // Existing kept clips are untouched.
    for (const clip of videoClips(gapped)) {
      expect(after.some((candidate) => candidate.id === clip.id)).toBe(true);
      expect(filled.clips.find((candidate) => candidate.id === clip.id)).toEqual(clip);
    }
    const added = filled.clips.filter(
      (clip) => !gapped.clips.some((existing) => existing.id === clip.id),
    );
    expect(added.length).toBeGreaterThan(0);
    for (const clip of added) {
      expect(clip.start).toBeGreaterThanOrEqual(gapStart - 0.01);
      expect(clip.start + clip.duration).toBeLessThanOrEqual(gapEnd + 0.01);
    }
  });

  it("returns unchanged doc when there are no gaps", () => {
    const doc = makeDoc();
    const request = baseRequest({ seed: 802 });
    const first = applyPulseGeneration(doc, request);
    expect(fillVideoGaps(first, baseRequest({ seed: 803 }))).toBe(first);
  });

  it("regenerates only selected clips and keeps their slots", () => {
    const doc = makeDoc();
    const request = baseRequest({ seed: 900 });
    const first = applyPulseGeneration(doc, request);
    const clips = videoClips(first);
    const target = clips[2];
    const untouched = clips.filter((clip) => clip.id !== target.id);
    const next = regeneratePulseSelection(first, [target.id], {
      ...request,
      seed: 901,
    });
    const updated = videoClips(next).find((clip) => clip.id === target.id);
    expect(updated).toBeDefined();
    expect(updated?.start).toBeCloseTo(target.start, 5);
    expect(updated?.duration).toBeCloseTo(target.duration, 5);
    expect(
      updated?.mediaId !== target.mediaId || updated?.offset !== target.offset,
    ).toBe(true);
    for (const clip of untouched) {
      expect(next.clips.find((candidate) => candidate.id === clip.id)).toEqual(clip);
    }
    // Selecting a locked clip does nothing.
    const lockedNext = togglePulseClipLock(next, target.id);
    const noop = regeneratePulseSelection(lockedNext, [target.id], {
      ...request,
      seed: 902,
    });
    expect(noop).toBe(lockedNext);
    // Empty selection does nothing.
    expect(regeneratePulseSelection(first, [], request)).toBe(first);
  });

  it("returns input doc unchanged when no visual media is available", () => {
    const doc = makeDoc();
    const request = baseRequest({
      media: [{ id: "audio-only", name: "track.mp3", kind: "audio", duration: 32 }],
    });
    const plan = generatePulsePlan(doc, request);
    expect(plan.slots).toHaveLength(0);
    expect(applyGeneratePlan(doc, plan, request.media, request)).toBe(doc);
    expect(applyPulseGeneration(doc, request)).toBe(doc);
  });
});
