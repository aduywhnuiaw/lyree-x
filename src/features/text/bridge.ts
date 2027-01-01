import { useSyncExternalStore } from "react";
import type { TimelineDoc } from "../timeline/types";
import type { TextLineTiming } from "./types";

/**
 * Lightweight bridge between the Timeline (owner of the document, playhead and
 * transport) and the text preview. The preview reads the mutable snapshot
 * inside its requestAnimationFrame loop, so playback never triggers React
 * re-renders. Only document/transport changes notify React subscribers.
 */
export type TimelineSnapshot = {
  doc: TimelineDoc | null;
  playhead: number;
  playing: boolean;
  /** Increments whenever the timeline document reference changes. */
  docVersion: number;
};

const snapshot: TimelineSnapshot = {
  doc: null,
  playhead: 0,
  playing: false,
  docVersion: 0,
};

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getTimelineSnapshot(): Readonly<TimelineSnapshot> {
  return snapshot;
}

export function publishTimelineDoc(doc: TimelineDoc): void {
  if (snapshot.doc === doc) {
    return;
  }
  snapshot.doc = doc;
  snapshot.docVersion += 1;
  notify();
}

export function publishTimelinePlayhead(time: number): void {
  snapshot.playhead = Number.isFinite(time) ? Math.max(0, time) : 0;
}

export function publishTimelinePlaying(playing: boolean): void {
  if (snapshot.playing === playing) {
    return;
  }
  snapshot.playing = playing;
  notify();
}

export function subscribeTimeline(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTimelineDoc(): TimelineDoc | null {
  return useSyncExternalStore(
    subscribeTimeline,
    () => snapshot.doc,
    () => null,
  );
}

export function useTimelinePlaying(): boolean {
  return useSyncExternalStore(
    subscribeTimeline,
    () => snapshot.playing,
    () => false,
  );
}

// External lyric lines (Stage 5 integration): when set, they take precedence
// over timeline text clips. They use absolute project seconds.
let externalLyricLines: TextLineTiming[] | null = null;
let externalVersion = 0;

export function setExternalLyricLines(lines: TextLineTiming[] | null): void {
  externalLyricLines = lines && lines.length > 0 ? lines : null;
  externalVersion += 1;
}

export function getExternalLyricLines(): TextLineTiming[] | null {
  return externalLyricLines;
}

export function getExternalVersion(): number {
  return externalVersion;
}

/** Requests the timeline to update a text clip (text/style). */
export function requestTextClipUpdate(patch: {
  clipId: string;
  text?: string;
  textStyle?: string;
}): void {
  if (typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(new CustomEvent("lyree:text-clip-update", { detail: patch }));
}

/**
 * Requests the timeline to update a Stage 5 lyric line's text (the timeline
 * retimes the line's words proportionally and syncs linked text clips).
 */
export function requestLyricLineUpdate(patch: { lineId: string; text: string }): void {
  if (typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(new CustomEvent("lyree:lyric-line-update", { detail: patch }));
}
