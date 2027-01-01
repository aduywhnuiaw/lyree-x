/**
 * Cooperative guard for long-running export/render work.
 *
 * The in-app updater must never restart the app while an export or render is
 * running. Export code (Stage 10) marks its active work here:
 *
 *   const done = beginRenderActivity("export");
 *   try { ... } finally { done(); }
 *
 * Any number of activities can overlap; the app is busy while at least one is
 * active. Ending an activity twice is a no-op.
 */
export type RenderActivityKind = "export" | "render" | "transcode";

type ActivityListener = (busy: boolean, kinds: RenderActivityKind[]) => void;

const active = new Map<string, RenderActivityKind>();
const listeners = new Set<ActivityListener>();
let sequence = 0;

function snapshotKinds(): RenderActivityKind[] {
  return [...new Set(active.values())];
}

function notify(): void {
  const busy = active.size > 0;
  const kinds = snapshotKinds();
  for (const listener of listeners) {
    listener(busy, kinds);
  }
}

export function beginRenderActivity(
  kind: RenderActivityKind = "export",
  id?: string,
): () => void {
  const key = id ?? `${kind}-${++sequence}`;
  active.set(key, kind);
  notify();
  let ended = false;
  return () => {
    if (ended) {
      return;
    }
    ended = true;
    if (active.delete(key)) {
      notify();
    }
  };
}

export function isRenderBusy(): boolean {
  return active.size > 0;
}

export function activeRenderKinds(): RenderActivityKind[] {
  return snapshotKinds();
}

export function subscribeRenderActivity(listener: ActivityListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function renderActivityLabel(kinds: RenderActivityKind[]): string | null {
  if (kinds.includes("export")) {
    return "экспорт";
  }
  if (kinds.includes("render")) {
    return "рендер";
  }
  if (kinds.includes("transcode")) {
    return "перекодирование";
  }
  return null;
}

/** Test-only helper: clears active activities and notifies subscribers. */
export function resetRenderActivityForTests(): void {
  active.clear();
  notify();
}
