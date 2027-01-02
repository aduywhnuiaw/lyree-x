import { describe, expect, it } from "vitest";
import { emptyDoc, type Clip, type TimelineDoc } from "../timeline/types";
import {
  buildExportPlan,
  buildNativePlan,
  buildOverlayPlan,
  exportDuration,
  frameCountForRange,
  frameTimestamp,
  normalizeOutputPath,
  validateExportRequest,
} from "./plan";
import { h264CodecString, getPreset } from "./presets";
import type { ExportRequest, ProjectStateLike } from "./types";

function sampleDoc(): TimelineDoc {
  const doc = emptyDoc();
  const video: Clip = {
    id: "v1",
    trackId: "video",
    kind: "video",
    name: "clip.mp4",
    start: 1,
    duration: 4,
    offset: 2,
    path: "C:\\media\\clip.mp4",
  };
  const text: Clip = {
    id: "t1",
    trackId: "text",
    kind: "text",
    name: "Line",
    text: "Я ТАК ХОЧУ",
    start: 2,
    duration: 2,
    offset: 0,
    words: [
      { text: "Я", start: 0, end: 0.2 },
      { text: "ТАК", start: 0.2, end: 0.6 },
      { text: "ХОЧУ", start: 0.6, end: 1.5 },
    ],
  };
  const audio: Clip = {
    id: "a1",
    trackId: "audio",
    kind: "audio",
    name: "track.wav",
    start: 0.5,
    duration: 6,
    offset: 1,
    path: "C:\\media\\track.wav",
  };
  doc.clips = [text, video, audio];
  return doc;
}

function sampleState(): ProjectStateLike {
  return {
    version: 1,
    media: [],
    timeline: sampleDoc(),
    timings: null,
  };
}

describe("export planning math", () => {
  it("computes frame counts without float drift", () => {
    expect(frameCountForRange({ start: 0, end: 5 }, 30)).toBe(150);
    expect(frameCountForRange({ start: 0, end: 5 }, 60)).toBe(300);
    expect(frameCountForRange({ start: 0, end: 0.1 }, 60)).toBe(6);
    expect(frameCountForRange({ start: 1, end: 3.5 }, 30)).toBe(75);
    expect(frameCountForRange({ start: 0, end: 3.01 }, 30)).toBe(91);
    expect(frameCountForRange({ start: 2, end: 2 }, 30)).toBe(0);
    expect(exportDuration({ start: 0, end: 5 }, 30)).toBeCloseTo(5, 10);
  });

  it("maps frame index to absolute timeline timestamps", () => {
    const range = { start: 1.5, end: 3 };
    expect(frameTimestamp(range, 30, 0)).toBeCloseTo(1.5, 12);
    expect(frameTimestamp(range, 30, 15)).toBeCloseTo(2.0, 12);
    expect(frameTimestamp(range, 30, 44)).toBeCloseTo(2.9666666667, 6);
  });

  it("negotiates H.264 codec strings per resolution", () => {
    expect(h264CodecString(1280, 720, 30)).toBe("avc1.4d001f");
    expect(h264CodecString(1920, 1080, 30)).toBe("avc1.4d002a");
    expect(h264CodecString(1920, 1080, 60)).toBe("avc1.4d002a");
    expect(h264CodecString(3840, 2160, 30, "high")).toBe("avc1.640033");
    expect(h264CodecString(1920, 1080, 30, "baseline")).toBe("avc1.42002a");
    expect(() => h264CodecString(0, 1080, 30)).toThrow();
    expect(getPreset("h264-4k30")).toBeTruthy();
  });

  it("builds an export plan with normalized path and audio detection", () => {
    const request: ExportRequest = {
      presetId: "h264-1080p60",
      range: { start: 0, end: 5 },
      outputPath: "C:\\out\\clip",
      engine: "auto",
      includeAudio: true,
    };
    const plan = buildExportPlan(request, sampleDoc());
    expect(plan.frames).toBe(300);
    expect(plan.duration).toBe(5);
    expect(plan.width).toBe(1920);
    expect(plan.height).toBe(1080);
    expect(plan.fps).toBe(60);
    expect(plan.codecString).toBe("avc1.4d002a");
    expect(plan.hasAudio).toBe(true);
    expect(plan.request.outputPath).toBe("C:\\out\\clip.mp4");
    expect(normalizeOutputPath("C:\\out\\clip.mov", "mp4")).toBe("C:\\out\\clip.mp4");
    expect(normalizeOutputPath("C:\\out\\clip", "mov")).toBe("C:\\out\\clip.mov");
    expect(plan.preset.nativeCodec).toBe("h264_nvenc");
  });

  it("reports missing audio when includeAudio is false", () => {
    const plan = buildExportPlan(
      {
        presetId: "h264-1080p30",
        range: { start: 0, end: 4 },
        outputPath: "out.mp4",
        engine: "auto",
        includeAudio: false,
      },
      sampleDoc(),
    );
    expect(plan.hasAudio).toBe(false);
  });
});

describe("export validation", () => {
  const baseRequest: ExportRequest = {
    presetId: "h264-1080p30",
    range: { start: 0, end: 5 },
    outputPath: "C:\\out\\video.mp4",
    engine: "auto",
    includeAudio: true,
  };

  it("accepts a valid project", () => {
    expect(validateExportRequest(baseRequest, sampleState())).toEqual([]);
  });

  it("rejects empty timeline and invalid range", () => {
    const emptyState: ProjectStateLike = { timeline: emptyDoc(), media: [] };
    expect(validateExportRequest(baseRequest, emptyState).join(" ")).toContain("нет клипов");
    const errors = validateExportRequest(
      { ...baseRequest, range: { start: 3, end: 2 } },
      sampleState(),
    );
    expect(errors.join(" ")).toContain("больше начала");
    const tiny = validateExportRequest(
      { ...baseRequest, range: { start: 0, end: 0.01 } },
      sampleState(),
    );
    expect(tiny.join(" ")).toContain("короче одного кадра");
  });

  it("rejects ranges without active clips and webcodecs-only presets", () => {
    const noClips = validateExportRequest(
      { ...baseRequest, range: { start: 20, end: 22 } },
      sampleState(),
    );
    expect(noClips.join(" ")).toContain("нет активных клипов");
    const webcodecsPreset = validateExportRequest(
      { ...baseRequest, presetId: "hevc-4k30", engine: "webcodecs" },
      sampleState(),
    );
    expect(webcodecsPreset.join(" ")).toContain("WebCodecs");
  });

  it("detects missing files via existence callback", () => {
    const errors = validateExportRequest(baseRequest, sampleState(), {
      existing: (path) => path.endsWith("clip.mp4"),
    });
    expect(errors.join(" ")).toContain("track.wav");
  });

  it("requires output path and known preset", () => {
    expect(
      validateExportRequest({ ...baseRequest, outputPath: "  " }, sampleState()).join(" "),
    ).toContain("Укажите путь");
    expect(() => getPreset("nope" as never)).toThrow();
  });
});

describe("native FFmpeg plan", () => {
  it("trims layers to the export range and maps export-relative times", () => {
    const plan = buildExportPlan(
      {
        presetId: "h264-1080p30",
        range: { start: 2, end: 5 },
        outputPath: "C:\\out\\video.mp4",
        engine: "ffmpeg",
        includeAudio: true,
      },
      sampleDoc(),
    );
    const native = buildNativePlan(plan, sampleState());
    expect(native.duration).toBe(3);
    expect(native.width).toBe(1920);
    expect(native.fps).toBe(30);
    expect(native.video_codec).toBe("h264_nvenc");
    expect(native.background).toBe("#0b0c0f");
    expect(native.transparent).toBe(false);

    const video = native.layers.find((layer) => layer.kind === "video");
    expect(video).toMatchObject({
      kind: "video",
      path: "C:\\media\\clip.mp4",
      start: 0,
      duration: 3,
      offset: 3, // clip offset 2 + (rangeStart 2 - clip.start 1)
      fit: "cover",
      opacity: 1,
    });

    const text = native.layers.find((layer) => layer.kind === "text");
    expect(text).toMatchObject({
      kind: "text",
      text: "Я ТАК ХОЧУ",
      start: 0,
      duration: 2,
      font_size: 92,
    });
    if (text?.kind !== "text") {
      throw new Error("missing text layer");
    }
    expect(text.words[0]).toEqual({ text: "Я", start: 0, end: 0.2 });
    expect(text.words[2].end).toBe(1.5);

    expect(native.audio).toEqual([
      {
        path: "C:\\media\\track.wav",
        start: 0,
        duration: 3,
        // source offset 1 + (rangeStart 2 - clip.start 0.5) = 2.5
        offset: 2.5,
        gain: 1,
        speed: 1,
        reverse: false,
      },
    ]);
  });

  it("maps audio speed/reverse and notes unsupported native Stage 9 features", () => {
    const doc = sampleDoc();
    const audio = doc.clips.find((clip) => clip.id === "a1")!;
    audio.effects = {
      opacity: 1,
      blendMode: "normal",
      transform: { x: 0, y: 0, scale: 1, rotation: 0 },
      color: { brightness: 0, contrast: 0, saturation: 0, tint: 0 },
      speed: 2,
      reverse: true,
    };
    audio.volume = 0.75;
    const video = doc.clips.find((clip) => clip.id === "v1")!;
    video.transition = { type: "crossfade", duration: 0.5, overlap: 0.5 };
    video.effects = {
      ...audio.effects,
      speed: 1,
      reverse: false,
      color: { brightness: 15, contrast: 0, saturation: 0, tint: 0 },
    };
    doc.effects = [
      { id: "fx1", kind: "grain", start: 0, duration: 2, intensity: 0.4, enabled: true },
    ];
    const plan = buildExportPlan(
      {
        presetId: "h264-1080p30",
        range: { start: 0, end: 6 },
        outputPath: "out.mp4",
        engine: "ffmpeg",
        includeAudio: true,
      },
      doc,
    );
    const native = buildNativePlan(plan, { timeline: doc, media: [] });
    expect(native.audio[0]).toMatchObject({
      speed: 2,
      reverse: true,
      gain: 0.75,
      // reverse slice starts at offset 1 + clip duration 6 * speed 2 = 13
      offset: 13,
    });
    const notes = native.notes.join(" ");
    expect(notes).toContain("FFmpeg-путь их не применяет");
    expect(notes).toContain("Переходы Stage 9");
    expect(notes).toContain("FX-дорожки Stage 9");
    expect(notes).toContain("аудио-громкость/скорость/реверс");
  });

  it("computes audio source offset correctly at range start", () => {
    const plan = buildExportPlan(
      {
        presetId: "h264-1080p30",
        range: { start: 2, end: 5 },
        outputPath: "out.mp4",
        engine: "ffmpeg",
        includeAudio: true,
      },
      sampleDoc(),
    );
    const native = buildNativePlan(plan, sampleState());
    expect(native.audio[0].offset).toBeCloseTo(2.5, 10);
  });

  it("uses contain fit and opacity when present", () => {
    const doc = sampleDoc();
    doc.clips[1] = { ...doc.clips[1], fit: "contain", opacity: 0.5 };
    const plan = buildExportPlan(
      {
        presetId: "h264-1080p30",
        range: { start: 1, end: 5 },
        outputPath: "out.mp4",
        engine: "ffmpeg",
        includeAudio: false,
      },
      doc,
    );
    const native = buildNativePlan(plan, { timeline: doc, media: [] });
    const video = native.layers.find((layer) => layer.kind === "video");
    expect(video).toMatchObject({ fit: "contain", opacity: 0.5 });
    expect(native.audio).toEqual([]);
  });

  it("builds a transparent ProRes overlay plan from text clips only", () => {
    const state = sampleState();
    const overlay = buildOverlayPlan(state, { start: 0, end: 5 }, "C:\\out\\text", {
      width: 1920,
      height: 1080,
      fps: 30,
    });
    expect(overlay.output_path).toBe("C:\\out\\text.mov");
    expect(overlay.transparent).toBe(true);
    expect(overlay.video_codec).toBe("prores_ks");
    expect(overlay.duration).toBe(5);
    expect(overlay.layers.every((layer) => layer.kind === "text")).toBe(true);
    expect(overlay.layers).toHaveLength(1);
    expect(overlay.audio).toEqual([]);
  });
});
