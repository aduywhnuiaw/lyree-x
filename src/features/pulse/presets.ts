import type {
  PulseCurve,
  PulsePoint,
  PulsePreset,
  PulsePresetId,
  PulseRange,
} from "./types";

export type PulseEnergyFrameLike = {
  time: number;
  rms: number;
  low?: number;
  mid?: number;
  high?: number;
  spectralFlux?: number;
};

export type PulseAnalysisLike = {
  duration?: number;
  energy: PulseEnergyFrameLike[];
};

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const MAX_CURVE_POINTS = 300;

export const PULSE_PRESETS: Record<PulsePresetId, PulsePreset> = {
  calm: {
    id: "calm",
    label: "Спокойно",
    note: "длинные шоты",
    intensity: 0.24,
    minShot: 2.4,
    maxShot: 6,
    motionBias: 0.3,
    brightnessBias: 0.45,
    colorBias: 0.5,
    diversityWeight: 0.9,
    favoriteWeight: 0.4,
    onsetBias: 0.2,
    lineBias: 0.9,
  },
  balanced: {
    id: "balanced",
    label: "Баланс",
    note: "по битам",
    intensity: 0.58,
    minShot: 1.2,
    maxShot: 3.5,
    motionBias: 0.55,
    brightnessBias: 0.5,
    colorBias: 0.55,
    diversityWeight: 1,
    favoriteWeight: 0.55,
    onsetBias: 0.38,
    lineBias: 0.85,
  },
  hype: {
    id: "hype",
    label: "Энергия",
    note: "плотный монтаж",
    intensity: 0.86,
    minShot: 0.5,
    maxShot: 1.8,
    motionBias: 0.88,
    brightnessBias: 0.65,
    colorBias: 0.6,
    diversityWeight: 1.2,
    favoriteWeight: 0.7,
    onsetBias: 0.6,
    lineBias: 0.65,
  },
};

export const PULSE_PRESET_LIST: PulsePreset[] = [
  PULSE_PRESETS.calm,
  PULSE_PRESETS.balanced,
  PULSE_PRESETS.hype,
];

export function isPulsePresetId(value: unknown): value is PulsePresetId {
  return value === "calm" || value === "balanced" || value === "hype";
}

export function getPulsePreset(id: PulsePresetId): PulsePreset {
  return PULSE_PRESETS[id] ?? PULSE_PRESETS.balanced;
}

function frameEnergy(frame: PulseEnergyFrameLike): number {
  const rms = Number.isFinite(frame.rms) && frame.rms > 0 ? frame.rms : 0;
  if (rms > 0) {
    return rms;
  }
  const low = Number.isFinite(frame.low) ? Math.max(0, frame.low ?? 0) : 0;
  const mid = Number.isFinite(frame.mid) ? Math.max(0, frame.mid ?? 0) : 0;
  const high = Number.isFinite(frame.high) ? Math.max(0, frame.high ?? 0) : 0;
  return (low + mid + high) / 3;
}

function shapeEnergy(normalized: number, level: number): number {
  // Monotonic in normalized energy; level shifts the whole curve with the preset.
  return clamp01(Math.pow(clamp01(normalized), 0.8) * (0.6 + 0.4 * level) + level * 0.3 - 0.05);
}

function roundTime(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

/**
 * Build the Pulse automation curve. With analyzed energy the curve follows the
 * audio envelope; without analysis it falls back to a deterministic preset
 * shape across `fallbackRange` (timeline timebase).
 */
export function buildPulseCurve(
  analysis: PulseAnalysisLike | null | undefined,
  presetId: PulsePresetId,
  intensity?: number,
  fallbackRange: PulseRange = { start: 0, end: 30 },
): PulseCurve {
  const preset = getPulsePreset(presetId);
  const level = clamp01(intensity ?? preset.intensity);

  if (analysis && Array.isArray(analysis.energy) && analysis.energy.length > 0) {
    const frames = analysis.energy
      .filter((frame) => Number.isFinite(frame.time) && frame.time >= 0)
      .map((frame) => ({ time: frame.time, energy: frameEnergy(frame) }))
      .sort((left, right) => left.time - right.time || left.energy - right.energy);

    if (frames.length > 0) {
      let max = 0;
      for (const frame of frames) {
        if (frame.energy > max) {
          max = frame.energy;
        }
      }
      const points: PulsePoint[] = [];
      const stride = Math.max(1, Math.ceil(frames.length / MAX_CURVE_POINTS));
      for (let index = 0; index < frames.length; index += stride) {
        const frame = frames[index];
        const normalized = max > 1e-6 ? frame.energy / max : 0;
        points.push({ time: roundTime(frame.time), value: shapeEnergy(normalized, level) });
      }
      const last = frames[frames.length - 1];
      if (points.length === 0 || points[points.length - 1].time < last.time - 1e-6) {
        const normalized = max > 1e-6 ? last.energy / max : 0;
        points.push({ time: roundTime(last.time), value: shapeEnergy(normalized, level) });
      }
      return { preset: presetId, intensity: level, points, timeBase: "media" };
    }
  }

  const start = Number.isFinite(fallbackRange.start) ? Math.max(0, fallbackRange.start) : 0;
  const end = Number.isFinite(fallbackRange.end) ? Math.max(start + 0.1, fallbackRange.end) : start + 30;
  const base = clamp01(0.3 + 0.5 * level);
  const waves = presetId === "hype" ? 4 : presetId === "balanced" ? 2 : 1;
  const amplitude = 0.12 * (0.4 + level);
  const points: PulsePoint[] = [];
  const count = 16;
  for (let index = 0; index <= count; index += 1) {
    const progress = index / count;
    const wave = Math.sin(progress * Math.PI * waves);
    points.push({
      time: roundTime(start + (end - start) * progress),
      value: roundTime(clamp01(base + wave * amplitude)),
    });
  }
  return { preset: presetId, intensity: level, points, timeBase: "timeline" };
}

/** Linear interpolation of the curve at a time (same timebase as the points). */
export function samplePulse(curve: PulseCurve | null | undefined, time: number): number {
  const points = curve?.points;
  if (!points || points.length === 0) {
    return 0.5;
  }
  if (!Number.isFinite(time) || time <= points[0].time) {
    return clamp01(points[0].value);
  }
  const last = points[points.length - 1];
  if (time >= last.time) {
    return clamp01(last.value);
  }
  let low = 0;
  let high = points.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (points[middle].time <= time) {
      low = middle;
    } else {
      high = middle;
    }
  }
  const a = points[low];
  const b = points[high];
  const span = b.time - a.time;
  if (span <= 1e-9) {
    return clamp01((a.value + b.value) / 2);
  }
  const alpha = (time - a.time) / span;
  return clamp01(a.value + (b.value - a.value) * alpha);
}
