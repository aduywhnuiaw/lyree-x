import type { Clip, TimelineDoc } from "../timeline/types";
import { getPreset, presetCodecString } from "./presets";
import {
  EXPORT_BACKGROUND,
  TEXT_ACCENT_COLOR,
  TEXT_BASE_COLOR,
  TEXT_FONT_SIZE_RATIO,
} from "./style";
import {
  audioClipsInRange,
  audioSchedule,
  clipEnd,
  contentRange,
  hasNonDefaultClipEffects,
  isTrackVisible,
  mediaById,
  resolveClipEffects,
  resolveClipPath,
  resolveClipWordTimings,
  visualClipsInRange,
  visualTrackMap,
} from "./timeline";
import type {
  ExportPlan,
  ExportPreset,
  ExportRequest,
  ExportRange,
  NativeAudioClip,
  NativeExportPlan,
  NativeTextLayer,
  NativeVisualLayer,
  ProjectStateLike,
} from "./types";

export function frameCountForRange(range: ExportRange, fps: number): number {
  if (!Number.isFinite(fps) || fps <= 0) {
    return 0;
  }
  const span = range.end - range.start;
  if (!Number.isFinite(span) || span <= 0) {
    return 0;
  }
  // Epsilon protects exact frame counts from float noise (e.g. 0.1 * 60).
  return Math.max(1, Math.ceil(span * fps - 1e-6));
}

/** Absolute timeline time of frame `index` (0-based) in the export range. */
export function frameTimestamp(range: ExportRange, fps: number, index: number): number {
  return range.start + index / fps;
}

export function exportDuration(range: ExportRange, fps: number): number {
  return frameCountForRange(range, fps) / fps;
}

export function normalizeOutputPath(path: string, extension: string): string {
  const trimmed = path.trim();
  if (!trimmed) {
    return trimmed;
  }
  const dot = trimmed.lastIndexOf(".");
  const slash = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  if (dot > slash) {
    const current = trimmed.slice(dot + 1).toLowerCase();
    if (["mp4", "mov", "mkv", "webm", "avi"].includes(current)) {
      return `${trimmed.slice(0, dot)}.${extension}`;
    }
  }
  return `${trimmed}.${extension}`;
}

export function buildExportPlan(request: ExportRequest, doc: TimelineDoc | null): ExportPlan {
  const preset = getPreset(request.presetId);
  const fps = preset.fps;
  const range: ExportRange = {
    start: Math.max(0, request.range.start),
    end: Math.max(0, request.range.end),
  };
  const frames = frameCountForRange(range, fps);
  const hasAudio =
    request.includeAudio &&
    doc !== null &&
    audioClipsInRange(doc, range).length > 0;
  const normalizedRequest: ExportRequest = {
    ...request,
    range,
    outputPath: normalizeOutputPath(request.outputPath, preset.extension),
  };
  return {
    request: normalizedRequest,
    preset,
    width: preset.width,
    height: preset.height,
    fps,
    range,
    duration: frames / fps,
    frames,
    codecString: presetCodecString(preset),
    hasAudio,
  };
}

export type ValidateOptions = {
  /** Optional disk-existence check (Tauri `export_check_paths`). */
  existing?: (path: string) => boolean;
};

export function validateExportRequest(
  request: ExportRequest,
  state: ProjectStateLike,
  options: ValidateOptions = {},
): string[] {
  const errors: string[] = [];
  const doc = state.timeline ?? null;
  if (!doc || !doc.clips || doc.clips.length === 0) {
    errors.push("В проекте нет клипов для экспорта.");
    return errors;
  }
  const preset = getPreset(request.presetId);
  if (preset.width % 2 !== 0 || preset.height % 2 !== 0) {
    errors.push("Разрешение экспорта должно быть чётным.");
  }
  if (!Number.isFinite(request.range.start) || !Number.isFinite(request.range.end)) {
    errors.push("Некорректный диапазон экспорта.");
    return errors;
  }
  if (request.range.start < 0) {
    errors.push("Начало диапазона не может быть отрицательным.");
  }
  if (request.range.end <= request.range.start) {
    errors.push("Конец диапазона должен быть больше начала.");
    return errors;
  }
  if (request.range.end - request.range.start < 1 / preset.fps - 1e-9) {
    errors.push("Диапазон экспорта короче одного кадра.");
    return errors;
  }
  if (request.engine === "webcodecs" && !preset.webCodecs) {
    errors.push("Этот пресет недоступен через WebCodecs — выберите FFmpeg/NVENC или «Авто».");
  }
  if (!request.outputPath || !request.outputPath.trim()) {
    errors.push("Укажите путь для файла экспорта.");
  }

  const range = request.range;
  const map = mediaById(state.media);
  const visuals = visualClipsInRange(doc, range);
  const audio = request.includeAudio ? audioClipsInRange(doc, range) : [];
  if (visuals.length === 0 && audio.length === 0) {
    errors.push("В выбранном диапазоне нет активных клипов.");
  }

  const missing: string[] = [];
  for (const clip of [...visuals, ...audio]) {
    if (clip.kind === "text") {
      continue;
    }
    const path = resolveClipPath(clip, map);
    if (!path) {
      missing.push(`«${clip.name}» (нет пути к файлу)`);
    } else if (options.existing && !options.existing(path)) {
      missing.push(`«${clip.name}» (${path})`);
    }
  }
  if (missing.length > 0) {
    errors.push(`Не найдены медиафайлы: ${missing.join(", ")}`);
  }
  return errors;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function layerWindow(clip: Clip, range: ExportRange) {
  const startTime = Math.max(clip.start, range.start);
  const endTime = Math.min(clipEnd(clip), range.end);
  return {
    startTime,
    endTime,
    start: startTime - range.start,
    duration: endTime - startTime,
    offset: Math.max(0, clip.offset + (startTime - clip.start)),
  };
}

function buildVisualLayers(
  doc: TimelineDoc,
  range: ExportRange,
  state: ProjectStateLike,
): NativeVisualLayer[] {
  const trackIndex = new Map<string, number>();
  (doc.tracks ?? []).forEach((track, index) => trackIndex.set(track.id, index));
  const map = mediaById(state.media);
  const clips = visualClipsInRange(doc, range)
    .filter((clip) => clip.kind === "video" || clip.kind === "image")
    .sort(
      (a, b) =>
        (trackIndex.get(a.trackId) ?? 0) - (trackIndex.get(b.trackId) ?? 0) ||
        a.start - b.start ||
        a.id.localeCompare(b.id),
    );

  return clips.map((clip) => {
    const path = resolveClipPath(clip, map);
    if (!path) {
      throw new Error(`Не найден файл для клипа «${clip.name}»`);
    }
    const window = layerWindow(clip, range);
    if (window.duration <= 0) {
      throw new Error(`Пустой интервал клипа «${clip.name}»`);
    }
    const fit = clip.fit === "contain" ? "contain" : "cover";
    const opacity = clamp(resolveClipEffects(clip).opacity, 0, 1);
    if (clip.kind === "image") {
      return {
        kind: "image",
        path,
        start: window.start,
        duration: window.duration,
        fit,
        opacity,
      };
    }
    return {
      kind: "video",
      path,
      start: window.start,
      duration: window.duration,
      offset: window.offset,
      fit,
      opacity,
    };
  });
}

export function buildTextLayers(
  doc: TimelineDoc,
  range: ExportRange,
  height: number,
): NativeTextLayer[] {
  const trackIndex = new Map<string, number>();
  (doc.tracks ?? []).forEach((track, index) => trackIndex.set(track.id, index));
  const tracks = visualTrackMap(doc);
  const clips = (doc.clips ?? [])
    .filter(
      (clip) =>
        clip.kind === "text" &&
        clip.duration > 0 &&
        clip.start < range.end &&
        clipEnd(clip) > range.start &&
        isTrackVisible(tracks.get(clip.trackId)),
    )
    .sort(
      (a, b) =>
        (trackIndex.get(a.trackId) ?? 0) - (trackIndex.get(b.trackId) ?? 0) ||
        a.start - b.start ||
        a.id.localeCompare(b.id),
    );

  const layers: NativeTextLayer[] = [];
  for (const clip of clips) {
    const text = (clip.text ?? clip.name ?? "").trim();
    if (!text) {
      continue;
    }
    const window = layerWindow(clip, range);
    if (window.duration <= 0) {
      continue;
    }
    const fadeMs = Math.round(Math.min(180, (window.duration * 1000) / 4));
    const words = (resolveClipWordTimings(clip, doc) ?? [])
      .filter((word) => word.end > word.start)
      .map((word) => ({
        text: word.text,
        start: clamp(window.start + word.start, window.start, window.start + window.duration),
        end: clamp(window.start + word.end, window.start, window.start + window.duration),
      }))
      .filter((word) => word.end > word.start);
    layers.push({
      kind: "text",
      text,
      start: window.start,
      duration: window.duration,
      font_size: Math.round(height * TEXT_FONT_SIZE_RATIO),
      color: TEXT_BASE_COLOR,
      accent: TEXT_ACCENT_COLOR,
      fade_ms: fadeMs,
      words,
    });
  }
  return layers;
}

export type NativePlanOptions = {
  allowCpuFallback?: boolean;
};

export function buildNativePlan(
  plan: ExportPlan,
  state: ProjectStateLike,
  options: NativePlanOptions = {},
): NativeExportPlan {
  const doc = state.timeline;
  if (!doc) {
    throw new Error("Нет таймлайна для экспорта.");
  }
  const visualLayers = buildVisualLayers(doc, plan.range, state);
  const textLayers = buildTextLayers(doc, plan.range, plan.height);
  const audio = plan.hasAudio ? audioSchedule(doc, plan.range, state.media) : [];
  if (plan.hasAudio && audio.length === 0) {
    throw new Error("Не удалось подготовить аудиодорожки: не найдены файлы.");
  }
  const nativeAudio: NativeAudioClip[] = audio.map((item) => ({
    path: item.path,
    start: item.startInExport,
    duration: item.duration,
    offset: item.sourceOffset,
    gain: item.gain,
    speed: item.speed,
    reverse: item.reverse,
  }));
  const allowCpuFallback =
    options.allowCpuFallback ??
    (plan.preset.videoCodec === "h264" || plan.preset.videoCodec === "hevc");
  const notes: string[] = [];
  if (textLayers.length > 0) {
    notes.push(
      "FFmpeg-путь рендерит текст через libass (построчный фейд); анимации и пресеты Stage 6 доступны в WebCodecs-пути.",
    );
  }
  if (plan.preset.notes) {
    notes.push(plan.preset.notes);
  }
  const clipsInRange = visualClipsInRange(doc, plan.range);
  if (clipsInRange.some((clip) => hasNonDefaultClipEffects(clip))) {
    notes.push(
      "FFmpeg-путь применяет прозрачность, fit и аудио-громкость/скорость/реверс; трансформация, цвет, режим наложения и скорость/реверс видео Stage 9 доступны в WebCodecs-пути.",
    );
  }
  if (clipsInRange.some((clip) => clip.transition)) {
    notes.push(
      "Переходы Stage 9 (crossfade/dip/slide/zoom/whip/glitch) рендерятся только в WebCodecs-пути; FFmpeg-путь их не применяет.",
    );
  }
  if ((doc.effects ?? []).some((effect) => effect.enabled)) {
    notes.push(
      "Эффекты FX-дорожки Stage 9 (grain/light-leak/VHS/glitch) рендерятся только в WebCodecs-пути; FFmpeg-путь их не применяет.",
    );
  }
  return {
    output_path: plan.request.outputPath,
    width: plan.width,
    height: plan.height,
    fps: plan.fps,
    duration: plan.duration,
    video_codec: plan.preset.nativeCodec,
    video_bitrate: plan.preset.videoBitrate,
    audio_bitrate: plan.preset.audioBitrate,
    allow_cpu_fallback: allowCpuFallback,
    background: EXPORT_BACKGROUND,
    transparent: false,
    layers: [...visualLayers, ...textLayers],
    audio: nativeAudio,
    notes,
  };
}

export type OverlayOptions = {
  width: number;
  height: number;
  fps: number;
};

/** Transparent ProRes 4444 text overlay plan (text clips only, alpha channel). */
export function buildOverlayPlan(
  state: ProjectStateLike,
  range: ExportRange,
  outputPath: string,
  options: OverlayOptions,
): NativeExportPlan {
  const doc = state.timeline;
  if (!doc) {
    throw new Error("Нет таймлайна для экспорта.");
  }
  const frames = frameCountForRange(range, options.fps);
  if (frames <= 0) {
    throw new Error("Диапазон экспорта пуст.");
  }
  const textLayers = buildTextLayers(doc, range, options.height);
  if (textLayers.length === 0) {
    throw new Error("В выбранном диапазоне нет текстовых клипов для оверлея.");
  }
  return {
    output_path: normalizeOutputPath(outputPath, "mov"),
    width: options.width,
    height: options.height,
    fps: options.fps,
    duration: frames / options.fps,
    video_codec: "prores_ks",
    video_bitrate: 0,
    audio_bitrate: 0,
    allow_cpu_fallback: false,
    background: "#000000",
    transparent: true,
    layers: textLayers,
    audio: [],
    notes: [
      "Прозрачный оверлей: ProRes 4444 (MOV, yuva444p10le), текст через libass с альфа-каналом.",
    ],
  };
}

/** Default export range for a timeline (whole content). */
export function defaultRange(doc: TimelineDoc | null): ExportRange {
  if (!doc) {
    return { start: 0, end: 0 };
  }
  return contentRange(doc);
}

export function presetExtension(preset: ExportPreset): string {
  return preset.extension;
}
