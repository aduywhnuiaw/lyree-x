import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Download,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { formatTimecode } from "../../lib/time";
import { timelineTextLines } from "./adapter";
import {
  requestLyricLineUpdate,
  requestTextClipUpdate,
  useTimelineTextDoc,
} from "./bridge";
import {
  BUILT_IN_FONTS,
  deleteCustomFont,
  ensureFontLoaded,
  findFont,
  fontAvailableWeight,
  getCustomFonts,
  importCustomFont,
  listAllFonts,
  subscribeCustomFonts,
} from "./fonts";
import { readPresetTextFromDisk, writePresetTextToDisk } from "./presetIo";
import { BUILT_IN_PRESETS, serializePresetFile } from "./presets";
import {
  deleteCustomPreset,
  ensureTextStudioInit,
  findPresetById,
  importPresetText,
  resetStyleToPreset,
  savePresetAs,
  selectPreset,
  setDemoText,
  setSafeZones,
  setWordOverride,
  updateTextStyle,
  useTextStudio,
} from "./textStore";
import {
  TEXT_ANIMATIONS,
  normalizeWord,
  wordTokens,
  type TextAlign,
  type TextStyle,
} from "./types";

type Status = { tone: "ok" | "error" | "info"; text: string } | null;

const WEIGHT_LABELS: Record<number, string> = {
  100: "Тончайший",
  200: "Тонкий",
  300: "Лёгкий",
  400: "Обычный",
  500: "Средний",
  600: "Полужирный",
  700: "Жирный",
  800: "Сверхжирный",
  900: "Чёрный",
};

const ALIGN_OPTIONS: { value: TextAlign; label: string; Icon: typeof AlignLeft }[] = [
  { value: "left", label: "По левому краю", Icon: AlignLeft },
  { value: "center", label: "По центру", Icon: AlignCenter },
  { value: "right", label: "По правому краю", Icon: AlignRight },
];

function SliderField({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
}) {
  return (
    <label className="field tx-slider">
      <span className="field-row">
        <span className="field-label">{label}</span>
        <span className="mono muted tx-value">{format ? format(value) : String(value)}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => {
          const parsed = Number(event.target.value);
          if (Number.isFinite(parsed)) {
            onChange(parsed);
          }
        }}
      />
    </label>
  );
}

function hex6(value: string, fallback = "#ffffff"): string {
  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (/^#[0-9a-f]{3}$/i.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`.toLowerCase();
  }
  if (/^#[0-9a-f]{8}$/i.test(trimmed)) {
    return trimmed.slice(0, 7).toLowerCase();
  }
  const match = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (match) {
    const toHex = (part: string) => Number(part).toString(16).padStart(2, "0");
    return `#${toHex(match[1])}${toHex(match[2])}${toHex(match[3])}`;
  }
  return fallback;
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="field tx-color-field">
      <span className="field-label">{label}</span>
      <span className="tx-color-row">
        <input
          type="color"
          className="tx-color"
          value={hex6(value)}
          onChange={(event) => onChange(event.target.value)}
          aria-label={label}
        />
        <span className="mono tx-hex" title={value}>
          {hex6(value, value).toUpperCase()}
        </span>
      </span>
    </label>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="tx-toggle">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{label}</span>
    </label>
  );
}

function wordChips(text: string): string[] {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const token of wordTokens(text)) {
    const key = normalizeWord(token) || token;
    if (!seen.has(key)) {
      seen.add(key);
      tokens.push(token);
    }
    if (tokens.length >= 40) {
      break;
    }
  }
  return tokens;
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export function TextInspector() {
  const studio = useTextStudio();
  const {
    style,
    presetId,
    customPresets,
    safeZones,
    demoText,
    resolution,
    dirty,
  } = studio;
  const doc = useTimelineTextDoc();
  const customFonts = useSyncExternalStore(
    subscribeCustomFonts,
    getCustomFonts,
    getCustomFonts,
  );

  const textLines = useMemo(() => timelineTextLines(doc), [doc]);
  const lyricLines = useMemo(() => doc?.lyrics?.lines ?? [], [doc]);
  const hasLyrics = lyricLines.length > 0;
  const [selectedClipId, setSelectedClipId] = useState("");
  const [selectedLyricId, setSelectedLyricId] = useState("");
  const [textDraft, setTextDraft] = useState("");
  const textDraftRef = useRef("");
  const textBaseRef = useRef("");
  const textCancelRef = useRef(false);
  const [selectedWord, setSelectedWord] = useState("");
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [fontBusy, setFontBusy] = useState(false);
  const [presetBusy, setPresetBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  useEffect(() => {
    ensureTextStudioInit();
  }, []);

  useEffect(() => {
    if (textLines.length === 0) {
      if (selectedClipId) {
        setSelectedClipId("");
      }
      return;
    }
    if (!textLines.some((line) => line.sourceClipId === selectedClipId)) {
      setSelectedClipId(textLines[0].sourceClipId ?? "");
    }
  }, [textLines, selectedClipId]);

  useEffect(() => {
    if (lyricLines.length === 0) {
      if (selectedLyricId) {
        setSelectedLyricId("");
      }
      return;
    }
    if (!lyricLines.some((line) => line.id === selectedLyricId)) {
      setSelectedLyricId(lyricLines[0].id);
    }
  }, [lyricLines, selectedLyricId]);

  // Preview precedence mirrors TextPreview: Stage 5 lyrics → text clips → demo.
  const selectedLyric = hasLyrics
    ? lyricLines.find((line) => line.id === selectedLyricId)
    : undefined;
  const selectedLine = hasLyrics
    ? undefined
    : textLines.find((line) => line.sourceClipId === selectedClipId);
  const activeText = selectedLyric
    ? selectedLyric.text
    : selectedLine
      ? selectedLine.text
      : demoText;

  const draftKey = selectedLyric
    ? `lyric:${selectedLyric.id}:${selectedLyric.text}`
    : selectedLine
      ? `clip:${selectedLine.sourceClipId}:${selectedLine.text}`
      : `demo:${demoText}`;
  useEffect(() => {
    const next = selectedLyric ? selectedLyric.text : selectedLine ? selectedLine.text : demoText;
    setTextDraft(next);
    textDraftRef.current = next;
    // Reset the draft when the edited target or its committed text changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);

  const tokens = useMemo(() => wordChips(activeText), [activeText]);

  useEffect(() => {
    if (tokens.length === 0) {
      if (selectedWord) {
        setSelectedWord("");
      }
      return;
    }
    if (tokens.includes(selectedWord)) {
      return;
    }
    const withOverride = tokens.find((token) =>
      style.wordOverrides.some(
        (override) => normalizeWord(override.word) === normalizeWord(token),
      ),
    );
    setSelectedWord(withOverride ?? tokens[0]);
  }, [tokens, selectedWord, style.wordOverrides]);

  const selectedOverride = style.wordOverrides.find(
    (override) => normalizeWord(override.word) === normalizeWord(selectedWord),
  );
  const hasOverride = (token: string) =>
    style.wordOverrides.some(
      (override) => normalizeWord(override.word) === normalizeWord(token),
    );

  const selectedPreset = findPresetById(presetId, customPresets);
  const isCustomPreset = Boolean(selectedPreset && selectedPreset.category === "custom");
  const allFonts = listAllFonts();
  const currentFont = findFont(style.fontFamily);
  const weightOptions = useMemo(() => {
    const weights = fontAvailableWeight(style.fontFamily);
    return weights.includes(style.fontWeight)
      ? weights
      : [...weights, style.fontWeight].sort((a, b) => a - b);
  }, [style.fontFamily, style.fontWeight]);

  function commitTextDraft() {
    if (textCancelRef.current) {
      textCancelRef.current = false;
      const base = textBaseRef.current;
      setTextDraft(base);
      textDraftRef.current = base;
      if (!selectedLyric && !selectedLine) {
        setDemoText(base);
      }
      return;
    }
    const value = textDraftRef.current;
    if (selectedLyric) {
      if (value !== selectedLyric.text) {
        requestLyricLineUpdate({ lineId: selectedLyric.id, text: value });
      }
      return;
    }
    if (selectedLine?.sourceClipId) {
      if (value !== selectedLine.text) {
        requestTextClipUpdate({ clipId: selectedLine.sourceClipId, text: value });
      }
      return;
    }
    if (value !== demoText) {
      setDemoText(value);
    }
  }

  function handleFamilyChange(family: string) {
    const weights = fontAvailableWeight(family);
    const weight = weights.includes(style.fontWeight)
      ? style.fontWeight
      : weights.reduce(
          (best, candidate) =>
            Math.abs(candidate - style.fontWeight) < Math.abs(best - style.fontWeight)
              ? candidate
              : best,
          weights[0] ?? 400,
        );
    updateTextStyle({ fontFamily: family, fontWeight: weight });
    void ensureFontLoaded(family, weight, style.italic);
  }

  async function handleImportFont() {
    setFontBusy(true);
    setStatus(null);
    try {
      const info = await importCustomFont();
      if (info) {
        handleFamilyChange(info.cssFamily);
        setStatus({ tone: "ok", text: `Шрифт «${info.family}» импортирован` });
      }
    } catch (error) {
      setStatus({ tone: "error", text: `Не удалось импортировать шрифт: ${describeError(error)}` });
    } finally {
      setFontBusy(false);
    }
  }

  async function handleDeleteFont(id: string, cssFamily: string, family: string) {
    setStatus(null);
    try {
      await deleteCustomFont(id);
      if (style.fontFamily === cssFamily) {
        handleFamilyChange("IBM Plex Sans");
      }
      setStatus({ tone: "info", text: `Шрифт «${family}» удалён` });
    } catch (error) {
      setStatus({ tone: "error", text: `Не удалось удалить шрифт: ${describeError(error)}` });
    }
  }

  function handleStartSavePreset() {
    setSavingPreset(true);
    setPresetName(selectedPreset && selectedPreset.category === "custom" ? `${selectedPreset.name} 2` : "Мой пресет");
    setStatus(null);
  }

  function handleConfirmSavePreset() {
    const saved = savePresetAs(presetName);
    setSavingPreset(false);
    setStatus({ tone: "ok", text: `Пресет «${saved.name}» сохранён в проекте` });
  }

  async function handleImportPreset() {
    setPresetBusy(true);
    setStatus(null);
    try {
      const text = await readPresetTextFromDisk();
      if (text === null) {
        return;
      }
      const preset = importPresetText(text);
      setStatus({ tone: "ok", text: `Импортирован пресет «${preset.name}»` });
    } catch (error) {
      setStatus({ tone: "error", text: describeError(error) });
    } finally {
      setPresetBusy(false);
    }
  }

  async function handleExportPreset() {
    setPresetBusy(true);
    setStatus(null);
    try {
      const json = serializePresetFile(style);
      const result = await writePresetTextToDisk(json, style.name);
      if (!result) {
        return;
      }
      setStatus({
        tone: "ok",
        text:
          result.mode === "tauri"
            ? `Экспортировано: ${result.path}`
            : `Файл ${result.fileName} сохранён`,
      });
    } catch (error) {
      setStatus({ tone: "error", text: `Не удалось экспортировать: ${describeError(error)}` });
    } finally {
      setPresetBusy(false);
    }
  }

  function handleDeletePreset() {
    if (!selectedPreset || selectedPreset.category !== "custom") {
      return;
    }
    deleteCustomPreset(selectedPreset.id);
    setStatus({ tone: "info", text: `Пресет «${selectedPreset.name}» удалён` });
  }

  const referencePresets = BUILT_IN_PRESETS.filter((preset) => preset.category === "reference");
  const basePresets = BUILT_IN_PRESETS.filter((preset) => preset.category === "base");

  return (
    <div className="inspector-body text-inspector" data-testid="text-inspector">
      {/* Preset */}
      <section className="tx-section">
        <label className="field">
          <span className="field-row">
            <span className="field-label">Пресет</span>
            {dirty && <span className="tx-badge">изменён</span>}
          </span>
          <select
            value={presetId}
            onChange={(event) => {
              selectPreset(event.target.value);
              setStatus(null);
            }}
            aria-label="Пресет текста"
          >
            {presetId === "custom" && <option value="custom">Свой стиль</option>}
            <optgroup label="Референс">
              {referencePresets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Базовые">
              {basePresets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
            </optgroup>
            {customPresets.length > 0 && (
              <optgroup label="Мои пресеты">
                {customPresets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        {selectedPreset?.description && (
          <p className="tx-hint">{selectedPreset.description}</p>
        )}
        <div className="tx-actions">
          <button
            className="ghost compact"
            type="button"
            onClick={handleStartSavePreset}
            title="Сохранить текущий стиль как пресет проекта"
          >
            <Save size={13} /> Сохранить
          </button>
          <button
            className="ghost compact"
            type="button"
            disabled={presetBusy}
            onClick={() => void handleImportPreset()}
            title="Импортировать пресет из JSON"
          >
            <Upload size={13} /> Импорт
          </button>
          <button
            className="ghost compact"
            type="button"
            disabled={presetBusy}
            onClick={() => void handleExportPreset()}
            title="Экспортировать пресет в JSON"
          >
            <Download size={13} /> Экспорт
          </button>
          <button
            className="ghost compact tx-icon-btn"
            type="button"
            disabled={!isCustomPreset}
            onClick={handleDeletePreset}
            title="Удалить пользовательский пресет"
            aria-label="Удалить пользовательский пресет"
          >
            <Trash2 size={13} />
          </button>
        </div>
        {savingPreset && (
          <div className="tx-save-row">
            <input
              type="text"
              value={presetName}
              maxLength={60}
              autoFocus
              placeholder="Название пресета"
              aria-label="Название пресета"
              onChange={(event) => setPresetName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  handleConfirmSavePreset();
                } else if (event.key === "Escape") {
                  setSavingPreset(false);
                }
              }}
            />
            <button className="primary compact" type="button" onClick={handleConfirmSavePreset}>
              ОК
            </button>
            <button
              className="ghost compact tx-icon-btn"
              type="button"
              aria-label="Отменить сохранение"
              onClick={() => setSavingPreset(false)}
            >
              <X size={13} />
            </button>
          </div>
        )}
        {status && (
          <div className={`tx-status ${status.tone}`} role="status" aria-live="polite">
            {status.text}
          </div>
        )}
      </section>

      {/* Text content */}
      <section className="tx-section">
        <div className="tx-section-head">
          <span className="eyebrow">Текст</span>
          <span className="mono muted tx-mini">
            {selectedLyric
              ? "строки таймингов"
              : selectedLine
                ? "клип таймлайна"
                : "демо без клипов"}
          </span>
        </div>
        {hasLyrics ? (
          <label className="field">
            <span className="field-label">Строка таймингов</span>
            <select
              value={selectedLyricId}
              onChange={(event) => setSelectedLyricId(event.target.value)}
              aria-label="Строка таймингов"
            >
              {lyricLines.map((line) => (
                <option key={line.id} value={line.id}>
                  {`${line.text.replace(/\s+/g, " ").slice(0, 22)} · ${formatTimecode(line.start, false)}`}
                </option>
              ))}
            </select>
          </label>
        ) : (
          textLines.length > 0 && (
            <label className="field">
              <span className="field-label">Строка</span>
              <select
                value={selectedClipId}
                onChange={(event) => setSelectedClipId(event.target.value)}
                aria-label="Текстовая строка"
              >
                {textLines.map((line) => (
                  <option key={line.sourceClipId ?? line.id} value={line.sourceClipId ?? line.id}>
                    {`${line.text.replace(/\s+/g, " ").slice(0, 22)} · ${formatTimecode(line.start, false)}`}
                  </option>
                ))}
              </select>
            </label>
          )
        )}
        <label className="field">
          <span className="field-label">
            {selectedLyric
              ? "Текст строки"
              : selectedLine
                ? "Текст клипа"
                : "Текст для превью"}
          </span>
          <textarea
            rows={2}
            value={textDraft}
            maxLength={600}
            spellCheck={false}
            placeholder="Введите строку…"
            onFocus={() => {
              const base = selectedLyric
                ? selectedLyric.text
                : selectedLine
                  ? selectedLine.text
                  : demoText;
              textBaseRef.current = base;
              textCancelRef.current = false;
            }}
            onChange={(event) => {
              const value = event.target.value;
              setTextDraft(value);
              textDraftRef.current = value;
              if (!selectedLyric && !selectedLine) {
                setDemoText(value);
              }
            }}
            onBlur={commitTextDraft}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                event.currentTarget.blur();
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                textCancelRef.current = true;
                const base = textBaseRef.current;
                setTextDraft(base);
                textDraftRef.current = base;
                if (!selectedLyric && !selectedLine) {
                  setDemoText(base);
                }
                event.currentTarget.blur();
              }
            }}
          />
        </label>
        <p className="tx-hint">
          {selectedLyric
            ? "Слова строки пересчитаются по её таймингам, связанные клипы синхронизируются. Применяется при потере фокуса или Ctrl+Enter."
            : selectedLine
              ? "Текст применяется к клипу при потере фокуса или Ctrl+Enter."
              : "Клипов и строк таймингов нет — превью показывает эту строку в демо-режиме."}
        </p>
      </section>

      {/* Words */}
      <section className="tx-section">
        <div className="tx-section-head">
          <span className="eyebrow">Слова</span>
          <span className="mono muted tx-mini">{style.wordOverrides.length} переопр.</span>
        </div>
        {tokens.length === 0 ? (
          <p className="tx-hint">Добавьте текст, чтобы настроить отдельные слова.</p>
        ) : (
          <>
            <div className="tx-word-chips" role="group" aria-label="Слова строки">
              {tokens.map((token) => (
                <button
                  key={token}
                  type="button"
                  className={`tx-word-chip ${selectedWord === token ? "active" : ""} ${
                    hasOverride(token) ? "has-override" : ""
                  }`}
                  onClick={() => setSelectedWord(token)}
                >
                  {token}
                </button>
              ))}
            </div>
            {selectedWord && (
              <div className="tx-word-editor">
                <div className="field-grid">
                  <ColorField
                    label="Цвет слова"
                    value={selectedOverride?.color ?? style.fill.color}
                    onChange={(value) => setWordOverride(selectedWord, { color: value })}
                  />
                  <ColorField
                    label="Активный цвет"
                    value={selectedOverride?.activeColor ?? style.activeFill.color}
                    onChange={(value) => setWordOverride(selectedWord, { activeColor: value })}
                  />
                </div>
                <SliderField
                  label={`Масштаб «${selectedWord.slice(0, 10)}»`}
                  value={selectedOverride?.scale ?? 1}
                  min={0.5}
                  max={1.8}
                  step={0.01}
                  format={(value) => `${Math.round(value * 100)}%`}
                  onChange={(value) =>
                    setWordOverride(selectedWord, {
                      scale: Math.abs(value - 1) < 0.005 ? undefined : value,
                    })
                  }
                />
                <button
                  className="ghost compact wide"
                  type="button"
                  disabled={!selectedOverride}
                  onClick={() => setWordOverride(selectedWord, null)}
                >
                  Сбросить слово
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {/* Font */}
      <section className="tx-section">
        <div className="tx-section-head">
          <span className="eyebrow">Шрифт</span>
          <span className="mono muted tx-mini">{currentFont?.license ?? "—"}</span>
        </div>
        <div className="field-grid">
          <label className="field">
            <span className="field-label">Семейство</span>
            <select
              value={style.fontFamily}
              onChange={(event) => handleFamilyChange(event.target.value)}
              aria-label="Шрифт"
            >
              {!currentFont && (
                <option value={style.fontFamily}>{style.fontFamily}</option>
              )}
              <optgroup label="Встроенные">
                {BUILT_IN_FONTS.map((font) => (
                  <option key={font.id} value={font.id}>
                    {font.family}
                  </option>
                ))}
              </optgroup>
              {customFonts.length > 0 && (
                <optgroup label="Свои шрифты">
                  {customFonts.map((font) => (
                    <option key={font.cssFamily} value={font.cssFamily}>
                      {font.family}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Насыщенность</span>
            <select
              value={style.fontWeight}
              onChange={(event) => updateTextStyle({ fontWeight: Number(event.target.value) })}
              aria-label="Насыщенность шрифта"
            >
              {weightOptions.map((weight) => (
                <option key={weight} value={weight}>
                  {weight} · {WEIGHT_LABELS[weight] ?? "Своя"}
                </option>
              ))}
            </select>
          </label>
        </div>
        <SliderField
          label="Размер"
          value={style.fontSize}
          min={24}
          max={280}
          step={1}
          format={(value) => `${Math.round(value)} px`}
          onChange={(value) => updateTextStyle({ fontSize: value })}
        />
        <div className="field-grid">
          <SliderField
            label="Трекинг"
            value={style.letterSpacing}
            min={-0.08}
            max={0.3}
            step={0.005}
            format={(value) => `${value.toFixed(3)} em`}
            onChange={(value) => updateTextStyle({ letterSpacing: value })}
          />
          <SliderField
            label="Интерлиньяж"
            value={style.lineHeight}
            min={0.8}
            max={2}
            step={0.01}
            format={(value) => value.toFixed(2)}
            onChange={(value) => updateTextStyle({ lineHeight: value })}
          />
        </div>
        <div className="tx-toggle-row">
          <ToggleRow
            label="Курсив"
            checked={style.italic}
            onChange={(checked) => updateTextStyle({ italic: checked })}
          />
          <ToggleRow
            label="ЗАГЛАВНЫЕ"
            checked={style.uppercase}
            onChange={(checked) => updateTextStyle({ uppercase: checked })}
          />
        </div>
        <details className="tx-details">
          <summary>
            Менеджер шрифтов <span className="mono muted">{allFonts.length}</span>
          </summary>
          <div className="tx-font-list">
            {allFonts.map((font) => (
              <div className="tx-font-row" key={font.id}>
                <div className="tx-font-info">
                  <strong>{font.family}</strong>
                  <small>
                    {font.categoryLabel} · {font.weights.length} нач. · {font.license}
                  </small>
                </div>
                <div className="tx-font-side">
                  <span
                    className="tx-font-preview"
                    style={{ fontFamily: `"${font.cssFamily}"`, fontWeight: 700 }}
                    aria-hidden="true"
                  >
                    Яа
                  </span>
                  {font.custom && (
                    <button
                      className="icon-button tx-icon-btn"
                      type="button"
                      title={`Удалить шрифт «${font.family}»`}
                      aria-label={`Удалить шрифт ${font.family}`}
                      onClick={() => {
                        const info = customFonts.find((item) => item.cssFamily === font.cssFamily);
                        if (info) {
                          void handleDeleteFont(info.id, info.cssFamily, info.family);
                        }
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          <button
            className="ghost compact wide"
            type="button"
            disabled={fontBusy}
            onClick={() => void handleImportFont()}
          >
            <Plus size={13} /> {fontBusy ? "Загрузка…" : "Импортировать шрифт…"}
          </button>
          <p className="tx-hint">
            TTF, OTF, WOFF, WOFF2 до 24 МБ. Кириллица проверяется в превью сразу после
            импорта. Импортируйте только шрифты с лицензией на встраивание (OFL и
            аналогичные).
          </p>
        </details>
      </section>

      {/* Fill */}
      <section className="tx-section">
        <span className="eyebrow">Заливка</span>
        <ColorField
          label="Основной цвет"
          value={style.fill.color}
          onChange={(value) => updateTextStyle({ fill: { color: value } })}
        />
        <ToggleRow
          label="Градиент"
          checked={style.fill.gradient.enabled}
          onChange={(checked) => updateTextStyle({ fill: { gradient: { enabled: checked } } })}
        />
        {style.fill.gradient.enabled && (
          <>
            <div className="field-grid">
              <ColorField
                label="От"
                value={style.fill.gradient.from}
                onChange={(value) => updateTextStyle({ fill: { gradient: { from: value } } })}
              />
              <ColorField
                label="До"
                value={style.fill.gradient.to}
                onChange={(value) => updateTextStyle({ fill: { gradient: { to: value } } })}
              />
            </div>
            <SliderField
              label="Угол градиента"
              value={style.fill.gradient.angle}
              min={0}
              max={360}
              step={1}
              format={(value) => `${Math.round(value)}°`}
              onChange={(value) => updateTextStyle({ fill: { gradient: { angle: value } } })}
            />
          </>
        )}
        <details className="tx-details">
          <summary>Активная заливка (караоке)</summary>
          <ColorField
            label="Цвет"
            value={style.activeFill.color}
            onChange={(value) => updateTextStyle({ activeFill: { color: value } })}
          />
          <ToggleRow
            label="Градиент"
            checked={style.activeFill.gradient.enabled}
            onChange={(checked) =>
              updateTextStyle({ activeFill: { gradient: { enabled: checked } } })
            }
          />
          {style.activeFill.gradient.enabled && (
            <>
              <div className="field-grid">
                <ColorField
                  label="От"
                  value={style.activeFill.gradient.from}
                  onChange={(value) =>
                    updateTextStyle({ activeFill: { gradient: { from: value } } })
                  }
                />
                <ColorField
                  label="До"
                  value={style.activeFill.gradient.to}
                  onChange={(value) =>
                    updateTextStyle({ activeFill: { gradient: { to: value } } })
                  }
                />
              </div>
              <SliderField
                label="Угол градиента"
                value={style.activeFill.gradient.angle}
                min={0}
                max={360}
                step={1}
                format={(value) => `${Math.round(value)}°`}
                onChange={(value) =>
                  updateTextStyle({ activeFill: { gradient: { angle: value } } })
                }
              />
            </>
          )}
        </details>
      </section>

      {/* Stroke / shadow / glow */}
      <section className="tx-section">
        <span className="eyebrow">Обводка, тень и свечение</span>
        <div className="tx-effect-block">
          <ToggleRow
            label="Обводка"
            checked={style.stroke.enabled}
            onChange={(checked) => updateTextStyle({ stroke: { enabled: checked } })}
          />
          {style.stroke.enabled && (
            <div className="field-grid">
              <ColorField
                label="Цвет"
                value={style.stroke.color}
                onChange={(value) => updateTextStyle({ stroke: { color: value } })}
              />
              <SliderField
                label="Толщина"
                value={style.stroke.width}
                min={0.5}
                max={12}
                step={0.5}
                format={(value) => `${value.toFixed(1)} px`}
                onChange={(value) => updateTextStyle({ stroke: { width: value } })}
              />
            </div>
          )}
        </div>

        <div className="tx-effect-block">
          <ToggleRow
            label="Тень"
            checked={style.shadow.enabled}
            onChange={(checked) => updateTextStyle({ shadow: { enabled: checked } })}
          />
          {style.shadow.enabled && (
            <>
              <div className="field-grid">
                <ColorField
                  label="Цвет"
                  value={style.shadow.color}
                  onChange={(value) => updateTextStyle({ shadow: { color: value } })}
                />
                <SliderField
                  label="Прозрачность"
                  value={style.shadow.opacity}
                  min={0}
                  max={1}
                  step={0.01}
                  format={(value) => `${Math.round(value * 100)}%`}
                  onChange={(value) => updateTextStyle({ shadow: { opacity: value } })}
                />
              </div>
              <div className="field-grid">
                <SliderField
                  label="Размытие"
                  value={style.shadow.blur}
                  min={0}
                  max={60}
                  step={1}
                  format={(value) => `${Math.round(value)} px`}
                  onChange={(value) => updateTextStyle({ shadow: { blur: value } })}
                />
                <SliderField
                  label="Сдвиг Y"
                  value={style.shadow.offsetY}
                  min={-30}
                  max={40}
                  step={1}
                  format={(value) => `${Math.round(value)} px`}
                  onChange={(value) => updateTextStyle({ shadow: { offsetY: value } })}
                />
              </div>
              <SliderField
                label="Сдвиг X"
                value={style.shadow.offsetX}
                min={-30}
                max={30}
                step={1}
                format={(value) => `${Math.round(value)} px`}
                onChange={(value) => updateTextStyle({ shadow: { offsetX: value } })}
              />
            </>
          )}
        </div>

        <div className="tx-effect-block">
          <ToggleRow
            label="Свечение"
            checked={style.glow.enabled}
            onChange={(checked) => updateTextStyle({ glow: { enabled: checked } })}
          />
          {style.glow.enabled && (
            <>
              <div className="field-grid">
                <ColorField
                  label="Цвет"
                  value={style.glow.color}
                  onChange={(value) => updateTextStyle({ glow: { color: value } })}
                />
                <SliderField
                  label="Сила"
                  value={style.glow.strength}
                  min={0}
                  max={1}
                  step={0.01}
                  format={(value) => `${Math.round(value * 100)}%`}
                  onChange={(value) => updateTextStyle({ glow: { strength: value } })}
                />
              </div>
              <SliderField
                label="Размытие"
                value={style.glow.blur}
                min={0}
                max={80}
                step={1}
                format={(value) => `${Math.round(value)} px`}
                onChange={(value) => updateTextStyle({ glow: { blur: value } })}
              />
            </>
          )}
        </div>
      </section>

      {/* Layout */}
      <section className="tx-section">
        <span className="eyebrow">Расположение</span>
        <div className="tx-align-row">
          <span className="field-label">Выравнивание</span>
          <div className="tx-seg" role="group" aria-label="Выравнивание текста">
            {ALIGN_OPTIONS.map(({ value, label, Icon }) => (
              <button
                key={value}
                type="button"
                className={style.alignment === value ? "active" : ""}
                aria-label={label}
                aria-pressed={style.alignment === value}
                title={label}
                onClick={() => updateTextStyle({ alignment: value })}
              >
                <Icon size={14} strokeWidth={1.75} />
              </button>
            ))}
          </div>
        </div>
        <div className="field-grid">
          <SliderField
            label="Позиция X"
            value={style.positionX}
            min={0}
            max={100}
            step={0.5}
            format={(value) => `${value.toFixed(1)}%`}
            onChange={(value) => updateTextStyle({ positionX: value })}
          />
          <SliderField
            label="Позиция Y"
            value={style.positionY}
            min={0}
            max={100}
            step={0.5}
            format={(value) => `${value.toFixed(1)}%`}
            onChange={(value) => updateTextStyle({ positionY: value })}
          />
        </div>
        <div className="field-grid">
          <SliderField
            label="Ширина блока"
            value={style.maxWidth}
            min={30}
            max={100}
            step={1}
            format={(value) => `${Math.round(value)}%`}
            onChange={(value) => updateTextStyle({ maxWidth: value })}
          />
          <SliderField
            label="Наклон"
            value={style.rotation}
            min={-20}
            max={20}
            step={0.5}
            format={(value) => `${value.toFixed(1)}°`}
            onChange={(value) => updateTextStyle({ rotation: value })}
          />
        </div>
        <div className="tx-toggle-row">
          <ToggleRow
            label="Авто-подгонка"
            checked={style.autoFit}
            onChange={(checked) => updateTextStyle({ autoFit: checked })}
          />
          <ToggleRow
            label="Перенос строк"
            checked={style.lineWrap}
            onChange={(checked) => updateTextStyle({ lineWrap: checked })}
          />
          <ToggleRow
            label="Безопасные зоны"
            checked={safeZones}
            onChange={setSafeZones}
          />
        </div>
      </section>

      {/* Animation */}
      <section className="tx-section">
        <span className="eyebrow">Анимация</span>
        <div className="field-grid">
          <label className="field">
            <span className="field-label">Тип</span>
            <select
              value={style.animation}
              onChange={(event) => {
                const value = event.target.value as TextStyle["animation"];
                updateTextStyle({ animation: value });
              }}
              aria-label="Анимация текста"
            >
              {TEXT_ANIMATIONS.map((animation) => (
                <option key={animation.value} value={animation.value}>
                  {animation.label}
                </option>
              ))}
            </select>
          </label>
          {style.animation === "karaoke" ? (
            <label className="field">
              <span className="field-label">Режим караоке</span>
              <select
                value={style.karaokeMode}
                onChange={(event) => {
                  const value = event.target.value as TextStyle["karaokeMode"];
                  updateTextStyle({ karaokeMode: value });
                }}
                aria-label="Режим караоке"
              >
                <option value="wipe">Протяжка</option>
                <option value="fill">Заливка слова</option>
              </select>
            </label>
          ) : (
            <div />
          )}
        </div>
        <SliderField
          label="Длительность"
          value={style.animationDuration}
          min={0.05}
          max={1.5}
          step={0.01}
          format={(value) => `${value.toFixed(2)} с`}
          onChange={(value) => updateTextStyle({ animationDuration: value })}
        />
        <div className="field-grid">
          <SliderField
            label="Вход"
            value={style.leadIn}
            min={0}
            max={1.5}
            step={0.01}
            format={(value) => `${value.toFixed(2)} с`}
            onChange={(value) => updateTextStyle({ leadIn: value })}
          />
          <SliderField
            label="Выход"
            value={style.leadOut}
            min={0}
            max={1.5}
            step={0.01}
            format={(value) => `${value.toFixed(2)} с`}
            onChange={(value) => updateTextStyle({ leadOut: value })}
          />
        </div>
        <p className="tx-hint">
          Pop, отскок, печатная машинка и караоке идут по таймингам слов; появление,
          выезд и глитч — по строке. Вход (lead-in) показывает строку раньше start,
          выход (lead-out) плавно гасит её после end.
        </p>
      </section>

      <div className="tx-footer-row">
        <button
          className="ghost compact"
          type="button"
          disabled={!dirty}
          onClick={() => {
            resetStyleToPreset();
            setStatus({ tone: "info", text: "Стиль сброшен к пресету" });
          }}
        >
          <RotateCcw size={13} /> Сбросить стиль
        </button>
        <span className="mono muted tx-mini">
          {resolution.width}×{resolution.height}
        </span>
      </div>
    </div>
  );
}
