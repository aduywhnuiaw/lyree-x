import { useSyncExternalStore } from "react";
import { emptyLyrics, type LyricsDoc } from "./model";

export type LyricsLoopRange = { start: number; end: number };

export type LyricsSection = {
  start: number;
  end: number;
  label: string;
  energy?: number;
};

export type LyricsSnapshot = {
  lyrics: LyricsDoc;
  selectedLineId: string | null;
  /** Onsets mapped from media time into timeline time. */
  timelineOnsets: number[];
  /** Analysis sections mapped into timeline time. */
  sections: LyricsSection[];
  linkedLineIds: string[];
  /** Project frame rate used for frame-based time input (e.g. "30f"). */
  fps: number;
};

export type LyricsUpdateOptions = {
  /** Create timeline text clips for lines that do not have one yet. */
  createClips?: boolean;
};

export type LyricsActions = {
  updateLyrics: (
    updater: (doc: LyricsDoc) => LyricsDoc,
    options?: LyricsUpdateOptions,
  ) => void;
  replaceLyrics: (doc: LyricsDoc, options?: LyricsUpdateOptions) => void;
  selectLine: (lineId: string | null) => void;
  seek: (time: number) => void;
  getPlayhead: () => number;
  isPlaying: () => boolean;
  /** Loop the given range and make sure playback is running inside it. */
  playRange: (start: number, end: number) => void;
  /** Pause playback and clear the temporary loop range. */
  stop: () => void;
  setLoopRange: (range: LyricsLoopRange | null) => void;
};

const EMPTY_SNAPSHOT: LyricsSnapshot = {
  lyrics: emptyLyrics(),
  selectedLineId: null,
  timelineOnsets: [],
  sections: [],
  linkedLineIds: [],
  fps: 30,
};

const NOOP_ACTIONS: LyricsActions = {
  updateLyrics: () => undefined,
  replaceLyrics: () => undefined,
  selectLine: () => undefined,
  seek: () => undefined,
  getPlayhead: () => 0,
  isPlaying: () => false,
  playRange: () => undefined,
  stop: () => undefined,
  setLoopRange: () => undefined,
};

let snapshot: LyricsSnapshot = EMPTY_SNAPSHOT;
let actions: LyricsActions = NOOP_ACTIONS;
const listeners = new Set<() => void>();

function arraysEqual(a: readonly number[], b: readonly number[]): boolean {
  if (a === b) {
    return true;
  }
  if (a.length !== b.length) {
    return false;
  }
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) {
      return false;
    }
  }
  return true;
}

function stringsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) {
    return true;
  }
  if (a.length !== b.length) {
    return false;
  }
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) {
      return false;
    }
  }
  return true;
}

function sectionsEqual(
  a: readonly LyricsSection[],
  b: readonly LyricsSection[],
): boolean {
  if (a === b) {
    return true;
  }
  if (a.length !== b.length) {
    return false;
  }
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (
      left.start !== right.start ||
      left.end !== right.end ||
      left.label !== right.label ||
      left.energy !== right.energy
    ) {
      return false;
    }
  }
  return true;
}

export function getLyricsSnapshot(): LyricsSnapshot {
  return snapshot;
}

export function publishLyricsSnapshot(next: Partial<LyricsSnapshot>): void {
  const merged: LyricsSnapshot = {
    lyrics: next.lyrics ?? snapshot.lyrics,
    selectedLineId:
      next.selectedLineId !== undefined ? next.selectedLineId : snapshot.selectedLineId,
    timelineOnsets: next.timelineOnsets ?? snapshot.timelineOnsets,
    sections: next.sections ?? snapshot.sections,
    linkedLineIds: next.linkedLineIds ?? snapshot.linkedLineIds,
    fps: next.fps ?? snapshot.fps,
  };
  const same =
    merged.lyrics === snapshot.lyrics &&
    merged.selectedLineId === snapshot.selectedLineId &&
    arraysEqual(merged.timelineOnsets, snapshot.timelineOnsets) &&
    sectionsEqual(merged.sections, snapshot.sections) &&
    stringsEqual(merged.linkedLineIds, snapshot.linkedLineIds) &&
    merged.fps === snapshot.fps;
  if (same) {
    return;
  }
  snapshot = merged;
  for (const listener of [...listeners]) {
    listener();
  }
}

export function subscribeLyrics(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function registerLyricsActions(next: LyricsActions): () => void {
  actions = next;
  return () => {
    if (actions === next) {
      actions = NOOP_ACTIONS;
    }
  };
}

export const lyricsActions = {
  updateLyrics: (
    updater: (doc: LyricsDoc) => LyricsDoc,
    options?: LyricsUpdateOptions,
  ) => actions.updateLyrics(updater, options),
  replaceLyrics: (doc: LyricsDoc, options?: LyricsUpdateOptions) =>
    actions.replaceLyrics(doc, options),
  selectLine: (lineId: string | null) => actions.selectLine(lineId),
  seek: (time: number) => actions.seek(time),
  getPlayhead: () => actions.getPlayhead(),
  isPlaying: () => actions.isPlaying(),
  playRange: (start: number, end: number) => actions.playRange(start, end),
  stop: () => actions.stop(),
  setLoopRange: (range: LyricsLoopRange | null) => actions.setLoopRange(range),
};

export function useLyricsSnapshot(): LyricsSnapshot {
  return useSyncExternalStore(subscribeLyrics, getLyricsSnapshot, getLyricsSnapshot);
}
