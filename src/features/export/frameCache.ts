/**
 * Keeps a small number of decoded video samples alive per media path.
 *
 * A transition between two clips that reference the same media file asks the
 * frame provider for two samples of that path before drawing them together.
 * Closing the previous sample immediately (the old behaviour) invalidated the
 * first frame and made `drawImage` throw "The VideoFrame has been closed".
 * Retaining the two most recent samples keeps both sides of the transition
 * valid while still bounding decoded-frame memory.
 */
export const MAX_LIVE_SAMPLES_PER_PATH = 2;

export type LiveFrameSample<T extends { close: () => void } = { close: () => void }> = {
  sample: T;
  source: CanvasImageSource;
};

export function retainLiveSample<T extends { close: () => void }>(
  cache: Map<string, LiveFrameSample<T>[]>,
  path: string,
  entry: LiveFrameSample<T>,
  maxLive: number = MAX_LIVE_SAMPLES_PER_PATH,
): void {
  const limit = Math.max(1, Math.floor(maxLive));
  const live = cache.get(path) ?? [];
  if (!live.some((existing) => existing.sample === entry.sample)) {
    live.push(entry);
  }
  while (live.length > limit) {
    const evicted = live.shift();
    if (evicted && evicted.sample !== entry.sample) {
      evicted.sample.close();
    }
  }
  cache.set(path, live);
}

export function disposeLiveSamples<T extends { close: () => void }>(
  cache: Map<string, LiveFrameSample<T>[]>,
): void {
  for (const live of cache.values()) {
    for (const entry of live) {
      entry.sample.close();
    }
  }
  cache.clear();
}
