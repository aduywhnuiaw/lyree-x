import { invoke } from "@tauri-apps/api/core";
import {
  Check,
  Copy,
  Layers,
  Lock,
  MousePointer2,
  RefreshCw,
  Sparkles,
  Unlock,
  Wand2,
} from "lucide-react";
import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  dispatchPulseApply,
  getTimelineSnapshot,
  useTimelineSnapshot,
} from "../pulse/bridge";
import {
  generateVariants,
  resolvePulseRange,
} from "../pulse/generator";
import {
  PULSE_PRESET_LIST,
  PULSE_PRESETS,
  getPulsePreset,
} from "../pulse/presets";
import { nextSeed, randomSeed } from "../pulse/random";
import type {
  GenerateRequest,
  GenerateSettings,
  GenerationMode,
  LyricLine,
  PulseMedia,
  PulsePresetId,
  PulseWord,
} from "../pulse/types";
import { formatTimecode, parseTimecode } from "../../lib/time";
import { pluralizeRu } from "../../lib/plural";
import { isTauri } from "../../lib/tauri";

const VARIANT_COUNT = 4;
const SECTION_LABELS: Record<string, string> = {
  intro: "Интро",
  verse: "Куплет",
  chorus: "Припев",
  break: "Брейк",
  outro: "Аутро",
};

type RawMedia = {
  id: string;
  path: string;
  name: string;
  kind: "video" | "audio" | "image";
  duration: number | null;
  thumbnail: string | null;
  filmstrip?: string[];
  waveform?: number[];
  scenes?: number[];
  metadata?: Partial<{ motion: number; brightness: number; color: number }>;
};

type RawProjectState = {
  media?: RawMedia[];
  favorites?: string[];
  banned?: string[];
  timings?: { lines?: unknown };
};

type Library = {
  assets: PulseMedia[];
  lyrics: LyricLine[];
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const clamp01 = (value: number) => clamp(value, 0, 1);

function parseTimingsLines(raw: unknown): LyricLine[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const lines: LyricLine[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const item = entry as { text?: unknown; words?: unknown };
    if (!Array.isArray(item.words)) {
      continue;
    }
    const words: PulseWord[] = [];
    for (const rawWord of item.words) {
      if (!rawWord || typeof rawWord !== "object") {
        continue;
      }
      const word = rawWord as { text?: unknown; start?: unknown; end?: unknown };
      const start =
        typeof word.start === "number"
          ? word.start
          : typeof word.start === "string"
            ? parseTimecode(word.start)
            : null;
      const end =
        typeof word.end === "number"
          ? word.end
          : typeof word.end === "string"
            ? parseTimecode(word.end)
            : null;
      if (
        start === null ||
        end === null ||
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        end - start <= 0.001
      ) {
        continue;
      }
      words.push({
        text: typeof word.text === "string" ? word.text : "",
        start: Math.max(0, start),
        end,
      });
    }
    words.sort((left, right) => left.start - right.start || left.end - right.end);
    if (words.length === 0) {
      continue;
    }
    lines.push({
      text:
        typeof item.text === "string" && item.text.trim()
          ? item.text
          : words.map((word) => word.text).join(" ").trim(),
      start: words[0].start,
      end: Math.max(...words.map((word) => word.end)),
      words,
    });
  }
  return lines.sort((left, right) => left.start - right.start);
}

async function readLibrary(): Promise<Library> {
  let state: RawProjectState | null = null;
  if (isTauri()) {
    try {
      state = await invoke<RawProjectState | null>("load_project_state");
    } catch {
      state = null;
    }
  }
  const favorites = new Set(state?.favorites ?? []);
  const banned = new Set(state?.banned ?? []);
  const assets: PulseMedia[] = [];
  const seenIds = new Set<string>();
  for (const item of state?.media ?? []) {
    if (item.kind !== "video" && item.kind !== "image") {
      continue;
    }
    if (seenIds.has(item.id)) {
      continue;
    }
    seenIds.add(item.id);
    assets.push({
      id: item.id,
      name: item.name,
      kind: item.kind,
      path: item.path,
      duration: item.duration,
      thumbnail: item.thumbnail,
      filmstrip: item.filmstrip,
      waveform: item.waveform,
      scenes: item.scenes,
      favorite: favorites.has(item.id),
      banned: banned.has(item.id),
      metadata: item.metadata,
    });
  }
  // Defensive fallback: timeline visual clips not present in the media pool.
  const snapshotDoc = getTimelineSnapshot().doc;
  for (const clip of snapshotDoc.clips) {
    if (clip.kind !== "video" && clip.kind !== "image") {
      continue;
    }
    const id = clip.mediaId ?? `clip:${clip.id}`;
    if (seenIds.has(id) || (clip.path && assets.some((asset) => asset.path === clip.path))) {
      continue;
    }
    seenIds.add(id);
    assets.push({
      id,
      name: clip.name,
      kind: clip.kind,
      path: clip.path,
      duration:
        clip.sourceDuration ?? (clip.kind === "image" ? null : clip.duration),
      thumbnail: clip.thumbnail ?? null,
      filmstrip: clip.filmstrip,
      favorite: favorites.has(id),
      banned: banned.has(id),
    });
  }
  return { assets, lyrics: parseTimingsLines(state?.timings?.lines) };
}

export function GeneratePanel() {
  const snapshot = useTimelineSnapshot();
  const doc = snapshot.doc;
  // Pulse preview only reads these document slices. Keeping a stable reference
  // while only zoom/transport settings change avoids regenerating all variants
  // on each Ctrl+wheel zoom step.
  const pulseDoc = useMemo(
    () => doc,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      doc.analysis,
      doc.analysisClipId,
      doc.clips,
      doc.tracks,
      doc.lyrics,
      doc.lyricLines,
      doc.settings.bpm,
      doc.settings.offset,
      doc.settings.beatsPerBar,
    ],
  );
  const deferredDoc = useDeferredValue(pulseDoc);
  const initialPreset = PULSE_PRESETS.balanced;

  const [assets, setAssets] = useState<PulseMedia[]>([]);
  const [lyrics, setLyrics] = useState<LyricLine[]>([]);

  const [seed, setSeed] = useState(4821);
  const [seedText, setSeedText] = useState("4821");
  const [presetId, setPresetId] = useState<PulsePresetId>("balanced");
  const [intensity, setIntensity] = useState(initialPreset.intensity);
  const [mode, setMode] = useState<GenerationMode>("auto");
  const [minShot, setMinShot] = useState(initialPreset.minShot);
  const [maxShot, setMaxShot] = useState(initialPreset.maxShot);
  const [sectionIndex, setSectionIndex] = useState<number | null>(null);
  const [selectedVariant, setSelectedVariant] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const appliedSettingsRef = useRef<GenerateSettings | null>(null);
  const seedCancelledRef = useRef(false);
  const seedTextRef = useRef(seedText);
  seedTextRef.current = seedText;

  useEffect(() => {
    let disposed = false;
    const refresh = async () => {
      const library = await readLibrary();
      if (disposed) {
        return;
      }
      setAssets(library.assets);
      setLyrics(library.lyrics);
    };
    void refresh();
    const onProject = () => {
      appliedSettingsRef.current = null;
      void refresh();
    };
    const onLibraryChange = () => {
      void refresh();
    };
    window.addEventListener("lyree:project-loaded", onProject);
    window.addEventListener("lyree:media-changed", onLibraryChange);
    window.addEventListener("lyree:timings-changed", onLibraryChange);
    window.addEventListener("focus", onLibraryChange);
    return () => {
      disposed = true;
      window.removeEventListener("lyree:project-loaded", onProject);
      window.removeEventListener("lyree:media-changed", onLibraryChange);
      window.removeEventListener("lyree:timings-changed", onLibraryChange);
      window.removeEventListener("focus", onLibraryChange);
    };
  }, []);

  useEffect(() => {
    setSeedText(String(seed));
  }, [seed]);

  useEffect(() => {
    setCopied(false);
  }, [seed]);

  useEffect(() => {
    const saved = doc.generate;
    if (!saved || saved === appliedSettingsRef.current) {
      return;
    }
    appliedSettingsRef.current = saved;
    const preset = getPulsePreset(saved.preset);
    setSeed(saved.seed);
    setSeedText(String(saved.seed));
    setPresetId(saved.preset);
    setIntensity(
      typeof saved.intensity === "number" && Number.isFinite(saved.intensity)
        ? clamp01(saved.intensity)
        : preset.intensity,
    );
    setMode(
      saved.mode === "scenes" || saved.mode === "beat-slice" || saved.mode === "auto"
        ? saved.mode
        : "auto",
    );
    setMinShot(
      typeof saved.minShot === "number" && Number.isFinite(saved.minShot)
        ? saved.minShot
        : preset.minShot,
    );
    setMaxShot(
      typeof saved.maxShot === "number" && Number.isFinite(saved.maxShot)
        ? saved.maxShot
        : preset.maxShot,
    );
    setSectionIndex(saved.sectionIndex ?? null);
    setSelectedVariant(0);
  }, [doc.generate]);

  const sections = doc.analysis?.sections ?? [];
  const videoTrack = doc.tracks.find((track) => track.kind === "video");
  const videoTrackLocked = Boolean(videoTrack?.locked);

  useEffect(() => {
    if (sectionIndex !== null && sectionIndex >= sections.length) {
      setSectionIndex(null);
    }
  }, [sectionIndex, sections.length]);

  const previewRequest = useMemo<GenerateRequest>(
    () => ({
      seed,
      preset: presetId,
      intensity,
      mode,
      minShot,
      maxShot,
      sectionIndex,
      media: assets,
      lyricLines: lyrics,
    }),
    [seed, presetId, intensity, mode, minShot, maxShot, sectionIndex, assets, lyrics],
  );

  const previewRange = useMemo(
    () => resolvePulseRange(deferredDoc, previewRequest),
    [deferredDoc, previewRequest],
  );

  const variants = useMemo(() => {
    if (assets.length === 0) {
      return [];
    }
    try {
      return generateVariants(deferredDoc, previewRequest, VARIANT_COUNT);
    } catch {
      return [];
    }
  }, [assets.length, deferredDoc, previewRequest]);

  const activePlan = variants[selectedVariant]?.plan ?? variants[0]?.plan ?? null;

  const rangeClips = useMemo(
    () =>
      doc.clips
        .filter(
          (clip) =>
            (clip.kind === "video" || clip.kind === "image" || clip.kind === "text") &&
            clip.start < previewRange.end - 1e-4 &&
            clip.start + clip.duration > previewRange.start + 1e-4,
        )
        .sort((left, right) => left.start - right.start),
    [doc.clips, previewRange.end, previewRange.start],
  );

  const selectedVideoIds = useMemo(() => {
    const videoTrackId = doc.tracks.find((track) => track.kind === "video")?.id;
    return snapshot.selected.filter((id) => {
      const clip = doc.clips.find((candidate) => candidate.id === id);
      return (
        clip !== undefined &&
        clip.trackId === videoTrackId &&
        (clip.kind === "video" || clip.kind === "image")
      );
    });
  }, [doc.clips, doc.tracks, snapshot.selected]);

  const lockedCount = doc.clips.filter((clip) => clip.locked).length;
  const preset = getPulsePreset(presetId);

  function buildRequest(seedOverride: number | undefined, library: Library): GenerateRequest {
    return {
      seed: seedOverride ?? seed,
      preset: presetId,
      intensity,
      mode,
      minShot,
      maxShot,
      sectionIndex,
      media: library.assets,
      lyricLines: library.lyrics,
    };
  }

  async function freshLibrary(): Promise<Library> {
    const library = await readLibrary();
    setAssets(library.assets);
    setLyrics(library.lyrics);
    return library;
  }

  function commitSeedText() {
    if (seedCancelledRef.current) {
      seedCancelledRef.current = false;
      setSeedText(String(seed));
      return;
    }
    const parsed = Number(seedTextRef.current.trim());
    if (!Number.isFinite(parsed) || parsed < 0) {
      setSeedText(String(seed));
      return;
    }
    const next = Math.floor(parsed) >>> 0;
    setSeed(next);
    setSeedText(String(next));
    setSelectedVariant(0);
  }

  function choosePreset(id: PulsePresetId) {
    const next = PULSE_PRESETS[id];
    setPresetId(id);
    setIntensity(next.intensity);
    setMinShot(next.minShot);
    setMaxShot(next.maxShot);
    setMessage(null);
  }

  function newSeed() {
    const next = randomSeed();
    setSeed(next);
    setSeedText(String(next));
    setSelectedVariant(0);
    setMessage(null);
  }

  async function copySeed() {
    try {
      await navigator.clipboard.writeText(String(seed));
      setCopied(true);
    } catch {
      setMessage("Не удалось скопировать сид");
    }
  }

  async function applyGenerate(seedOverride?: number) {
    if (busy) {
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const library = await freshLibrary();
      dispatchPulseApply({
        action: "generate",
        request: buildRequest(seedOverride, library),
      });
      setMessage("Черновик применён · один шаг отмены");
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function applyVariant(index: number) {
    const variantSeed = nextSeed(seed, index);
    setSelectedVariant(index);
    await applyGenerate(variantSeed);
  }

  async function reroll() {
    if (busy) {
      return;
    }
    const next = randomSeed();
    setSeed(next);
    setSeedText(String(next));
    setSelectedVariant(0);
    await applyGenerate(next);
  }

  async function fillGaps() {
    if (busy) {
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const library = await freshLibrary();
      dispatchPulseApply({
        action: "fill-gaps",
        request: buildRequest(undefined, library),
      });
      setMessage("Пропуски заполнены · один шаг отмены");
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function regenerateSelection() {
    if (busy || selectedVideoIds.length === 0) {
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const library = await freshLibrary();
      dispatchPulseApply({
        action: "regenerate-selection",
        request: buildRequest(undefined, library),
        selection: selectedVideoIds,
      });
      setMessage("Выделенные клипы пересобраны · один шаг отмены");
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }

  const canGenerate = !busy && assets.length > 0 && !videoTrackLocked;
  const analysisLabel = doc.analysis
    ? `${Math.round(doc.analysis.bpm)} BPM · ${pluralizeRu(sections.length, "секция", "секции", "секций")}`
    : `Без анализа · ${Math.round(doc.settings.bpm)} BPM`;
  const modeLabel =
    activePlan?.mode === "scenes" ? "сцены" : activePlan?.mode === "beat-slice" ? "бит-слайс" : "—";

  return (
    <div className="generate-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Pulse-движок</p>
          <h2>Генерация</h2>
        </div>
        <span className="status-dot" />
      </div>

      <div className="seed-row">
        <div>
          <span className="field-label">Сид</span>
          <input
            className="mono seed-input"
            value={seedText}
            aria-label="Сид"
            inputMode="numeric"
            onChange={(event) => {
              setSeedText(event.target.value);
              seedTextRef.current = event.target.value;
            }}
            onBlur={commitSeedText}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.blur();
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                seedCancelledRef.current = true;
                setSeedText(String(seed));
                seedTextRef.current = String(seed);
                event.currentTarget.blur();
              }
            }}
          />
        </div>
        <div className="seed-actions">
          <button
            className="icon-button"
            type="button"
            aria-label="Скопировать сид"
            title={copied ? "Сид скопирован" : "Скопировать сид"}
            onClick={() => void copySeed()}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
          <button
            className="icon-button"
            type="button"
            aria-label="Новый сид"
            title="Новый сид"
            onClick={newSeed}
          >
            <Sparkles size={15} />
          </button>
        </div>
      </div>

      <div className="preset-stack">
        {PULSE_PRESET_LIST.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`preset-row ${presetId === item.id ? "selected" : ""}`}
            onClick={() => choosePreset(item.id)}
            aria-pressed={presetId === item.id}
          >
            <span>
              <strong>{item.label}</strong>
              <small>{item.note}</small>
            </span>
            <span className="preset-meter">
              <i style={{ width: `${Math.round(item.intensity * 100)}%` }} />
            </span>
          </button>
        ))}
      </div>

      <label className="field">
        <span className="field-row">
          <span className="field-label">Интенсивность</span>
          <span className="mono muted">
            {preset.label} · {Math.round(intensity * 100)}%
          </span>
        </span>
        <input
          type="range"
          min={0}
          max={100}
          value={Math.round(intensity * 100)}
          onChange={(event) =>
            setIntensity(clamp01(Number(event.target.value) / 100))
          }
          aria-label="Интенсивность Pulse"
        />
      </label>

      <div className="field-grid">
        <label className="field">
          <span className="field-label">Секция</span>
          <select
            value={sectionIndex === null ? "full" : String(sectionIndex)}
            aria-label="Целевая секция"
            onChange={(event) => {
              const value = event.target.value;
              setSectionIndex(value === "full" ? null : Number(value));
            }}
          >
            <option value="full">Весь трек</option>
            {sections.map((section, index) => (
              <option key={`${section.label}-${index}`} value={index}>
                {SECTION_LABELS[section.label] ?? section.label} ·{" "}
                {formatTimecode(section.start, false)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Режим</span>
          <select
            value={mode}
            aria-label="Режим нарезки"
            onChange={(event) => setMode(event.target.value as GenerationMode)}
          >
            <option value="auto">Авто</option>
            <option value="scenes">Сцены</option>
            <option value="beat-slice">Бит-слайс</option>
          </select>
        </label>
      </div>

      <div className="field-grid">
        <label className="field">
          <span className="field-label">Мин. шот, с</span>
          <input
            className="mono"
            type="number"
            min={0.2}
            max={60}
            step={0.1}
            value={minShot}
            onChange={(event) => {
              const parsed = Number(event.target.value);
              if (!Number.isFinite(parsed)) {
                return;
              }
              const next = clamp(Math.round(parsed * 100) / 100, 0.2, 60);
              setMinShot(next);
              if (next > maxShot) {
                setMaxShot(next);
              }
            }}
          />
        </label>
        <label className="field">
          <span className="field-label">Макс. шот, с</span>
          <input
            className="mono"
            type="number"
            min={0.2}
            max={120}
            step={0.1}
            value={maxShot}
            onChange={(event) => {
              const parsed = Number(event.target.value);
              if (!Number.isFinite(parsed)) {
                return;
              }
              const next = clamp(Math.round(parsed * 100) / 100, 0.2, 120);
              setMaxShot(next);
              if (next < minShot) {
                setMinShot(next);
              }
            }}
          />
        </label>
      </div>

      <div className="context-note pulse-context-note">
        <span className="mono">{modeLabel}</span>
        <span>
          {analysisLabel}
          {activePlan
            ? ` · ${pluralizeRu(activePlan.slots.length, "шот", "шота", "шотов")}`
            : ""}
          <br />
          {formatTimecode(previewRange.start, false)}–{formatTimecode(previewRange.end, false)}
          {assets.length === 0 ? " · добавь видео или фото в «Медиа»" : ""}
          {videoTrackLocked ? " · дорожка «Видео» заблокирована" : ""}
        </span>
      </div>

      <button
        className="primary wide"
        type="button"
        disabled={!canGenerate}
        onClick={() => void applyGenerate()}
      >
        <Wand2 size={16} /> {busy ? "Генерация…" : "Собрать черновик"}
      </button>

      <div className="pulse-action-grid">
        <button
          className="ghost pulse-action"
          type="button"
          disabled={!canGenerate}
          onClick={() => void reroll()}
          title="Новый сид и пересборка структуры"
        >
          <RefreshCw size={13} /> Пересобрать
        </button>
        <button
          className="ghost pulse-action"
          type="button"
          disabled={!canGenerate}
          onClick={() => void fillGaps()}
          title="Заполнить пустые места на видеодорожке"
        >
          <Layers size={13} /> Заполнить пустоты
        </button>
        <button
          className="ghost pulse-action wide-span"
          type="button"
          disabled={!canGenerate || selectedVideoIds.length === 0}
          onClick={() => void regenerateSelection()}
          title="Пересобрать только выделенные видео-клипы"
        >
          <MousePointer2 size={13} /> Пересобрать выделенное
          {selectedVideoIds.length > 0 ? ` (${selectedVideoIds.length})` : ""}
        </button>
      </div>

      <div className="pulse-variants-head">
        <span className="field-label">Варианты</span>
        <span className="mono muted">
          {pluralizeRu(variants.length || VARIANT_COUNT, "сид", "сида", "сидов")}
        </span>
      </div>
      <div className="pulse-variants">
        {Array.from({ length: VARIANT_COUNT }, (_, index) => {
          const variant = variants[index];
          const variantSeed = nextSeed(seed, index);
          const range = variant?.plan.range ?? previewRange;
          const span = Math.max(0.001, range.end - range.start);
          return (
            <button
              key={index}
              type="button"
              className={`pulse-variant ${selectedVariant === index ? "selected" : ""}`}
              aria-label={`Вариант ${index + 1}, сид ${variantSeed}`}
              aria-pressed={selectedVariant === index}
              onClick={() => setSelectedVariant(index)}
              title={
                variant
                  ? `Сид ${variantSeed} · ${pluralizeRu(variant.plan.slots.length, "шот", "шота", "шотов")}`
                  : `Сид ${variantSeed}`
              }
            >
              <span className="pulse-variant-strip" aria-hidden="true">
                {(variant?.plan.slots ?? []).map((slot) => (
                  <i
                    key={slot.index}
                    className={slot.kind === "image" ? "still" : ""}
                    style={{
                      left: `${((slot.start - range.start) / span) * 100}%`,
                      width: `${Math.max(1.5, (slot.duration / span) * 100)}%`,
                      opacity: 0.35 + slot.metadata.brightness * 0.55,
                    }}
                  />
                ))}
              </span>
              <span className="mono pulse-variant-seed">
                {index + 1} · {variantSeed}
              </span>
            </button>
          );
        })}
      </div>
      <button
        className="ghost wide pulse-apply-variant"
        type="button"
        disabled={!canGenerate || variants.length === 0}
        onClick={() => void applyVariant(selectedVariant)}
      >
        Применить вариант {selectedVariant + 1} · сид {nextSeed(seed, selectedVariant)}
      </button>

      <div className="pulse-locks-head">
        <span className="field-label">Закреплённые клипы</span>
        <span className="mono">{lockedCount}</span>
      </div>
      <div className="pulse-lock-list">
        {rangeClips.length === 0 ? (
          <div className="pulse-lock-empty">Нет клипов в диапазоне</div>
        ) : (
          rangeClips.map((clip) => (
            <div
              key={clip.id}
              className={`pulse-lock-row ${clip.locked ? "locked" : ""}`}
            >
              <button
                type="button"
                className={`pulse-lock-toggle ${clip.locked ? "is-locked" : ""}`}
                aria-label={
                  clip.locked ? `Снять блокировку ${clip.name}` : `Заблокировать ${clip.name}`
                }
                aria-pressed={Boolean(clip.locked)}
                title={clip.locked ? "Снять блокировку" : "Заблокировать клип"}
                onClick={() =>
                  dispatchPulseApply({ action: "toggle-lock", clipId: clip.id })
                }
              >
                {clip.locked ? <Lock size={12} /> : <Unlock size={12} />}
              </button>
              <span className="pulse-lock-name" title={clip.name}>
                {clip.name}
              </span>
              <span className="mono pulse-lock-time">
                {formatTimecode(clip.start, false)}
              </span>
            </div>
          ))
        )}
      </div>

      {message && (
        <div className="pulse-message" role="status" aria-live="polite">
          {message}
        </div>
      )}
    </div>
  );
}
