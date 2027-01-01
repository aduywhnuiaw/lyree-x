import { useEffect, useRef } from "react";
import { formatTimecode } from "../../lib/time";
import { maxEnd } from "../timeline/types";
import {
  DEMO_LOOP,
  demoLine,
  demoStillTime,
  previewTimelineLines,
} from "./adapter";
import {
  getExternalLyricLines,
  getExternalVersion,
  getTimelineSnapshot,
} from "./bridge";
import { ensureFontLoaded, getFontEpoch } from "./fonts";
import { getBuiltInPreset } from "./presets";
import { renderTextFrame } from "./renderer";
import { ensureTextStudioInit, useTextStudio } from "./textStore";
import type { TextLineTiming, TextStyle } from "./types";

const DEMO_TOTAL_SECONDS = 36;

const SECTION_LABELS: Record<string, string> = {
  intro: "Интро",
  verse: "Куплет",
  chorus: "Припев",
  break: "Брейк",
  outro: "Аутро",
};

function barLabel(doc: ReturnType<typeof getTimelineSnapshot>["doc"], time: number): string {
  const settings = doc?.settings ?? { bpm: 128, beatsPerBar: 4, offset: 0 };
  const bpm = Number.isFinite(settings.bpm) && settings.bpm > 0 ? settings.bpm : 128;
  const beatsPerBar = Math.max(1, settings.beatsPerBar || 4);
  const offset = Number.isFinite(settings.offset) ? settings.offset : 0;
  const barLength = (60 / bpm) * beatsPerBar;
  const bar = Math.max(1, Math.floor((time - offset) / barLength) + 1);
  const section = doc?.analysis?.sections?.find(
    (item) => time >= item.start && time < item.end,
  );
  const sectionLabel = section?.label
    ? (SECTION_LABELS[section.label] ?? section.label)
    : null;
  return sectionLabel ? `Такт ${bar} · ${sectionLabel}` : `Такт ${bar}`;
}

/**
 * Preview text layer: a 1080p-resolution Canvas2D overlay driven by the
 * timeline playhead. A single requestAnimationFrame loop reads the bridge
 * snapshot and studio state through refs, so playback never re-renders React.
 * It renders canonical Stage 5 lyric lines (`TimelineDoc.lyrics`) when present,
 * otherwise timeline text clips, and falls back to an animated demo line when
 * both are empty.
 */
export function TextPreview() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timeRef = useRef<HTMLSpanElement | null>(null);
  const metaRef = useRef<HTMLSpanElement | null>(null);
  const studio = useTextStudio();
  const studioRef = useRef(studio);
  studioRef.current = studio;
  const { style, customPresets, safeZones, demoText, resolution, presetId } = studio;

  useEffect(() => {
    ensureTextStudioInit();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    let raf = 0;
    let signature = "";
    let lastTimeText = "";
    let lastMetaText = "";
    // Cache the adapted lines per timeline/external revision so the rAF loop
    // never re-tokenizes clips on every frame.
    let cachedDocVersion = -1;
    let cachedExternalVersion = -1;
    let cachedLines: TextLineTiming[] = [];
    let cachedDemoMode = true;
    let cachedDemoText: string | null = null;
    let cachedDemoLine: TextLineTiming | null = null;
    const mq =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    let reducedMotion = mq?.matches ?? false;
    const onMotionChange = () => {
      reducedMotion = mq?.matches ?? false;
      signature = "";
    };
    mq?.addEventListener?.("change", onMotionChange);

    void ensureFontLoaded(style.fontFamily, style.fontWeight, style.italic);

    const resolveStyle = (id: string): TextStyle | undefined => {
      const current = studioRef.current;
      if (id === current.presetId) {
        return current.style;
      }
      return getBuiltInPreset(id) ?? current.customPresets.find((preset) => preset.id === id);
    };

    const tick = () => {
      const current = studioRef.current;
      const snap = getTimelineSnapshot();
      const externalVersion = getExternalVersion();
      if (
        snap.docVersion !== cachedDocVersion ||
        externalVersion !== cachedExternalVersion
      ) {
        cachedDocVersion = snap.docVersion;
        cachedExternalVersion = externalVersion;
        const external = getExternalLyricLines();
        // Precedence: explicit external lines → Stage 5 canonical lyrics in
        // the timeline document → timeline text clips → idle demo line.
        cachedLines = external ?? previewTimelineLines(snap.doc);
        cachedDemoMode = !external && cachedLines.length === 0;
      }
      const demoMode = cachedDemoMode;

      let lines: TextLineTiming[];
      let time: number;
      if (demoMode) {
        if (cachedDemoLine === null || cachedDemoText !== current.demoText) {
          cachedDemoText = current.demoText;
          cachedDemoLine = demoLine(current.demoText);
        }
        lines = [cachedDemoLine];
        time = snap.playing
          ? snap.playhead % DEMO_LOOP
          : demoStillTime(current.style.animation, current.style.animationDuration);
      } else {
        lines = cachedLines;
        time = snap.playhead;
      }

      const nextSignature = [
        snap.docVersion,
        externalVersion,
        time.toFixed(4),
        getFontEpoch(),
        reducedMotion ? 1 : 0,
      ].join("|");

      if (nextSignature !== signature) {
        signature = nextSignature;
        const visible = renderTextFrame(canvas, {
          width: current.resolution.width,
          height: current.resolution.height,
          style: current.style,
          lines,
          time,
          resolveStyle,
          reducedMotion,
        });
        canvas.dataset.mode = demoMode
          ? "demo"
          : visible.visibleLines > 0
            ? "timeline"
            : "timeline-idle";
      }

      // Footer updates write directly to the DOM (no React re-render at 60 fps).
      const displayTime = snap.playhead;
      const total = snap.doc && snap.doc.clips.length > 0 ? maxEnd(snap.doc) : DEMO_TOTAL_SECONDS;
      const timeText = `${formatTimecode(displayTime)} / ${formatTimecode(Math.max(displayTime, total))}`;
      if (timeRef.current && timeText !== lastTimeText) {
        lastTimeText = timeText;
        timeRef.current.textContent = timeText;
      }
      const metaText = `${barLabel(snap.doc, displayTime)}${demoMode ? " · Демо" : ""}`;
      if (metaRef.current && metaText !== lastMetaText) {
        lastMetaText = metaText;
        metaRef.current.textContent = metaText;
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      mq?.removeEventListener?.("change", onMotionChange);
    };
    // Style/preset edits restart the loop with a fresh signature; the rAF loop
    // itself only depends on these references, never on the playhead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [style, customPresets, demoText, resolution.width, resolution.height, presetId]);

  return (
    <>
      <canvas
        ref={canvasRef}
        className="preview-text-canvas"
        data-testid="preview-text-canvas"
        aria-hidden="true"
      />
      {safeZones && <div className="safe-zone" aria-hidden="true" />}
      <div className="preview-footer">
        <span className="mono" ref={timeRef} data-testid="preview-timecode">
          00:00.000 / 00:36.000
        </span>
        <span className="mono muted" ref={metaRef} data-testid="preview-meta">
          Такт 1 · Демо
        </span>
      </div>
    </>
  );
}
