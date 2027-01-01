import { describe, expect, it } from "vitest";
import {
  createRng,
  deriveSeed,
  hashString,
  nextSeed,
  normalizeSeed,
} from "./random";

describe("pulse deterministic PRNG", () => {
  it("produces the same sequence for the same seed", () => {
    const a = createRng(4821);
    const b = createRng(4821);
    const first = Array.from({ length: 16 }, () => a.next());
    const second = Array.from({ length: 16 }, () => b.next());
    expect(first).toEqual(second);
    expect(first.every((value) => value >= 0 && value < 1)).toBe(true);
  });

  it("produces different sequences for different seeds", () => {
    const a = Array.from({ length: 8 }, (() => {
      const rng = createRng(1);
      return () => rng.next();
    })());
    const b = createRng(2);
    const second = Array.from({ length: 8 }, () => b.next());
    expect(a).not.toEqual(second);
  });

  it("hashes strings and derives seeds stably", () => {
    expect(hashString("lyree-x")).toBe(hashString("lyree-x"));
    expect(hashString("lyree-x")).not.toBe(hashString("lyree-y"));
    expect(deriveSeed(4821, "cuts")).toBe(deriveSeed(4821, "cuts"));
    expect(deriveSeed(4821, "cuts")).not.toBe(deriveSeed(4821, "shots"));
    expect(nextSeed(4821)).toBe(4822);
  });

  it("normalizes negative, fractional and string seeds", () => {
    expect(normalizeSeed(-12)).toBe(12);
    expect(normalizeSeed(12.9)).toBe(12);
    expect(normalizeSeed("4821")).toBe(4821);
    expect(normalizeSeed("abc")).toBe(hashString("abc"));
    expect(normalizeSeed(Number.NaN)).toBe(0);
  });

  it("shuffles deterministically without mutating the source", () => {
    const source = [1, 2, 3, 4, 5, 6];
    const first = createRng(7).shuffle(source);
    const second = createRng(7).shuffle(source);
    expect(first).toEqual(second);
    expect(source).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
