import type { BlendMode, Clip, ClipWordTiming, TimelineDoc } from "../timeline/types";
import {
  EXPORT_BACKGROUND,
  TEXT_ACCENT_COLOR,
  TEXT_BASE_COLOR,
  TEXT_FONT_FAMILY,
  TEXT_FONT_SIZE_RATIO,
  TEXT_LINE_HEIGHT_RATIO,
  TEXT_MAX_WIDTH_RATIO,
  TEXT_Y_RATIO,
} from "./style";
import {
  activeTransitionsAt,
  activeVisualClips,
  activeWordAt,
  clipSourceTime,
  mediaById,
  resolveClipEffects,
  resolveClipPath,
  resolveClipWordTimings,
  type ResolvedClipEffects,
} from "./timeline";
import { drawOverlay, glitchSlices, resolveActiveOverlays } from "./overlays";
import { transitionDrawParams, type TransitionPair } from "./transitions";
import type { MediaLike } from "./types";

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type CanvasLike = HTMLCanvasElement | OffscreenCanvas;

export type TextLayoutProps = {
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  maxWidth: number;
  yAnchor: number;
  color: string;
  accent: string;
  weight: number;
};

export type TextRenderContext = {
  ctx: Ctx2D;
  clip: Clip;
  /** Timeline time in seconds. */
  time: number;
  /** Time relative to clip start, seconds. */
  localTime: number;
  frame: { width: number; height: number };
  props: TextLayoutProps;
  words: ClipWordTiming[] | undefined;
  activeWord: number;
  /** Opacity factor (clip opacity × fade). */
  alpha: number;
};

/**
 * Pluggable text renderer hook. Stage 6's canvas renderer/presets plug in
 * here: return `true` after drawing the clip; return `false` (or nothing) to
 * let the built-in fallback draw it.
 *
 * Contract:
 *  - draw in frame pixel coordinates (0..width, 0..height);
 *  - the compositor has already saved/restored state around the call;
 *  - do not call `ctx.reset()` or resize the canvas;
 *  - use `localTime` for word-synced animations and `props` as defaults.
 */
export type TextRenderer = (context: TextRenderContext) => boolean | void;

/**
 * Scene-level text renderer (Stage 6 integration point). Unlike the per-clip
 * hook above, it receives the whole timeline document and timestamp so the
 * Stage 6 `renderTextScene` can draw all visible lines, animations, preset
 * overrides and canonical lyric word karaoke in one pass — matching preview.
 */
export type SceneTextRenderContext = {
  ctx: Ctx2D;
  doc: TimelineDoc;
  time: number;
  frame: { width: number; height: number };
  activeClips: Clip[];
};

export type SceneTextRenderer = (context: SceneTextRenderContext) => void;

export type MediaFrameProvider = {
  getFrame: (
    clip: Clip,
    path: string,
    sourceTime: number,
    signal?: AbortSignal,
  ) => Promise<CanvasImageSource | null>;
  dispose?: () => void;
};

export type CompositorOptions = {
  canvas: CanvasLike;
  doc: TimelineDoc;
  media?: MediaLike[];
  background?: string;
  textRenderer?: TextRenderer;
  sceneTextRenderer?: SceneTextRenderer;
  frameProvider?: MediaFrameProvider;
  onFrameError?: (clip: Clip, error: unknown) => void;
};

export function createExportCanvas(width: number, height: number): CanvasLike {
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(width, height);
  }
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  throw new Error("Canvas 2D недоступен в этой среде.");
}

export function get2dContext(canvas: CanvasLike): Ctx2D {
  const context = canvas.getContext("2d", {
    alpha: false,
    desynchronized: false,
  }) as Ctx2D | null;
  if (!context) {
    throw new Error("Не удалось создать 2D-контекст композитора.");
  }
  return context;
}

/** Destination size (in frame pixels) for a source with cover/contain fit. */
export function computeFitSize(
  sourceWidth: number,
  sourceHeight: number,
  frameWidth: number,
  frameHeight: number,
  fit: "cover" | "contain",
): { width: number; height: number } {
  if (sourceWidth <= 0 || sourceHeight <= 0) {
    return { width: 0, height: 0 };
  }
  const scaleX = frameWidth / sourceWidth;
  const scaleY = frameHeight / sourceHeight;
  const scale = fit === "cover" ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
  return {
    width: sourceWidth * scale,
    height: sourceHeight * scale,
  };
}

/** Greedy word-wrap for a single paragraph using a measuring function. */
export function wrapTextLines(
  text: string,
  maxWidth: number,
  measure: (value: string) => number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      continue;
    }
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (current && measure(candidate) > maxWidth) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current) {
      lines.push(current);
    }
  }
  return lines;
}

export type WordLayoutItem = {
  wordIndex: number;
  text: string;
  x: number;
  width: number;
};

export type WordLayoutLine = {
  width: number;
  items: WordLayoutItem[];
};

/** Lays word timings out into centered lines for the fallback renderer. */
export function layoutWords(
  words: ClipWordTiming[],
  maxWidth: number,
  measure: (value: string) => number,
  spaceWidth: number,
): WordLayoutLine[] {
  const lines: WordLayoutLine[] = [];
  let current: WordLayoutLine = { width: 0, items: [] };
  words.forEach((word, index) => {
    const width = measure(word.text);
    const gap = current.items.length > 0 ? spaceWidth : 0;
    if (current.items.length > 0 && current.width + gap + width > maxWidth) {
      lines.push(current);
      current = { width: 0, items: [] };
    }
    const actualGap = current.items.length > 0 ? spaceWidth : 0;
    current.items.push({ wordIndex: index, text: word.text, x: current.width + actualGap, width });
    current.width += actualGap + width;
  });
  if (current.items.length > 0) {
    lines.push(current);
  }
  return lines;
}

export function textLayoutProps(frameHeight: number): TextLayoutProps {
  const fontSize = Math.round(frameHeight * TEXT_FONT_SIZE_RATIO);
  return {
    fontFamily: TEXT_FONT_FAMILY,
    fontSize,
    lineHeight: Math.round(fontSize * TEXT_LINE_HEIGHT_RATIO),
    maxWidth: frameHeight * (16 / 9) * TEXT_MAX_WIDTH_RATIO,
    yAnchor: frameHeight * TEXT_Y_RATIO,
    color: TEXT_BASE_COLOR,
    accent: TEXT_ACCENT_COLOR,
    weight: 700,
  };
}

function strokeAndFill(
  ctx: Ctx2D,
  text: string,
  x: number,
  y: number,
  color: string,
  fontSize: number,
): void {
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(2, fontSize * 0.075);
  ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

export function drawTextClipFallback(context: TextRenderContext): void {
  const { ctx, props, frame, words, activeWord, alpha } = context;
  if (!context.clip.text && !context.clip.name) {
    return;
  }
  const text = (context.clip.text ?? context.clip.name ?? "").trim();
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  ctx.font = `${props.weight} ${props.fontSize}px ${props.fontFamily}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
  ctx.shadowBlur = props.fontSize * 0.12;
  ctx.shadowOffsetY = props.fontSize * 0.04;

  const maxWidth = Math.min(props.maxWidth, frame.width * TEXT_MAX_WIDTH_RATIO);

  if (words && words.length > 0) {
    const measure = (value: string) => ctx.measureText(value).width;
    const spaceWidth = measure(" ") || props.fontSize * 0.28;
    const lines = layoutWords(words, maxWidth, measure, spaceWidth);
    const blockHeight = lines.length * props.lineHeight;
    const top = props.yAnchor - blockHeight / 2 + props.lineHeight / 2;
    lines.forEach((line, lineIndex) => {
      const startX = frame.width / 2 - line.width / 2;
      const y = top + lineIndex * props.lineHeight;
      for (const item of line.items) {
        const color = item.wordIndex === activeWord ? props.accent : props.color;
        strokeAndFill(ctx, item.text, startX + item.x, y, color, props.fontSize);
      }
    });
  } else {
    const measure = (value: string) => ctx.measureText(value).width;
    const lines = wrapTextLines(text, maxWidth, measure);
    const blockHeight = lines.length * props.lineHeight;
    const top = props.yAnchor - blockHeight / 2 + props.lineHeight / 2;
    lines.forEach((line, lineIndex) => {
      const y = top + lineIndex * props.lineHeight;
      const width = measure(line);
      const x = frame.width / 2 - width / 2;
      strokeAndFill(ctx, line, x, y, props.color, props.fontSize);
    });
  }
  ctx.restore();
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function blendModeToComposite(blendMode: BlendMode): GlobalCompositeOperation {
  switch (blendMode) {
    case "multiply":
    case "screen":
    case "overlay":
    case "soft-light":
    case "lighten":
    case "darken":
      return blendMode;
    case "add":
      return "lighter";
    default:
      return "source-over";
  }
}

/** CSS filter approximation of Stage 9 color basics (brightness/contrast/saturation/tint). */
export function colorBasicsFilter(color: ResolvedClipEffects["color"]): string {
  const parts: string[] = [];
  if (Math.abs(color.brightness) > 0.01) {
    parts.push(`brightness(${(1 + color.brightness / 100).toFixed(3)})`);
  }
  if (Math.abs(color.contrast) > 0.01) {
    parts.push(`contrast(${(1 + color.contrast / 100).toFixed(3)})`);
  }
  if (Math.abs(color.saturation) > 0.01) {
    parts.push(`saturate(${(1 + color.saturation / 100).toFixed(3)})`);
  }
  if (Math.abs(color.tint) > 0.01) {
    // Approximate tint shift (green ↔ magenta) with a hue rotation.
    parts.push(`hue-rotate(${(color.tint * 0.6).toFixed(1)}deg)`);
  }
  return parts.join(" ");
}

type VisualDrawModifiers = {
  /** Multiplies the clip's own opacity (0..1). */
  alpha?: number;
  /** Extra horizontal offset in frame pixels. */
  offsetX?: number;
  /** Extra vertical offset in frame pixels. */
  offsetY?: number;
  /** Multiplies the clip's own transform scale. */
  scale?: number;
};

function drawVisualClip(
  ctx: Ctx2D,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  clip: Clip,
  frameWidth: number,
  frameHeight: number,
  modifiers: VisualDrawModifiers = {},
): void {
  const effects = resolveClipEffects(clip);
  const fit = clip.fit === "contain" ? "contain" : "cover";
  const size = computeFitSize(sourceWidth, sourceHeight, frameWidth, frameHeight, fit);
  if (size.width <= 0 || size.height <= 0) {
    return;
  }
  const alpha = clamp01(effects.opacity * (modifiers.alpha ?? 1));
  if (alpha <= 0) {
    return;
  }
  const offsetX = effects.transform.x * frameWidth + (modifiers.offsetX ?? 0);
  const offsetY = effects.transform.y * frameHeight + (modifiers.offsetY ?? 0);
  const scale = effects.transform.scale * (modifiers.scale ?? 1);
  const rotation = (effects.transform.rotation * Math.PI) / 180;
  const filter = colorBasicsFilter(effects.color);

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.globalCompositeOperation = blendModeToComposite(effects.blendMode);
  if (filter) {
    ctx.filter = filter;
  }
  ctx.translate(frameWidth / 2 + offsetX, frameHeight / 2 + offsetY);
  if (rotation !== 0) {
    ctx.rotate(rotation);
  }
  if (scale !== 1) {
    ctx.scale(scale, scale);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, -size.width / 2, -size.height / 2, size.width, size.height);
  ctx.restore();
}

type LoadedClipFrame = {
  source: CanvasImageSource;
  width: number;
  height: number;
};

/**
 * Draws a transition pair once into the shared frame: outgoing clip, incoming
 * clip then optional glitch bars/dip colour. Progress is frame-accurate and
 * clamped so the pair never double-draws in the normal clip loop.
 */
function drawTransitionPair(
  ctx: Ctx2D,
  pair: TransitionPair,
  fromFrame: LoadedClipFrame,
  toFrame: LoadedClipFrame,
  frameWidth: number,
  frameHeight: number,
  time: number,
): void {
  const params = transitionDrawParams(pair.type, pair.progress);
  if (params.fromAlpha > 0) {
    drawVisualClip(
      ctx,
      fromFrame.source,
      fromFrame.width,
      fromFrame.height,
      pair.from,
      frameWidth,
      frameHeight,
      {
        alpha: params.fromAlpha,
        offsetX: params.fromOffsetX * frameWidth,
        scale: params.fromScale,
      },
    );
  }
  if (params.toAlpha > 0) {
    drawVisualClip(
      ctx,
      toFrame.source,
      toFrame.width,
      toFrame.height,
      pair.to,
      frameWidth,
      frameHeight,
      {
        alpha: params.toAlpha,
        offsetX: params.toOffsetX * frameWidth,
        scale: params.toScale,
      },
    );
  }
  if (params.glitch) {
    const slices = glitchSlices(
      (pair.progress * 1_000_003 + Math.floor(Math.max(0, time) * 1000)) >>> 0,
      0.35 + 0.65 * Math.sin(Math.PI * pair.progress),
      6,
    );
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    for (const slice of slices) {
      const y = slice.y * frameHeight;
      const sliceHeight = Math.max(1, slice.height * frameHeight);
      const alpha = clamp01(slice.alpha * Math.sin(Math.PI * pair.progress));
      ctx.fillStyle = `rgba(${slice.color}, ${alpha})`;
      ctx.fillRect(0, y, frameWidth, sliceHeight);
    }
    ctx.restore();
  }
  if (params.dipColor && params.dipAlpha > 0) {
    ctx.save();
    ctx.globalAlpha = clamp01(params.dipAlpha);
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = params.dipColor;
    ctx.fillRect(0, 0, frameWidth, frameHeight);
    ctx.restore();
  }
}

function sourceDimensions(source: CanvasImageSource): { width: number; height: number } {
  if (typeof HTMLVideoElement !== "undefined" && source instanceof HTMLVideoElement) {
    return { width: source.videoWidth, height: source.videoHeight };
  }
  if (typeof HTMLImageElement !== "undefined" && source instanceof HTMLImageElement) {
    return { width: source.naturalWidth || source.width, height: source.naturalHeight || source.height };
  }
  if (typeof ImageBitmap !== "undefined" && source instanceof ImageBitmap) {
    return { width: source.width, height: source.height };
  }
  const candidate = source as unknown as { displayWidth?: number; displayHeight?: number; width?: number; height?: number; codedWidth?: number; codedHeight?: number };
  const width = candidate.displayWidth ?? candidate.codedWidth ?? candidate.width ?? 0;
  const height = candidate.displayHeight ?? candidate.codedHeight ?? candidate.height ?? 0;
  return { width, height };
}

/**
 * Deterministic timeline compositor. Draws a frame for any project timestamp
 * at the canvas resolution; the same code path feeds preview and export so
 * the two stay in sync.
 */
export class TimelineCompositor {
  private readonly ctx: Ctx2D;
  private readonly doc: TimelineDoc;
  private readonly media: MediaLike[] | undefined;
  private readonly background: string;
  private textRenderer: TextRenderer | undefined;
  private sceneTextRenderer: SceneTextRenderer | undefined;
  private frameProvider: MediaFrameProvider | undefined;
  private readonly onFrameError: ((clip: Clip, error: unknown) => void) | undefined;
  private disposed = false;
  readonly width: number;
  readonly height: number;

  constructor(options: CompositorOptions) {
    this.doc = options.doc;
    this.media = options.media;
    this.background = options.background ?? EXPORT_BACKGROUND;
    this.textRenderer = options.textRenderer;
    this.sceneTextRenderer = options.sceneTextRenderer;
    this.frameProvider = options.frameProvider;
    this.onFrameError = options.onFrameError;
    this.ctx = get2dContext(options.canvas);
    this.width = options.canvas.width;
    this.height = options.canvas.height;
  }

  setTextRenderer(renderer: TextRenderer | undefined): void {
    this.textRenderer = renderer;
  }

  setSceneTextRenderer(renderer: SceneTextRenderer | undefined): void {
    this.sceneTextRenderer = renderer;
  }

  setFrameProvider(provider: MediaFrameProvider | undefined): void {
    this.frameProvider = provider;
  }

  /** Draws the frame for an absolute timeline timestamp (seconds). */
  async renderFrame(
    time: number,
    options: { signal?: AbortSignal } = {},
  ): Promise<{ missingFrames: number }> {
    if (this.disposed) {
      throw new Error("Композитор уже освобождён.");
    }
    if (options.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const ctx = this.ctx;
    const width = this.width;
    const height = this.height;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = this.background;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();

    let missingFrames = 0;
    const clips = activeVisualClips(this.doc, time);
    const visualClips = clips.filter((clip) => clip.kind !== "text");
    const textClips = clips.filter((clip) => clip.kind === "text");
    const mediaMap = mediaById(this.media);
    const props = textLayoutProps(height);
    props.maxWidth = width * TEXT_MAX_WIDTH_RATIO;

    // Stage 9 transitions: pair overlapping neighbours once instead of drawing
    // both clips independently. After the blend completes inside a longer
    // overlap the outgoing clip is suppressed and the incoming draws normally.
    const activePairs = activeTransitionsAt(this.doc, time);
    const pairByFrom = new Map<string, TransitionPair>();
    const pairByTo = new Map<string, TransitionPair>();
    const suppressed = new Set<string>();
    for (const pair of activePairs) {
      if (pair.progress >= 1) {
        suppressed.add(pair.from.id);
        continue;
      }
      pairByFrom.set(pair.from.id, pair);
      pairByTo.set(pair.to.id, pair);
    }
    const loadClipFrame = async (target: Clip): Promise<LoadedClipFrame | null> => {
      if (!this.frameProvider) {
        missingFrames += 1;
        return null;
      }
      const path = resolveClipPath(target, mediaMap);
      if (!path) {
        missingFrames += 1;
        return null;
      }
      const sourceTime = clipSourceTime(target, time);
      try {
        const frame = await this.frameProvider.getFrame(
          target,
          path,
          sourceTime,
          options.signal,
        );
        if (options.signal?.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        if (!frame) {
          missingFrames += 1;
          return null;
        }
        const dimensions = sourceDimensions(frame);
        if (dimensions.width <= 0 || dimensions.height <= 0) {
          missingFrames += 1;
          return null;
        }
        return {
          source: frame,
          width: dimensions.width,
          height: dimensions.height,
        };
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          throw error;
        }
        missingFrames += 1;
        this.onFrameError?.(target, error);
        return null;
      }
    };

    for (const clip of visualClips) {
      if (options.signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      if (suppressed.has(clip.id)) {
        continue;
      }
      const pair = pairByFrom.get(clip.id);
      if (pair) {
        const fromFrame = await loadClipFrame(pair.from);
        if (options.signal?.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        const toFrame = await loadClipFrame(pair.to);
        if (options.signal?.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        if (fromFrame && toFrame) {
          drawTransitionPair(ctx, pair, fromFrame, toFrame, width, height, time);
        } else if (fromFrame) {
          drawVisualClip(ctx, fromFrame.source, fromFrame.width, fromFrame.height, pair.from, width, height);
        } else if (toFrame) {
          drawVisualClip(ctx, toFrame.source, toFrame.width, toFrame.height, pair.to, width, height);
        }
        continue;
      }
      if (pairByTo.has(clip.id)) {
        // Drawn together with its outgoing partner above.
        continue;
      }
      const loaded = await loadClipFrame(clip);
      if (!loaded) {
        continue;
      }
      drawVisualClip(ctx, loaded.source, loaded.width, loaded.height, clip, width, height);
    }

    if (options.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    // Text layer: Stage 6 scene renderer (presets, animations, karaoke,
    // canonical lyrics) when wired; otherwise per-clip hook → Canvas2D fallback.
    let sceneHandled = false;
    if (this.sceneTextRenderer) {
      ctx.save();
      try {
        this.sceneTextRenderer({
          ctx,
          doc: this.doc,
          time,
          frame: { width, height },
          activeClips: clips,
        });
        sceneHandled = true;
      } catch (error) {
        const errorClip = textClips[0] ?? visualClips[0];
        if (errorClip) {
          this.onFrameError?.(errorClip, error);
        }
        console.warn("export: Stage 6 text renderer failed, falling back to built-in text", error);
      } finally {
        ctx.restore();
      }
    }

    if (!sceneHandled) {
      for (const clip of textClips) {
        if (options.signal?.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        const localTime = time - clip.start;
        const fadeSeconds = Math.min(0.18, clip.duration / 4);
        const fadeIn = fadeSeconds > 0 ? clamp01(localTime / fadeSeconds) : 1;
        const fadeOut =
          fadeSeconds > 0 ? clamp01((clip.duration - localTime) / fadeSeconds) : 1;
        const alpha = clamp01(resolveClipEffects(clip).opacity) * Math.min(fadeIn, fadeOut);
        if (alpha <= 0) {
          continue;
        }
        const words = resolveClipWordTimings(clip, this.doc);
        const context: TextRenderContext = {
          ctx,
          clip,
          time,
          localTime,
          frame: { width, height },
          props,
          words,
          activeWord: activeWordAt(words, localTime),
          alpha,
        };
        ctx.save();
        const handled = this.textRenderer?.(context);
        ctx.restore();
        if (handled !== true) {
          drawTextClipFallback(context);
        }
      }
    }

    // FX lane (Stage 9): procedural overlays on top of video and text.
    if (options.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const overlays = resolveActiveOverlays(this.doc, time);
    if (overlays.length > 0) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      try {
        for (const overlay of overlays) {
          drawOverlay(ctx, overlay, { width, height, time });
        }
      } finally {
        ctx.restore();
      }
    }
    return { missingFrames };
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.frameProvider?.dispose?.();
  }
}

export type DomFrameProviderOptions = {
  resolveUrl: (path: string) => string;
  /** Max time to wait for a video seek, milliseconds. */
  seekTimeoutMs?: number;
};

/**
 * DOM-backed frame provider for the WebCodecs export path: images load once,
 * videos are precisely seeked per frame. Decoding via WebCodecs/mediabunny can
 * replace this provider without touching the compositor.
 */
export class DomMediaFrameProvider implements MediaFrameProvider {
  private readonly resolveUrl: (path: string) => string;
  private readonly seekTimeoutMs: number;
  private readonly images = new Map<string, Promise<HTMLImageElement>>();
  private readonly videos = new Map<string, Promise<HTMLVideoElement>>();

  constructor(options: DomFrameProviderOptions) {
    this.resolveUrl = options.resolveUrl;
    this.seekTimeoutMs = options.seekTimeoutMs ?? 8000;
  }

  private loadImage(path: string): Promise<HTMLImageElement> {
    const existing = this.images.get(path);
    if (existing) {
      return existing;
    }
    const promise = new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`Не удалось загрузить изображение: ${path}`));
      image.src = this.resolveUrl(path);
    });
    this.images.set(path, promise);
    return promise;
  }

  private loadVideo(path: string): Promise<HTMLVideoElement> {
    const existing = this.videos.get(path);
    if (existing) {
      return existing;
    }
    const promise = new Promise<HTMLVideoElement>((resolve, reject) => {
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.preload = "auto";
      video.crossOrigin = "anonymous";
      video.style.position = "fixed";
      video.style.left = "-10000px";
      video.style.top = "-10000px";
      video.style.width = "2px";
      video.style.height = "2px";
      const cleanup = () => {
        video.removeEventListener("loadeddata", onReady);
        video.removeEventListener("error", onError);
      };
      const onReady = () => {
        cleanup();
        resolve(video);
      };
      const onError = () => {
        cleanup();
        reject(new Error(`Не удалось загрузить видео: ${path}`));
      };
      video.addEventListener("loadeddata", onReady);
      video.addEventListener("error", onError);
      video.src = this.resolveUrl(path);
      document.body.appendChild(video);
      video.load();
    });
    this.videos.set(path, promise);
    return promise;
  }

  private async seekVideo(
    video: HTMLVideoElement,
    target: number,
    signal?: AbortSignal,
  ): Promise<void> {
    const duration = Number.isFinite(video.duration) ? video.duration : target;
    const clamped = Math.max(0, Math.min(target, Math.max(0, duration - 0.001)));
    if (
      video.readyState >= 2 &&
      Math.abs(video.currentTime - clamped) < 0.0005
    ) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) {
          return;
        }
        settled = true;
        window.clearTimeout(timer);
        video.removeEventListener("seeked", onSeeked);
        video.removeEventListener("error", onError);
        signal?.removeEventListener("abort", onAbort);
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      };
      const onSeeked = () => {
        if (video.readyState >= 2) {
          finish();
        }
      };
      const onError = () => finish(new Error("Ошибка декодирования видео при перемотке"));
      const onAbort = () => finish(new DOMException("Aborted", "AbortError"));
      const timer = window.setTimeout(
        () => finish(new Error(`Таймаут перемотки видео (${clamped.toFixed(3)} с)`)),
        this.seekTimeoutMs,
      );
      video.addEventListener("seeked", onSeeked);
      video.addEventListener("error", onError);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) {
        onAbort();
        return;
      }
      try {
        video.currentTime = clamped;
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  async getFrame(
    clip: Clip,
    path: string,
    sourceTime: number,
    signal?: AbortSignal,
  ): Promise<CanvasImageSource | null> {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (clip.kind === "image") {
      return this.loadImage(path);
    }
    const video = await this.loadVideo(path);
    await this.seekVideo(video, sourceTime, signal);
    return video;
  }

  dispose(): void {
    for (const promise of this.videos.values()) {
      void promise
        .then((video) => {
          video.pause();
          video.removeAttribute("src");
          video.load();
          video.remove();
        })
        .catch(() => undefined);
    }
    this.videos.clear();
    this.images.clear();
  }
}
