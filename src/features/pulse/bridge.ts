import { useSyncExternalStore } from "react";
import { emptyDoc, type TimelineDoc } from "../timeline/types";
import type { PulseApplyDetail } from "./types";

export type TimelineSnapshot = {
  doc: TimelineDoc;
  selected: string[];
};

let snapshot: TimelineSnapshot = { doc: emptyDoc(), selected: [] };
const listeners = new Set<() => void>();

/** Called by Timeline whenever its document or selection changes. */
export function publishTimelineSnapshot(doc: TimelineDoc, selected: Iterable<string>): void {
  const nextSelected = [...selected];
  const previous = snapshot;
  if (
    previous.doc === doc &&
    previous.selected.length === nextSelected.length &&
    previous.selected.every((id, index) => id === nextSelected[index])
  ) {
    return;
  }
  snapshot = { doc, selected: nextSelected };
  for (const listener of [...listeners]) {
    listener();
  }
}

export function getTimelineSnapshot(): TimelineSnapshot {
  return snapshot;
}

export function subscribeTimeline(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTimelineSnapshot(): TimelineSnapshot {
  return useSyncExternalStore(subscribeTimeline, getTimelineSnapshot, getTimelineSnapshot);
}

/** Request a single-undo-step Pulse mutation from Timeline. */
export function dispatchPulseApply(detail: PulseApplyDetail): void {
  window.dispatchEvent(new CustomEvent<PulseApplyDetail>("lyree:pulse-apply", { detail }));
}
