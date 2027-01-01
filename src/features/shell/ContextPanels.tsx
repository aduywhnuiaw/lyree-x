import { useSyncExternalStore } from "react";
import { useLyricsSnapshot } from "../lyrics/bridge";
import { formatTimecode } from "../../lib/time";
import { pluralRu } from "../../lib/plural";
import {
  ensureFontLoaded,
  fontAvailableWeight,
  getCustomFonts,
  listAllFonts,
  subscribeCustomFonts,
} from "../text/fonts";
import { BUILT_IN_PRESETS } from "../text/presets";
import {
  selectPreset,
  updateTextStyle,
  useTextStudio,
} from "../text/textStore";

type LyricsContextPanelProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function LyricsContextPanel({
  open,
  onOpenChange,
}: LyricsContextPanelProps) {
  const snapshot = useLyricsSnapshot();
  const lines = snapshot.lyrics.lines;
  const words = lines.reduce((sum, line) => sum + line.words.length, 0);
  const selectedLine =
    lines.find((line) => line.id === snapshot.selectedLineId) ?? lines[0] ?? null;

  return (
    <div className="cx-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Lyrics</p>
          <h2>Тайминги</h2>
        </div>
      </div>

      <div className="cx-stats">
        <div className="cx-stat">
          <strong>{lines.length}</strong>
          <span>{pluralRu(lines.length, "строка", "строки", "строк")}</span>
        </div>
        <div className="cx-stat">
          <strong>{words}</strong>
          <span>{pluralRu(words, "слово", "слова", "слов")}</span>
        </div>
      </div>

      {selectedLine ? (
        <div className="cx-card">
          <span className="field-label">Выбранная строка</span>
          <strong className="cx-card-title">{selectedLine.text || "—"}</strong>
          <span className="mono muted cx-card-meta">
            {formatTimecode(selectedLine.start)} — {formatTimecode(selectedLine.end)}
          </span>
        </div>
      ) : (
        <p className="cx-lead">
          Строк пока нет. Откройте редактор таймингов и импортируйте
          JSON/CSV/LRC/SRT или добавьте первую строку вручную.
        </p>
      )}

      <button
        className={open ? "ghost wide" : "primary wide"}
        type="button"
        onClick={() => onOpenChange(!open)}
      >
        {open ? "Скрыть редактор таймингов" : "Открыть редактор таймингов"}
      </button>
      <p className="cx-hint">
        Редактор строк и слов открывается под превью. Горячие клавиши и тап-синк
        работают, когда фокус не в поле ввода.
      </p>
    </div>
  );
}

export function TextContextPanel({
  onOpenInspector,
}: {
  onOpenInspector: () => void;
}) {
  const studio = useTextStudio();
  const customFonts = useSyncExternalStore(
    subscribeCustomFonts,
    getCustomFonts,
    getCustomFonts,
  );
  const { style, presetId, customPresets } = studio;
  const allFonts = listAllFonts();
  const reference = BUILT_IN_PRESETS.filter((preset) => preset.category === "reference");
  const base = BUILT_IN_PRESETS.filter((preset) => preset.category === "base");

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

  return (
    <div className="cx-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Text</p>
          <h2>Текст</h2>
        </div>
      </div>

      <p className="cx-lead">
        Быстрые настройки стиля. Полный набор — в инспекторе справа.
      </p>

      <label className="field">
        <span className="field-label">Пресет</span>
        <select
          value={presetId}
          aria-label="Пресет текста"
          onChange={(event) => selectPreset(event.target.value)}
        >
          {presetId === "custom" && <option value="custom">Свой стиль</option>}
          <optgroup label="Референс">
            {reference.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Базовые">
            {base.map((preset) => (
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

      <label className="field">
        <span className="field-label">Шрифт</span>
        <select
          value={style.fontFamily}
          aria-label="Шрифт"
          onChange={(event) => handleFamilyChange(event.target.value)}
        >
          {allFonts.map((font) => (
            <option key={font.cssFamily} value={font.cssFamily}>
              {font.family}
            </option>
          ))}
        </select>
      </label>

      <label className="field">
        <span className="field-row">
          <span className="field-label">Размер</span>
          <span className="mono muted">{Math.round(style.fontSize)} px</span>
        </span>
        <input
          type="range"
          min={24}
          max={280}
          step={1}
          value={style.fontSize}
          aria-label="Размер текста"
          onChange={(event) => updateTextStyle({ fontSize: Number(event.target.value) })}
        />
      </label>

      <button className="ghost wide" type="button" onClick={onOpenInspector}>
        Открыть инспектор текста
      </button>
      <p className="cx-hint">
        Доступно шрифтов: {allFonts.length}, свои: {customFonts.length}. Менеджер
        шрифтов находится в инспекторе справа.
      </p>
    </div>
  );
}

export function PresetsContextPanel() {
  const studio = useTextStudio();
  const customFonts = useSyncExternalStore(
    subscribeCustomFonts,
    getCustomFonts,
    getCustomFonts,
  );
  const allFonts = listAllFonts();
  const { style, presetId, customPresets } = studio;

  function chooseFont(cssFamily: string) {
    const weights = fontAvailableWeight(cssFamily);
    const weight = weights.includes(style.fontWeight)
      ? style.fontWeight
      : weights.reduce(
          (best, candidate) =>
            Math.abs(candidate - style.fontWeight) < Math.abs(best - style.fontWeight)
              ? candidate
              : best,
          weights[0] ?? 400,
        );
    updateTextStyle({ fontFamily: cssFamily, fontWeight: weight });
    void ensureFontLoaded(cssFamily, weight, style.italic);
  }

  return (
    <div className="cx-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Presets</p>
          <h2>Пресеты</h2>
        </div>
      </div>

      <p className="cx-lead">Стили текста применяются к превью и связанным клипам.</p>

      <div className="cx-list" role="group" aria-label="Пресеты текста">
        {BUILT_IN_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={`cx-item${presetId === preset.id ? " selected" : ""}`}
            aria-pressed={presetId === preset.id}
            onClick={() => selectPreset(preset.id)}
            title={preset.description}
          >
            <strong>{preset.name}</strong>
            <small>
              {preset.category === "reference" ? "Референс" : "Базовый"} ·{" "}
              {preset.description}
            </small>
          </button>
        ))}
        {customPresets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={`cx-item${presetId === preset.id ? " selected" : ""}`}
            aria-pressed={presetId === preset.id}
            onClick={() => selectPreset(preset.id)}
            title={preset.description}
          >
            <strong>{preset.name}</strong>
            <small>Мой пресет · {preset.description}</small>
          </button>
        ))}
      </div>

      <div className="cx-section-head">
        <span className="field-label">Шрифты</span>
        <span className="mono muted">{allFonts.length}</span>
      </div>
      <div className="cx-list" role="group" aria-label="Шрифты">
        {allFonts.map((font) => (
          <button
            key={font.id}
            type="button"
            className={`cx-item${style.fontFamily === font.cssFamily ? " selected" : ""}`}
            aria-pressed={style.fontFamily === font.cssFamily}
            onClick={() => chooseFont(font.cssFamily)}
            title={`${font.family} · ${font.license}`}
          >
            <strong style={{ fontFamily: `"${font.cssFamily}"` }}>{font.family}</strong>
            <small>
              {font.categoryLabel}
              {font.custom ? " · свой" : ""} · {font.license}
            </small>
          </button>
        ))}
      </div>
      <p className="cx-hint">
        Импорт и удаление своих шрифтов и пресетов — в инспекторе «Текст» справа.
        {customFonts.length > 0 ? ` Своих шрифтов: ${customFonts.length}.` : ""}
      </p>
    </div>
  );
}

export function EffectsContextPanel() {
  return (
    <div className="cx-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Effects</p>
          <h2>Эффекты</h2>
        </div>
      </div>
      <div className="cx-placeholder">
        <strong>Отдельная панель эффектов — скоро</strong>
        <p>
          Часть эффектов уже работает на таймлайне: оверлеи Grain, Leak, VHS и
          Glitch включаются на FX-дорожке, а эффекты, скорость и переходы
          выбранного клипа открываются в инспекторе клипа.
        </p>
      </div>
      <p className="cx-hint">
        Чтобы открыть инспектор клипа, выделите клип и выберите «Правка →
        Показать инспектор клипа» в тулбаре таймлайна.
      </p>
    </div>
  );
}

export function SettingsContextPanel() {
  return (
    <div className="cx-panel">
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Settings</p>
          <h2>Настройки</h2>
        </div>
      </div>
      <div className="cx-placeholder">
        <strong>Настройки приложения — скоро</strong>
        <p>
          Экран настроек появится в следующих обновлениях. Проекты и
          автосохранение уже работают локально на этом компьютере.
        </p>
      </div>
    </div>
  );
}
