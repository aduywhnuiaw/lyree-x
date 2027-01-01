import {
  TEXT_ANIMATIONS,
  type KaraokeMode,
  type TextAlign,
  type TextAnimation,
  type TextFill,
  type TextGlow,
  type TextGradient,
  type TextShadow,
  type TextStroke,
  type TextStyle,
  type WordOverride,
} from "./types";

export const PRESET_FILE_KIND = "lyree-x.text-preset";
export const PRESET_FILE_VERSION = 1;

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const COLOR_FN = /^(?:rgb|rgba|hsl|hsla)\(\s*[^)]{1,64}\)$/i;

export function sanitizeColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }
  const trimmed = value.trim();
  if (HEX_COLOR.test(trimmed) || COLOR_FN.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

function validColor(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return HEX_COLOR.test(trimmed) || COLOR_FN.test(trimmed) ? trimmed : undefined;
}

function num(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function text(value: unknown, fallback: string, maxLength: number): string {
  if (typeof value !== "string") {
    return fallback;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return fallback;
  }
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickAnimation(value: unknown, fallback: TextAnimation): TextAnimation {
  return TEXT_ANIMATIONS.some((item) => item.value === value)
    ? (value as TextAnimation)
    : fallback;
}

function pickAlign(value: unknown, fallback: TextAlign): TextAlign {
  return value === "left" || value === "center" || value === "right" ? value : fallback;
}

function pickKaraoke(value: unknown, fallback: KaraokeMode): KaraokeMode {
  return value === "wipe" || value === "fill" ? value : fallback;
}

export function baseStyle(): TextStyle {
  return {
    id: "custom",
    name: "Свой стиль",
    description: "",
    category: "custom",

    fontFamily: "Unbounded",
    fontWeight: 800,
    italic: false,
    fontSize: 120,
    uppercase: true,
    letterSpacing: -0.02,
    lineHeight: 1.02,

    fill: {
      color: "#f4f4f6",
      gradient: { enabled: false, from: "#ffffff", to: "#c9b2ec", angle: 0 },
    },
    activeFill: {
      color: "#b79be0",
      gradient: { enabled: true, from: "#f3e8ff", to: "#8e74ae", angle: 0 },
    },
    stroke: { enabled: false, color: "#0b0c0e", width: 3 },
    shadow: {
      enabled: true,
      color: "#000000",
      blur: 22,
      offsetX: 0,
      offsetY: 10,
      opacity: 0.45,
    },
    glow: { enabled: false, color: "#8e74ae", blur: 26, strength: 0.55 },

    alignment: "center",
    positionX: 50,
    positionY: 50,
    maxWidth: 84,
    rotation: 0,
    autoFit: true,
    lineWrap: true,

    animation: "pop",
    animationDuration: 0.32,
    leadIn: 0.25,
    leadOut: 0.45,
    karaokeMode: "wipe",
    glitchSeed: 1,

    wordOverrides: [],
  };
}

function sanitizeFill(value: unknown, fallback: TextFill): TextFill {
  const record = isRecord(value) ? value : {};
  const gradient = isRecord(record.gradient) ? record.gradient : {};
  return {
    color: sanitizeColor(record.color, fallback.color),
    gradient: {
      enabled: bool(gradient.enabled, fallback.gradient.enabled),
      from: sanitizeColor(gradient.from, fallback.gradient.from),
      to: sanitizeColor(gradient.to, fallback.gradient.to),
      angle: num(gradient.angle, fallback.gradient.angle, -180, 360),
    },
  };
}

function sanitizeOverride(value: unknown): WordOverride | null {
  if (!isRecord(value)) {
    return null;
  }
  const word = text(value.word, "", 80);
  if (!word) {
    return null;
  }
  const override: WordOverride = { word };
  const color = validColor(value.color);
  if (color !== undefined) {
    override.color = color;
  }
  const activeColor = validColor(value.activeColor);
  if (activeColor !== undefined) {
    override.activeColor = activeColor;
  }
  const gradientFrom = validColor(value.gradientFrom);
  if (gradientFrom !== undefined) {
    override.gradientFrom = gradientFrom;
  }
  const gradientTo = validColor(value.gradientTo);
  if (gradientTo !== undefined) {
    override.gradientTo = gradientTo;
  }
  if (value.scale !== undefined) {
    override.scale = num(value.scale, 1, 0.3, 2.5);
  }
  if (value.weight !== undefined) {
    override.weight = Math.round(num(value.weight, 700, 100, 900));
  }
  if (value.rotation !== undefined) {
    override.rotation = num(value.rotation, 0, -45, 45);
  }
  return override;
}

/**
 * Coerces arbitrary JSON into a complete, valid TextStyle. Unknown fields are
 * dropped, numbers are clamped to the inspector ranges, colors must be hex or
 * CSS color functions, and malformed nested blocks fall back to defaults.
 */
export function sanitizeStyle(input: unknown): TextStyle {
  const base = baseStyle();
  if (!isRecord(input)) {
    return base;
  }

  const fill = sanitizeFill(input.fill, base.fill);
  const activeFill = sanitizeFill(input.activeFill, base.activeFill);
  const strokeRecord = isRecord(input.stroke) ? input.stroke : {};
  const shadowRecord = isRecord(input.shadow) ? input.shadow : {};
  const glowRecord = isRecord(input.glow) ? input.glow : {};

  const stroke: TextStroke = {
    enabled: bool(strokeRecord.enabled, base.stroke.enabled),
    color: sanitizeColor(strokeRecord.color, base.stroke.color),
    width: num(strokeRecord.width, base.stroke.width, 0.5, 16),
  };
  const shadow: TextShadow = {
    enabled: bool(shadowRecord.enabled, base.shadow.enabled),
    color: sanitizeColor(shadowRecord.color, base.shadow.color),
    blur: num(shadowRecord.blur, base.shadow.blur, 0, 80),
    offsetX: num(shadowRecord.offsetX, base.shadow.offsetX, -40, 40),
    offsetY: num(shadowRecord.offsetY, base.shadow.offsetY, -40, 40),
    opacity: num(shadowRecord.opacity, base.shadow.opacity, 0, 1),
  };
  const glow: TextGlow = {
    enabled: bool(glowRecord.enabled, base.glow.enabled),
    color: sanitizeColor(glowRecord.color, base.glow.color),
    blur: num(glowRecord.blur, base.glow.blur, 0, 100),
    strength: num(glowRecord.strength, base.glow.strength, 0, 1),
  };

  const overrides: WordOverride[] = [];
  if (Array.isArray(input.wordOverrides)) {
    for (const item of input.wordOverrides.slice(0, 64)) {
      const override = sanitizeOverride(item);
      if (override) {
        overrides.push(override);
      }
    }
  }

  const rawCategory = input.category;
  const category =
    rawCategory === "reference" || rawCategory === "base" || rawCategory === "custom"
      ? rawCategory
      : base.category;

  const id = text(input.id, base.id, 80);

  return {
    id,
    name: text(input.name, base.name, 60),
    description: typeof input.description === "string" ? input.description.slice(0, 200) : "",
    category,

    fontFamily: text(input.fontFamily, base.fontFamily, 120),
    fontWeight: Math.round(num(input.fontWeight, base.fontWeight, 100, 900)),
    italic: bool(input.italic, base.italic),
    fontSize: num(input.fontSize, base.fontSize, 16, 400),
    uppercase: bool(input.uppercase, base.uppercase),
    letterSpacing: num(input.letterSpacing, base.letterSpacing, -0.12, 0.6),
    lineHeight: num(input.lineHeight, base.lineHeight, 0.7, 2.4),

    fill,
    activeFill,
    stroke,
    shadow,
    glow,

    alignment: pickAlign(input.alignment, base.alignment),
    positionX: num(input.positionX, base.positionX, 0, 100),
    positionY: num(input.positionY, base.positionY, 0, 100),
    maxWidth: num(input.maxWidth, base.maxWidth, 20, 100),
    rotation: num(input.rotation, base.rotation, -45, 45),
    autoFit: bool(input.autoFit, base.autoFit),
    lineWrap: bool(input.lineWrap, base.lineWrap),

    animation: pickAnimation(input.animation, base.animation),
    animationDuration: num(input.animationDuration, base.animationDuration, 0.05, 3),
    leadIn: num(input.leadIn, base.leadIn, 0, 3),
    leadOut: num(input.leadOut, base.leadOut, 0, 3),
    karaokeMode: pickKaraoke(input.karaokeMode, base.karaokeMode),
    glitchSeed: Math.round(num(input.glitchSeed, base.glitchSeed, 0, 99999)),

    wordOverrides: overrides,
  };
}

export type FillPatch = Partial<Omit<TextFill, "gradient">> & {
  gradient?: Partial<TextGradient>;
};
export type StylePatch = Partial<
  Omit<TextStyle, "fill" | "activeFill" | "stroke" | "shadow" | "glow" | "wordOverrides">
> & {
  fill?: FillPatch;
  activeFill?: FillPatch;
  stroke?: Partial<TextStroke>;
  shadow?: Partial<TextShadow>;
  glow?: Partial<TextGlow>;
  wordOverrides?: WordOverride[];
};

function mergeFill(current: TextFill, patch: FillPatch | undefined): TextFill {
  if (!patch) {
    return current;
  }
  return {
    color: patch.color ?? current.color,
    gradient: { ...current.gradient, ...(patch.gradient ?? {}) },
  };
}

/** Immutably applies a (possibly nested) style patch. */
export function applyStylePatch(style: TextStyle, patch: StylePatch): TextStyle {
  return {
    ...style,
    ...patch,
    fill: mergeFill(style.fill, patch.fill),
    activeFill: mergeFill(style.activeFill, patch.activeFill),
    stroke: { ...style.stroke, ...(patch.stroke ?? {}) },
    shadow: { ...style.shadow, ...(patch.shadow ?? {}) },
    glow: { ...style.glow, ...(patch.glow ?? {}) },
    wordOverrides: patch.wordOverrides ? [...patch.wordOverrides] : style.wordOverrides,
  };
}

export function cloneStyle(style: TextStyle): TextStyle {
  return {
    ...style,
    fill: { ...style.fill, gradient: { ...style.fill.gradient } },
    activeFill: { ...style.activeFill, gradient: { ...style.activeFill.gradient } },
    stroke: { ...style.stroke },
    shadow: { ...style.shadow },
    glow: { ...style.glow },
    wordOverrides: style.wordOverrides.map((override) => ({ ...override })),
  };
}

function makePreset(
  id: string,
  name: string,
  description: string,
  category: "reference" | "base",
  patch: StylePatch,
): TextStyle {
  return { ...applyStylePatch(baseStyle(), patch), id, name, description, category };
}

export const BUILT_IN_PRESETS: TextStyle[] = [
  makePreset(
    "ref-kinetic",
    "Kinetic Stack",
    "Крупный гротеск, поп-анимация по словам и акцентный фиолетовый на ключевом слове.",
    "reference",
    {
      fontFamily: "Unbounded",
      fontWeight: 800,
      fontSize: 150,
      uppercase: true,
      letterSpacing: -0.03,
      lineHeight: 0.98,
      fill: { color: "#f4f4f6" },
      shadow: { enabled: true, blur: 26, offsetY: 12, opacity: 0.5 },
      glow: { enabled: false },
      stroke: { enabled: false },
      positionX: 50,
      positionY: 50,
      maxWidth: 88,
      animation: "pop",
      animationDuration: 0.34,
      leadIn: 0.25,
      leadOut: 0.45,
      wordOverrides: [{ word: "хочу", color: "#b79be0" }],
    },
  ),
  makePreset(
    "ref-neon",
    "Neon Karaoke",
    "Караоке-заливка по словам с мягким неоновым свечением и градиентом.",
    "reference",
    {
      fontFamily: "Unbounded",
      fontWeight: 700,
      fontSize: 124,
      uppercase: true,
      letterSpacing: -0.015,
      lineHeight: 1.02,
      fill: { color: "#8c84a0" },
      activeFill: {
        color: "#c2a6ec",
        gradient: { enabled: true, from: "#fdf5ff", to: "#a98be0", angle: 0 },
      },
      shadow: { enabled: true, blur: 18, offsetY: 8, opacity: 0.45 },
      glow: { enabled: true, color: "#8e74ae", blur: 30, strength: 0.6 },
      positionX: 50,
      positionY: 52,
      maxWidth: 86,
      animation: "karaoke",
      karaokeMode: "wipe",
      animationDuration: 0.25,
      leadIn: 0.35,
      leadOut: 0.5,
    },
  ),
  makePreset(
    "ref-editorial",
    "Editorial Serif",
    "Playfair Display, мягкий вертикальный градиент и плавный выезд вверх.",
    "reference",
    {
      fontFamily: "Playfair Display",
      fontWeight: 800,
      fontSize: 128,
      uppercase: false,
      letterSpacing: -0.008,
      lineHeight: 1.08,
      fill: {
        color: "#f7f3fc",
        gradient: { enabled: true, from: "#ffffff", to: "#d6c4ee", angle: 90 },
      },
      activeFill: { color: "#c9b2ec", gradient: { enabled: false } },
      shadow: { enabled: true, blur: 28, offsetY: 12, opacity: 0.5 },
      glow: { enabled: false },
      positionX: 50,
      positionY: 52,
      maxWidth: 76,
      animation: "slide",
      animationDuration: 0.5,
      leadIn: 0.25,
      leadOut: 0.55,
    },
  ),
  makePreset(
    "ref-broadcast",
    "Broadcast Glitch",
    "Плотный Oswald с глитчем на входе и короткими всплесками на каждом слове.",
    "reference",
    {
      fontFamily: "Oswald",
      fontWeight: 700,
      fontSize: 142,
      uppercase: true,
      letterSpacing: 0.015,
      lineHeight: 1.0,
      fill: { color: "#f5f5f5" },
      activeFill: { color: "#b7cb80", gradient: { enabled: false } },
      stroke: { enabled: true, color: "#0b0c0e", width: 3 },
      shadow: { enabled: true, blur: 12, offsetY: 5, opacity: 0.35 },
      positionX: 50,
      positionY: 50,
      maxWidth: 88,
      animation: "glitch",
      animationDuration: 0.55,
      leadIn: 0.12,
      leadOut: 0.35,
      glitchSeed: 7,
    },
  ),
  makePreset(
    "karaoke",
    "Karaoke",
    "Классическая караоке-строка внизу кадра: светлая база и заливка по словам.",
    "base",
    {
      fontFamily: "IBM Plex Sans",
      fontWeight: 700,
      fontSize: 98,
      uppercase: false,
      letterSpacing: 0,
      lineHeight: 1.15,
      fill: { color: "#a5a1b4" },
      activeFill: {
        color: "#c9b2ec",
        gradient: { enabled: true, from: "#fbf4ff", to: "#b79be0", angle: 0 },
      },
      stroke: { enabled: true, color: "#0b0c0e", width: 3 },
      shadow: { enabled: true, blur: 14, offsetY: 5, opacity: 0.55 },
      glow: { enabled: false },
      positionX: 50,
      positionY: 80,
      maxWidth: 84,
      animation: "karaoke",
      karaokeMode: "wipe",
      animationDuration: 0.2,
      leadIn: 0.2,
      leadOut: 0.4,
    },
  ),
  makePreset(
    "clean",
    "Clean Caption",
    "Сдержанные субтитры внизу кадра: IBM Plex Sans, мягкая тень и появление.",
    "base",
    {
      fontFamily: "IBM Plex Sans",
      fontWeight: 600,
      fontSize: 78,
      uppercase: false,
      letterSpacing: 0,
      lineHeight: 1.26,
      fill: { color: "#f3f4f6" },
      shadow: { enabled: true, blur: 14, offsetY: 4, opacity: 0.6 },
      glow: { enabled: false },
      stroke: { enabled: false },
      positionX: 50,
      positionY: 84,
      maxWidth: 76,
      animation: "fade",
      animationDuration: 0.32,
      leadIn: 0.2,
      leadOut: 0.35,
    },
  ),
  makePreset(
    "handwritten",
    "Handwritten",
    "Caveat: рукописная строка с лёгким наклоном и отскоком каждого слова.",
    "base",
    {
      fontFamily: "Caveat",
      fontWeight: 700,
      fontSize: 164,
      uppercase: false,
      letterSpacing: 0,
      lineHeight: 0.95,
      fill: { color: "#f7f1e6" },
      shadow: { enabled: true, blur: 20, offsetY: 7, opacity: 0.5 },
      glow: { enabled: true, color: "#8e74ae", blur: 18, strength: 0.3 },
      rotation: -2.5,
      positionX: 50,
      positionY: 53,
      maxWidth: 82,
      animation: "bounce",
      animationDuration: 0.55,
      leadIn: 0.2,
      leadOut: 0.45,
    },
  ),
  makePreset(
    "typewriter",
    "Mono Typewriter",
    "IBM Plex Mono: печать по словам в такт с курсором.",
    "base",
    {
      fontFamily: "IBM Plex Mono",
      fontWeight: 600,
      fontSize: 96,
      uppercase: true,
      letterSpacing: 0.04,
      lineHeight: 1.24,
      fill: { color: "#eef1f4" },
      shadow: { enabled: true, blur: 12, offsetY: 3, opacity: 0.4 },
      glow: { enabled: false },
      stroke: { enabled: false },
      positionX: 50,
      positionY: 50,
      maxWidth: 82,
      animation: "typewriter",
      animationDuration: 0.36,
      leadIn: 0.15,
      leadOut: 0.3,
    },
  ),
];

export function getBuiltInPreset(id: string): TextStyle | undefined {
  const preset = BUILT_IN_PRESETS.find((item) => item.id === id);
  return preset ? cloneStyle(preset) : undefined;
}

export function slugifyPresetName(name: string): string {
  const slug = name
    .toLocaleLowerCase("ru-RU")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "preset";
}

export function uniquePresetId(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) {
    return base;
  }
  let index = 2;
  while (used.has(`${base}-${index}`)) {
    index += 1;
  }
  return `${base}-${index}`;
}

/**
 * Serializes a preset to the `.lyree-text.json` exchange format:
 * `{ kind, version, exportedAt, preset }`.
 */
export function serializePresetFile(style: TextStyle): string {
  return JSON.stringify(
    {
      kind: PRESET_FILE_KIND,
      version: PRESET_FILE_VERSION,
      exportedAt: new Date().toISOString(),
      preset: cloneStyle(style),
    },
    null,
    2,
  );
}

/**
 * Parses a preset file (or a bare style object) and returns a sanitized custom
 * preset. Throws an Error with a Russian message when the input is unusable.
 */
export function parsePresetFile(input: string | unknown): TextStyle {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch {
      throw new Error("Файл пресета не является корректным JSON");
    }
  }
  if (!isRecord(raw)) {
    throw new Error("Файл пресета пуст или повреждён");
  }

  let payload: unknown = raw;
  if (raw.kind !== undefined) {
    if (raw.kind !== PRESET_FILE_KIND) {
      throw new Error("Это не файл пресета Lyree X");
    }
    const version = typeof raw.version === "number" ? raw.version : 1;
    if (version > PRESET_FILE_VERSION || version < 1) {
      throw new Error(`Версия пресета ${version} не поддерживается`);
    }
    payload = raw.preset;
  }
  if (!isRecord(payload)) {
    throw new Error("В файле нет описания пресета");
  }
  // A bare preset must at least look like a style (font + animation fields).
  if (
    raw.kind === undefined &&
    payload.fontFamily === undefined &&
    payload.animation === undefined &&
    payload.fill === undefined
  ) {
    throw new Error("Файл не содержит настроек текста");
  }

  const sanitized = sanitizeStyle(payload);
  sanitized.category = "custom";
  if (!sanitized.id.startsWith("custom-")) {
    sanitized.id = `custom-${slugifyPresetName(sanitized.name)}`;
  }
  if (sanitized.id === "custom-") {
    sanitized.id = "custom-preset";
  }
  return sanitized;
}
