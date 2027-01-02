import { describe, expect, it } from "vitest";
import {
  disposeLiveSamples,
  retainLiveSample,
  type LiveFrameSample,
} from "./frameCache";

type FakeSample = { id: number; closed: boolean; close: () => void };

function makeSample(id: number): FakeSample {
  const sample: FakeSample = {
    id,
    closed: false,
    close() {
      sample.closed = true;
    },
  };
  return sample;
}

function entry(sample: FakeSample): LiveFrameSample<FakeSample> {
  return { sample, source: {} as CanvasImageSource };
}

describe("live frame sample cache", () => {
  it("keeps both frames of a same-path transition alive", () => {
    const cache = new Map<string, LiveFrameSample<FakeSample>[]>();
    const from = makeSample(1);
    const to = makeSample(2);
    retainLiveSample(cache, "same.mp4", entry(from));
    retainLiveSample(cache, "same.mp4", entry(to));
    expect(cache.get("same.mp4")?.map((item) => item.sample.id)).toEqual([1, 2]);
    expect(from.closed).toBe(false);
    expect(to.closed).toBe(false);
  });

  it("evicts and closes only the oldest sample beyond capacity", () => {
    const cache = new Map<string, LiveFrameSample<FakeSample>[]>();
    const one = makeSample(1);
    const two = makeSample(2);
    const three = makeSample(3);
    retainLiveSample(cache, "a.mp4", entry(one));
    retainLiveSample(cache, "a.mp4", entry(two));
    retainLiveSample(cache, "a.mp4", entry(three));
    expect(one.closed).toBe(true);
    expect(two.closed).toBe(false);
    expect(three.closed).toBe(false);
    expect(cache.get("a.mp4")?.map((item) => item.sample.id)).toEqual([2, 3]);
  });

  it("keeps caches independent per media path", () => {
    const cache = new Map<string, LiveFrameSample<FakeSample>[]>();
    const a1 = makeSample(1);
    const a2 = makeSample(2);
    const b1 = makeSample(3);
    retainLiveSample(cache, "a.mp4", entry(a1));
    retainLiveSample(cache, "a.mp4", entry(a2));
    retainLiveSample(cache, "b.mp4", entry(b1));
    expect(a1.closed).toBe(false);
    expect(a2.closed).toBe(false);
    expect(b1.closed).toBe(false);
    expect(cache.get("a.mp4")).toHaveLength(2);
    expect(cache.get("b.mp4")).toHaveLength(1);
  });

  it("does not duplicate or close the same sample reference twice", () => {
    const cache = new Map<string, LiveFrameSample<FakeSample>[]>();
    const sample = makeSample(1);
    retainLiveSample(cache, "a.mp4", entry(sample));
    retainLiveSample(cache, "a.mp4", entry(sample));
    expect(cache.get("a.mp4")).toHaveLength(1);
    expect(sample.closed).toBe(false);
  });

  it("disposes every retained sample", () => {
    const cache = new Map<string, LiveFrameSample<FakeSample>[]>();
    const one = makeSample(1);
    const two = makeSample(2);
    const three = makeSample(3);
    retainLiveSample(cache, "a.mp4", entry(one));
    retainLiveSample(cache, "b.mp4", entry(two));
    retainLiveSample(cache, "b.mp4", entry(three));
    disposeLiveSamples(cache);
    expect(one.closed).toBe(true);
    expect(two.closed).toBe(true);
    expect(three.closed).toBe(true);
    expect(cache.size).toBe(0);
  });
});
