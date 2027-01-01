import type { KaraokeMode } from "./types";

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

export function easeOutCubic(t: number): number {
  const p = clamp01(t);
  return 1 - Math.pow(1 - p, 3);
}

export function easeOutQuint(t: number): number {
  const p = clamp01(t);
  return 1 - Math.pow(1 - p, 5);
}

export function easeInOutCubic(t: number): number {
  const p = clamp01(t);
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
}

export function easeOutBack(t: number, overshoot = 1.70158): number {
  const p = clamp01(t);
  const c3 = overshoot + 1;
  return 1 + c3 * Math.pow(p - 1, 3) + overshoot * Math.pow(p - 1, 2);
}

export function easeOutBounce(t: number): number {
  let p = clamp01(t);
  const n1 = 7.5625;
  const d1 = 2.75;
  if (p < 1 / d1) {
    return n1 * p * p;
  }
  if (p < 2 / d1) {
    p -= 1.5 / d1;
    return n1 * p * p + 0.75;
  }
  if (p < 2.5 / d1) {
    p -= 2.25 / d1;
    return n1 * p * p + 0.9375;
  }
  p -= 2.625 / d1;
  return n1 * p * p + 0.984375;
}

/** Deterministic pseudo-random number in [0, 1) â€” used for glitch offsets. */
export function hash01(seed: number, index: number): number {
  let x = (Math.floor(seed) * 374761393 + Math.floor(index) * 668265263) | 0;
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

export type TextEnvelope = {
  /** True while the line is inside [start - leadIn, end + leadOut). */
  visible: boolean;
  /** 0..1 entrance progress, shifted by leadIn (1 when leadIn covers duration). */
  entrance: number;
  /** 1 â†’ 0 exit fade across [end, end + leadOut]; 1 when leadOut is 0. */
  exit: number;
  /** Time coordinate used for word entrances (time + leadIn). */
  animTime: number;
};

/**
 * Visibility window of a line. `leadIn` pre-rolls the entrance before
 * `lineStart`; `leadOut` keeps the line on screen after `lineEnd` while it
 * fades out. `entranceDuration` shapes `entrance` only.
 */
export function lineEnvelope(
  lineStart: number,
  lineEnd: number,
  time: number,
  leadIn: number,
  leadOut: number,
  entranceDuration: number,
): TextEnvelope {
  const safeLeadIn = Math.max(0, Number.isFinite(leadIn) ? leadIn : 0);
  const safeLeadOut = Math.max(0, Number.isFinite(leadOut) ? leadOut : 0);
  const duration = Math.max(0.001, Number.isFinite(entranceDuration) ? entranceDuration : 0);
  const visibleStart = lineStart - safeLeadIn;
  const visibleEnd = lineEnd + safeLeadOut;
  const animTime = time + safeLeadIn;

  if (time < visibleStart || time >= visibleEnd) {
    return { visible: false, entrance: 0, exit: 0, animTime };
  }

  const entrance = clamp01((animTime - lineStart) / duration);
  const exit = safeLeadOut > 0 ? 1 - clamp01((time - lineEnd) / safeLeadOut) : 1;
  return { visible: true, entrance, exit, animTime };
}

/** Fraction (0..1) of a word that is "sung" at `time`. */
export function karaokeFraction(
  wordStart: number,
  wordEnd: number,
  time: number,
  mode: KaraokeMode,
): number {
  if (time < wordStart) {
    return 0;
  }
  if (mode === "fill") {
    return time >= wordStart ? 1 : 0;
  }
  const span = Math.max(0.001, wordEnd - wordStart);
  return clamp01((time - wordStart) / span);
}

/** Smooth 0â†’1â†’0 pulse while a word is being sung (karaoke emphasis). */
export function karaokeActivePulse(wordStart: number, wordEnd: number, time: number): number {
  if (time < wordStart || time > wordEnd) {
    return 0;
  }
  const span = Math.max(0.001, wordEnd - wordStart);
  return Math.sin(Math.PI * clamp01((time - wordStart) / span));
}

/**
 * Characters revealed by the typewriter animation for one word. Typing happens
 * during the word's own timing window, capped by `maxDuration`.
 */
export function typewriterReveal(
  text: string,
  wordStart: number,
  wordEnd: number,
  time: number,
  maxDuration: number,
): number {
  const chars = Array.from(text);
  if (time < wordStart) {
    return 0;
  }
  const wordSpan = Math.max(0.02, wordEnd - wordStart);
  const span = Math.max(0.02, Math.min(wordSpan, Math.max(0.05, maxDuration)));
  const progress = clamp01((time - wordStart) / span);
  if (progress >= 1) {
    return chars.length;
  }
  return Math.min(chars.length, Math.floor(progress * chars.length + 0.0001));
}

/** Glitch intensity (0..1): entrance burst plus short bursts on word starts. */
export function glitchStrength(
  time: number,
  animTime: number,
  lineStart: number,
  animationDuration: number,
  wordStarts: number[],
  wordBurst = 0.22,
): number {
  const duration = Math.max(0.05, animationDuration);
  const entranceP = clamp01((animTime - lineStart) / duration);
  let strength = entranceP < 1 ? 1 - easeOutCubic(entranceP) : 0;
  for (const start of wordStarts) {
    const p = (time - start) / Math.max(0.04, wordBurst);
    if (p >= 0 && p < 1) {
      strength = Math.max(strength, (1 - p) * 0.95);
    }
  }
  return clamp01(strength);
}
