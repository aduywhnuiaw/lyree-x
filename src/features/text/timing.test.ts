import { describe, expect, it } from "vitest";
import {
  computeLineAnimState,
  computeWordAnimState,
  isWordLevelAnimation,
} from "./animations";
import {
  clamp,
  clamp01,
  easeInOutCubic,
  easeOutBack,
  easeOutBounce,
  easeOutCubic,
  easeOutQuint,
  glitchStrength,
  hash01,
  karaokeActivePulse,
  karaokeFraction,
  lineEnvelope,
  typewriterReveal,
} from "./timing";

describe("easings & helpers", () => {
  it("clamps values", () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-5, 0, 3)).toBe(0);
    expect(clamp01(Number.NaN)).toBe(0);
    expect(clamp01(0.5)).toBe(0.5);
  });

  it("keeps easing endpoints exact", () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutQuint(0)).toBe(0);
    expect(easeOutQuint(1)).toBe(1);
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeOutBounce(0)).toBe(0);
    expect(easeOutBounce(1)).toBeCloseTo(1, 6);
    expect(easeOutBack(0)).toBeCloseTo(0, 10);
    expect(easeOutBack(1)).toBeCloseTo(1, 10);
  });

  it("overshoots with easeOutBack between 0 and 1", () => {
    let peak = 0;
    for (let step = 1; step <= 20; step += 1) {
      peak = Math.max(peak, easeOutBack(step / 20));
    }
    expect(peak).toBeGreaterThan(1.05);
  });

  it("produces deterministic hash values in [0, 1)", () => {
    const a = hash01(7, 3);
    expect(a).toBe(hash01(7, 3));
    for (let index = 0; index < 20; index += 1) {
      const value = hash01(index, index * 3 + 1);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
    expect(hash01(1, 1)).not.toBe(hash01(1, 2));
  });
});

describe("lineEnvelope lead-in / lead-out", () => {
  it("extends visibility by leadIn and leadOut", () => {
    const hiddenBefore = lineEnvelope(2, 4, 1.49, 0.5, 1, 0.4);
    expect(hiddenBefore.visible).toBe(false);
    expect(hiddenBefore.exit).toBe(0);

    const atStart = lineEnvelope(2, 4, 1.5, 0.5, 1, 0.4);
    expect(atStart.visible).toBe(true);
    expect(atStart.entrance).toBe(0);
    expect(atStart.exit).toBe(1);

    const midEntrance = lineEnvelope(2, 4, 1.7, 0.5, 1, 0.4);
    expect(midEntrance.entrance).toBeCloseTo(0.5, 6);

    const sung = lineEnvelope(2, 4, 2, 0.5, 1, 0.4);
    expect(sung.entrance).toBe(1);
    expect(sung.exit).toBe(1);

    const midExit = lineEnvelope(2, 4, 4.5, 0.5, 1, 0.4);
    expect(midExit.visible).toBe(true);
    expect(midExit.exit).toBeCloseTo(0.5, 6);

    const hiddenAfter = lineEnvelope(2, 4, 5, 0.5, 1, 0.4);
    expect(hiddenAfter.visible).toBe(false);
  });

  it("hides right at end when leadOut is zero", () => {
    expect(lineEnvelope(1, 2, 1.99, 0, 0, 0.3).visible).toBe(true);
    expect(lineEnvelope(1, 2, 1.99, 0, 0, 0.3).exit).toBe(1);
    expect(lineEnvelope(1, 2, 2, 0, 0, 0.3).visible).toBe(false);
  });

  it("finishes the entrance before start when leadIn covers the duration", () => {
    const envelope = lineEnvelope(2, 4, 1.6, 0.8, 0, 0.4);
    expect(envelope.entrance).toBeCloseTo(1, 6);
    expect(envelope.animTime).toBeCloseTo(2.4, 6);
  });

  it("treats negative or non-finite lead values as zero", () => {
    const envelope = lineEnvelope(2, 4, 1.99, -1, Number.NaN, 0.4);
    expect(envelope.visible).toBe(false);
    expect(lineEnvelope(2, 4, 2, -1, Number.NaN, 0.4).visible).toBe(true);
  });
});

describe("karaoke & typewriter timing", () => {
  it("wipes karaoke fill across the word and fills instantly in fill mode", () => {
    expect(karaokeFraction(1, 2, 0.9, "wipe")).toBe(0);
    expect(karaokeFraction(1, 2, 1, "wipe")).toBe(0);
    expect(karaokeFraction(1, 2, 1.25, "wipe")).toBeCloseTo(0.25, 6);
    expect(karaokeFraction(1, 2, 2, "wipe")).toBe(1);
    expect(karaokeFraction(1, 2, 5, "wipe")).toBe(1);

    expect(karaokeFraction(1, 2, 0.99, "fill")).toBe(0);
    expect(karaokeFraction(1, 2, 1, "fill")).toBe(1);
    expect(karaokeFraction(1, 2, 1.01, "fill")).toBe(1);
  });

  it("pulses only while the word is being sung", () => {
    expect(karaokeActivePulse(1, 2, 0.99)).toBe(0);
    expect(karaokeActivePulse(1, 2, 1)).toBeCloseTo(0, 6);
    expect(karaokeActivePulse(1, 2, 1.5)).toBeCloseTo(1, 6);
    expect(karaokeActivePulse(1, 2, 2)).toBeCloseTo(0, 6);
    expect(karaokeActivePulse(1, 2, 2.01)).toBe(0);
  });

  it("reveals typewriter characters during the word window", () => {
    const text = "хочу";
    expect(typewriterReveal(text, 1, 3, 0.99, 0.4)).toBe(0);
    expect(typewriterReveal(text, 1, 3, 1, 0.4)).toBe(0);
    expect(typewriterReveal(text, 1, 3, 1.1, 0.4)).toBe(1);
    expect(typewriterReveal(text, 1, 3, 1.2, 0.4)).toBe(2);
    expect(typewriterReveal(text, 1, 3, 1.39, 0.4)).toBe(3);
    expect(typewriterReveal(text, 1, 3, 1.4, 0.4)).toBe(4);
    expect(typewriterReveal(text, 1, 3, 99, 0.4)).toBe(4);
  });

  it("caps typewriter speed by animationDuration for long words", () => {
    const text = "abcdefgh";
    const start = 1;
    const end = 5;
    expect(typewriterReveal(text, start, end, start + 0.05, 0.4)).toBe(1);
    expect(typewriterReveal(text, start, end, start + 0.2, 0.4)).toBe(4);
    expect(typewriterReveal(text, start, end, start + 0.4, 0.4)).toBe(8);
    // Short words finish inside their own duration.
    expect(typewriterReveal("ab", 1, 1.1, 1.05, 0.4)).toBe(1);
    expect(typewriterReveal("ab", 1, 1.1, 1.1, 0.4)).toBe(2);
  });
});

describe("glitch strength", () => {
  it("decays the entrance burst and pulses on word starts", () => {
    expect(glitchStrength(1, 1, 1, 0.5, [])).toBeCloseTo(1, 6);
    expect(glitchStrength(1.25, 1.25, 1, 0.5, [])).toBeLessThan(0.5);
    expect(glitchStrength(1.6, 1.6, 1, 0.5, [])).toBe(0);
    expect(glitchStrength(3, 3, 1, 0.5, [3, 5])).toBeGreaterThanOrEqual(0.94);
    expect(glitchStrength(3.08, 3.08, 1, 0.5, [3, 5])).toBeGreaterThan(0.4);
    expect(glitchStrength(3.3, 3.3, 1, 0.5, [3, 5])).toBe(0);
  });

  it("respects lead-in shifted animTime for the entrance burst", () => {
    // time 0.5 + leadIn 0.5 = 1.0; line starts at 1 => the burst starts with the pre-roll.
    expect(glitchStrength(0.5, 1.0, 1, 0.5, [])).toBe(1);
    // Later in the pre-roll the burst has already decayed.
    expect(glitchStrength(0.8, 1.3, 1, 0.5, [])).toBeGreaterThan(0);
    expect(glitchStrength(0.8, 1.3, 1, 0.5, [])).toBeLessThan(0.2);
  });
});

describe("line animation states", () => {
  const envelope = {
    visible: true,
    entrance: 0.5,
    exit: 0.8,
    animTime: 0.5,
  };

  it("identifies word-level animations", () => {
    expect(isWordLevelAnimation("pop")).toBe(true);
    expect(isWordLevelAnimation("bounce")).toBe(true);
    expect(isWordLevelAnimation("fade")).toBe(false);
    expect(isWordLevelAnimation("karaoke")).toBe(false);
  });

  it("fade ramps alpha with the entrance and exit", () => {
    const state = computeLineAnimState("fade", envelope, 1, 0.4, 1.2, [1, 2], false);
    expect(state.alpha).toBeCloseTo(easeOutCubic(0.5) * 0.8, 6);
    expect(state.offsetY).toBe(0);
    const done = computeLineAnimState(
      "fade",
      { ...envelope, entrance: 1, exit: 1 },
      1,
      0.4,
      2,
      [1],
      false,
    );
    expect(done.alpha).toBe(1);
  });

  it("slide moves upward in em and settles at zero", () => {
    const early = computeLineAnimState(
      "slide",
      { ...envelope, entrance: 0, exit: 1 },
      1,
      0.4,
      1,
      [1],
      false,
    );
    expect(early.offsetY).toBeCloseTo(0.55, 6);
    expect(early.alpha).toBe(0);
    const mid = computeLineAnimState("slide", { ...envelope, entrance: 0.5, exit: 1 }, 1, 0.4, 1, [1], false);
    expect(mid.offsetY).toBeCloseTo(0.55 * (1 - easeOutCubic(0.5)), 6);
    const done = computeLineAnimState("slide", { ...envelope, entrance: 1, exit: 1 }, 1, 0.4, 1, [1], false);
    expect(done.offsetY).toBeCloseTo(0, 6);
    expect(done.alpha).toBe(1);
  });

  it("glitch exposes a decaying strength and never drops below partial alpha during entrance", () => {
    const state = computeLineAnimState(
      "glitch",
      { ...envelope, entrance: 0, exit: 1, animTime: 1 },
      1,
      0.5,
      1,
      [1.2],
      false,
    );
    expect(state.glitch).toBeCloseTo(1, 6);
    expect(state.alpha).toBeCloseTo(0.25, 6);
    const wordBurst = computeLineAnimState(
      "glitch",
      { ...envelope, entrance: 1, exit: 1, animTime: 3 },
      1,
      0.5,
      2,
      [2],
      false,
    );
    expect(wordBurst.glitch).toBeGreaterThan(0.8);
  });

  it("word-level animations leave alpha to the words", () => {
    const pop = computeLineAnimState("pop", envelope, 1, 0.4, 1.2, [1], false);
    expect(pop.alpha).toBe(0.8);
    expect(pop.offsetY).toBe(0);
    const bounce = computeLineAnimState("bounce", envelope, 1, 0.4, 1.2, [1], false);
    expect(bounce.alpha).toBe(0.8);
  });

  it("reduced motion disables transforms and glitch", () => {
    const state = computeLineAnimState("slide", { ...envelope, exit: 0.6 }, 1, 0.4, 1, [1], true);
    expect(state).toEqual({ alpha: 0.6, offsetX: 0, offsetY: 0, scale: 1, glitch: 0 });
    const glitch = computeLineAnimState("glitch", envelope, 1, 0.4, 1, [1], true);
    expect(glitch.glitch).toBe(0);
  });
});

describe("word animation states", () => {
  const baseArgs = {
    animation: "pop" as const,
    wordText: "хочу",
    wordStart: 2,
    wordEnd: 3,
    time: 2,
    animTime: 2,
    animationDuration: 0.4,
    reducedMotion: false,
  };

  it("pop scales from 0.5 with a back overshoot and settles at 1", () => {
    const before = computeWordAnimState({ ...baseArgs, time: 1.99, animTime: 1.99 });
    expect(before.visible).toBe(false);
    expect(before.alpha).toBe(0);

    const start = computeWordAnimState(baseArgs);
    expect(start.visible).toBe(true);
    expect(start.alpha).toBe(0);
    expect(start.scale).toBeCloseTo(0.5, 6);

    const mid = computeWordAnimState({ ...baseArgs, time: 2.2, animTime: 2.2 });
    expect(mid.alpha).toBeGreaterThan(0.5);
    expect(mid.scale).toBeGreaterThan(0.7);

    const end = computeWordAnimState({ ...baseArgs, time: 2.4, animTime: 2.4 });
    expect(end.alpha).toBe(1);
    expect(end.scale).toBeCloseTo(1, 6);
  });

  it("uses animTime (lead-in shifted) for pop so words can pre-roll", () => {
    const prerolled = computeWordAnimState({ ...baseArgs, time: 1.9, animTime: 2.3 });
    expect(prerolled.visible).toBe(true);
    expect(prerolled.alpha).toBeGreaterThan(0.5);
  });

  it("bounce drops from above with an ease-out bounce", () => {
    const before = computeWordAnimState({ ...baseArgs, animation: "bounce", time: 1.9, animTime: 1.9 });
    expect(before.visible).toBe(false);
    const start = computeWordAnimState({ ...baseArgs, animation: "bounce", time: 2, animTime: 2 });
    expect(start.offsetY).toBeCloseTo(-0.9, 6);
    expect(start.alpha).toBe(0);
    const end = computeWordAnimState({ ...baseArgs, animation: "bounce", time: 2.55, animTime: 2.55 });
    expect(end.offsetY).toBeCloseTo(0, 4);
    expect(end.alpha).toBe(1);
    const mid = computeWordAnimState({ ...baseArgs, animation: "bounce", time: 2.15, animTime: 2.15 });
    expect(mid.offsetY).toBeLessThan(0);
    expect(mid.offsetY).toBeGreaterThan(-0.9);
  });

  it("typewriter reveals characters from real time, not the pre-roll", () => {
    const args = {
      ...baseArgs,
      animation: "typewriter" as const,
      animationDuration: 0.4,
      wordStart: 1,
      wordEnd: 3,
    };
    expect(computeWordAnimState({ ...args, time: 0.9, animTime: 1.1 }).visible).toBe(false);
    const partial = computeWordAnimState({ ...args, time: 1.1, animTime: 1.3 });
    expect(partial.visible).toBe(true);
    expect(partial.revealChars).toBe(1);
    const full = computeWordAnimState({ ...args, time: 1.5, animTime: 1.7 });
    expect(full.revealChars).toBe(4);
  });

  it("leaves line-level animations fully visible per word", () => {
    for (const animation of ["fade", "slide", "karaoke", "glitch", "none"] as const) {
      const state = computeWordAnimState({ ...baseArgs, animation, time: 1, animTime: 1 });
      expect(state.visible).toBe(true);
      expect(state.alpha).toBe(1);
      expect(state.scale).toBe(1);
      expect(state.revealChars).toBeNull();
    }
  });

  it("shows all words instantly under reduced motion", () => {
    const state = computeWordAnimState({
      ...baseArgs,
      animation: "pop",
      time: 1,
      animTime: 1,
      reducedMotion: true,
    });
    expect(state.visible).toBe(true);
    expect(state.alpha).toBe(1);
    expect(state.scale).toBe(1);
  });
});
