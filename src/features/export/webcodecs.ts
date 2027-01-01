import { BufferTarget, CanvasSource, Mp4OutputFormat, Output } from "mediabunny";
import type { Clip, TimelineDoc } from "../timeline/types";
import {
  createExportCanvas,
  TimelineCompositor,
  type MediaFrameProvider,
  type SceneTextRenderer,
  type TextRenderer,
} from "./compositor";
import { MediabunnyFrameProvider } from "./frameProvider";
import { frameTimestamp } from "./plan";
import { EXPORT_PRESETS, presetCodecString } from "./presets";
import type { ExportCapabilities, ExportPlan, MediaLike } from "./types";

export type WebCodecsSupport = ExportCapabilities["webCodecs"];

type VideoEncoderSupport = {
  isConfigSupported: (config: Record<string, unknown>) => Promise<{ supported?: boolean }>;
};

let cachedSupport: Promise<WebCodecsSupport> | null = null;

export async function detectWebCodecsSupport(force = false): Promise<WebCodecsSupport> {
  if (cachedSupport && !force) {
    return cachedSupport;
  }
  cachedSupport = (async (): Promise<WebCodecsSupport> => {
    const hasEncoder = typeof (globalThis as { VideoEncoder?: unknown }).VideoEncoder !== "undefined";
    const hasFrame = typeof (globalThis as { VideoFrame?: unknown }).VideoFrame !== "undefined";
    const hasOffscreen = typeof OffscreenCanvas !== "undefined";
    if (!hasEncoder || !hasFrame) {
      return {
        available: false,
        videoEncoder: hasEncoder,
        offscreenCanvas: hasOffscreen,
        codecs: {},
        modes: {},
        reason: "WebCodecs VideoEncoder/VideoFrame недоступны в этом WebView.",
      };
    }
    if (!hasOffscreen) {
      return {
        available: false,
        videoEncoder: true,
        offscreenCanvas: false,
        codecs: {},
        modes: {},
        reason: "OffscreenCanvas недоступен в этом WebView.",
      };
    }

    const Encoder = (globalThis as unknown as { VideoEncoder: VideoEncoderSupport }).VideoEncoder;
    const codecs: Record<string, boolean> = {};
    const modes: Record<string, "prefer-hardware" | "no-preference"> = {};
    let anySupported = false;
    for (const preset of EXPORT_PRESETS) {
      if (!preset.webCodecs) {
        codecs[preset.id] = false;
        continue;
      }
      const codec = presetCodecString(preset);
      if (!codec) {
        codecs[preset.id] = false;
        continue;
      }
      let supported = false;
      for (const mode of ["prefer-hardware", "no-preference"] as const) {
        try {
          const result = await Encoder.isConfigSupported({
            codec,
            width: preset.width,
            height: preset.height,
            bitrate: preset.videoBitrate,
            framerate: preset.fps,
            hardwareAcceleration: mode,
            latencyMode: "quality",
          });
          if (result.supported) {
            supported = true;
            modes[preset.id] = mode;
            break;
          }
        } catch {
          // Try the next acceleration mode.
        }
      }
      codecs[preset.id] = supported;
      anySupported = anySupported || supported;
    }

    return {
      available: anySupported,
      videoEncoder: true,
      offscreenCanvas: true,
      codecs,
      modes,
      reason: anySupported
        ? null
        : "WebCodecs H.264 не поддерживается для доступных пресетов в этом WebView.",
    };
  })();
  return cachedSupport;
}

export class WebCodecsUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebCodecsUnavailableError";
  }
}

export type EncodeWebCodecsOptions = {
  plan: ExportPlan;
  doc: TimelineDoc;
  media?: MediaLike[];
  signal: AbortSignal;
  textRenderer?: TextRenderer;
  sceneTextRenderer?: SceneTextRenderer;
  frameProvider?: MediaFrameProvider;
  resolveUrl?: (path: string) => string;
  hardwareAcceleration?: "prefer-hardware" | "no-preference";
  onProgress?: (progress: number, message?: string) => void;
  onFrameError?: (clip: Clip, error: unknown) => void;
};

/**
 * Renders every frame of the export plan with the shared timeline compositor
 * and encodes a video-only MP4 (H.264 via WebCodecs, muxed by mediabunny).
 * Audio is mixed separately with OfflineAudioContext and muxed by FFmpeg.
 */
export async function encodeWebCodecsVideo(
  options: EncodeWebCodecsOptions,
): Promise<Uint8Array> {
  const { plan, doc, signal } = options;
  const support = await detectWebCodecsSupport();
  if (!support.available) {
    throw new WebCodecsUnavailableError(
      support.reason ?? "WebCodecs недоступен в этом WebView.",
    );
  }
  if (!plan.preset.webCodecs) {
    throw new WebCodecsUnavailableError(
      `Пресет «${plan.preset.label}» недоступен через WebCodecs.`,
    );
  }
  if (!support.codecs[plan.preset.id]) {
    throw new WebCodecsUnavailableError(
      `WebCodecs не поддерживает конфигурацию ${plan.width}×${plan.height}@${plan.fps} (${plan.codecString ?? "?"}).`,
    );
  }
  if (plan.width % 2 !== 0 || plan.height % 2 !== 0) {
    throw new Error("WebCodecs H.264 требует чётные ширину и высоту.");
  }
  if (signal.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const canvas = createExportCanvas(plan.width, plan.height);
  const frameProvider =
    options.frameProvider ??
    new MediabunnyFrameProvider({
      resolveUrl: options.resolveUrl ?? ((path) => path),
    });
  const compositor = new TimelineCompositor({
    canvas,
    doc,
    media: options.media,
    textRenderer: options.textRenderer,
    sceneTextRenderer: options.sceneTextRenderer,
    frameProvider,
    onFrameError: options.onFrameError,
  });

  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: "in-memory" }),
    target,
  });
  const mode =
    options.hardwareAcceleration ??
    support.modes[plan.preset.id] ??
    "prefer-hardware";
  const videoSource = new CanvasSource(canvas, {
    codec: "avc",
    bitrate: plan.preset.videoBitrate,
    keyFrameInterval: 2,
    latencyMode: "quality",
    hardwareAcceleration: mode,
    ...(plan.codecString ? { fullCodecString: plan.codecString } : {}),
  });
  output.addVideoTrack(videoSource, { frameRate: plan.fps });

  let started = false;
  let lastProgressAt = 0;
  try {
    await output.start();
    started = true;

    for (let index = 0; index < plan.frames; index += 1) {
      if (signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      const time = frameTimestamp(plan.range, plan.fps, index);
      await compositor.renderFrame(time, { signal });
      if (signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      await videoSource.add(index / plan.fps, 1 / plan.fps);
      const progress = (index + 1) / plan.frames;
      const now = Date.now();
      if (options.onProgress && (now - lastProgressAt >= 60 || index + 1 === plan.frames)) {
        lastProgressAt = now;
        options.onProgress(progress, `Рендер кадров ${index + 1} / ${plan.frames}`);
      }
    }

    await output.finalize();
    const buffer = target.buffer;
    if (!buffer) {
      throw new Error("Буфер MP4 пуст после финализации.");
    }
    return new Uint8Array(buffer);
  } catch (error) {
    if (started) {
      try {
        await output.cancel();
      } catch {
        // Output may already be finalized or cancelled.
      }
    }
    throw error;
  } finally {
    compositor.dispose();
  }
}
