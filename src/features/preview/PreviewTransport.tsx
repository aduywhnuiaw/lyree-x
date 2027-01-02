import { useEffect, useRef } from "react";
import {
  Maximize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
} from "lucide-react";
import { formatTimecode } from "../../lib/time";
import {
  getTimelineSnapshot,
  timelineTransport,
  useTimelineBpm,
  useTimelineDuration,
  useTimelineFps,
  useTimelinePlaying,
} from "../text/bridge";
import { useResolution } from "../text/textStore";
import {
  aspectLabel,
  formatBpm,
  scrubFraction,
  scrubTimeAt,
} from "./previewHelpers";

/**
 * Preview HUD: shows the real preview aspect and the timeline BPM from the
 * shared bridge snapshot. Subscribes only to document changes (this component
 * is tiny), so BPM edits update immediately without re-rendering the shell.
 */
export function PreviewHud() {
  const resolution = useResolution();
  const bpm = useTimelineBpm();
  return (
    <div className="preview-hud">
      <span className="mono">
        ПРЕВЬЮ · {aspectLabel(resolution.width, resolution.height)}
      </span>
      <span className="mono" data-testid="preview-hud-bpm">
        {formatBpm(bpm)} BPM
      </span>
    </div>
  );
}

/**
 * Preview transport bar wired to the real Timeline transport. Play/pause,
 * skip-to-start/end and the scrub slider use the shared actions; the timecode,
 * duration and scrub position are updated via requestAnimationFrame directly
 * on DOM nodes so playback never triggers React re-renders.
 */
export function TransportBar() {
  const playing = useTimelinePlaying();
  const total = useTimelineDuration();
  const fps = useTimelineFps();
  const timecodeRef = useRef<HTMLSpanElement | null>(null);
  const durationRef = useRef<HTMLSpanElement | null>(null);
  const fillRef = useRef<HTMLSpanElement | null>(null);
  const thumbRef = useRef<HTMLSpanElement | null>(null);
  const scrubRef = useRef<HTMLDivElement | null>(null);

  const totalRef = useRef(total);
  totalRef.current = total;
  const fpsRef = useRef(fps);
  fpsRef.current = fps;
  const initialPct = scrubFraction(getTimelineSnapshot().playhead, total) * 100;

  useEffect(() => {
    let raf = 0;
    let lastTime = "";
    let lastDuration = "";
    let lastPct = -1;
    let lastAriaHundredths = -1;
    const tick = () => {
      const snap = getTimelineSnapshot();
      const totalNow = totalRef.current;
      const timeText = formatTimecode(snap.playhead);
      if (timecodeRef.current && timeText !== lastTime) {
        lastTime = timeText;
        timecodeRef.current.textContent = timeText;
      }
      const durationText = formatTimecode(totalNow);
      if (durationRef.current && durationText !== lastDuration) {
        lastDuration = durationText;
        durationRef.current.textContent = durationText;
      }
      const pct = scrubFraction(snap.playhead, totalNow) * 100;
      if (Math.abs(pct - lastPct) > 0.005) {
        lastPct = pct;
        if (fillRef.current) {
          fillRef.current.style.width = `${pct.toFixed(2)}%`;
        }
        if (thumbRef.current) {
          thumbRef.current.style.left = `${pct.toFixed(2)}%`;
        }
      }
      const hundredths = Math.round(snap.playhead * 100);
      if (scrubRef.current && hundredths !== lastAriaHundredths) {
        lastAriaHundredths = hundredths;
        scrubRef.current.setAttribute(
          "aria-valuenow",
          String(Math.round(snap.playhead * 100) / 100),
        );
        scrubRef.current.setAttribute("aria-valuetext", timeText);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  function seekClamped(time: number) {
    const totalNow = totalRef.current;
    timelineTransport.seek(Math.min(totalNow, Math.max(0, time)));
  }

  function beginScrub(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) {
      return;
    }
    const slider = scrubRef.current;
    if (!slider) {
      return;
    }
    event.preventDefault();
    const rect = slider.getBoundingClientRect();
    const seekAt = (clientX: number) => {
      timelineTransport.seek(
        scrubTimeAt(clientX, rect.left, rect.width, totalRef.current),
      );
    };
    seekAt(event.clientX);
    const onMove = (moveEvent: PointerEvent) => seekAt(moveEvent.clientX);
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function handleScrubKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const totalNow = totalRef.current;
    const frame = 1 / Math.max(1, fpsRef.current);
    const step = frame * (event.shiftKey ? 10 : 1);
    const current = getTimelineSnapshot().playhead;
    let next: number | null = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      next = current - step;
    } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      next = current + step;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = totalNow;
    }
    if (next === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    seekClamped(next);
  }

  return (
    <div className="transport">
      <div className="transport-left">
        <button
          className="icon-button"
          type="button"
          aria-label="В начало"
          title="В начало"
          onClick={() => timelineTransport.stopToStart()}
        >
          <SkipBack size={17} />
        </button>
        <button
          className="play-button"
          type="button"
          aria-label={playing ? "Пауза" : "Играть"}
          aria-pressed={playing}
          onClick={() => timelineTransport.togglePlay()}
        >
          {playing ? <Pause size={18} /> : <Play size={18} />}
        </button>
        <button
          className="icon-button"
          type="button"
          aria-label="В конец"
          title="В конец"
          onClick={() => timelineTransport.seekToEnd()}
        >
          <SkipForward size={17} />
        </button>
        <span className="mono timecode" ref={timecodeRef} data-testid="transport-timecode">
          00:00.000
        </span>
      </div>
      <div className="transport-scrub">
        <div
          ref={scrubRef}
          className="scrub-slider"
          role="slider"
          tabIndex={0}
          aria-label="Позиция воспроизведения"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={0}
          aria-valuetext="00:00.000"
          title="Позиция: ←/→ — кадр, Shift — 10 кадров, Home/End — начало/конец"
          onPointerDown={beginScrub}
          onKeyDown={handleScrubKeyDown}
        >
          <div className="scrub-track">
            <span
              className="scrub-fill"
              ref={fillRef}
              style={{ width: `${initialPct.toFixed(2)}%` }}
            />
            <span
              className="scrub-thumb"
              ref={thumbRef}
              style={{ left: `${initialPct.toFixed(2)}%` }}
            />
          </div>
        </div>
        <span className="mono muted" ref={durationRef} data-testid="transport-duration">
          {formatTimecode(total)}
        </span>
      </div>
      <div className="transport-right">
        <button
          className="icon-button"
          type="button"
          aria-label="Звук"
          title="Скоро"
          disabled
        >
          <Volume2 size={17} />
        </button>
        <button
          className="icon-button"
          type="button"
          aria-label="На весь экран"
          title="Скоро"
          disabled
        >
          <Maximize2 size={17} />
        </button>
      </div>
    </div>
  );
}
