import { wordTokens } from "./types";

export type MeasureText = (text: string, fontSize: number) => number;

export type LayoutToken = {
  text: string;
  width: number;
  /** Index into the line's word timings; null for whitespace. */
  wordIndex: number | null;
};

export type LayoutRow = {
  tokens: LayoutToken[];
  width: number;
  text: string;
  paragraphIndex: number;
};

export type TextLayout = {
  rows: LayoutRow[];
  /** Final font size after auto-fit, in the same unit as the requested size. */
  fontSize: number;
  /** Font size requested before auto-fit. */
  requestedFontSize: number;
  fitScale: number;
  lineHeightPx: number;
  blockWidth: number;
  blockHeight: number;
  maxRowWidth: number;
  wordCount: number;
  /** True when every row fits within maxWidth (after auto-fit). */
  fits: boolean;
};

export type LayoutOptions = {
  fontSize: number;
  maxWidth: number;
  lineWrap: boolean;
  autoFit: boolean;
  lineHeight: number;
  /** Optional vertical budget (px): auto-fit also shrinks until it fits. */
  maxHeight?: number;
  /** Smallest auto-fit scale relative to the requested size. */
  minScale?: number;
};

type MeasuredRow = {
  tokens: { text: string; width: number; wordIndex: number | null }[];
  width: number;
  text: string;
  paragraphIndex: number;
};

function wrapParagraphs(
  text: string,
  fontSize: number,
  maxWidth: number,
  lineWrap: boolean,
  measure: MeasureText,
): { rows: MeasuredRow[]; wordCount: number } {
  const rows: MeasuredRow[] = [];
  let wordCount = 0;
  const paragraphs = text.split(/\r?\n/);
  // Wide display faces have very narrow space glyphs; keep a readable word gap.
  const spaceWidth = Math.max(measure(" ", fontSize), fontSize * 0.3);

  for (let paragraphIndex = 0; paragraphIndex < paragraphs.length; paragraphIndex += 1) {
    const paragraph = paragraphs[paragraphIndex];
    const chunks = paragraph.match(/\s+|\S+/gu) ?? [];
    if (chunks.length === 0) {
      rows.push({ tokens: [], width: 0, text: "", paragraphIndex });
      continue;
    }

    let currentTokens: MeasuredRow["tokens"] = [];
    let currentWidth = 0;
    let pendingSpace = false;

    const flush = () => {
      rows.push({
        tokens: currentTokens,
        width: currentWidth,
        text: currentTokens.map((token) => token.text).join(""),
        paragraphIndex,
      });
      currentTokens = [];
      currentWidth = 0;
      pendingSpace = false;
    };

    for (const chunk of chunks) {
      if (/^\s+$/u.test(chunk)) {
        pendingSpace = currentTokens.length > 0;
        continue;
      }
      const wordWidth = measure(chunk, fontSize);
      const space = pendingSpace ? spaceWidth : 0;
      if (
        lineWrap &&
        currentTokens.length > 0 &&
        currentWidth + space + wordWidth > maxWidth + 0.01
      ) {
        flush();
      }
      if (pendingSpace && currentTokens.length > 0) {
        currentTokens.push({ text: " ", width: spaceWidth, wordIndex: null });
        currentWidth += spaceWidth;
      }
      pendingSpace = false;
      currentTokens.push({ text: chunk, width: wordWidth, wordIndex: wordCount });
      currentWidth += wordWidth;
      wordCount += 1;
    }

    if (currentTokens.length > 0) {
      flush();
    } else if (rows.length === 0 || rows[rows.length - 1].paragraphIndex !== paragraphIndex) {
      // Paragraph only contained whitespace.
      rows.push({ tokens: [], width: 0, text: "", paragraphIndex });
    }
  }

  if (rows.length === 0) {
    rows.push({ tokens: [], width: 0, text: "", paragraphIndex: 0 });
  }

  return { rows, wordCount };
}

function rowsFit(rows: MeasuredRow[], maxWidth: number): boolean {
  return rows.every((row) => row.width <= maxWidth + 0.5);
}

/**
 * Wraps text into rows and optionally scales it down (auto-fit) so that every
 * row fits inside `maxWidth`. Pure: measurement is injected, which keeps the
 * wrapping/fitting logic unit-testable without a DOM canvas.
 */
export function buildTextLayout(
  text: string,
  options: LayoutOptions,
  measure: MeasureText,
): TextLayout {
  const requested = Math.max(1, options.fontSize);
  const maxWidth = Math.max(1, options.maxWidth);
  const minScale = Math.min(1, Math.max(0.1, options.minScale ?? 0.4));
  let scale = 1;

  if (options.autoFit) {
    const lineHeightFactor = Math.max(0.5, options.lineHeight);
    const maxHeight = options.maxHeight;
    const fitsAt = (candidate: number) => {
      const wrapped = wrapParagraphs(
        text,
        requested * candidate,
        maxWidth,
        options.lineWrap,
        measure,
      );
      if (!rowsFit(wrapped.rows, maxWidth)) {
        return false;
      }
      if (maxHeight === undefined) {
        return true;
      }
      const blockHeight =
        wrapped.rows.length * requested * candidate * lineHeightFactor;
      return blockHeight <= maxHeight + 0.5;
    };

    if (!fitsAt(1)) {
      if (!fitsAt(minScale)) {
        scale = minScale;
      } else {
        let low = minScale;
        let high = 1;
        for (let step = 0; step < 12; step += 1) {
          const mid = (low + high) / 2;
          if (fitsAt(mid)) {
            low = mid;
          } else {
            high = mid;
          }
        }
        scale = low;
      }
    }
  }

  const fontSize = requested * scale;
  const { rows, wordCount } = wrapParagraphs(
    text,
    fontSize,
    maxWidth,
    options.lineWrap,
    measure,
  );
  const maxRowWidth = rows.reduce((widest, row) => Math.max(widest, row.width), 0);
  const lineHeight = Math.max(0.5, options.lineHeight);
  const lineHeightPx = fontSize * lineHeight;

  return {
    rows,
    fontSize,
    requestedFontSize: requested,
    fitScale: scale,
    lineHeightPx,
    blockWidth: maxRowWidth,
    blockHeight: rows.length * lineHeightPx,
    maxRowWidth,
    wordCount,
    fits: maxRowWidth <= maxWidth + 0.5,
  };
}

export { wordTokens };
