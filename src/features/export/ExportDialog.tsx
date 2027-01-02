import * as Dialog from "@radix-ui/react-dialog";
import { invoke } from "@tauri-apps/api/core";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  Download,
  Film,
  FolderOpen,
  LoaderCircle,
  Music2,
  Square,
  Type,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { flushProjectSaves } from "../../lib/projectStore";
import { beginRenderActivity } from "../../lib/renderActivity";
import { isTauri } from "../../lib/tauri";
import { useDialogReturnFocus } from "../../lib/dialogFocus";
import { formatTimecode, parseTimecode } from "../../lib/time";
import {
  buildOverlayPlan,
  defaultRange,
  normalizeOutputPath,
  validateExportRequest,
} from "./plan";
import { EXPORT_PRESETS, getPreset } from "./presets";
import { ExportQueue, type QueueExecutor } from "./queue";
import { formatLrc, formatSrt } from "./subtitles";
import {
  cancelNativeExport,
  getDefaultExportDir,
  getExportCapabilities,
  openExportFolder,
  probeExportFile,
  sanitizeTaskId,
  saveTextFile,
  startNativeExport,
} from "./tauriExport";
import { collectSubtitleCues, contentEnd } from "./timeline";
import type {
  ExportEncoderCapabilities,
  ExportEngine,
  ExportJob,
  ExportPresetId,
  ExportProbe,
  ExportRange,
  ExportRequest,
  NativeExportFinished,
  ProjectStateLike,
} from "./types";
import { detectWebCodecsSupport, type WebCodecsSupport } from "./webcodecsSupport";

// The export engine (mediabunny, compositor, audio mix, FFmpeg bridge) is
// loaded only when a job actually starts, so opening the dialog stays light.
let exportExecutorPromise: Promise<QueueExecutor> | null = null;

function loadExportExecutor(): Promise<QueueExecutor> {
  exportExecutorPromise ??= import("./runner")
    .then((module) => module.createExportExecutor())
    .catch((error) => {
      // Allow a later job to retry if the async chunk failed to load.
      exportExecutorPromise = null;
      throw error;
    });
  return exportExecutorPromise;
}

const lazyExportExecutor: QueueExecutor = (context) =>
  loadExportExecutor().then((executor) => executor(context));

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectName: string;
  returnFocusRef?: RefObject<HTMLElement | null>;
};

const ENGINE_OPTIONS: { value: ExportEngine; label: string; hint: string }[] = [
  {
    value: "auto",
    label: "Авто (WebCodecs → FFmpeg/NVENC)",
    hint: "WYSIWYG: композитор + рендерер текста Stage 6 (пресеты/анимации) → H.264 WebCodecs; при недоступности — FFmpeg NVENC.",
  },
  {
    value: "webcodecs",
    label: "Только WebCodecs (WYSIWYG)",
    hint: "Покадровый композитор Canvas2D + рендерер текста Stage 6 + H.264 WebCodecs + mediabunny.",
  },
  {
    value: "ffmpeg",
    label: "Только FFmpeg/NVENC",
    hint: "Нативный рендер FFmpeg: NVENC H.264/HEVC, текст через libass.",
  },
];

const STATUS_LABELS: Record<ExportJob["status"], string> = {
  queued: "В очереди",
  preparing: "Подготовка",
  rendering: "Рендер",
  muxing: "Сборка",
  validating: "Проверка",
  done: "Готово",
  error: "Ошибка",
  cancelled: "Отменено",
};

function safeFileName(value: string): string {
  const cleaned = value
    .trim()
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || "lyree-export";
}

function joinPath(dir: string, name: string): string {
  if (!dir) {
    return name;
  }
  const separator = dir.includes("\\") ? "\\" : "/";
  return `${dir.replace(/[\\/]+$/, "")}${separator}${name}`;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "—";
  }
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ГБ`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
  }
  return `${(bytes / 1024).toFixed(1)} КБ`;
}

function formatBitrate(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) {
    return "—";
  }
  return `${(bps / 1_000_000).toFixed(2)} Мбит/с`;
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error ?? "Неизвестная ошибка");
}

function isAbort(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (typeof error === "object" &&
      error !== null &&
      (error as { name?: string }).name === "AbortError")
  );
}

function ProbeSummary({ probe }: { probe: ExportProbe | null }) {
  if (!probe) {
    return <p className="export-muted">ffprobe: данных нет.</p>;
  }
  const { video, audio, validation } = probe;
  return (
    <div className="export-probe">
      <div className={`export-verdict ${validation.valid ? "ok" : "warn"}`}>
        <span>{validation.valid ? "ffprobe: проверка пройдена" : "ffprobe: есть замечания"}</span>
        <span className="mono">
          A/V Δ {validation.avSyncDelta.toFixed(4)} с · длит. Δ{" "}
          {validation.durationDelta.toFixed(4)} с
        </span>
      </div>
      <dl className="export-probe-grid">
        <div>
          <dt>Длительность</dt>
          <dd className="mono">{probe.duration.toFixed(3)} с</dd>
        </div>
        <div>
          <dt>Размер</dt>
          <dd className="mono">{formatBytes(probe.sizeBytes)}</dd>
        </div>
        <div>
          <dt>Битрейт</dt>
          <dd className="mono">{formatBitrate(probe.bitRate)}</dd>
        </div>
        <div>
          <dt>Формат</dt>
          <dd className="mono">{probe.formatName || "—"}</dd>
        </div>
        <div>
          <dt>Видео</dt>
          <dd className="mono">
            {video
              ? `${video.codec.toUpperCase()} · ${video.width}×${video.height} · ${video.fps.toFixed(
                  2,
                )} fps · ${video.pixFmt}`
              : "нет"}
          </dd>
        </div>
        <div>
          <dt>Кадры</dt>
          <dd className="mono">
            {video?.frames ?? "—"}
            {validation.expectedFrames !== null ? ` / ${validation.expectedFrames}` : ""}
            {validation.frameDelta !== null ? ` · Δ ${validation.frameDelta}` : ""}
          </dd>
        </div>
        <div>
          <dt>Аудио</dt>
          <dd className="mono">
            {audio
              ? `${audio.codec.toUpperCase()} · ${audio.sampleRate} Гц · ${audio.channels} кан. · ${audio.duration.toFixed(
                  3,
                )} с`
              : "нет"}
          </dd>
        </div>
        <div>
          <dt>Синхронизация</dt>
          <dd className="mono">
            {audio
              ? validation.syncWithinOneFrame
                ? "в пределах кадра"
                : "рассинхрон > кадра"
              : "без аудио"}
          </dd>
        </div>
      </dl>
      {validation.issues.length > 0 && (
        <ul className="export-issues">
          {validation.issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function JobCard({
  job,
  onCancel,
  onOpenFolder,
  onReprobe,
}: {
  job: ExportJob;
  onCancel: (id: string) => void;
  onOpenFolder: (path: string) => void;
  onReprobe: (job: ExportJob) => void;
}) {
  const preset = getPreset(job.presetId);
  const active =
    job.status === "queued" ||
    job.status === "preparing" ||
    job.status === "rendering" ||
    job.status === "muxing" ||
    job.status === "validating";
  const result = job.result;
  return (
    <article className={`export-job ${job.status}`}>
      <header className="export-job-head">
        <div>
          <strong>{preset.label}</strong>
          <span className="mono muted">
            {" "}
            · {formatTimecode(job.range.start)} – {formatTimecode(job.range.end)}
          </span>
        </div>
        <span className={`export-status ${job.status}`}>{STATUS_LABELS[job.status]}</span>
      </header>
      <p className="export-job-path mono" title={result?.outputPath ?? job.outputPath}>
        {result?.outputPath ?? job.outputPath}
      </p>

      {active && (
        <div className="export-progress-row">
          <div
            className="export-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(job.progress * 100)}
          >
            <span style={{ width: `${Math.round(job.progress * 100)}%` }} />
          </div>
          <span className="mono">{Math.round(job.progress * 100)}%</span>
        </div>
      )}
      <div className="export-job-line">
        <span className="muted">{job.message}</span>
        <div className="export-job-actions">
          {active && (
            <button className="ghost compact" type="button" onClick={() => onCancel(job.id)}>
              <Square size={12} /> Отменить
            </button>
          )}
          {job.status === "done" && result && (
            <>
              <button
                className="ghost compact"
                type="button"
                onClick={() => onOpenFolder(result.outputPath)}
              >
                <FolderOpen size={13} /> Открыть папку
              </button>
              {result.probe && (
                <button className="ghost compact" type="button" onClick={() => onReprobe(job)}>
                  <Film size={13} /> Повторить ffprobe
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {job.error && <pre className="export-error">{job.error}</pre>}

      {result && (
        <div className="export-result">
          <p className="export-result-meta mono">
            {result.method === "webcodecs" ? "WebCodecs + mediabunny" : "FFmpeg"} · {result.usedCodec}
            {result.fallback ? " · CPU-fallback" : ""} · {result.frames} кадров ·{" "}
            {(result.elapsedMs / 1000).toFixed(1)} с
          </p>
          {result.notes.length > 0 && (
            <ul className="export-notes">
              {result.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
          <ProbeSummary probe={result.probe} />
        </div>
      )}
    </article>
  );
}

export function ExportDialog({ open, onOpenChange, projectName, returnFocusRef }: Props) {
  const onCloseAutoFocus = useDialogReturnFocus(
    open,
    ".top-actions .primary",
    returnFocusRef,
  );
  const queueRef = useRef<ExportQueue | null>(null);
  if (!queueRef.current) {
    queueRef.current = new ExportQueue(lazyExportExecutor);
  }
  const [jobs, setJobs] = useState<ExportJob[]>([]);
  const [state, setState] = useState<ProjectStateLike | null>(null);
  const [caps, setCaps] = useState<ExportEncoderCapabilities | null>(null);
  const [webSupport, setWebSupport] = useState<WebCodecsSupport | null>(null);
  const [defaultDir, setDefaultDir] = useState("");

  const [presetId, setPresetId] = useState<ExportPresetId>("h264-1080p30");
  const [engine, setEngine] = useState<ExportEngine>("auto");
  const [includeAudio, setIncludeAudio] = useState(true);
  const [rangeMode, setRangeMode] = useState<"all" | "custom">("all");
  const [rangeStartText, setRangeStartText] = useState("00:00.000");
  const [rangeEndText, setRangeEndText] = useState("00:00.000");
  const [outputPath, setOutputPath] = useState("");
  const pathTouchedRef = useRef(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reprobeBusy, setReprobeBusy] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const [overlayBusy, setOverlayBusy] = useState(false);
  const [overlayProgress, setOverlayProgress] = useState(0);
  const [overlayMessage, setOverlayMessage] = useState("");
  const [overlayError, setOverlayError] = useState<string | null>(null);
  const [overlayResult, setOverlayResult] = useState<NativeExportFinished | null>(null);
  const overlayTaskRef = useRef<{ taskId: string; controller: AbortController } | null>(null);

  const preset = getPreset(presetId);
  const tauri = isTauri();

  useEffect(() => {
    return queueRef.current!.subscribe(setJobs);
  }, []);

  const loadProject = useCallback(async () => {
    if (!isTauri()) {
      setState(null);
      setLoadError("Экспорт доступен только в настольном приложении Lyree X.");
      return;
    }
    setLoadError(null);
    try {
      await flushProjectSaves();
      const loaded = await invoke<ProjectStateLike | null>("load_project_state");
      setState(loaded);
      const doc = loaded?.timeline ?? null;
      const range = defaultRange(doc);
      setRangeStartText(formatTimecode(range.start));
      setRangeEndText(formatTimecode(range.end));
    } catch (error) {
      setLoadError(`Не удалось загрузить проект: ${errorText(error)}`);
    }
  }, []);

  const loadCapabilities = useCallback(async () => {
    try {
      const support = await detectWebCodecsSupport();
      setWebSupport(support);
    } catch (error) {
      setWebSupport({
        available: false,
        videoEncoder: false,
        offscreenCanvas: false,
        codecs: {},
        modes: {},
        reason: errorText(error),
      });
    }
    if (!isTauri()) {
      setCaps(null);
      return;
    }
    try {
      const [encoderCaps, dir] = await Promise.all([
        getExportCapabilities(),
        getDefaultExportDir(),
      ]);
      setCaps(encoderCaps);
      setDefaultDir(dir);
    } catch (error) {
      setNotice(`Не удалось проверить окружение экспорта: ${errorText(error)}`);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    void loadProject();
    void loadCapabilities();
  }, [open, loadProject, loadCapabilities, refreshTick]);

  const projectBase = useMemo(() => safeFileName(projectName), [projectName]);

  const suggestedPath = useCallback(
    (id: ExportPresetId) => {
      const candidate = getPreset(id);
      const fileName = `${projectBase}_${id}.${candidate.extension}`;
      return defaultDir ? joinPath(defaultDir, fileName) : fileName;
    },
    [defaultDir, projectBase],
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    if (!pathTouchedRef.current) {
      setOutputPath(suggestedPath(presetId));
    }
  }, [open, presetId, suggestedPath]);

  const contentEndSeconds = useMemo(
    () => (state?.timeline ? contentEnd(state.timeline) : 0),
    [state],
  );

  const customRange = useMemo<ExportRange>(() => {
    const start = parseTimecode(rangeStartText);
    const end = parseTimecode(rangeEndText);
    return {
      start: start ?? Number.NaN,
      end: end ?? Number.NaN,
    };
  }, [rangeStartText, rangeEndText]);

  const range: ExportRange =
    rangeMode === "all" ? { start: 0, end: contentEndSeconds } : customRange;

  const request: ExportRequest = useMemo(
    () => ({
      presetId,
      range,
      outputPath,
      engine,
      includeAudio,
    }),
    [presetId, range.start, range.end, outputPath, engine, includeAudio],
  );

  const validationErrors = useMemo(() => {
    if (!state) {
      return [loadError ?? "Проект ещё не загружен."];
    }
    const errors = validateExportRequest(request, state);
    if (engine === "webcodecs" && preset.webCodecs && webSupport) {
      if (!webSupport.available) {
        errors.push(
          `WebCodecs недоступен: ${webSupport.reason ?? "кодек не поддерживается."}`,
        );
      } else if (!webSupport.codecs[presetId]) {
        errors.push("WebCodecs не поддерживает выбранный пресет в этом WebView.");
      }
    }
    if (engine !== "webcodecs" && caps && !caps.ffmpegVersion) {
      errors.push("FFmpeg не найден в PATH — нативный путь экспорта недоступен.");
    }
    return errors;
  }, [state, loadError, request, engine, preset, presetId, webSupport, caps]);

  const cues = useMemo(() => {
    if (!state) {
      return [];
    }
    const validRange =
      Number.isFinite(range.start) && Number.isFinite(range.end) && range.end > range.start
        ? range
        : undefined;
    return collectSubtitleCues(state, validRange);
  }, [state, range.start, range.end]);

  async function pickOutputPath() {
    if (!tauri) {
      return;
    }
    const target = await saveDialog({
      title: "Куда сохранить видео",
      defaultPath: outputPath || suggestedPath(presetId),
      filters: [{ name: `${preset.extension.toUpperCase()} видео`, extensions: [preset.extension] }],
    });
    if (target) {
      setOutputPath(normalizeOutputPath(target, preset.extension));
      pathTouchedRef.current = true;
    }
  }

  function enqueueExport() {
    if (validationErrors.length > 0) {
      return;
    }
    pathTouchedRef.current = false;
    queueRef.current!.enqueue({
      presetId,
      engine,
      range: { start: Math.max(0, range.start), end: range.end },
      outputPath,
      includeAudio,
    });
  }

  async function exportSubtitles(kind: "srt" | "lrc") {
    if (!state || cues.length === 0) {
      setNotice("Нет текста или таймингов для экспорта субтитров.");
      return;
    }
    if (!tauri) {
      setNotice("Сохранение файлов доступно только в приложении.");
      return;
    }
    try {
      const target = await saveDialog({
        title: kind === "srt" ? "Сохранить SRT" : "Сохранить LRC",
        defaultPath: joinPath(defaultDir || ".", `${projectBase}.${kind}`),
        filters: [
          { name: kind.toUpperCase(), extensions: [kind] },
        ],
      });
      if (!target) {
        return;
      }
      const content =
        kind === "srt" ? formatSrt(cues) : formatLrc(cues, { title: projectName });
      await saveTextFile(target, content);
      setNotice(`${kind.toUpperCase()} сохранён: ${target} (${cues.length} строк)`);
    } catch (error) {
      setNotice(`Не удалось сохранить ${kind.toUpperCase()}: ${errorText(error)}`);
    }
  }

  async function exportTextOverlay() {
    if (!state?.timeline) {
      setNotice("Проект ещё не загружен.");
      return;
    }
    if (!tauri) {
      setNotice("Экспорт оверлея доступен только в приложении.");
      return;
    }
    if (!Number.isFinite(range.start) || !Number.isFinite(range.end) || range.end <= range.start) {
      setNotice("Укажите корректный диапазон для оверлея.");
      return;
    }
    let endOverlayActivity: (() => void) | null = null;
    try {
      const target = await saveDialog({
        title: "Сохранить текстовый оверлей (ProRes 4444)",
        defaultPath: joinPath(
          defaultDir || ".",
          `${projectBase}_text_${Math.round(range.start)}-${Math.round(range.end)}.mov`,
        ),
        filters: [{ name: "ProRes 4444 MOV", extensions: ["mov"] }],
      });
      if (!target) {
        return;
      }
      const plan = buildOverlayPlan(state, range, target, {
        width: preset.width,
        height: preset.height,
        fps: preset.fps,
      });
      const taskId = sanitizeTaskId(`ov-${Date.now().toString(36)}`);
      const controller = new AbortController();
      overlayTaskRef.current = { taskId, controller };
      setOverlayBusy(true);
      setOverlayError(null);
      setOverlayResult(null);
      setOverlayProgress(0);
      setOverlayMessage("Запуск FFmpeg (ProRes 4444)…");
      // ProRes overlay export runs FFmpeg directly (not through ExportQueue);
      // hold the render-activity guard so the updater defers during it too.
      endOverlayActivity = beginRenderActivity("export", `overlay-${taskId}`);
      const finished = await startNativeExport(
        plan,
        taskId,
        (progress, _outTime, speed) => {
          setOverlayProgress(progress);
          setOverlayMessage(
            `ProRes 4444: ${Math.round(progress * 100)}%${speed ? ` · ${speed}` : ""}`,
          );
        },
        controller.signal,
      );
      setOverlayResult(finished);
      setOverlayProgress(1);
      setOverlayMessage("Готово");
    } catch (error) {
      if (isAbort(error)) {
        setOverlayError("Отменено");
        setOverlayMessage("Отменено");
      } else {
        setOverlayError(errorText(error));
        setOverlayMessage("Ошибка");
      }
    } finally {
      endOverlayActivity?.();
      setOverlayBusy(false);
      overlayTaskRef.current = null;
    }
  }

  function cancelOverlay() {
    const current = overlayTaskRef.current;
    if (!current) {
      return;
    }
    current.controller.abort();
    void cancelNativeExport(current.taskId);
  }

  async function reprobe(job: ExportJob) {
    const path = job.result?.outputPath;
    if (!path) {
      return;
    }
    setReprobeBusy(true);
    try {
      const probe = await probeExportFile(path);
      setNotice(
        `ffprobe ${safeFileName(path)}: ${probe.duration.toFixed(3)} с, ${
          probe.video ? `${probe.video.width}×${probe.video.height}@${probe.video.fps.toFixed(2)}` : "нет видео"
        }, ${probe.validation.valid ? "OK" : probe.validation.issues.join("; ")}`,
      );
    } catch (error) {
      setNotice(`ffprobe ошибка: ${errorText(error)}`);
    } finally {
      setReprobeBusy(false);
    }
  }

  async function openFolder(path: string) {
    try {
      await openExportFolder(path);
    } catch (error) {
      setNotice(`Не удалось открыть папку: ${errorText(error)}`);
    }
  }

  const ffmpegSummary = caps
    ? caps.ffmpegVersion
      ? `FFmpeg: ${caps.ffmpegVersion.split(" Copyright")[0]} · NVENC H.264 ${
          caps.encoders.h264NvencWorking ? "✓" : "✗"
        } · NVENC HEVC ${caps.encoders.hevcNvencWorking ? "✓" : "✗"} · libx264 ${
          caps.encoders.libx264 ? "✓" : "✗"
        } · ProRes ${caps.encoders.proresKs ? "✓" : "✗"}`
      : "FFmpeg не найден в PATH"
    : "FFmpeg: проверка…";

  const webSummary = webSupport
    ? webSupport.available
      ? `WebCodecs: ${EXPORT_PRESETS.filter((item) => webSupport.codecs[item.id])
          .map((item) => item.id.replace("h264-", ""))
          .join(", ")}`
      : `WebCodecs: ${webSupport.reason ?? "недоступен"}`
    : "WebCodecs: проверка…";

  const activeJobs = jobs.filter(
    (job) =>
      job.status === "queued" ||
      job.status === "preparing" ||
      job.status === "rendering" ||
      job.status === "muxing" ||
      job.status === "validating",
  ).length;

  const nativeFallbackWarnings: string[] = [];
  if (preset.nativeCodec === "h264_nvenc" && caps && !caps.encoders.h264NvencWorking) {
    nativeFallbackWarnings.push(
      caps.encoders.libx264
        ? "NVENC H.264 недоступен — FFmpeg-путь перейдёт на CPU-fallback libx264."
        : "NVENC H.264 недоступен, CPU-fallback отсутствует.",
    );
  }
  if (preset.nativeCodec === "hevc_nvenc" && caps && !caps.encoders.hevcNvencWorking) {
    nativeFallbackWarnings.push(
      caps.encoders.libx265
        ? "NVENC HEVC недоступен — FFmpeg-путь перейдёт на медленный CPU-fallback libx265."
        : "NVENC HEVC недоступен, CPU-fallback отсутствует.",
    );
  }
  if (preset.videoCodec === "prores") {
    nativeFallbackWarnings.push("ProRes 422 HQ кодируется на CPU (prores_ks) — экспериментальный пресет.");
  }

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="timing-overlay" />
        <Dialog.Content
          className="timing-dialog export-dialog"
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <header className="timing-head">
            <div>
              <p className="eyebrow">Экспорт</p>
              <Dialog.Title asChild>
                <h2>Экспорт видео</h2>
              </Dialog.Title>
              <Dialog.Description className="timing-subtitle">
                WYSIWYG-экспорт таймлайна: WebCodecs H.264 (композитор Canvas2D + mediabunny) или
                FFmpeg/NVENC. После сборки файл проверяется через ffprobe.
              </Dialog.Description>
            </div>
            <div className="timing-head-actions">
              <span className="timing-chip mono">
                <Film size={13} /> {preset.width}×{preset.height} · {preset.fps} fps
              </span>
              <button
                className="icon-button"
                type="button"
                onClick={() => setRefreshTick((value) => value + 1)}
                aria-label="Обновить состояние проекта и окружения"
                title="Обновить состояние проекта и окружения"
              >
                <LoaderCircle size={14} />
              </button>
              <Dialog.Close asChild>
                <button className="icon-button" type="button" aria-label="Закрыть">
                  <X size={15} />
                </button>
              </Dialog.Close>
            </div>
          </header>

          <div className="export-body">
            <section className="export-form">
              <div className="export-section">
                <h3>Пресет и способ</h3>
                <label className="field">
                  <span className="field-label">Пресет</span>
                  <select
                    value={presetId}
                    onChange={(event) => setPresetId(event.target.value as ExportPresetId)}
                  >
                    {EXPORT_PRESETS.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <span className="export-hint">
                    {preset.description}
                    {preset.notes ? ` ${preset.notes}` : ""}
                  </span>
                </label>

                <label className="field">
                  <span className="field-label">Движок</span>
                  <select
                    value={engine}
                    onChange={(event) => setEngine(event.target.value as ExportEngine)}
                  >
                    {ENGINE_OPTIONS.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                  <span className="export-hint">
                    {ENGINE_OPTIONS.find((item) => item.value === engine)?.hint}
                  </span>
                </label>

                <div className="export-capabilities mono">
                  <span className={webSupport?.available ? "ok" : "warn"}>{webSummary}</span>
                  <span
                    className={
                      caps?.encoders.h264NvencWorking || caps?.encoders.hevcNvencWorking
                        ? "ok"
                        : "warn"
                    }
                  >
                    {ffmpegSummary}
                  </span>
                  {!caps?.ffprobeAvailable && caps && (
                    <span className="warn">ffprobe не найден — проверка результата недоступна.</span>
                  )}
                </div>
                {nativeFallbackWarnings.map((warning) => (
                  <p className="export-warning" key={warning}>
                    {warning}
                  </p>
                ))}
              </div>

              <div className="export-section">
                <h3>Диапазон</h3>
                <div className="export-range-modes">
                  <button
                    type="button"
                    className={`ghost compact ${rangeMode === "all" ? "active" : ""}`}
                    onClick={() => setRangeMode("all")}
                  >
                    Весь проект ({formatTimecode(contentEndSeconds)})
                  </button>
                  <button
                    type="button"
                    className={`ghost compact ${rangeMode === "custom" ? "active" : ""}`}
                    onClick={() => setRangeMode("custom")}
                  >
                    Свой диапазон
                  </button>
                </div>
                {rangeMode === "custom" && (
                  <div className="field-grid">
                    <label className="field">
                      <span className="field-label">Начало</span>
                      <input
                        className="mono"
                        value={rangeStartText}
                        onChange={(event) => setRangeStartText(event.target.value)}
                        placeholder="00:00.000"
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">Конец</span>
                      <input
                        className="mono"
                        value={rangeEndText}
                        onChange={(event) => setRangeEndText(event.target.value)}
                        placeholder="00:30.000"
                      />
                    </label>
                  </div>
                )}
                <span className="export-hint mono">
                  Экспорт: {Number.isFinite(range.start) ? range.start.toFixed(3) : "?"} –{" "}
                  {Number.isFinite(range.end) ? range.end.toFixed(3) : "?"} с ·{" "}
                  {Number.isFinite(range.start) && Number.isFinite(range.end) && range.end > range.start
                    ? Math.ceil((range.end - range.start) * preset.fps - 1e-6)
                    : 0}{" "}
                  кадров
                </span>
                <label className="check-row export-check">
                  <input
                    type="checkbox"
                    checked={includeAudio}
                    onChange={(event) => setIncludeAudio(event.target.checked)}
                  />
                  <span>Добавить аудиодорожку (AAC)</span>
                </label>
              </div>

              <div className="export-section">
                <h3>Файл</h3>
                <label className="field">
                  <span className="field-label">Путь сохранения</span>
                  <div className="export-path-row">
                    <input
                      className="mono"
                      value={outputPath}
                      onChange={(event) => {
                        pathTouchedRef.current = true;
                        setOutputPath(event.target.value);
                      }}
                      placeholder="C:\Users\...\video.mp4"
                    />
                    <button className="ghost" type="button" onClick={() => void pickOutputPath()}>
                      <FolderOpen size={13} /> Выбрать…
                    </button>
                  </div>
                </label>
              </div>

              {validationErrors.length > 0 && (
                <ul className="export-errors">
                  {validationErrors.map((error) => (
                    <li key={error}>{error}</li>
                  ))}
                </ul>
              )}

              <div className="export-actions">
                <button
                  className="primary"
                  type="button"
                  disabled={validationErrors.length > 0 || !tauri}
                  onClick={enqueueExport}
                >
                  <Download size={15} /> Экспортировать
                </button>
                {activeJobs > 0 && (
                  <span className="mono muted">В работе: {activeJobs}</span>
                )}
              </div>

              <div className="export-section export-side-tools">
                <h3>Субтитры и оверлей</h3>
                <div className="export-tool-row">
                  <button
                    className="ghost"
                    type="button"
                    disabled={cues.length === 0}
                    onClick={() => void exportSubtitles("srt")}
                    title="Экспорт текста/таймингов в SRT"
                  >
                    <Type size={13} /> SRT ({cues.length})
                  </button>
                  <button
                    className="ghost"
                    type="button"
                    disabled={cues.length === 0}
                    onClick={() => void exportSubtitles("lrc")}
                    title="Экспорт текста/таймингов в LRC"
                  >
                    <Music2 size={13} /> LRC ({cues.length})
                  </button>
                </div>
                <div className="export-tool-row">
                  <button
                    className="ghost"
                    type="button"
                    disabled={overlayBusy || !tauri}
                    onClick={() => void exportTextOverlay()}
                  >
                    <Film size={13} /> Текст оверлеем (ProRes 4444)
                  </button>
                  {overlayBusy && (
                    <button className="ghost" type="button" onClick={cancelOverlay}>
                      <Square size={12} /> Отменить
                    </button>
                  )}
                </div>
                <span className="export-hint">
                  Оверлей: только текстовые клипы с альфа-каналом (MOV, yuva444p10le), {preset.width}×
                  {preset.height}@{preset.fps}. Текст рендерится через libass (Stage 6-рендерер
                  подключается к композитору отдельно).
                </span>
                {overlayBusy && (
                  <div className="export-progress-row">
                    <div className="export-progress">
                      <span style={{ width: `${Math.round(overlayProgress * 100)}%` }} />
                    </div>
                    <span className="mono">{Math.round(overlayProgress * 100)}%</span>
                  </div>
                )}
                {overlayMessage && !overlayError && (
                  <span className="export-hint mono">{overlayMessage}</span>
                )}
                {overlayError && <pre className="export-error">{overlayError}</pre>}
                {overlayResult?.status === "done" && overlayResult.outputPath && (
                  <div className="export-overlay-result">
                    <span className="mono">
                      Оверлей готов: {overlayResult.outputPath}
                    </span>
                    <button
                      className="ghost compact"
                      type="button"
                      onClick={() => void openFolder(overlayResult.outputPath!)}
                    >
                      <FolderOpen size={13} /> Открыть папку
                    </button>
                  </div>
                )}
              </div>
            </section>

            <section className="export-queue">
              <div className="export-queue-head">
                <div>
                  <h3>Очередь экспорта</h3>
                  <span className="export-hint">Фоновая очередь: задачи выполняются по одной.</span>
                </div>
                <button
                  className="ghost compact"
                  type="button"
                  disabled={jobs.length === activeJobs}
                  onClick={() => queueRef.current!.clearFinished()}
                >
                  Очистить завершённые
                </button>
              </div>
              {notice && (
                <div className="export-notice" role="status" aria-live="polite">
                  <span>{notice}</span>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label="Закрыть уведомление"
                    onClick={() => setNotice(null)}
                  >
                    <X size={12} />
                  </button>
                </div>
              )}
              {loadError && <p className="export-warning">{loadError}</p>}
              {jobs.length === 0 ? (
                <p className="export-muted">
                  Заданий пока нет. Выберите пресет и нажмите «Экспортировать» — прогресс, отмена и
                  результат с проверкой ffprobe появятся здесь.
                </p>
              ) : (
                <div className="export-job-list">
                  {[...jobs].reverse().map((job) => (
                    <JobCard
                      key={job.id}
                      job={job}
                      onCancel={(id) => void queueRef.current!.cancel(id)}
                      onOpenFolder={(path) => void openFolder(path)}
                      onReprobe={(target) => void reprobe(target)}
                    />
                  ))}
                </div>
              )}
              {reprobeBusy && <span className="export-hint mono">ffprobe…</span>}
            </section>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
