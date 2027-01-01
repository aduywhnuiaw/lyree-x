import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  BLEND_MODES,
  TRANSITION_TYPES,
  type BlendMode,
  type Clip,
  type Transition,
  type TransitionType,
} from "./types";
import {
  clipHasEffectAdjustments,
  clipSpeed,
  normalizeClipEffects,
  type ClipEffectsPatch,
} from "./operations";

type ClipInspectorProps = {
  clip?: Clip;
  nextClip?: Clip;
  maxOverlap: number;
  selectedCount: number;
  onClose: () => void;
  onBeginLive: () => void;
  onEndLive: () => void;
  onEffectsPreview: (patch: ClipEffectsPatch) => void;
  onEffectsCommit: (patch: ClipEffectsPatch) => void;
  onResetEffects: () => void;
  onVolumePreview: (volume: number) => void;
  onTransition: (patch: Partial<Transition> | null) => void;
  onOverlapPreview: (overlap: number) => void;
};

function fmt(value: number, digits = 2): string {
  if (!Number.isFinite(value)) {
    return "0";
  }
  const rounded = Number(value.toFixed(digits));
  return String(rounded);
}

function signed(value: number): string {
  const rounded = Math.round(value);
  return rounded > 0 ? `+${rounded}` : String(rounded);
}

function NumField({
  label,
  value,
  min,
  max,
  step,
  digits = 3,
  disabled,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  digits?: number;
  disabled?: boolean;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(fmt(value, digits));
  const draftRef = useRef(draft);
  const cancelRef = useRef(false);
  draftRef.current = draft;
  useEffect(() => {
    setDraft(fmt(value, digits));
  }, [value, digits]);
  const commit = () => {
    if (cancelRef.current) {
      cancelRef.current = false;
      setDraft(fmt(value, digits));
      return;
    }
    const parsed = Number(draftRef.current.replace(",", "."));
    if (!Number.isFinite(parsed)) {
      setDraft(fmt(value, digits));
      return;
    }
    const clamped = Math.min(max, Math.max(min, parsed));
    setDraft(fmt(clamped, digits));
    if (Math.abs(clamped - value) > 1e-9) {
      onCommit(clamped);
    }
  };
  return (
    <label className="tl-insp-field tl-insp-num">
      <span>{label}</span>
      <input
        type="number"
        className="mono"
        aria-label={label}
        value={draft}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            cancelRef.current = true;
            setDraft(fmt(value, digits));
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

function RangeField({
  label,
  value,
  min,
  max,
  step,
  display,
  disabled,
  onBegin,
  onPreview,
  onEnd,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  disabled?: boolean;
  onBegin: () => void;
  onPreview: (value: number) => void;
  onEnd: () => void;
}) {
  return (
    <label className="tl-insp-range">
      <span className="tl-insp-range-head">
        <span>{label}</span>
        <span className="mono">{display}</span>
      </span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onPointerDown={onBegin}
        onKeyDown={onBegin}
        onChange={(event) => {
          onBegin();
          onPreview(Number(event.target.value));
        }}
        onPointerUp={onEnd}
        onKeyUp={onEnd}
        onBlur={onEnd}
      />
    </label>
  );
}

export function ClipInspector({
  clip,
  nextClip,
  maxOverlap,
  selectedCount,
  onClose,
  onBeginLive,
  onEndLive,
  onEffectsPreview,
  onEffectsCommit,
  onResetEffects,
  onVolumePreview,
  onTransition,
  onOverlapPreview,
}: ClipInspectorProps) {
  if (!clip) {
    return (
      <aside className="tl-inspector" aria-label="Инспектор клипа">
        <div className="tl-insp-head">
          <div className="tl-insp-title">
            <span className="tl-insp-eyebrow">Inspector</span>
            <span>Clip</span>
          </div>
          <button type="button" className="icon-button" aria-label="Закрыть инспектор" onClick={onClose}>
            <X size={14} />
          </button>
        </div>
        <div className="tl-insp-empty">
          Выбери клип, чтобы настроить трансформацию, эффекты, звук и переход.
        </div>
      </aside>
    );
  }

  const fx = normalizeClipEffects(clip.effects);
  const transition = clip.transition;
  const adjusted = clipHasEffectAdjustments(clip);
  const volume = Math.min(2, Math.max(0, clip.volume ?? 1));
  const speed = clipSpeed(clip);
  const colorNeutral =
    fx.color.brightness === 0 &&
    fx.color.contrast === 0 &&
    fx.color.saturation === 0 &&
    fx.color.tint === 0;
  const transformNeutral =
    fx.transform.x === 0 &&
    fx.transform.y === 0 &&
    fx.transform.scale === 1 &&
    fx.transform.rotation === 0;

  return (
    <aside className="tl-inspector" aria-label="Инспектор клипа">
      <div className="tl-insp-head">
        <div className="tl-insp-title">
          <span className="tl-insp-eyebrow">Clip · {clip.kind}</span>
          <span className="tl-insp-name" title={clip.name}>
            {clip.name}
          </span>
        </div>
        <button type="button" className="icon-button" aria-label="Закрыть инспектор" onClick={onClose}>
          <X size={14} />
        </button>
      </div>
      <div className="tl-insp-body">
        {selectedCount > 1 && (
          <div className="tl-insp-note">
            Выбрано {selectedCount} — правки применяются к «{clip.name}».
          </div>
        )}

        <section className="tl-insp-section">
          <div className="tl-insp-section-head">
            <span>Transform</span>
            {!transformNeutral && (
              <button
                type="button"
                className="tl-insp-reset"
                onClick={() => onEffectsCommit({ transform: { x: 0, y: 0, scale: 1, rotation: 0 } })}
              >
                Сброс
              </button>
            )}
          </div>
          <div className="tl-insp-grid2">
            <NumField
              label="X"
              value={fx.transform.x}
              min={-1}
              max={1}
              step={0.01}
              digits={2}
              onCommit={(value) => onEffectsCommit({ transform: { x: value } })}
            />
            <NumField
              label="Y"
              value={fx.transform.y}
              min={-1}
              max={1}
              step={0.01}
              digits={2}
              onCommit={(value) => onEffectsCommit({ transform: { y: value } })}
            />
          </div>
          <RangeField
            label="Scale"
            value={fx.transform.scale}
            min={0.1}
            max={4}
            step={0.01}
            display={`${Math.round(fx.transform.scale * 100)}%`}
            onBegin={onBeginLive}
            onPreview={(value) => onEffectsPreview({ transform: { scale: value } })}
            onEnd={onEndLive}
          />
          <RangeField
            label="Rotation"
            value={fx.transform.rotation}
            min={-180}
            max={180}
            step={1}
            display={`${Math.round(fx.transform.rotation)}°`}
            onBegin={onBeginLive}
            onPreview={(value) => onEffectsPreview({ transform: { rotation: value } })}
            onEnd={onEndLive}
          />
        </section>

        <section className="tl-insp-section">
          <div className="tl-insp-section-head">
            <span>Compositing</span>
          </div>
          <RangeField
            label="Opacity"
            value={fx.opacity}
            min={0}
            max={1}
            step={0.01}
            display={`${Math.round(fx.opacity * 100)}%`}
            onBegin={onBeginLive}
            onPreview={(value) => onEffectsPreview({ opacity: value })}
            onEnd={onEndLive}
          />
          <label className="tl-insp-field">
            <span>Blend</span>
            <select
              aria-label="Blend"
              value={fx.blendMode}
              onChange={(event) =>
                onEffectsCommit({ blendMode: event.target.value as BlendMode })
              }
            >
              {BLEND_MODES.map((mode) => (
                <option key={mode.value} value={mode.value}>
                  {mode.label}
                </option>
              ))}
            </select>
          </label>
        </section>

        <section className="tl-insp-section">
          <div className="tl-insp-section-head">
            <span>Time</span>
          </div>
          <RangeField
            label="Speed"
            value={fx.speed}
            min={0.25}
            max={4}
            step={0.05}
            display={`${fmt(fx.speed, 2)}×`}
            onBegin={onBeginLive}
            onPreview={(value) => onEffectsPreview({ speed: value })}
            onEnd={onEndLive}
          />
          <label className="tl-insp-check">
            <input
              type="checkbox"
              aria-label="Reverse"
              checked={fx.reverse}
              onChange={(event) => onEffectsCommit({ reverse: event.target.checked })}
            />
            <span>Reverse</span>
            {speed !== 1 && (
              <span className="mono muted">source {fmt(clip.duration * speed, 2)} s</span>
            )}
          </label>
        </section>

        <section className="tl-insp-section">
          <div className="tl-insp-section-head">
            <span>Color</span>
            {!colorNeutral && (
              <button
                type="button"
                className="tl-insp-reset"
                onClick={() =>
                  onEffectsCommit({ color: { brightness: 0, contrast: 0, saturation: 0, tint: 0 } })
                }
              >
                Сброс
              </button>
            )}
          </div>
          <RangeField
            label="Brightness"
            value={fx.color.brightness}
            min={-100}
            max={100}
            step={1}
            display={signed(fx.color.brightness)}
            onBegin={onBeginLive}
            onPreview={(value) => onEffectsPreview({ color: { brightness: value } })}
            onEnd={onEndLive}
          />
          <RangeField
            label="Contrast"
            value={fx.color.contrast}
            min={-100}
            max={100}
            step={1}
            display={signed(fx.color.contrast)}
            onBegin={onBeginLive}
            onPreview={(value) => onEffectsPreview({ color: { contrast: value } })}
            onEnd={onEndLive}
          />
          <RangeField
            label="Saturation"
            value={fx.color.saturation}
            min={-100}
            max={100}
            step={1}
            display={signed(fx.color.saturation)}
            onBegin={onBeginLive}
            onPreview={(value) => onEffectsPreview({ color: { saturation: value } })}
            onEnd={onEndLive}
          />
          <RangeField
            label="Tint"
            value={fx.color.tint}
            min={-100}
            max={100}
            step={1}
            display={signed(fx.color.tint)}
            onBegin={onBeginLive}
            onPreview={(value) => onEffectsPreview({ color: { tint: value } })}
            onEnd={onEndLive}
          />
        </section>

        {clip.kind === "audio" && (
          <section className="tl-insp-section">
            <div className="tl-insp-section-head">
              <span>Audio</span>
            </div>
            <RangeField
              label="Volume"
              value={volume}
              min={0}
              max={2}
              step={0.01}
              display={`${Math.round(volume * 100)}%`}
              onBegin={onBeginLive}
              onPreview={onVolumePreview}
              onEnd={onEndLive}
            />
            <div className="tl-insp-note">
              Громкость клипа сохраняется в проекте; микс SFX применится при экспорте.
            </div>
          </section>
        )}

        <section className="tl-insp-section">
          <div className="tl-insp-section-head">
            <span>Transition → next clip</span>
            {transition && (
              <button type="button" className="tl-insp-reset" onClick={() => onTransition(null)}>
                Убрать
              </button>
            )}
          </div>
          {!nextClip ? (
            <div className="tl-insp-note">
              На этой дорожке нет следующего клипа — переход ставить некуда.
            </div>
          ) : (
            <>
              <label className="tl-insp-field">
                <span>Type</span>
                <select
                  aria-label="Transition type"
                  value={transition?.type ?? "none"}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value === "none") {
                      onTransition(null);
                    } else {
                      onTransition({ type: value as TransitionType });
                    }
                  }}
                >
                  <option value="none">None</option>
                  {TRANSITION_TYPES.map((type) => (
                    <option key={type.value} value={type.value}>
                      {type.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="tl-insp-grid2">
                <NumField
                  label="Duration"
                  value={transition?.duration ?? 0}
                  min={0.01}
                  max={Math.max(0.01, maxOverlap)}
                  step={0.05}
                  digits={2}
                  disabled={!transition}
                  onCommit={(value) => onTransition({ duration: value })}
                />
                <div className="tl-insp-field">
                  <span>Next</span>
                  <span className="tl-insp-value" title={nextClip.name}>
                    {nextClip.name}
                  </span>
                </div>
              </div>
              <RangeField
                label="Overlap"
                value={transition?.overlap ?? 0}
                min={0}
                max={Math.max(0.01, maxOverlap)}
                step={0.01}
                display={`${fmt(transition?.overlap ?? 0)} s`}
                onBegin={onBeginLive}
                onPreview={onOverlapPreview}
                onEnd={onEndLive}
              />
              <div className="tl-insp-note">
                Максимальное перекрытие: {fmt(maxOverlap)} с. Ноль — стык без перехода.
              </div>
            </>
          )}
        </section>

        <div className="tl-insp-foot">
          <button
            type="button"
            className="tl-insp-btn"
            disabled={!adjusted}
            onClick={onResetEffects}
          >
            Сбросить эффекты
          </button>
          <button type="button" className="tl-insp-btn" onClick={onClose}>
            Готово
          </button>
        </div>
      </div>
    </aside>
  );
}
