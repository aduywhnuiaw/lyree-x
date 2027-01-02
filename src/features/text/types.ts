/**
 * Stage 6 — text renderer input & style types.
 *
 * The renderer consumes simple timing structures:
 *   { text, start, end, words?: { text, start, end }[] }
 * All times are absolute project seconds. Timeline text clips are adapted into
 * these lines by `adapter.ts`; Stage 5 lyric lines can be passed directly via
 * `lyricLinesFromCanonical()` / `setExternalLyricLines()`.
 */

export type TextAnimation =
  | "none"
  | "fade"
  | "slide"
  | "pop"
  | "typewriter"
  | "karaoke"
  | "bounce"
  | "glitch";

export type TextAlign = "left" | "center" | "right";
export type KaraokeMode = "wipe" | "fill";

export type TextGradient = {
  enabled: boolean;
  from: string;
  to: string;
  /** Degrees: 0 = left → right, 90 = top → bottom. */
  angle: number;
};

export type TextFill = {
  color: string;
  gradient: TextGradient;
};

export type TextStroke = {
  enabled: boolean;
  color: string;
  /** Visible outline width in 1080p design pixels. */
  width: number;
};

export type TextShadow = {
  enabled: boolean;
  color: string;
  blur: number;
  offsetX: number;
  offsetY: number;
  opacity: number;
};

export type TextGlow = {
  enabled: boolean;
  color: string;
  blur: number;
  strength: number;
};

/** Per-word style override, matched case-insensitively by word text. */
export type WordOverride = {
  word: string;
  color?: string;
  activeColor?: string;
  gradientFrom?: string;
  gradientTo?: string;
  /** Relative scale, 1 = normal. */
  scale?: number;
  weight?: number;
  /** Extra rotation in degrees. */
  rotation?: number;
};

export type TextStyle = {
  id: string;
  name: string;
  description: string;
  category: "reference" | "base" | "custom";

  /** CSS font family: built-in family name or custom `LXCustom_*` alias. */
  fontFamily: string;
  fontWeight: number;
  italic: boolean;
  /** Font size in 1080p design pixels (scaled with frame height). */
  fontSize: number;
  uppercase: boolean;
  /** Letter spacing in em. */
  letterSpacing: number;
  /** Line height multiplier. */
  lineHeight: number;

  fill: TextFill;
  /** Fill used for sung words in karaoke animations. */
  activeFill: TextFill;
  stroke: TextStroke;
  shadow: TextShadow;
  glow: TextGlow;

  alignment: TextAlign;
  /** Anchor X, 0–100 % of frame width. */
  positionX: number;
  /** Anchor Y, 0–100 % of frame height (block center). */
  positionY: number;
  /** Wrap width, % of frame width. */
  maxWidth: number;
  rotation: number;
  autoFit: boolean;
  lineWrap: boolean;

  animation: TextAnimation;
  /** Entrance duration in seconds (line-level, per word, or typing speed). */
  animationDuration: number;
  /** Entrance pre-roll before line.start, seconds. */
  leadIn: number;
  /** Exit fade after line.end, seconds. */
  leadOut: number;
  karaokeMode: KaraokeMode;
  /** Deterministic seed for glitch offsets. */
  glitchSeed: number;

  wordOverrides: WordOverride[];
};

/** A single word with absolute project timing, seconds. */
export type TextWordTiming = {
  text: string;
  start: number;
  end: number;
};

/** A lyric/display line with absolute project timing, seconds. */
export type TextLineTiming = {
  id: string;
  text: string;
  start: number;
  end: number;
  /** Optional word timings; aligned to words of `text` by the adapter. */
  words?: TextWordTiming[];
  /** Optional preset id for this line (falls back to the active style). */
  styleId?: string;
  /** Set when the line comes from a timeline text clip. */
  sourceClipId?: string;
};

export type TextResolution = { width: number; height: number };

export const TEXT_ANIMATIONS: { value: TextAnimation; label: string }[] = [
  { value: "none", label: "Без анимации" },
  { value: "fade", label: "Появление" },
  { value: "slide", label: "Выезд" },
  { value: "pop", label: "Скачок" },
  { value: "typewriter", label: "Печатная машинка" },
  { value: "karaoke", label: "Караоке" },
  { value: "bounce", label: "Отскок" },
  { value: "glitch", label: "Глитч" },
];

export const DEFAULT_RESOLUTION: TextResolution = { width: 1920, height: 1080 };

/** Extracts the plain word tokens of a text (newlines and spaces separate). */
export function wordTokens(text: string): string[] {
  const tokens = text.match(/\S+/gu);
  return tokens ? Array.from(tokens) : [];
}

export function normalizeWord(word: string): string {
  return word
    .toLocaleLowerCase("ru-RU")
    .replace(/[\p{P}\p{S}]+/gu, "")
    .trim();
}
