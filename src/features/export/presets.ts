import type { ExportPreset, ExportPresetId } from "./types";

type H264Level = {
  level: number;
  maxFrameMbs: number;
  maxMbsPerSecond: number;
};

/**
 * H.264 level limits relevant for 16:9 export presets (table A-1, simplified).
 * Level 4.0 is skipped on purpose: the Stage 0 spike proved `avc1.4d002a`
 * (Main L4.2) at 1080p in WebView2, so 1080p presets use that proven level.
 */
const H264_LEVELS: H264Level[] = [
  { level: 0x1f, maxFrameMbs: 3600, maxMbsPerSecond: 108_000 }, // 3.1
  { level: 0x2a, maxFrameMbs: 8704, maxMbsPerSecond: 522_240 }, // 4.2
  { level: 0x32, maxFrameMbs: 22_080, maxMbsPerSecond: 589_824 }, // 5.0
  { level: 0x33, maxFrameMbs: 36_864, maxMbsPerSecond: 983_040 }, // 5.1
  { level: 0x34, maxFrameMbs: 36_864, maxMbsPerSecond: 2_073_600 }, // 5.2
  { level: 0x3c, maxFrameMbs: 139_264, maxMbsPerSecond: 4_177_920 }, // 6.0
];

/**
 * Negotiates an H.264 `avc1.*` codec string for a resolution and frame rate.
 * Stage 0 spike proved `avc1.42001f` (baseline 3.1) is rejected at 1080p and
 * `avc1.4d002a` (main 4.2) is accepted, so the level must be derived from the
 * macroblock budget instead of hardcoded.
 */
export function h264CodecString(
  width: number,
  height: number,
  fps: number,
  profile: "baseline" | "main" | "high" = "main",
): string {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !Number.isFinite(fps) ||
    width <= 0 ||
    height <= 0 ||
    fps <= 0
  ) {
    throw new Error("Некорректные параметры видео для кодека H.264");
  }
  const frameMbs = Math.ceil(width / 16) * Math.ceil(height / 16);
  const mbsPerSecond = frameMbs * fps;
  const match = H264_LEVELS.find(
    (candidate) => frameMbs <= candidate.maxFrameMbs && mbsPerSecond <= candidate.maxMbsPerSecond,
  );
  const level = match?.level ?? 0x3c;
  const profileIdc = profile === "baseline" ? 0x42 : profile === "main" ? 0x4d : 0x64;
  return `avc1.${profileIdc.toString(16).padStart(2, "0")}00${level
    .toString(16)
    .padStart(2, "0")}`;
}

export const EXPORT_PRESETS: ExportPreset[] = [
  {
    id: "h264-1080p30",
    label: "1080p · 30 fps · H.264",
    description: "Основной пресет: MP4 H.264 Main L4.2, AAC 192 кбит/с.",
    container: "mp4",
    extension: "mp4",
    videoCodec: "h264",
    nativeCodec: "h264_nvenc",
    width: 1920,
    height: 1080,
    fps: 30,
    videoBitrate: 12_000_000,
    audioBitrate: 192_000,
    webCodecs: true,
  },
  {
    id: "h264-1080p60",
    label: "1080p · 60 fps · H.264",
    description: "Плавный 60 fps: MP4 H.264 Main L4.2, 16 Мбит/с.",
    container: "mp4",
    extension: "mp4",
    videoCodec: "h264",
    nativeCodec: "h264_nvenc",
    width: 1920,
    height: 1080,
    fps: 60,
    videoBitrate: 16_000_000,
    audioBitrate: 192_000,
    webCodecs: true,
  },
  {
    id: "h264-4k30",
    label: "4K · 30 fps · H.264 (опционально)",
    description: "3840×2160 H.264 High L5.1, 35 Мбит/с. Требует производительности.",
    container: "mp4",
    extension: "mp4",
    videoCodec: "h264",
    nativeCodec: "h264_nvenc",
    width: 3840,
    height: 2160,
    fps: 30,
    videoBitrate: 35_000_000,
    audioBitrate: 192_000,
    webCodecs: true,
    experimental: true,
    notes: "4K не протестирован на длинных проектах; при нехватке памяти используйте FFmpeg/NVENC.",
  },
  {
    id: "hevc-4k30",
    label: "4K · 30 fps · HEVC / H.265 (NVENC)",
    description: "3840×2160 HEVC через hevc_nvenc. Только FFmpeg-путь.",
    container: "mp4",
    extension: "mp4",
    videoCodec: "hevc",
    nativeCodec: "hevc_nvenc",
    width: 3840,
    height: 2160,
    fps: 30,
    videoBitrate: 25_000_000,
    audioBitrate: 192_000,
    webCodecs: false,
    experimental: true,
    notes: "HEVC использует NVENC; без GPU доступен только медленный CPU-fallback libx265.",
  },
  {
    id: "prores-1080p30",
    label: "1080p · 30 fps · ProRes 422 HQ (MOV)",
    description: "Монтажный ProRes 422 HQ через prores_ks. Только FFmpeg-путь, CPU-кодек.",
    container: "mov",
    extension: "mov",
    videoCodec: "prores",
    nativeCodec: "prores_ks",
    width: 1920,
    height: 1080,
    fps: 30,
    videoBitrate: 0,
    audioBitrate: 192_000,
    webCodecs: false,
    experimental: true,
    notes: "ProRes кодируется на CPU (prores_ks) — экспериментальный пресет для монтажа.",
  },
];

export const DEFAULT_PRESET_ID: ExportPresetId = "h264-1080p30";

export function getPreset(id: ExportPresetId): ExportPreset {
  const preset = EXPORT_PRESETS.find((candidate) => candidate.id === id);
  if (!preset) {
    throw new Error(`Неизвестный пресет экспорта: ${id}`);
  }
  return preset;
}

export function presetCodecString(preset: ExportPreset): string | null {
  if (preset.videoCodec !== "h264") {
    return null;
  }
  // 1080p uses the Stage 0 proven Main L4.2; 4K uses High L5.1.
  const profile = preset.width * preset.height >= 3840 * 2160 ? "high" : "main";
  return h264CodecString(preset.width, preset.height, preset.fps, profile);
}
