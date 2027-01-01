import { alignWordTimings } from "./adapter";
import { computeLineAnimState, computeWordAnimState, type WordAnimState } from "./animations";
import { canvasFont, ensureFontLoaded, getFontEpoch } from "./fonts";
import { buildTextLayout, type LayoutToken, type TextLayout } from "./layout";
import {
  clamp,
  clamp01,
  hash01,
  karaokeActivePulse,
  karaokeFraction,
  lineEnvelope,
  type TextEnvelope,
} from "./timing";
import {
  normalizeWord,
  wordTokens,
  type TextFill,
  type TextLineTiming,
  type TextStyle,
  type TextWordTiming,
  type WordOverride,
} from "./types";

type LetterSpacingContext = CanvasRenderingContext2D & { letterSpacing?: string };
type Bounds = { x: number; y: number; width: number; height: number };
type FillStyle = string | CanvasGradient;

// ---------------------------------------------------------------------------
// Measurement & layout cache (offscreen measurement, memoized)

let measureCtx: CanvasRenderingContext2D | null = null;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") {
    return null;
  }
  if (!measureCtx) {
    const canvas = document.createElement("canvas");
    canvas.width = 8;
    canvas.height = 8;
    measureCtx = canvas.getContext("2d");
  }
  return measureCtx;
}

function applyFont(
  ctx: CanvasRenderingContext2D,
  family: string,
  weight: number,
  italic: boolean,
  sizePx: number,
  letterSpacingEm: number,
): void {
  ctx.font = canvasFont(family, weight, italic, sizePx);
  const target = ctx as LetterSpacingContext;
  if ("letterSpacing" in target) {
    target.letterSpacing = `${letterSpacingEm * sizePx}px`;
  }
}

function measureTextWidth(
  text: string,
  family: string,
  weight: number,
  italic: boolean,
  sizePx: number,
  letterSpacingEm: number,
): number {
  const ctx = getMeasureContext();
  const chars = Array.from(text).length;
  if (!ctx) {
    return chars * sizePx * 0.56 + chars * letterSpacingEm * sizePx;
  }
  applyFont(ctx, family, weight, italic, sizePx, letterSpacingEm);
  return ctx.measureText(text).width;
}

const layoutCache = new Map<string, TextLayout>();

export function clearTextLayoutCache(): void {
  layoutCache.clear();
}

function resolveLayout(
  text: string,
  style: TextStyle,
  fontSizePx: number,
  maxWidthPx: number,
  maxHeightPx: number,
): TextLayout {
  const key = [
    text,
    style.fontFamily,
    style.fontWeight,
    style.italic ? 1 : 0,
    fontSizePx.toFixed(2),
    style.letterSpacing,
    style.lineHeight,
    maxWidthPx.toFixed(1),
    maxHeightPx.toFixed(1),
    style.lineWrap ? 1 : 0,
    style.autoFit ? 1 : 0,
    // Font loading changes glyph metrics: never reuse a layout measured with
    // the fallback face.
    getFontEpoch(),
  ].join("\u0001");
  const cached = layoutCache.get(key);
  if (cached) {
    // Refresh LRU position.
    layoutCache.delete(key);
    layoutCache.set(key, cached);
    return cached;
  }
  const layout = buildTextLayout(
    text,
    {
      fontSize: fontSizePx,
      maxWidth: maxWidthPx,
      maxHeight: maxHeightPx,
      lineWrap: style.lineWrap,
      autoFit: style.autoFit,
      lineHeight: style.lineHeight,
    },
    (sample, fontSize) =>
      measureTextWidth(
        sample,
        style.fontFamily,
        style.fontWeight,
        style.italic,
        fontSize,
        style.letterSpacing,
      ),
  );
  layoutCache.set(key, layout);
  if (layoutCache.size > 160) {
    const oldest = layoutCache.keys().next().value;
    if (oldest !== undefined) {
      layoutCache.delete(oldest);
    }
  }
  return layout;
}

// ---------------------------------------------------------------------------
// Color helpers

function parseHexColor(value: string): [number, number, number, number] | null {
  const hex = value.trim().replace(/^#/, "");
  if (!/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const expand = (part: string) => parseInt(part.length === 1 ? part + part : part, 16);
  if (hex.length === 3 || hex.length === 4) {
    return [
      expand(hex[0]),
      expand(hex[1]),
      expand(hex[2]),
      hex.length === 4 ? expand(hex[3]) / 255 : 1,
    ];
  }
  if (hex.length === 6 || hex.length === 8) {
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
      hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
    ];
  }
  return null;
}

export function colorWithAlpha(color: string, alpha: number): string {
  const a = clamp01(alpha);
  const parsed = parseHexColor(color);
  if (parsed) {
    return `rgba(${parsed[0]}, ${parsed[1]}, ${parsed[2]}, ${(parsed[3] * a).toFixed(3)})`;
  }
  const match = color.match(/^rgba?\(([^)]+)\)$/i);
  if (match) {
    const parts = match[1].split(",").map((part) => Number(part.trim()));
    if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
      const baseAlpha = parts.length >= 4 && Number.isFinite(parts[3]) ? parts[3] : 1;
      return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${(baseAlpha * a).toFixed(3)})`;
    }
  }
  return color;
}

function makeGradient(
  ctx: CanvasRenderingContext2D,
  from: string,
  to: string,
  angleDeg: number,
  bounds: Bounds,
): CanvasGradient {
  const angle = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const width = Math.max(1, bounds.width);
  const height = Math.max(1, bounds.height);
  const cx = bounds.x + width / 2;
  const cy = bounds.y + height / 2;
  const half = (Math.abs(dx) * width + Math.abs(dy) * height) / 2;
  const gradient = ctx.createLinearGradient(
    cx - dx * half,
    cy - dy * half,
    cx + dx * half,
    cy + dy * half,
  );
  gradient.addColorStop(0, from);
  gradient.addColorStop(1, to);
  return gradient;
}

function makeFillStyle(ctx: CanvasRenderingContext2D, fill: TextFill, bounds: Bounds): FillStyle {
  if (fill.gradient.enabled) {
    return makeGradient(ctx, fill.gradient.from, fill.gradient.to, fill.gradient.angle, bounds);
  }
  return fill.color;
}

// ---------------------------------------------------------------------------
// Line preparation

type PreparedLine = {
  line: TextLineTiming;
  style: TextStyle;
  text: string;
  aligned: TextWordTiming[];
  layout: TextLayout;
  envelope: TextEnvelope;
  anchorX: number;
  anchorY: number;
  /** Anchor-relative bounds of the whole text block (for gradients). */
  blockBounds: Bounds;
  overrides: (WordOverride | undefined)[];
};

function finite(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function rowOffset(rowWidth: number, alignment: TextStyle["alignment"]): number {
  if (alignment === "left") {
    return 0;
  }
  if (alignment === "right") {
    return -rowWidth;
  }
  return -rowWidth / 2;
}

function prepareLine(
  line: TextLineTiming,
  style: TextStyle,
  width: number,
  height: number,
  time: number,
): PreparedLine | null {
  const start = finite(line.start, 0);
  const end = Math.max(start + 0.01, finite(line.end, start + 1));
  const scale = height / 1080;
  const text = style.uppercase ? line.text.toUpperCase() : line.text;
  if (!text.trim()) {
    return null;
  }

  const fontPx = style.fontSize * scale;
  const maxWidthPx = (style.maxWidth / 100) * width;
  const anchorXValue = (style.positionX / 100) * width;
  const anchorYValue = (style.positionY / 100) * height;
  // Vertical budget: the text block is centered on the anchor, so auto-fit
  // must keep it inside a 5 % frame margin on both sides of that anchor.
  const marginY = height * 0.05;
  const verticalBudget = Math.max(
    height * 0.1,
    2 * Math.min(anchorYValue - marginY, height - marginY - anchorYValue),
  );
  const layout = resolveLayout(text, style, fontPx, maxWidthPx, verticalBudget);
  if (layout.wordCount === 0) {
    return null;
  }

  const aligned = alignWordTimings(text, line.words, start, end);
  const tokens = wordTokens(text);
  if (aligned.length !== tokens.length) {
    return null;
  }

  const overrideMap = new Map<string, WordOverride>();
  for (const override of style.wordOverrides) {
    const key = normalizeWord(override.word);
    if (key && !overrideMap.has(key)) {
      overrideMap.set(key, override);
    }
  }
  const overrides = tokens.map((token) => overrideMap.get(normalizeWord(token)));

  const envelope = lineEnvelope(
    start,
    end,
    time,
    style.leadIn,
    style.leadOut,
    style.animationDuration,
  );

  let minLeft = 0;
  let maxRight = 0;
  let first = true;
  for (const row of layout.rows) {
    const left = rowOffset(row.width, style.alignment);
    if (first) {
      minLeft = left;
      maxRight = left + row.width;
      first = false;
    } else {
      minLeft = Math.min(minLeft, left);
      maxRight = Math.max(maxRight, left + row.width);
    }
  }

  void ensureFontLoaded(style.fontFamily, style.fontWeight, style.italic);

  return {
    line: { ...line, start, end },
    style,
    text,
    aligned,
    layout,
    envelope,
    anchorX: anchorXValue,
    anchorY: anchorYValue,
    blockBounds: {
      x: minLeft,
      y: -layout.blockHeight / 2,
      width: Math.max(1, maxRight - minLeft),
      height: Math.max(1, layout.blockHeight),
    },
    overrides,
  };
}

// ---------------------------------------------------------------------------
// Placements & painting

type WordPlacement = {
  token: LayoutToken;
  text: string;
  x: number;
  y: number;
  width: number;
  wordStart: number;
  wordEnd: number;
  state: WordAnimState;
  override?: WordOverride;
  karaokeFill: number;
  caretX: number | null;
};

function computePlacements(
  prepared: PreparedLine,
  time: number,
  reducedMotion: boolean,
): WordPlacement[] {
  const { style, layout, aligned, envelope, overrides } = prepared;
  const placements: WordPlacement[] = [];
  const fontSize = layout.fontSize;
  const halfBlock = layout.blockHeight / 2;

  for (let rowIndex = 0; rowIndex < layout.rows.length; rowIndex += 1) {
    const row = layout.rows[rowIndex];
    const rowCenterY = -halfBlock + rowIndex * layout.lineHeightPx + layout.lineHeightPx / 2;
    let cursorX = rowOffset(row.width, style.alignment);
    for (const token of row.tokens) {
      if (token.wordIndex === null) {
        cursorX += token.width;
        continue;
      }
      const wordIndex = token.wordIndex;
      const timing = aligned[wordIndex];
      if (!timing) {
        cursorX += token.width;
        continue;
      }
      const override = overrides[wordIndex];
      const state = computeWordAnimState({
        animation: style.animation,
        wordText: token.text,
        wordStart: timing.start,
        wordEnd: timing.end,
        time,
        animTime: envelope.animTime,
        animationDuration: style.animationDuration,
        reducedMotion,
      });

      let drawText = token.text;
      let caretX: number | null = null;
      if (state.revealChars !== null) {
        const chars = Array.from(token.text);
        const count = Math.min(chars.length, Math.max(0, state.revealChars));
        if (count <= 0) {
          cursorX += token.width;
          continue;
        }
        if (count < chars.length) {
          drawText = chars.slice(0, count).join("");
          const prefixWidth = measureTextWidth(
            drawText,
            style.fontFamily,
            override?.weight ?? style.fontWeight,
            style.italic,
            fontSize,
            style.letterSpacing,
          );
          caretX = cursorX + prefixWidth;
        }
      }

      if (state.visible && state.alpha > 0.001) {
        placements.push({
          token,
          text: drawText,
          x: cursorX,
          y: rowCenterY,
          width: token.width,
          wordStart: timing.start,
          wordEnd: timing.end,
          state,
          override,
          karaokeFill:
            style.animation === "karaoke"
              ? karaokeFraction(timing.start, timing.end, time, style.karaokeMode)
              : 0,
          caretX,
        });
      }
      cursorX += token.width;
    }
  }
  return placements;
}

type PaintOptions = {
  fill: FillStyle;
  style: TextStyle;
  scale: number;
  stroke: boolean;
  shadow: boolean;
  glow: boolean;
};

function paintText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  options: PaintOptions,
): void {
  const { style, scale } = options;
  if (options.stroke && style.stroke.enabled) {
    ctx.lineWidth = Math.max(1, style.stroke.width * scale * 2);
    ctx.strokeStyle = style.stroke.color;
    ctx.strokeText(text, x, y);
  }

  let painted = false;
  if (options.shadow && style.shadow.enabled) {
    ctx.save();
    ctx.shadowColor = colorWithAlpha(style.shadow.color, style.shadow.opacity);
    ctx.shadowBlur = style.shadow.blur * scale;
    ctx.shadowOffsetX = style.shadow.offsetX * scale;
    ctx.shadowOffsetY = style.shadow.offsetY * scale;
    ctx.fillStyle = options.fill;
    ctx.fillText(text, x, y);
    ctx.restore();
    painted = true;
  }

  let glowPainted = false;
  if (options.glow && style.glow.enabled) {
    ctx.save();
    ctx.shadowColor = colorWithAlpha(style.glow.color, clamp(style.glow.strength, 0, 1));
    ctx.shadowBlur = style.glow.blur * scale;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = options.fill;
    ctx.fillText(text, x, y);
    ctx.restore();
    painted = true;
    glowPainted = true;
  }

  if (!painted || glowPainted) {
    // Final crisp fill without halo so text stays sharp at 1080p.
    ctx.fillStyle = options.fill;
    ctx.fillText(text, x, y);
  }
}

type DrawLineOptions = {
  time: number;
  scale: number;
  reducedMotion: boolean;
  stackOffsetY: number;
};

function drawGlitchPass(
  ctx: CanvasRenderingContext2D,
  prepared: PreparedLine,
  placements: WordPlacement[],
  params: {
    time: number;
    scale: number;
    fontSize: number;
    lineAlpha: number;
    glitch: number;
    baseFill: FillStyle;
  },
): void {
  const { style, layout } = prepared;
  const { glitch, fontSize, scale, time } = params;
  const frame = Math.floor(time * 24);
  const seed = style.glitchSeed * 7919 + frame * 97;
  const rand = (index: number) => hash01(seed, index);
  const spread = (2 + 9 * glitch) * scale;
  const dx1 = spread * (0.35 + rand(1) * 0.9);
  const dx2 = spread * (0.35 + rand(2) * 0.9);

  ctx.save();
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  applyFont(ctx, style.fontFamily, style.fontWeight, style.italic, fontSize, style.letterSpacing);

  // RGB split ghosts (violet / cyan) drawn additively.
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = clamp01(params.lineAlpha * (0.25 + 0.5 * glitch));
  ctx.fillStyle = "#8f6bff";
  for (const placement of placements) {
    const ox = placement.x + placement.state.offsetX * fontSize + dx1;
    const oy = placement.y + placement.state.offsetY * fontSize;
    ctx.fillText(placement.token.text, ox, oy);
  }
  ctx.fillStyle = "#63d8ff";
  for (const placement of placements) {
    const ox = placement.x + placement.state.offsetX * fontSize - dx2;
    const oy = placement.y + placement.state.offsetY * fontSize;
    ctx.fillText(placement.token.text, ox, oy);
  }
  ctx.globalCompositeOperation = "source-over";

  // Horizontal slice shifts.
  const bands = 2;
  for (let band = 0; band < bands; band += 1) {
    const bandSeed = seed + 31 * (band + 1);
    const r1 = hash01(bandSeed, 1);
    const r2 = hash01(bandSeed, 2);
    const r3 = hash01(bandSeed, 3);
    const top = -fontSize * 0.55 + (r1 - 0.5) * fontSize * 2.6;
    const height = Math.max(2, fontSize * (0.05 + r2 * 0.12));
    const shift = (r3 * 2 - 1) * (8 + 26 * glitch) * scale;
    if (Math.abs(shift) < 0.4) {
      continue;
    }
    const halfWidth = layout.maxRowWidth / 2 + Math.abs(shift) + fontSize;
    ctx.save();
    ctx.beginPath();
    ctx.rect(-halfWidth, top, halfWidth * 2, height);
    ctx.clip();
    ctx.translate(shift, 0);
    ctx.globalAlpha = clamp01(params.lineAlpha * 0.9);
    ctx.fillStyle = params.baseFill;
    for (const placement of placements) {
      ctx.fillText(
        placement.token.text,
        placement.x + placement.state.offsetX * fontSize,
        placement.y + placement.state.offsetY * fontSize,
      );
    }
    ctx.restore();
  }
  ctx.restore();
}

function drawPreparedLine(
  ctx: CanvasRenderingContext2D,
  prepared: PreparedLine,
  options: DrawLineOptions,
): void {
  const { style, layout, envelope, line, aligned } = prepared;
  if (!envelope.visible) {
    return;
  }
  const wordStarts = aligned.map((word) => word.start);
  const lineState = computeLineAnimState(
    style.animation,
    envelope,
    line.start,
    style.animationDuration,
    options.time,
    wordStarts,
    options.reducedMotion,
  );
  if (lineState.alpha <= 0.001) {
    return;
  }

  const placements = computePlacements(prepared, options.time, options.reducedMotion);
  if (placements.length === 0) {
    return;
  }

  const fontSize = layout.fontSize;
  const scale = options.scale;
  const anchorX = prepared.anchorX;
  const anchorY = prepared.anchorY + options.stackOffsetY + lineState.offsetY * fontSize;
  const bounds = prepared.blockBounds;
  const lineAlpha = clamp01(lineState.alpha);

  ctx.save();
  ctx.translate(anchorX, anchorY);
  if (style.rotation) {
    ctx.rotate((style.rotation * Math.PI) / 180);
  }
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  const baseFill = makeFillStyle(ctx, style.fill, bounds);
  const activeFill = makeFillStyle(ctx, style.activeFill, bounds);

  for (const placement of placements) {
    const override = placement.override;
    const weight = override?.weight ?? style.fontWeight;
    applyFont(ctx, style.fontFamily, weight, style.italic, fontSize, style.letterSpacing);

    const wordFill: FillStyle =
      override?.gradientFrom && override?.gradientTo
        ? makeGradient(
            ctx,
            override.gradientFrom,
            override.gradientTo,
            style.fill.gradient.angle,
            bounds,
          )
        : override?.color ?? baseFill;
    const wordActiveFill: FillStyle =
      override?.activeColor ??
      (override?.gradientFrom && override?.gradientTo
        ? makeGradient(
            ctx,
            override.gradientFrom,
            override.gradientTo,
            style.activeFill.gradient.angle,
            bounds,
          )
        : activeFill);

    const karaokePulse =
      style.animation === "karaoke"
        ? karaokeActivePulse(placement.wordStart, placement.wordEnd, options.time)
        : 0;
    const wordScale =
      (override?.scale ?? 1) * placement.state.scale * (1 + 0.04 * karaokePulse);
    const rotation =
      (((override?.rotation ?? 0) + placement.state.rotation) * Math.PI) / 180;
    const centerX = placement.x + placement.width / 2 + placement.state.offsetX * fontSize;
    const centerY = placement.y + placement.state.offsetY * fontSize;

    ctx.save();
    ctx.globalAlpha = clamp01(lineAlpha * placement.state.alpha);
    ctx.translate(centerX, centerY);
    if (rotation) {
      ctx.rotate(rotation);
    }
    if (wordScale !== 1) {
      ctx.scale(wordScale, wordScale);
    }

    const drawX = -placement.width / 2;
    paintText(ctx, placement.text, drawX, 0, {
      fill: wordFill,
      style,
      scale,
      stroke: true,
      shadow: true,
      glow: true,
    });

    if (style.animation === "karaoke" && placement.karaokeFill > 0) {
      ctx.save();
      ctx.beginPath();
      const pad = fontSize * 0.08;
      ctx.rect(
        drawX - pad,
        -fontSize,
        (placement.width + pad * 2) * placement.karaokeFill,
        fontSize * 2,
      );
      ctx.clip();
      ctx.globalAlpha = clamp01(lineAlpha * placement.state.alpha);
      paintText(ctx, placement.text, drawX, 0, {
        fill: wordActiveFill,
        style,
        scale,
        stroke: false,
        shadow: false,
        glow: style.glow.enabled,
      });
      ctx.restore();
    }
    ctx.restore();

    if (placement.caretX !== null) {
      ctx.save();
      ctx.globalAlpha = clamp01(lineAlpha * 0.92);
      const caretWidth = Math.max(2, fontSize * 0.06);
      const caretHeight = fontSize * 0.86;
      ctx.fillStyle = style.activeFill.gradient.enabled
        ? style.activeFill.gradient.from
        : style.activeFill.color;
      ctx.fillRect(
        placement.caretX + fontSize * 0.04,
        placement.y - caretHeight / 2,
        caretWidth,
        caretHeight,
      );
      ctx.restore();
    }
  }

  if (lineState.glitch > 0.01 && !options.reducedMotion) {
    drawGlitchPass(ctx, prepared, placements, {
      time: options.time,
      scale,
      fontSize,
      lineAlpha,
      glitch: lineState.glitch,
      baseFill,
    });
  }

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Public scene API

export type RenderSceneOptions = {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  style: TextStyle;
  lines: TextLineTiming[];
  time: number;
  resolveStyle?: (styleId: string) => TextStyle | undefined;
  reducedMotion?: boolean;
};

export function renderTextScene(options: RenderSceneOptions): { visibleLines: number } {
  const { ctx, width, height, style, lines, time } = options;
  const scale = height / 1080;
  const prepared: PreparedLine[] = [];

  for (const line of lines) {
    if (!line.text || !line.text.trim()) {
      continue;
    }
    const lineStyle = (line.styleId ? options.resolveStyle?.(line.styleId) : undefined) ?? style;
    const start = finite(line.start, 0);
    const end = Math.max(start + 0.01, finite(line.end, start + 1));
    // Cheap visibility pre-check before measurement/layout: large projects can
    // contain hundreds of text clips, only a few are on screen at once.
    if (time < start - lineStyle.leadIn || time >= end + lineStyle.leadOut) {
      continue;
    }
    const item = prepareLine(line, lineStyle, width, height, time);
    if (item && item.envelope.visible) {
      prepared.push(item);
    }
  }

  if (prepared.length === 0) {
    return { visibleLines: 0 };
  }

  let offsets: number[];
  const sameAnchor = prepared.every(
    (item) =>
      Math.abs(item.anchorX - prepared[0].anchorX) < 1 &&
      Math.abs(item.anchorY - prepared[0].anchorY) < 1,
  );
  if (prepared.length === 1 || !sameAnchor) {
    offsets = prepared.map(() => 0);
  } else {
    // Several lines visible at once: stack them around the shared anchor.
    const gap = prepared[0].layout.fontSize * 0.4;
    const total =
      prepared.reduce((sum, item) => sum + item.layout.blockHeight, 0) +
      gap * (prepared.length - 1);
    const margin = height * 0.05;
    const top = clamp(
      prepared[0].anchorY - total / 2,
      margin,
      Math.max(margin, height - margin - total),
    );
    let cursor = top;
    offsets = prepared.map((item) => {
      const center = cursor + item.layout.blockHeight / 2;
      cursor += item.layout.blockHeight + gap;
      return center - item.anchorY;
    });
  }

  prepared.forEach((item, index) => {
    drawPreparedLine(ctx, item, {
      time,
      scale,
      reducedMotion: Boolean(options.reducedMotion),
      stackOffsetY: offsets[index],
    });
  });
  return { visibleLines: prepared.length };
}

export function renderTextFrame(
  canvas: HTMLCanvasElement,
  options: Omit<RenderSceneOptions, "ctx">,
): { visibleLines: number } {
  const { width, height, ...rest } = options;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return { visibleLines: 0 };
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  return renderTextScene({ ctx, width, height, ...rest });
}
