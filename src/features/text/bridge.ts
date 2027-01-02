import { useRef, useSyncExternalStore } from "react";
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

/**
 * Selector subscription with a cached snapshot, so small HUD components only
 * re-render when the selected value actually changes (zoom edits, for example,
 * replace the document but leave BPM/duration untouched).
 */
export function useTimelineSelector<T>(
  selector: (current: Readonly<TimelineSnapshot>) => T,
  isEqual: (left: T, right: T) => boolean = Object.is,
): T {
  const selectorRef = useRef(selector);
  selectorRef.current = selector;
  const isEqualRef = useRef(isEqual);
  isEqualRef.current = isEqual;
  const cacheRef = useRef<{ initialized: boolean; value: T }>({
    initialized: false,
    value: undefined as T,
  });
  const getSelected = () => {
    const next = selectorRef.current(snapshot);
    if (
      !cacheRef.current.initialized ||
      !isEqualRef.current(cacheRef.current.value, next)
    ) {
      cacheRef.current = { initialized: true, value: next };
    }
    return cacheRef.current.value;
  };
  return useSyncExternalStore(subscribeTimeline, getSelected, getSelected);
}

/** Timeline BPM for the preview HUD (no re-render on zoom/playhead updates). */
export function useTimelineBpm(): number {
  return useTimelineSelector((current) => current.doc?.settings.bpm ?? 128);
}

/** Timeline frame rate for transport keyboard stepping. */
export function useTimelineFps(): number {
  return useTimelineSelector((current) => current.doc?.settings.fps ?? 30);
}

/** Furthest clip end used by the transport bar; 0 when the timeline is empty. */
export function useTimelineDuration(): number {
  return useTimelineSelector((current) => {
    const doc = current.doc;
    if (!doc || doc.clips.length === 0) {
      return 0;
    }
    let end = 0;
    for (const clip of doc.clips) {
      end = Math.max(end, clip.start + clip.duration);
    }
    return end;
  });
}

/**
 * Document reference narrowed to text-related slices. Zoom/transport settings
 * replace the document object but keep clips/tracks/lyrics references stable,
 * so the text inspector stays idle while zooming a 200-clip timeline.
 */
export function useTimelineTextDoc(): TimelineDoc | null {
  return useTimelineSelector(
    (current) => current.doc,
    (left, right) =>
      left === right ||
      (!!left &&
        !!right &&
        left.clips === right.clips &&
        left.tracks === right.tracks &&
        left.lyrics === right.lyrics),
  );
}

/**
 * Transport actions registered by the Timeline so the preview transport bar
 * can drive real playback without prop-drilling or re-rendering the shell.
 */
export type TimelineTransportActions = {
  togglePlay: () => void;
  stopToStart: () => void;
  seek: (time: number) => void;
  seekToEnd: () => void;
};

const NOOP_TRANSPORT: TimelineTransportActions = {
  togglePlay: () => undefined,
  stopToStart: () => undefined,
  seek: () => undefined,
  seekToEnd: () => undefined,
};

let transportActions: TimelineTransportActions = NOOP_TRANSPORT;

export function registerTimelineTransport(
  actions: TimelineTransportActions,
): () => void {
  transportActions = actions;
  return () => {
    if (transportActions === actions) {
      transportActions = NOOP_TRANSPORT;
    }
  };
}

export const timelineTransport = {
  togglePlay: () => transportActions.togglePlay(),
  stopToStart: () => transportActions.stopToStart(),
  seek: (time: number) => transportActions.seek(time),
  seekToEnd: () => transportActions.seekToEnd(),
};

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
