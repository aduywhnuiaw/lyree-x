/** Deterministic PRNG helpers for Pulse. No Math.random / Date.now here. */

export type PulseRng = {
  /** Uniform float in [0, 1). */
  next: () => number;
  /** Uniform float in [min, max). */
  range: (min: number, max: number) => number;
  /** Uniform integer in [0, maxExclusive). */
  int: (maxExclusive: number) => number;
  /** Deterministic Fisher–Yates copy of an array. */
  shuffle: <T>(items: readonly T[]) => T[];
  /** Deterministic pick from a non-empty array. */
  pick: <T>(items: readonly T[]) => T;
};

const UINT32 = 0xffffffff;

export function hashString(input: string): number {
  // FNV-1a 32-bit, with a final avalanche so short names spread well.
  let hash = 2166136261 >>> 0;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x7feb352d);
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x846ca68b);
  hash ^= hash >>> 16;
  return hash >>> 0;
}

/** Normalize any numeric/string seed into an unsigned 32-bit integer. */
export function normalizeSeed(seed: number | string): number {
  if (typeof seed === "string") {
    const numeric = Number(seed.trim());
    if (seed.trim() !== "" && Number.isFinite(numeric)) {
      return normalizeSeed(numeric);
    }
    return hashString(seed);
  }
  if (!Number.isFinite(seed)) {
    return 0;
  }
  return Math.floor(Math.abs(seed)) >>> 0;
}

/** Combine a seed with a salt into a new unsigned 32-bit seed. */
export function deriveSeed(seed: number | string, salt: string | number): number {
  const base = normalizeSeed(seed);
  const mixed = hashString(`${base}:${String(salt)}`);
  return ((base ^ mixed) + 0x9e3779b9) >>> 0;
}

function mulberry32(initial: number): () => number {
  let state = initial >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function createRng(seed: number | string): PulseRng {
  const next = mulberry32(normalizeSeed(seed) || 0x9e3779b9);
  return {
    next,
    range: (min, max) => min + (max - min) * next(),
    int: (maxExclusive) => Math.floor(next() * Math.max(1, maxExclusive)) % Math.max(1, maxExclusive),
    shuffle: <T,>(items: readonly T[]): T[] => {
      const copy = [...items];
      for (let index = copy.length - 1; index > 0; index -= 1) {
        const swap = Math.floor(next() * (index + 1));
        [copy[index], copy[swap]] = [copy[swap], copy[index]];
      }
      return copy;
    },
    pick: <T,>(items: readonly T[]): T => items[Math.floor(next() * items.length) % items.length],
  };
}

/** Next variant seed (deterministic increment wrapped to 32 bits). */
export function nextSeed(seed: number, step = 1): number {
  return (normalizeSeed(seed) + Math.floor(step)) >>> 0;
}

/** Fresh random seed for the UI "new seed" button only (not used by generator). */
export function randomSeed(): number {
  return Math.floor(Math.random() * 900000) + 1000;
}

export { UINT32 };
