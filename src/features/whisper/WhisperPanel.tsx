import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  FolderOpen,
  LoaderCircle,
  Mic,
  RotateCcw,
  Square,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { getLyricsSnapshot, lyricsActions } from "../lyrics/bridge";
import type { LyricsDoc } from "../lyrics/model";
import { saveProjectPatch } from "../../lib/projectStore";
import { isTauri } from "../../lib/tauri";
import {
  confidenceTone,
  describeSource,
  formatSeconds,
  isLowConfidence,
  lyricsDocToLyricsText,
  mergeLyricsWithResult,
  previousLyricsFromBlock,
  resultStats,
  sanitizeTimingResult,
} from "./adapter";
import type {
  TimingResult,
  WhisperAppliedInfo,
  WhisperOutcome,
  WhisperPhase,
  WhisperProgressEvent,
  WhisperProjectBlock,
  WhisperStatus,
} from "./types";
import { WHISPER_BLOCK_VERSION } from "./types";

type ProjectMedia = {
  id?: string;
  name?: string;
  path: string;
  kind?: string;
  duration?: number | null;
};

type ProjectState = {
  media?: ProjectMedia[];
  whisper?: WhisperProjectBlock | null;
};

const LANGUAGES: [string, string][] = [
  ["auto", "Авто (определить)"],
  ["ru", "Русский"],
  ["en", "English"],
  ["uk", "Українська"],
  ["de", "Deutsch"],
  ["fr", "Français"],
  ["es", "Español"],
  ["it", "Italiano"],
  ["pt", "Português"],
  ["pl", "Polski"],
  ["tr", "Türkçe"],
  ["ja", "日本語"],
  ["ko", "한국어"],
  ["zh", "中文"],
];

const PHASE_LABELS: Record<WhisperPhase, string> = {
  model: "Загрузка модели",
  decode: "Декодирование аудио",
  transcribe: "Распознавание речи",
  align: "Выравнивание по тексту",
  done: "Готово",
};

function createJobId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `whisper-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

function percent(value: number): string {
  return `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`;
}

function wordCount(doc: LyricsDoc): number {
  return doc.lines.reduce((total, line) => total + line.words.length, 0);
}

export function WhisperPanel({
  onClose,
  onApplied,
}: {
  onClose: () => void;
  onApplied?: (info: WhisperAppliedInfo) => void;
}) {
  const [mediaOptions, setMediaOptions] = useState<ProjectMedia[]>([]);
  const [mediaPath, setMediaPath] = useState("");
  const [lyrics, setLyrics] = useState("");
  const [language, setLanguage] = useState("auto");
  const [modelId, setModelId] = useState("");
  const [modelPath, setModelPath] = useState("");
  const [force, setForce] = useState(false);
  const [status, setStatus] = useState<WhisperStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [result, setResult] = useState<TimingResult | null>(null);
  const [block, setBlock] = useState<WhisperProjectBlock | null>(null);
  const [existingLyrics, setExistingLyrics] = useState<LyricsDoc | null>(null);
  const [running, setRunning] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState<{
    phase: WhisperPhase;
    progress: number;
    detail?: string | null;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [applyMode, setApplyMode] = useState<"merge" | "replace">("replace");
  const [selectedLine, setSelectedLine] = useState(0);
  const [problemOnly, setProblemOnly] = useState(false);
  const [applying, setApplying] = useState(false);
  const activeJobRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const currentLyrics = getLyricsSnapshot().lyrics;
    setExistingLyrics(currentLyrics);

    if (!isTauri()) {
      setLoading(false);
      setLyrics(lyricsDocToLyricsText(currentLyrics));
      setApplyMode(currentLyrics.lines.length > 0 ? "merge" : "replace");
      setStatusError("Распознавание Whisper доступно только в приложении Lyree X.");
      return;
    }
    void invoke<ProjectState | null>("load_project_state")
      .then((state) => {
        if (cancelled) {
          return;
        }
        const items = Array.isArray(state?.media) ? state.media : [];
        const options = items.filter(
          (item): item is ProjectMedia =>
            typeof item?.path === "string" &&
            item.path.length > 0 &&
            (item.kind === "audio" || item.kind === "video"),
        );
        setMediaOptions(options);

        const storedBlock =
          state?.whisper && typeof state.whisper === "object"
            ? state.whisper
            : null;
        setBlock(storedBlock);
        const savedResult = sanitizeTimingResult(storedBlock?.result);
        if (savedResult) {
          setResult(savedResult);
        }

        const settings = storedBlock?.settings ?? {};
        const savedAudio = storedBlock?.mediaPath;
        if (savedAudio && options.some((option) => option.path === savedAudio)) {
          setMediaPath(savedAudio);
        } else {
          const preferred =
            options.find((option) => option.kind === "audio") ?? options[0];
          if (preferred) {
            setMediaPath(preferred.path);
          }
        }
        const currentText = lyricsDocToLyricsText(currentLyrics);
        setLyrics(
          typeof settings.lyricsDraft === "string" && settings.lyricsDraft.trim()
            ? settings.lyricsDraft
            : currentText,
        );
        setLanguage(settings.language || "auto");
        setModelId(settings.modelId || "");
        setModelPath(settings.modelPath || "");
        setApplyMode(currentLyrics.lines.length > 0 ? "merge" : "replace");
      })
      .catch((loadError) => {
        if (!cancelled) {
          setError(String(loadError));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isTauri() || loading) {
      return;
    }
    let cancelled = false;
    setStatusError(null);
    void invoke<WhisperStatus>("whisper_status", {
      modelPath: modelPath || null,
      modelId: modelId || null,
    })
      .then((value) => {
        if (!cancelled) {
          setStatus(value);
        }
      })
      .catch((statusFailure) => {
        if (!cancelled) {
          setStatusError(String(statusFailure));
          setStatus(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [loading, modelPath, modelId]);

  useEffect(() => {
    if (!isTauri()) {
      return;
    }
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void listen<WhisperProgressEvent>("whisper-progress", (event) => {
      if (event.payload.jobId !== activeJobRef.current) {
        return;
      }
      setProgress({
        phase: event.payload.phase,
        progress: event.payload.progress,
        detail: event.payload.detail,
      });
    }).then((stop) => {
      if (disposed) {
        stop();
      } else {
        unlisten = stop;
      }
    });
    return () => {
      disposed = true;
      unlisten?.();
      const activeJob = activeJobRef.current;
      if (activeJob) {
        activeJobRef.current = null;
        void invoke("whisper_cancel", { jobId: activeJob }).catch(() => undefined);
      }
    };
  }, []);

  async function persistBlock(
    patch: Partial<WhisperProjectBlock>,
  ): Promise<WhisperProjectBlock> {
    const base: WhisperProjectBlock = block ?? { version: WHISPER_BLOCK_VERSION };
    const next: WhisperProjectBlock = {
      ...base,
      ...patch,
      version: WHISPER_BLOCK_VERSION,
      settings: {
        ...(base.settings ?? {}),
        ...(patch.settings ?? {}),
        language,
        modelId: modelId || undefined,
        modelPath: modelPath || null,
        lyricsDraft: lyrics,
      },
    };
    setBlock(next);
    await saveProjectPatch({ whisper: next });
    return next;
  }

  async function chooseAudioFile() {
    const selected = await open({
      title: "Выбрать аудио или видео",
      multiple: false,
      filters: [
        {
          name: "Аудио и видео",
          extensions: [
            "wav",
            "mp3",
            "flac",
            "m4a",
            "aac",
            "ogg",
            "mp4",
            "mov",
            "mkv",
            "webm",
          ],
        },
      ],
    });
    if (typeof selected === "string" && selected) {
      setMediaOptions((current) =>
        current.some((item) => item.path === selected)
          ? current
          : [...current, { path: selected, name: fileName(selected), kind: "audio" }],
      );
      setMediaPath(selected);
    }
  }

  async function chooseModelFile() {
    const selected = await open({
      title: "Выбрать модель Whisper (ggml-*.bin)",
      multiple: false,
      filters: [{ name: "Модель Whisper", extensions: ["bin"] }],
    });
    if (typeof selected === "string" && selected) {
      setModelPath(selected);
      setModelId("");
    }
  }

  async function extract() {
    if (!isTauri() || running) {
      return;
    }
    if (!mediaPath) {
      setError("Сначала выберите аудио или видео с дорожкой.");
      return;
    }
    if (
      status?.model_required &&
      !status.selected_model_path &&
      !modelPath
    ) {
      setError(
        "Модель Whisper не найдена. Положите ggml-*.bin в папку моделей или выберите файл вручную.",
      );
      return;
    }
    const jobId = createJobId();
    activeJobRef.current = jobId;
    setRunning(true);
    setCancelling(false);
    setError(null);
    setNotice(null);
    setProgress({ phase: "decode", progress: 0 });
    try {
      const outcome = await invoke<WhisperOutcome>("whisper_extract", {
        request: {
          jobId,
          mediaPath,
          lyrics: lyrics.trim() ? lyrics.replace(/\uFEFF/g, "") : null,
          language: language === "auto" ? null : language,
          modelPath: modelPath && !customModelMissing ? modelPath : null,
          modelId: customModelMissing
            ? status?.selected?.id ?? null
            : modelId || status?.selected?.id || null,
          force,
        },
      });
      if (activeJobRef.current !== jobId) {
        return;
      }
      if (outcome.status === "cancelled") {
        setProgress(null);
        setNotice("Распознавание отменено. Текущие тайминги не изменены.");
        return;
      }
      const sanitized = sanitizeTimingResult(outcome.result);
      if (!sanitized) {
        setError("Whisper не распознал ни одного слова.");
        return;
      }
      setResult(sanitized);
      setSelectedLine(0);
      setProblemOnly(false);
      setNotice(
        outcome.cached
          ? `Готово из кэша за ${(outcome.elapsed_ms / 1000).toFixed(2)} с`
          : `Готово за ${(outcome.elapsed_ms / 1000).toFixed(2)} с · ${outcome.backend}${outcome.device ? ` (${outcome.device})` : ""}`,
      );
      await persistBlock({
        mediaPath,
        modelId: outcome.model_id,
        language: outcome.language,
        result: sanitized,
        meta: {
          cached: outcome.cached,
          elapsedMs: outcome.elapsed_ms,
          backend: outcome.backend,
          device: outcome.device,
          createdAt: Date.now(),
        },
      });
    } catch (extractError) {
      if (activeJobRef.current === jobId) {
        setProgress(null);
        setError(String(extractError));
      }
    } finally {
      if (activeJobRef.current === jobId) {
        activeJobRef.current = null;
        setRunning(false);
        setCancelling(false);
      }
    }
  }

  function cancel() {
    const jobId = activeJobRef.current;
    if (!jobId) {
      return;
    }
    setCancelling(true);
    void invoke("whisper_cancel", { jobId }).catch(() => undefined);
  }

  async function apply() {
    if (!result || applying || running) {
      return;
    }
    setApplying(true);
    setError(null);
    try {
      // Read the live canonical lyrics from the Stage 5 bridge (includes
      // edits not flushed to disk yet) and merge against them.
      const currentLyrics = getLyricsSnapshot().lyrics;
      const { doc, whisperLineIds } = mergeLyricsWithResult(
        currentLyrics,
        result,
        applyMode,
      );
      const previous = currentLyrics.lines.length > 0 ? currentLyrics : null;
      const base: WhisperProjectBlock = block ?? { version: WHISPER_BLOCK_VERSION };
      const nextBlock: WhisperProjectBlock = {
        ...base,
        version: WHISPER_BLOCK_VERSION,
        mediaPath: mediaPath || undefined,
        result,
        appliedAt: Date.now(),
        applyMode,
        previousTimings: previous,
        settings: {
          ...(base.settings ?? {}),
          language,
          modelId: modelId || undefined,
          modelPath: modelPath || null,
          lyricsDraft: lyrics,
        },
      };
      // Canonical Stage 5 path: commits timeline.lyrics (+ syncs linked
      // text clips) as one undo step and persists the timeline.
      lyricsActions.replaceLyrics(doc, { createClips: false });
      await saveProjectPatch({ whisper: nextBlock });
      setBlock(nextBlock);
      setExistingLyrics(doc);
      onApplied?.({
        mode: applyMode,
        doc,
        firstLineId: whisperLineIds[0] ?? doc.lines[0]?.id ?? null,
        lines: doc.lines.length,
        words: wordCount(doc),
      });
    } catch (applyError) {
      setError(String(applyError));
    } finally {
      setApplying(false);
    }
  }

  async function restorePrevious() {
    const previous = previousLyricsFromBlock(block);
    if (!previous || applying) {
      return;
    }
    setApplying(true);
    setError(null);
    try {
      const current = getLyricsSnapshot().lyrics;
      const base: WhisperProjectBlock = block ?? { version: WHISPER_BLOCK_VERSION };
      const nextBlock: WhisperProjectBlock = {
        ...base,
        appliedAt: Date.now(),
        previousTimings: current.lines.length > 0 ? current : null,
      };
      lyricsActions.replaceLyrics(previous, { createClips: false });
      await saveProjectPatch({ whisper: nextBlock });
      setBlock(nextBlock);
      setExistingLyrics(previous);
      onApplied?.({
        mode: "restore",
        doc: previous,
        firstLineId: previous.lines[0]?.id ?? null,
        lines: previous.lines.length,
        words: wordCount(previous),
      });
    } catch (restoreError) {
      setError(String(restoreError));
    } finally {
      setApplying(false);
    }
  }

  const stats = useMemo(() => (result ? resultStats(result) : null), [result]);
  const selected = result?.lines[selectedLine] ?? result?.lines[0] ?? null;
  const selectedIndex =
    result && selected ? Math.max(0, result.lines.indexOf(selected)) : 0;
  const visibleWords = useMemo(() => {
    if (!selected) {
      return [];
    }
    return selected.words
      .map((word, index) => ({ word, index }))
      .filter(({ word }) => !problemOnly || isLowConfidence(word));
  }, [selected, problemOnly]);

  const presentModels = useMemo(
    () => (status?.models ?? []).filter((model) => model.present),
    [status],
  );
  const customModelMissing = Boolean(
    modelPath &&
      status &&
      status.model_required &&
      status.selected_model_path !== modelPath,
  );
  const selectModelValue =
    modelPath && !customModelMissing
      ? "__custom__"
      : modelId || status?.selected?.id || "";
  const modelMissing =
    Boolean(status) &&
    status?.model_required &&
    !status.selected_model_path;
  const existingCount = existingLyrics?.lines?.length ?? 0;
  const hasPrevious = Boolean(previousLyricsFromBlock(block));
  const canExtract =
    isTauri() && !running && Boolean(mediaPath) && !modelMissing;
  const languageOptions = useMemo(() => {
    if (LANGUAGES.some(([value]) => value === language)) {
      return LANGUAGES;
    }
    return [...LANGUAGES, [language, language] as [string, string]];
  }, [language]);

  return (
    <div className="whisper-panel">
      <div className="whisper-body">
        <aside className="whisper-setup" aria-label="Настройки распознавания">
          <button className="whisper-back" type="button" onClick={onClose}>
            <ArrowLeft size={14} /> К лирике
          </button>

          <div className="whisper-section">
            <div className="whisper-section-head">
              <span>Движок</span>
              <span
                className={`whisper-engine-badge ${
                  status?.available ? "ready" : "missing"
                }`}
              >
                {status?.available
                  ? status.engine === "mock"
                    ? "MOCK"
                    : status.vulkan
                      ? "VULKAN"
                      : "CPU"
                  : "—"}
              </span>
            </div>
            <div className="whisper-status-line">
              {status ? status.backend : loading ? "Проверка…" : "Недоступно"}
            </div>
            {status && (
              <div className="whisper-status-sub mono">
                {status.engine} · {status.device}
              </div>
            )}
          </div>

          <div className="whisper-section">
            <div className="whisper-section-head">
              <span>Модель Whisper</span>
              {modelMissing && (
                <span className="whisper-engine-badge missing">НЕТ</span>
              )}
            </div>
            <div className="whisper-model-row">
              <select
                aria-label="Модель Whisper"
                value={selectModelValue}
                disabled={running || !isTauri()}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "__custom__") {
                    void chooseModelFile();
                    return;
                  }
                  setModelId(value);
                  setModelPath("");
                }}
              >
                {presentModels.length === 0 && !modelPath && (
                  <option value="">Модель не найдена</option>
                )}
                {presentModels.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.file_name} · ~{model.actual_size_mb ?? model.size_mb} МБ
                  </option>
                ))}
                {modelPath && (
                  <option value="__custom__">{fileName(modelPath)}</option>
                )}
              </select>
              <button
                className="ghost compact"
                type="button"
                onClick={() => void chooseModelFile()}
                disabled={running || !isTauri()}
                title="Выбрать файл ggml-*.bin вручную"
              >
                <FolderOpen size={14} />
              </button>
            </div>
            {modelPath && (
              <div className="whisper-models-dir mono" title={modelPath}>
                {modelPath}
              </div>
            )}
            {status && (
              <div
                className="whisper-models-dir mono"
                title={(status.model_dirs ?? []).join("\n")}
              >
                {status.models_dir}
              </div>
            )}
            {status?.env_model && (
              <div className="whisper-hint mono" title={status.env_model}>
                Переменная: {status.env_model}
              </div>
            )}
            {modelMissing && status && !customModelMissing && (
              <p className="whisper-hint warn">
                Положите ggml-small.bin или ggml-large-v3-turbo-q5_0.bin в папку
                моделей выше либо выберите .bin вручную.
              </p>
            )}
            {customModelMissing && (
              <p className="whisper-hint warn">
                Выбранный файл модели не найден: {fileName(modelPath)}.
                {status?.selected_model_path
                  ? ` Используется ${status.selected?.file_name ?? "модель по умолчанию"}.`
                  : ""}
              </p>
            )}
          </div>

          <div className="whisper-section">
            <div className="whisper-section-head">
              <span>Аудио</span>
            </div>
            <div className="whisper-model-row">
              <select
                aria-label="Аудиоисточник"
                value={
                  mediaOptions.some((item) => item.path === mediaPath)
                    ? mediaPath
                    : mediaPath
                      ? "__custom__"
                      : ""
                }
                disabled={running || !isTauri()}
                onChange={(event) => {
                  const value = event.target.value;
                  if (value === "__custom__") {
                    void chooseAudioFile();
                    return;
                  }
                  setMediaPath(value);
                }}
              >
                {mediaOptions.length === 0 && !mediaPath && (
                  <option value="">Нет аудио в проекте</option>
                )}
                {mediaOptions.map((item) => (
                  <option key={item.path} value={item.path}>
                    {item.name || fileName(item.path)}
                    {item.kind === "video" ? " · видео" : ""}
                  </option>
                ))}
                {mediaPath && !mediaOptions.some((item) => item.path === mediaPath) && (
                  <option value="__custom__">{fileName(mediaPath)}</option>
                )}
              </select>
              <button
                className="ghost compact"
                type="button"
                onClick={() => void chooseAudioFile()}
                disabled={running || !isTauri()}
                title="Выбрать файл с диска"
              >
                <FolderOpen size={14} />
              </button>
            </div>
            {mediaOptions.length === 0 && !mediaPath && (
              <p className="whisper-hint warn">
                Импортируйте аудио или видео в проект либо выберите файл вручную.
              </p>
            )}
            {mediaPath && (
              <div className="whisper-hint mono" title={mediaPath}>
                {fileName(mediaPath)}
              </div>
            )}
          </div>

          <div className="whisper-section">
            <div className="whisper-section-head">
              <span>Язык</span>
            </div>
            <select
              aria-label="Язык распознавания"
              value={language}
              disabled={running}
              onChange={(event) => setLanguage(event.target.value)}
            >
              {languageOptions.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div className="whisper-section whisper-lyrics-section">
            <div className="whisper-section-head">
              <span>Текст песни (необязательно)</span>
              <button
                className="whisper-link"
                type="button"
                disabled={running || !existingCount}
                onClick={() => setLyrics(lyricsDocToLyricsText(getLyricsSnapshot().lyrics))}
                title="Подставить текст из текущей лирики"
              >
                из лирики
              </button>
            </div>
            <textarea
              className="whisper-lyrics"
              aria-label="Текст песни для выравнивания"
              rows={3}
              value={lyrics}
              disabled={running}
              placeholder="Вставьте текст построчно — Whisper выровняет тайминги по вашим словам. Без текста вернёт распознанные строки."
              onChange={(event) => setLyrics(event.target.value)}
            />
            <p className="whisper-hint">
              Строки и слова берутся из текста; несовпавшие слова заполняются
              между соседними с низкой уверенностью.
            </p>
          </div>

          <label className="check-row whisper-force">
            <input
              type="checkbox"
              checked={force}
              disabled={running}
              onChange={(event) => setForce(event.target.checked)}
            />
            Игнорировать кэш
          </label>

          <div className="whisper-actions">
            {running ? (
              <button
                className="ghost wide whisper-cancel"
                type="button"
                onClick={cancel}
                disabled={cancelling}
              >
                {cancelling ? (
                  <LoaderCircle size={15} className="spin" />
                ) : (
                  <Square size={14} />
                )}
                {cancelling ? "Отмена…" : "Отменить"}
              </button>
            ) : (
              <button
                className="primary wide"
                type="button"
                onClick={() => void extract()}
                disabled={!canExtract}
              >
                <Mic size={15} /> Извлечь тайминги
              </button>
            )}
            {running && progress && (
              <div className="whisper-progress" role="status" aria-live="polite">
                <div className="whisper-progress-head">
                  <span>{PHASE_LABELS[progress.phase] ?? progress.phase}</span>
                  <span className="mono">{percent(progress.progress)}</span>
                </div>
                <div className="whisper-progress-track">
                  <span
                    className="whisper-progress-fill"
                    style={{ width: percent(progress.progress) }}
                  />
                </div>
                {progress.detail && (
                  <div className="whisper-hint">{progress.detail}</div>
                )}
              </div>
            )}
          </div>

          {error && (
            <div className="whisper-alert" role="alert">
              <AlertTriangle size={14} />
              <span>{error}</span>
            </div>
          )}
          {statusError && !error && (
            <div className="whisper-alert" role="alert">
              <AlertTriangle size={14} />
              <span>{statusError}</span>
            </div>
          )}
          {notice && !error && (
            <div className="whisper-notice" role="status" aria-live="polite">
              <Check size={14} />
              <span>{notice}</span>
            </div>
          )}
        </aside>

        <section className="whisper-review" aria-label="Проверка результата">
          <div className="whisper-review-head">
            <div>
              <p className="eyebrow">Проверка</p>
              <h3>{result ? "Распознанные тайминги" : "Результат появится здесь"}</h3>
            </div>
            {stats && (
              <div className="whisper-stats">
                <span className="whisper-stat">
                  <b className="mono">{stats.lines}</b> строк
                </span>
                <span className="whisper-stat">
                  <b className="mono">{stats.words}</b> слов
                </span>
                <span className="whisper-stat">
                  <b className="mono">{(stats.averageConfidence * 100).toFixed(0)}%</b>{" "}
                  средняя
                </span>
                <span
                  className={`whisper-stat low ${stats.lowConfidence > 0 ? "has-low" : ""}`}
                >
                  <b className="mono">{stats.lowConfidence}</b> требуют проверки
                </span>
              </div>
            )}
          </div>

          {!result || !selected ? (
            <div className="whisper-empty">
              <Mic size={22} />
              <strong>Нет результата распознавания</strong>
              <p>
                Выберите аудио, при желании вставьте текст песни и нажмите
                «Извлечь тайминги». Whisper работает локально, без сети; модель
                ищется в папке моделей или выбирается вручную.
              </p>
              <p className="mono">
                {status?.models_dir
                  ? `Модели: ${status.models_dir}`
                  : "Кэш: %LOCALAPPDATA%\\com.lyreex.app\\whisper"}
              </p>
            </div>
          ) : (
            <div className="whisper-review-grid">
              <div className="whisper-lines" role="listbox" aria-label="Строки">
                {result.lines.map((line, index) => {
                  const tone = confidenceTone(line.confidence);
                  return (
                    <button
                      key={`${index}-${line.start}`}
                      type="button"
                      role="option"
                      aria-selected={index === selectedIndex}
                      className={`whisper-line ${index === selectedIndex ? "selected" : ""}`}
                      onClick={() => setSelectedLine(index)}
                    >
                      <span className="mono whisper-line-index">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <span className="whisper-line-text">{line.text}</span>
                      <span className="mono whisper-line-time">
                        {formatSeconds(line.start)} – {formatSeconds(line.end)}
                      </span>
                      <span className={`whisper-conf ${tone}`}>
                        <span className="whisper-conf-track">
                          <span
                            className="whisper-conf-fill"
                            style={{ width: percent(line.confidence) }}
                          />
                        </span>
                        <span className="mono">{percent(line.confidence)}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="whisper-word-pane">
                <div className="whisper-word-head">
                  <div>
                    <p className="eyebrow">
                      Строка {String(selectedIndex + 1).padStart(2, "0")} /{" "}
                      {String(result.lines.length).padStart(2, "0")}
                    </p>
                    <h4>{selected.text}</h4>
                  </div>
                  <div className="whisper-word-head-meta">
                    <span className="mono muted">
                      {selected.words.length} слов ·{" "}
                      {formatSeconds(selected.start)} – {formatSeconds(selected.end)}
                    </span>
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={problemOnly}
                        onChange={(event) => setProblemOnly(event.target.checked)}
                      />
                      Только проблемные
                    </label>
                  </div>
                </div>

                <div className="whisper-word-table">
                  <div className="whisper-word-row whisper-word-row-head">
                    <span>Слово</span>
                    <span>Начало</span>
                    <span>Конец</span>
                    <span>Уверенность</span>
                    <span>Источник</span>
                  </div>
                  {visibleWords.map(({ word, index }) => {
                    const low = isLowConfidence(word);
                    return (
                      <div
                        key={`${index}-${word.start}-${word.text}`}
                        className={`whisper-word-row ${low ? "is-low" : ""}`}
                        title={
                          low
                            ? "Низкая уверенность — проверьте тайминг в редакторе лирики"
                            : undefined
                        }
                      >
                        <span className="whisper-word-text">{word.text}</span>
                        <span className="mono">{formatSeconds(word.start)}</span>
                        <span className="mono">{formatSeconds(word.end)}</span>
                        <span className={`whisper-conf ${confidenceTone(word.confidence)}`}>
                          <span className="whisper-conf-track">
                            <span
                              className="whisper-conf-fill"
                              style={{ width: percent(word.confidence) }}
                            />
                          </span>
                          <span className="mono">{percent(word.confidence)}</span>
                        </span>
                        <span
                          className={`whisper-source ${word.source ?? "whisper"}`}
                        >
                          {describeSource(word.source)}
                        </span>
                      </div>
                    );
                  })}
                  {visibleWords.length === 0 && (
                    <div className="whisper-word-empty">
                      {problemOnly
                        ? "В этой строке нет слов с низкой уверенностью."
                        : "В строке нет слов."}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      <footer className="whisper-foot">
        <div className="whisper-foot-info">
          {hasPrevious ? (
            <button
              className="ghost compact"
              type="button"
              onClick={() => void restorePrevious()}
              disabled={applying || running}
            >
              <RotateCcw size={14} /> Вернуть предыдущие тайминги
            </button>
          ) : (
            <span className="muted whisper-foot-hint">
              Применение сохранит текущую лирику в резервной копии проекта.
            </span>
          )}
          {existingCount > 0 && (
            <span className="mono muted">
              В проекте: {existingCount} строк лирики
            </span>
          )}
        </div>
        <div className="whisper-foot-actions">
          <div className="whisper-apply-mode" role="radiogroup" aria-label="Режим применения">
            <label className={`check-row ${existingCount === 0 ? "disabled" : ""}`}>
              <input
                type="radio"
                name="whisper-apply-mode"
                checked={applyMode === "merge"}
                disabled={existingCount === 0 || applying || running}
                onChange={() => setApplyMode("merge")}
              />
              Объединить
            </label>
            <label className="check-row">
              <input
                type="radio"
                name="whisper-apply-mode"
                checked={applyMode === "replace"}
                disabled={applying || running}
                onChange={() => setApplyMode("replace")}
              />
              Заменить
            </label>
          </div>
          <button
            className="ghost"
            type="button"
            onClick={onClose}
            disabled={applying}
          >
            Назад
          </button>
          <button
            className="primary"
            type="button"
            onClick={() => void apply()}
            disabled={!result || applying || running}
          >
            {applying ? "Применение…" : "Применить"}
          </button>
        </div>
      </footer>
    </div>
  );
}
