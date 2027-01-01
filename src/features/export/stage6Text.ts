import { previewTimelineLines } from "../text/adapter";
import { ensureFontLoaded, loadCustomFonts } from "../text/fonts";
import { getBuiltInPreset } from "../text/presets";
import { renderTextScene } from "../text/renderer";
import { ensureTextStudioInit, getTextStudioState } from "../text/textStore";
import type { TextStyle } from "../text/types";
import type { TimelineDoc } from "../timeline/types";
import type { SceneTextRenderer } from "./compositor";

/**
 * Wires the real Stage 6 text renderer (presets, animations, word karaoke,
 * canonical Stage 5 lyrics and per-clip `textStyle` overrides) into the
 * WebCodecs export compositor. Lines are adapted with the same
 * `previewTimelineLines()` helper the preview uses, so WebCodecs export matches
 * preview; when no timeline text is present the renderer draws nothing (the
 * preview's idle demo line is not exported).
 */
export async function prepareStage6TextRenderer(
  doc: TimelineDoc,
): Promise<SceneTextRenderer> {
  ensureTextStudioInit();
  const studio = getTextStudioState();
  const style = studio.style;
  const customPresets = studio.customPresets;
  const presetId = studio.presetId;
  const resolveStyle = (id: string): TextStyle | undefined => {
    if (id === presetId) {
      return style;
    }
    return getBuiltInPreset(id) ?? customPresets.find((preset) => preset.id === id);
  };

  const lines = previewTimelineLines(doc);

  // Ensure preview fonts (built-in + custom) are loaded before frame capture.
  try {
    await loadCustomFonts();
  } catch {
    // Missing custom fonts fall back to the font stack.
  }
  const fonts = new Map<string, { family: string; weight: number; italic: boolean }>();
  const addFont = (candidate: TextStyle) => {
    fonts.set(`${candidate.fontFamily}|${candidate.fontWeight}|${candidate.italic}`, {
      family: candidate.fontFamily,
      weight: candidate.fontWeight,
      italic: candidate.italic,
    });
  };
  addFont(style);
  for (const line of lines) {
    if (line.styleId) {
      const lineStyle = resolveStyle(line.styleId);
      if (lineStyle) {
        addFont(lineStyle);
      }
    }
  }
  await Promise.all(
    [...fonts.values()].map((font) =>
      ensureFontLoaded(font.family, font.weight, font.italic).catch(() => undefined),
    ),
  );
  if (typeof document !== "undefined" && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Font loading readiness is best-effort.
    }
  }

  return ({ ctx, time, frame }) => {
    if (lines.length === 0) {
      return;
    }
    renderTextScene({
      ctx: ctx as unknown as CanvasRenderingContext2D,
      width: frame.width,
      height: frame.height,
      style,
      lines,
      time,
      resolveStyle,
      reducedMotion: false,
    });
  };
}
