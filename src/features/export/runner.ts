import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { flushProjectSaves } from "../../lib/projectStore";
import { isTauri } from "../../lib/tauri";
import { encodeWavPcm16, renderAudioMix } from "./audio";
import type { SceneTextRenderer, TextRenderer } from "./compositor";
import { buildExportPlan, buildNativePlan, validateExportRequest } from "./plan";
import type { QueueExecutor } from "./queue";
import { prepareStage6TextRenderer } from "./stage6Text";
import {
  audioClipsInRange,
  audioSchedule,
  mediaById,
  resolveClipPath,
  visualClipsInRange,
} from "./timeline";
import {
  checkExportPaths,
  cleanupExportTask,
  getExportCapabilities,
  getExportTempPath,
  muxExportAv,
  probeExportFile,
  readFileBase64,
  sanitizeTaskId,
  startNativeExport,
  writeFileChunked,
} from "./tauriExport";
import type {
  ExportPlan,
  ExportProbe,
  ExportProbeExpectation,
  ExportRequest,
  ExportResult,
  ProjectStateLike,
} from "./types";
import { detectWebCodecsSupport, encodeWebCodecsVideo } from "./webcodecs";

export type ExportExecutorDeps = {
  /** Stage 6 integration point: preset/animation-aware text renderer. */
  textRenderer?: TextRenderer;
  /** Override for tests / custom project loading. */
  loadState?: () => Promise<ProjectStateLike | null>;
};

async function defaultLoadState(): Promise<ProjectStateLike | null> {
  await flushProjectSaves();
  return invoke<ProjectStateLike | null>("load_project_state");
}

function isAbortError(error: unknown, signal: AbortSignal): boolean {
  if (signal.aborted) {
    return true;
  }
  if (error instanceof DOMException && error.name === "AbortError") {
    return true;
  }
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: string }).name === "AbortError"
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error ?? "Неизвестная ошибка");
}

function probeIssuesNote(probe: ExportProbe | null): string | null {
  if (!probe) {
    return "ffprobe не вернул данные проверки.";
  }
  if (!probe.video) {
    return "ffprobe не обнаружил видеопоток в выходном файле.";
  }
  if (!probe.validation.valid) {
    return `Проверка ffprobe: ${probe.validation.issues.join("; ")}`;
  }
  return null;
}

function buildExpectedExpectation(plan: ExportPlan): ExportProbeExpectation {
  return {
    duration: plan.duration,
    fps: plan.fps,
    frames: plan.frames,
    width: plan.width,
    height: plan.height,
    hasAudio: plan.hasAudio,
  };
}

/**
 * Builds the queue executor used by the export dialog. Auto mode prefers the
 * WYSIWYG WebCodecs + OffscreenCanvas path when supported and falls back to
 * the FFmpeg/NVENC renderer; explicit engine choices never silently switch.
 */
export function createExportExecutor(deps: ExportExecutorDeps = {}): QueueExecutor {
  const loadState = deps.loadState ?? defaultLoadState;

  return async ({ job, signal, setStage, setProgress }) => {
    const startedAt = Date.now();
    const notes: string[] = [];

    if (!isTauri()) {
      throw new Error("Экспорт доступен только в настольном приложении Lyree X.");
    }

    setStage("preparing", "Подготовка проекта…");
    const state = await loadState();
    if (!state?.timeline) {
      throw new Error("Не удалось загрузить проект для экспорта.");
    }
    const doc = state.timeline;
    const request: ExportRequest = {
      presetId: job.presetId,
      range: job.range,
      outputPath: job.outputPath,
      engine: job.engine,
      includeAudio: job.includeAudio,
    };
    const plan = buildExportPlan(request, doc);
    const validationErrors = validateExportRequest(plan.request, state);
    if (validationErrors.length > 0) {
      throw new Error(validationErrors.join("\n"));
    }

    const trackedClips = [
      ...visualClipsInRange(doc, plan.range),
      ...(plan.hasAudio ? audioClipsInRange(doc, plan.range) : []),
    ];
    const mediaMap = mediaById(state.media);
    const paths = Array.from(
      new Set(
        trackedClips
          .filter((clip) => clip.kind !== "text")
          .map((clip) => resolveClipPath(clip, mediaMap))
          .filter((path): path is string => Boolean(path)),
      ),
    );
    const missing = await checkExportPaths(paths);
    if (missing.length > 0) {
      throw new Error(`Не найдены медиафайлы: ${missing.join(", ")}`);
    }

    const outputPath = plan.request.outputPath;
    const taskId = sanitizeTaskId(job.id);
    const expected = buildExpectedExpectation(plan);
    const resolveUrl = (path: string) => convertFileSrc(path);

    const finishResult = (
      partial: Omit<
        ExportResult,
        "outputPath" | "frames" | "duration" | "hasAudio" | "elapsedMs" | "notes" | "probe"
      >,
      probe: ExportProbe | null,
    ): ExportResult => {
      const issueNote = probeIssuesNote(probe);
      if (issueNote) {
        notes.push(issueNote);
      }
      return {
        outputPath,
        frames: plan.frames,
        duration: plan.duration,
        hasAudio: plan.hasAudio,
        probe,
        notes,
        elapsedMs: Date.now() - startedAt,
        ...partial,
      };
    };

    const runWebCodecs = async (): Promise<ExportResult> => {
      let frameErrors = 0;
      let videoBytes: Uint8Array;
      let sceneTextRenderer: SceneTextRenderer | undefined;
      if (!deps.textRenderer) {
        try {
          sceneTextRenderer = await prepareStage6TextRenderer(doc);
        } catch (error) {
          notes.push(
            `Рендерер текста Stage 6 недоступен (${errorMessage(error)}); используется встроенный Canvas2D-рендерер.`,
          );
        }
      }
      try {
        setStage("rendering", "WebCodecs H.264: рендер кадров…");
        videoBytes = await encodeWebCodecsVideo({
          plan,
          doc,
          media: state.media,
          signal,
          textRenderer: deps.textRenderer,
          sceneTextRenderer,
          resolveUrl,
          onProgress: (progress, message) =>
            setProgress(0.02 + progress * 0.76, message),
          onFrameError: (clip, error) => {
            frameErrors += 1;
            console.warn("export frame error", clip.name, error);
          },
        });
        if (frameErrors > 0) {
          notes.push(`Ошибок декодирования кадров: ${frameErrors}.`);
        }

        let probe: ExportProbe;
        if (plan.hasAudio) {
          setStage("muxing", "Микширование аудио (OfflineAudioContext)…");
          const items = audioSchedule(doc, plan.range, state.media);
          const mixed = await renderAudioMix(items, plan.duration, {
            resolveUrl,
            readBytes: readFileBase64,
            signal,
            onProgress: (loaded, total) =>
              setProgress(
                0.78 + (total > 0 ? (loaded / total) * 0.04 : 0),
                `Аудио ${loaded} / ${total}`,
              ),
          });
          const wav = encodeWavPcm16(mixed);
          setProgress(0.82, "Запись временных файлов…");
          const videoTemp = await getExportTempPath(taskId, "video-webcodecs.mp4");
          const audioTemp = await getExportTempPath(taskId, "audio-mix.wav");
          await writeFileChunked(`${taskId}-v`, videoTemp, videoBytes, signal);
          await writeFileChunked(`${taskId}-a`, audioTemp, wav, signal);
          setStage("muxing", "Сборка MP4 (FFmpeg + AAC)…");
          const muxProbe = await muxExportAv(
            taskId,
            videoTemp,
            audioTemp,
            outputPath,
            plan.preset.audioBitrate,
            (progress) => setProgress(0.84 + progress * 0.11, "Сборка MP4…"),
            signal,
          );
          setStage("validating", "Проверка ffprobe…");
          await cleanupExportTask(taskId).catch(() => undefined);
          probe = await probeExportFile(outputPath, expected).catch(() => muxProbe);
        } else {
          setStage("muxing", "Запись MP4…");
          await writeFileChunked(`${taskId}-out`, outputPath, videoBytes, signal);
          setProgress(0.95, "Проверка ffprobe…");
          setStage("validating", "Проверка ffprobe…");
          probe = await probeExportFile(outputPath, expected);
        }
        return finishResult(
          {
            method: "webcodecs",
            usedCodec: `H.264 (${plan.codecString ?? "WebCodecs"})${plan.hasAudio ? " + AAC" : ""}`,
            fallback: false,
          },
          probe,
        );
      } catch (error) {
        if (!signal.aborted) {
          await cleanupExportTask(taskId).catch(() => undefined);
        }
        throw error;
      }
    };

    const runNative = async (): Promise<ExportResult> => {
      const capabilities = await getExportCapabilities();
      if (!capabilities.ffmpegVersion) {
        throw new Error(
          "FFmpeg не найден в PATH. Экспорт через FFmpeg/NVENC недоступен.",
        );
      }
      const nativePlan = buildNativePlan(plan, state, { allowCpuFallback: true });
      notes.push(...nativePlan.notes);
      setStage("rendering", "FFmpeg/NVENC: рендер…");
      const finished = await startNativeExport(
        nativePlan,
        taskId,
        (progress, _outTime, speed) => {
          const suffix = speed ? ` · ${speed}` : "";
          setProgress(
            0.02 + progress * 0.93,
            `FFmpeg ${Math.round(progress * 100)}%${suffix}`,
          );
        },
        signal,
      );
      const usedCodec = finished.usedCodec ?? nativePlan.video_codec;
      const fallback = finished.fallback ?? false;
      if (fallback) {
        notes.push(
          `NVENC недоступен — выполнен явный CPU-fallback: ${usedCodec}.`,
        );
      }
      if (finished.notes && finished.notes.length > 0) {
        notes.push(...finished.notes);
      }
      setStage("validating", "Проверка ffprobe…");
      setProgress(0.96, "Проверка ffprobe…");
      const probe =
        finished.probe ?? (await probeExportFile(outputPath, expected));
      return finishResult(
        {
          method: "ffmpeg",
          usedCodec: String(usedCodec),
          fallback,
        },
        probe,
      );
    };

    if (job.engine !== "ffmpeg") {
      const support = await detectWebCodecsSupport();
      const canTryWebCodecs =
        plan.preset.webCodecs &&
        support.available &&
        Boolean(support.codecs[plan.preset.id]);

      if (canTryWebCodecs) {
        try {
          return await runWebCodecs();
        } catch (error) {
          if (isAbortError(error, signal)) {
            await cleanupExportTask(taskId).catch(() => undefined);
            throw error;
          }
          const reason = errorMessage(error);
          if (job.engine === "webcodecs") {
            throw new Error(`WebCodecs-экспорт не удался: ${reason}`);
          }
          notes.push(
            `WebCodecs-путь не сработал (${reason}); выполнен переход на FFmpeg/NVENC.`,
          );
          await cleanupExportTask(taskId).catch(() => undefined);
        }
      } else if (job.engine === "webcodecs") {
        const reason = !plan.preset.webCodecs
          ? `пресет «${plan.preset.label}» не поддерживается WebCodecs.`
          : support.reason ??
            `кодек ${plan.codecString ?? "?"} не поддерживается WebCodecs.`;
        throw new Error(`WebCodecs-экспорт недоступен: ${reason}`);
      } else {
        const reason = !plan.preset.webCodecs
          ? `пресет «${plan.preset.label}» доступен только через FFmpeg/NVENC`
          : support.reason ??
            `кодек ${plan.codecString ?? "?"} не поддерживается WebCodecs`;
        notes.push(`WebCodecs пропущен: ${reason}.`);
      }
    }

    return runNative();
  };
}
