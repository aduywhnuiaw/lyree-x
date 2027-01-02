import type { OverlayKind, TimelineDoc, TimelineEffect } from "../timeline/types";
import type { Ctx2D } from "./compositor";

export const OVERLAY_DEFAULT_INTENSITY = 0.5;
/** Short fade at FX block edges to avoid hard pops on/off. */
export const OVERLAY_EDGE_FADE_SECONDS = 0.12;

export type ResolvedOverlay = {
  id: string;
  kind: OverlayKind;
  start: number;
  duration: number;
  /** Clamped 0..1 intensity from the block. */
  intensity: number;
  /** Seconds since block start, clamped to block duration. */
  localTime: number;
  /** 0..1 progress through the block. */
  progress: number;
  /** Effective opacity: intensity × edge fade envelope (0..1). */
  alpha: number;
  /** Stable per-effect seed for deterministic procedural noise/slices. */
  seed: number;
};

const OVERLAY_KINDS: readonly OverlayKind[] = ["grain", "light-leak", "vhs", "glitch"];

export function clampOverlay01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

/** Stable FNV-1a 32-bit hash for effect ids. */
export function hashOverlayId(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Deterministic 32-bit PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function isOverlayKind(value: unknown): value is OverlayKind {
  return typeof value === "string" && (OVERLAY_KINDS as readonly string[]).includes(value);
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/**
 * Normalizes an FX-lane block for rendering. Returns `null` for invalid,
 * disabled or zero-length blocks. `enabled` is the FX-lane visibility control
 * (the Stage 9 FX lane has no separate Track object).
 */
export function normalizeOverlayEffect(effect: TimelineEffect): ResolvedOverlay | null {
  if (!effect || typeof effect !== "object" || effect.enabled === false) {
    return null;
  }
  if (!isOverlayKind(effect.kind)) {
    return null;
  }
  const start = Math.max(0, finiteOr(effect.start, 0));
  const duration = finiteOr(effect.duration, 0);
  if (duration <= 0) {
    return null;
  }
  const intensity = clampOverlay01(
    finiteOr(effect.intensity, OVERLAY_DEFAULT_INTENSITY),
  );
  if (intensity <= 0) {
    return null;
  }
  return {
    id: effect.id || `${effect.kind}-${start}`,
    kind: effect.kind,
    start,
    duration,
    intensity,
    localTime: 0,
    progress: 0,
    alpha: 0,
    seed: hashOverlayId(effect.id || effect.kind),
  };
}

/** Edge fade envelope 0..1 for a time inside the block (0 outside). */
export function overlayEnvelope(effect: TimelineEffect, time: number): number {
  if (!Number.isFinite(time)) {
    return 0;
  }
  const start = Math.max(0, finiteOr(effect.start, 0));
  const duration = finiteOr(effect.duration, 0);
  if (duration <= 0 || time < start - 1e-9 || time >= start + duration - 1e-9) {
    return 0;
  }
  const localTime = Math.max(0, Math.min(duration, time - start));
  const fade = Math.min(OVERLAY_EDGE_FADE_SECONDS, duration / 4);
  if (fade <= 0) {
    return 1;
  }
  const fadeIn = clampOverlay01(localTime / fade);
  const fadeOut = clampOverlay01((duration - localTime) / fade);
  return Math.min(fadeIn, fadeOut);
}

/**
 * Active, enabled FX-lane overlays at a timeline timestamp, with clamped
 * intensity and envelope. Blocks are half-open `[start, start + duration)`
 * like timeline clips, and preserve document order for deterministic stacking.
 */
export function resolveActiveOverlays(
  doc: TimelineDoc | null | undefined,
  time: number,
): ResolvedOverlay[] {
  if (!doc || !Number.isFinite(time)) {
    return [];
  }
  const overlays: ResolvedOverlay[] = [];
  for (const effect of doc.effects ?? []) {
    const resolved = normalizeOverlayEffect(effect);
    if (!resolved) {
      continue;
    }
    if (
      time < resolved.start - 1e-9 ||
      time >= resolved.start + resolved.duration - 1e-9
    ) {
      continue;
    }
    const localTime = Math.max(0, Math.min(resolved.duration, time - resolved.start));
    const envelope = overlayEnvelope(effect, time);
    overlays.push({
      ...resolved,
      localTime,
      progress: resolved.duration > 0 ? clampOverlay01(localTime / resolved.duration) : 0,
      alpha: resolved.intensity * envelope,
    });
  }
  return overlays;
}

export type GlitchSlice = {
  /** Top edge as a fraction of frame height (0..1). */
  y: number;
  /** Slice height as a fraction of frame height (0..1). */
  height: number;
  /** Horizontal offset as a fraction of frame width (-1..1). */
  dx: number;
  /** Tint colour as `r,g,b`. */
  color: string;
  /** Opacity 0..1. */
  alpha: number;
};

const GLITCH_COLORS = ["255, 48, 88", "38, 224, 255", "176, 255, 120", "255, 255, 255"];

/** Deterministic RGB glitch slices for a seed (used by FX lane and transitions). */
export function glitchSlices(
  seed: number,
  intensity: number,
  count = 5,
): GlitchSlice[] {
  const rng = mulberry32(seed >>> 0);
  const strength = clampOverlay01(intensity);
  const total = Math.max(1, Math.min(16, Math.floor(count)));
  const slices: GlitchSlice[] = [];
  for (let index = 0; index < total; index += 1) {
    const y = rng();
    const height = 0.012 + rng() * 0.09;
    const dx = (rng() * 2 - 1) * (0.02 + 0.08 * strength);
    const color = GLITCH_COLORS[Math.floor(rng() * GLITCH_COLORS.length) % GLITCH_COLORS.length];
    const alpha = (0.12 + rng() * 0.35) * (0.35 + 0.65 * strength);
    slices.push({
      y,
      height: Math.min(height, 1 - y),
      dx,
      color,
      alpha: clampOverlay01(alpha),
    });
  }
  return slices;
}

function createOverlayCanvas(width: number, height: number): OffscreenCanvas | HTMLCanvasElement | null {
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(width, height);
  }
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  return null;
}

function drawGrain(
  ctx: Ctx2D,
  overlay: ResolvedOverlay,
  time: number,
  width: number,
  height: number,
): void {
  const frameSeed =
    (overlay.seed ^
      Math.imul(Math.floor(Math.max(0, time) * 1000) + 1, 0x9e3779b1)) >>>
    0;
  const rng = mulberry32(frameSeed);
  const tileWidth = 192;
  const tileHeight = Math.max(1, Math.min(192, Math.round((tileWidth * height) / Math.max(1, width))));
  const tile = createOverlayCanvas(tileWidth, tileHeight);
  ctx.save();
  ctx.globalCompositeOperation = "overlay";
  ctx.globalAlpha = clampOverlay01(overlay.alpha * 0.75 + 0.05);
  if (tile) {
    const tileCtx = tile.getContext("2d") as Ctx2D | null;
    if (tileCtx) {
      const image = tileCtx.createImageData(tileWidth, tileHeight);
      const data = image.data;
      for (let index = 0; index < data.length; index += 4) {
        const value = Math.floor(64 + rng() * 128);
        data[index] = value;
        data[index + 1] = value;
        data[index + 2] = value;
        data[index + 3] = 255;
      }
      tileCtx.putImageData(image, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(tile as CanvasImageSource, 0, 0, width, height);
      ctx.restore();
      return;
    }
  }
  // Fallback when no offscreen canvas is available.
  const count = Math.round(80 + 220 * overlay.intensity);
  for (let index = 0; index < count; index += 1) {
    const x = rng() * width;
    const y = rng() * height;
    const size = 1 + Math.floor(rng() * 3);
    const shade = Math.floor(rng() * 255);
    ctx.fillStyle = `rgb(${shade}, ${shade}, ${shade})`;
    ctx.fillRect(x, y, size, size);
  }
  ctx.restore();
}

function drawLightLeak(
  ctx: Ctx2D,
  overlay: ResolvedOverlay,
  width: number,
  height: number,
): void {
  const t = overlay.localTime;
  const strength = overlay.alpha;
  const phase = (overlay.seed % 1000) / 1000;
  const x1 = width * (0.78 + 0.08 * Math.sin(t * 0.7 + phase * Math.PI * 2));
  const y1 = height * (0.16 + 0.05 * Math.cos(t * 0.5 + phase));
  const radius1 = Math.max(width, height) * (0.45 + 0.1 * Math.sin(t * 0.3));
  const x2 = width * (0.1 + 0.06 * Math.cos(t * 0.4 + phase));
  const y2 = height * (0.88 + 0.04 * Math.sin(t * 0.6));
  const radius2 = Math.max(width, height) * 0.42;

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  const warm = ctx.createRadialGradient(x1, y1, 0, x1, y1, radius1);
  warm.addColorStop(0, `rgba(255, 196, 120, ${clampOverlay01(strength * 0.75)})`);
  warm.addColorStop(0.45, `rgba(255, 112, 70, ${clampOverlay01(strength * 0.35)})`);
  warm.addColorStop(1, "rgba(255, 80, 50, 0)");
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, width, height);

  const rose = ctx.createRadialGradient(x2, y2, 0, x2, y2, radius2);
  rose.addColorStop(0, `rgba(255, 92, 150, ${clampOverlay01(strength * 0.45)})`);
  rose.addColorStop(0.5, `rgba(180, 84, 255, ${clampOverlay01(strength * 0.2)})`);
  rose.addColorStop(1, "rgba(120, 60, 255, 0)");
  ctx.fillStyle = rose;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

function drawVhs(
  ctx: Ctx2D,
  overlay: ResolvedOverlay,
  width: number,
  height: number,
): void {
  const strength = 0.35 + 0.65 * overlay.alpha;
  ctx.save();
  // Scanlines.
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = clampOverlay01(0.12 + 0.22 * overlay.alpha);
  ctx.fillStyle = "#05060a";
  const lineHeight = Math.max(1, Math.round(height / 360));
  const spacing = lineHeight * 3;
  for (let y = 0; y < height; y += spacing) {
    ctx.fillRect(0, y, width, lineHeight);
  }

  // Moving tracking band.
  ctx.globalAlpha = clampOverlay01(0.08 + 0.18 * overlay.alpha);
  const bandY = ((overlay.localTime * 0.32) % 1) * height;
  const bandHeight = Math.max(8, height * 0.035);
  const band = ctx.createLinearGradient(0, bandY - bandHeight, 0, bandY + bandHeight);
  band.addColorStop(0, "rgba(255, 255, 255, 0)");
  band.addColorStop(0.5, "rgba(255, 255, 255, 0.85)");
  band.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = band;
  ctx.fillRect(0, bandY - bandHeight, width, bandHeight * 2);

  // Chroma bleed at the left/right edges and a faint horizontal shift bar.
  ctx.globalCompositeOperation = "screen";
  ctx.globalAlpha = 1;
  const edgeWidth = Math.max(2, width * 0.02);
  ctx.fillStyle = `rgba(255, 36, 60, ${clampOverlay01(0.16 + 0.28 * strength)})`;
  ctx.fillRect(0, 0, edgeWidth, height);
  ctx.fillStyle = `rgba(36, 220, 255, ${clampOverlay01(0.16 + 0.28 * strength)})`;
  ctx.fillRect(width - edgeWidth, 0, edgeWidth, height);
  ctx.fillStyle = `rgba(255, 255, 255, ${clampOverlay01(0.035 + 0.07 * strength)})`;
  ctx.fillRect(width * 0.08, bandY, width * 0.84, Math.max(1, bandHeight * 0.2));
  ctx.restore();
}

function drawGlitch(
  ctx: Ctx2D,
  overlay: ResolvedOverlay,
  time: number,
  width: number,
  height: number,
): void {
  const frameSeed =
    (overlay.seed ^
      Math.imul(Math.floor(Math.max(0, time) * 1000) + 7, 0x85ebca6b)) >>>
    0;
  const count = 3 + Math.round(overlay.intensity * 6);
  const slices = glitchSlices(frameSeed, overlay.intensity, count);
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  for (const slice of slices) {
    const y = slice.y * height;
    const sliceHeight = Math.max(1, slice.height * height);
    const alpha = clampOverlay01(slice.alpha * (0.45 + 0.55 * overlay.alpha));
    ctx.fillStyle = `rgba(${slice.color}, ${alpha})`;
    const shift = slice.dx * width * overlay.intensity;
    ctx.fillRect(0, y, width, sliceHeight);
    ctx.fillStyle = `rgba(${slice.color}, ${clampOverlay01(alpha * 0.8)})`;
    ctx.fillRect(shift, y, width, Math.max(1, sliceHeight * 0.35));
  }
  ctx.restore();
}

/** Draws one procedural FX-lane overlay over the current frame. */
export function drawOverlay(
  ctx: Ctx2D,
  overlay: ResolvedOverlay,
  frame: { width: number; height: number; time: number },
): void {
  if (overlay.alpha <= 0) {
    return;
  }
  const { width, height, time } = frame;
  if (width <= 0 || height <= 0) {
    return;
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  switch (overlay.kind) {
    case "grain":
      drawGrain(ctx, overlay, time, width, height);
      break;
    case "light-leak":
      drawLightLeak(ctx, overlay, width, height);
      break;
    case "vhs":
      drawVhs(ctx, overlay, width, height);
      break;
    case "glitch":
      drawGlitch(ctx, overlay, time, width, height);
      break;
    default:
      break;
  }
  ctx.restore();
}
