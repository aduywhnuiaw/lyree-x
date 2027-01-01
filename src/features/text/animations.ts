import {
  clamp01,
  easeOutBack,
  easeOutBounce,
  easeOutCubic,
  glitchStrength,
  typewriterReveal,
  type TextEnvelope,
} from "./timing";
import type { TextAnimation } from "./types";

export type LineAnimState = {
  alpha: number;
  /** Offset in em of the final font size. */
  offsetX: number;
  offsetY: number;
  scale: number;
  /** 0..1 RGB-split / slice glitch intensity. */
  glitch: number;
};

export function isWordLevelAnimation(animation: TextAnimation): boolean {
  return animation === "pop" || animation === "bounce";
}

/**
 * Line-level entrance/exit math. Word-level animations (pop/bounce/typewriter)
 * return alpha = exit only; their words animate individually. `time` is real
 * project time while `envelope.animTime` includes the lead-in pre-roll.
 */
export function computeLineAnimState(
  animation: TextAnimation,
  envelope: TextEnvelope,
  lineStart: number,
  animationDuration: number,
  time: number,
  wordStarts: number[],
  reducedMotion: boolean,
): LineAnimState {
  const exit = envelope.exit;
  if (reducedMotion) {
    return { alpha: exit, offsetX: 0, offsetY: 0, scale: 1, glitch: 0 };
  }
  const entrance = envelope.entrance;
  const ease = easeOutCubic(entrance);

  switch (animation) {
    case "fade":
      return { alpha: ease * exit, offsetX: 0, offsetY: 0, scale: 1, glitch: 0 };
    case "slide":
      return {
        alpha: clamp01(ease * 1.35) * exit,
        offsetX: 0,
        offsetY: (1 - ease) * 0.55,
        scale: 1,
        glitch: 0,
      };
    case "karaoke":
      return {
        alpha: clamp01(ease * 1.15) * exit,
        offsetX: 0,
        offsetY: 0,
        scale: 1,
        glitch: 0,
      };
    case "glitch": {
      const strength = glitchStrength(time, envelope.animTime, lineStart, animationDuration, wordStarts);
      return {
        alpha: clamp01(0.25 + 0.75 * ease) * exit,
        offsetX: 0,
        offsetY: 0,
        scale: 1,
        glitch: strength,
      };
    }
    case "none":
      return { alpha: exit, offsetX: 0, offsetY: 0, scale: 1, glitch: 0 };
    default:
      // pop, bounce, typewriter — words animate individually.
      return { alpha: exit, offsetX: 0, offsetY: 0, scale: 1, glitch: 0 };
  }
}

export type WordAnimState = {
  visible: boolean;
  alpha: number;
  /** Scale around the word center. */
  scale: number;
  /** Offset in em of the current font size. */
  offsetX: number;
  offsetY: number;
  /** Extra rotation in degrees. */
  rotation: number;
  /** Typewriter: characters to reveal; null means the whole word. */
  revealChars: number | null;
};

export type WordStateArgs = {
  animation: TextAnimation;
  wordText: string;
  wordStart: number;
  wordEnd: number;
  time: number;
  /** time + leadIn. */
  animTime: number;
  animationDuration: number;
  reducedMotion: boolean;
};

export function computeWordAnimState(args: WordStateArgs): WordAnimState {
  const {
    animation,
    wordText,
    wordStart,
    wordEnd,
    time,
    animTime,
    animationDuration,
    reducedMotion,
  } = args;
  const base: WordAnimState = {
    visible: true,
    alpha: 1,
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    rotation: 0,
    revealChars: null,
  };

  if (reducedMotion) {
    return base;
  }

  if (animation === "pop") {
    const duration = Math.max(0.08, animationDuration);
    if (animTime < wordStart) {
      return { ...base, visible: false, alpha: 0 };
    }
    const p = clamp01((animTime - wordStart) / duration);
    return {
      ...base,
      alpha: easeOutCubic(p),
      scale: 0.5 + 0.5 * easeOutBack(p),
    };
  }

  if (animation === "bounce") {
    const duration = Math.max(0.15, animationDuration);
    if (animTime < wordStart) {
      return { ...base, visible: false, alpha: 0 };
    }
    const p = clamp01((animTime - wordStart) / duration);
    return {
      ...base,
      alpha: clamp01(p * 10),
      offsetY: -(1 - easeOutBounce(p)) * 0.9,
    };
  }

  if (animation === "typewriter") {
    const revealed = typewriterReveal(wordText, wordStart, wordEnd, time, animationDuration);
    return {
      ...base,
      visible: revealed > 0,
      revealChars: revealed,
    };
  }

  return base;
}
