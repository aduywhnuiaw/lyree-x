import { EXPORT_PRESETS, presetCodecString } from "./presets";
import type { ExportCapabilities } from "./types";

export type WebCodecsSupport = ExportCapabilities["webCodecs"];

type VideoEncoderSupport = {
  isConfigSupported: (config: Record<string, unknown>) => Promise<{ supported?: boolean }>;
};

let cachedSupport: Promise<WebCodecsSupport> | null = null;

/**
 * Runtime WebCodecs capability probe. Kept free of heavy encoder/demuxer
 * imports so the Export dialog can open without loading mediabunny.
 */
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
