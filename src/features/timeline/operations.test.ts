import { describe, expect, it } from "vitest";
import { normalizeLyrics, type LyricsDoc } from "../lyrics/model";
import {
  addMarkerAt,
  addOverlayEffect,
  activeOverlaysAt,
  alignClips,
  analysisSectionsInTimeline,
  clearInOutPoints,
  clipHasEffectAdjustments,
  clipSpeed,
  defaultOverlayRange,
  deleteClips,
  expandSelectionWithGroups,
  fitToSection,
  groupClips,
  inOutRange,
  layoutOverlayEffects,
  maxTransitionOverlap,
  moveClips,
  nextClipOnTrack,
  normalizeClip,
  normalizeClipEffects,
  normalizeTimelineDoc,
  overlayKindEnabled,
  overlapRegions,
  quantizeClips,
  regroupClips,
  removeClipTransition,
  removeMarkerById,
  removeOverlayEffect,
  renameMarker,
  resetClipEffects,
  rippleDelete,
  rippleTrimClip,
  selectionRange,
  setClipEffects,
  setClipVolume,
  setInPoint,
  setLoopRegion,
  setLoopRegionFromContext,
  setOutPoint,
  setOverlayEffect,
  setTrackHeight,
  slipClips,
  splitClipAt,
  toggleOverlayKind,
  ungroupClips,
  unlinkClipLink,
  updateClipTransition,
  validLoopRegion,
  type ClipEffectsPatch,
} from "./operations";
import {
  FX_LANE_HEIGHT,
  LANE_HEIGHT,
  MIN_TRACK_HEIGHT,
  MAX_TRACK_HEIGHT,
  defaultTracks,
  emptyDoc,
  stressDoc,
  totalTracksHeight,
  trackHeight,
  trackOffsets,
  type Clip,
} from "./types";

type Doc = ReturnType<typeof emptyDoc>;
type Analysis = NonNullable<Doc["analysis"]>;

function makeClip(partial: Partial<Clip> & Pick<Clip, "id" | "trackId" | "kind">): Clip {
  return {
    name: partial.id,
    start: 0,
    duration: 2,
    offset: 0,
    ...partial,
  };
}

function docWith(clips: Clip[], mutate?: (doc: Doc) => void): Doc {
  const doc = emptyDoc();
  doc.clips = clips;
  mutate?.(doc);
  return doc;
}

function analysisWith(
  sections: { start: number; end: number; label: string; energy: number }[],
): Analysis {
  return {
    bpm: 120,
    confidence: 0.9,
    offset: 0,
    beatsPerBar: 4,
    duration: 60,
    beats: [],
    downbeats: [],
    onsets: [],
    energy: [],
    sections,
  };
}

describe("normalization and backward compatibility", () => {
  it("fills Stage 9 defaults on an old Stage 3 document", () => {
    const old = {
      version: 1,
      tracks: [
        { id: "text", name: "Text", kind: "text", muted: false, solo: false, locked: false, hidden: false },
        { id: "video", name: "Video", kind: "video", muted: false, solo: false, locked: false, hidden: false },
        { id: "audio", name: "Audio", kind: "audio", muted: false, solo: false, locked: false, hidden: false },
      ],
      clips: [
        { id: "c1", trackId: "video", kind: "video", name: "Clip", start: 1, duration: 2, offset: 0 },
        { id: "c2", trackId: "text", kind: "image", name: "Img", start: 3, duration: 2, offset: 0, sourceDuration: 9 },
      ],
      markers: [{ id: "m1", time: 4, label: "M1" }],
      settings: { bpm: 100 },
    } as unknown as Doc;
    const normalized = normalizeTimelineDoc(old);
    expect(normalized.version).toBe(1);
    expect(normalized.settings.bpm).toBe(100);
    expect(normalized.settings.snap).toBe("1/4");
    expect(normalized.effects).toEqual([]);
    expect(normalized.inPoint).toBeNull();
    expect(normalized.outPoint).toBeNull();
    expect(normalized.loopRegion).toBeNull();
    expect(normalized.markers).toEqual([{ id: "m1", time: 4, label: "M1" }]);
    // SFX lane is added to old docs.
    expect(normalized.tracks.map((track) => track.id)).toEqual(["text", "video", "audio", "sfx"]);
    expect(normalized.tracks[2].role).toBe("music");
    expect(normalized.tracks[3].role).toBe("sfx");
    for (const track of normalized.tracks) {
      expect(track.height).toBe(LANE_HEIGHT);
    }
    const video = normalized.clips[0];
    expect(video.effects).toEqual(normalizeClipEffects(undefined));
    expect(video.volume).toBe(1);
    expect(video.groupId).toBeUndefined();
    expect(video.transition).toBeUndefined();
    // Image clips never carry sourceDuration.
    expect(normalized.clips[1].sourceDuration).toBeUndefined();
  });

  it("normalizes an old transition without overlap using duration as overlap", () => {
    const clip = makeClip({
      id: "a",
      trackId: "video",
      kind: "video",
      transition: { type: "glitch", duration: 0.4 } as unknown as NonNullable<Clip["transition"]>,
    });
    const normalized = normalizeClip(clip);
    expect(normalized.transition).toEqual({ type: "glitch", duration: 0.4, overlap: 0.4 });
  });

  it("clamps invalid effect and transition values", () => {
    const fx = normalizeClipEffects({
      opacity: 5,
      blendMode: "bogus" as never,
      speed: 0,
      reverse: true,
      transform: { x: -9, y: 9, scale: 99, rotation: 400 },
      color: { brightness: 500, contrast: -500, saturation: Number.NaN, tint: 12 },
    });
    expect(fx.opacity).toBe(1);
    expect(fx.blendMode).toBe("normal");
    expect(fx.speed).toBe(0.25);
    expect(fx.reverse).toBe(true);
    expect(fx.transform).toEqual({ x: -1, y: 1, scale: 4, rotation: 180 });
    expect(fx.color).toEqual({ brightness: 100, contrast: -100, saturation: 0, tint: 12 });
    expect(
      normalizeClip(
        makeClip({
          id: "t",
          trackId: "video",
          kind: "video",
          transition: { type: "nope", duration: -2, overlap: 0 } as never,
        }),
      ).transition,
    ).toBeUndefined();
    expect(
      normalizeClip(
        makeClip({
          id: "t2",
          trackId: "video",
          kind: "video",
          transition: { type: "zoom", duration: 5, overlap: 0.5 },
        }),
      ).transition,
    ).toEqual({ type: "zoom", duration: 0.5, overlap: 0.5 });
  });

  it("round-trips every Stage 9 field through JSON", () => {
    const doc = normalizeTimelineDoc(docWith(
      [
        makeClip({
          id: "a",
          trackId: "video",
          kind: "video",
          start: 0,
          duration: 3,
          sourceDuration: 10,
          effects: normalizeClipEffects({
            opacity: 0.6,
            blendMode: "screen",
            speed: 1.5,
            reverse: true,
            transform: { x: 0.2, y: -0.1, scale: 1.3, rotation: 12 },
            color: { brightness: 10, contrast: -5, saturation: 20, tint: 7 },
          }),
          volume: 0.7,
          groupId: "grp-a",
          transition: { type: "whip", duration: 0.3, overlap: 0.4 },
        }),
        makeClip({ id: "b", trackId: "audio", kind: "audio", start: 2.6, duration: 3, groupId: "grp-a" }),
      ],
      (d) => {
        d.tracks[1].height = 92;
        d.markers = [{ id: "m1", time: 1.5, label: "Drop" }];
        d.effects = [{ id: "fx1", kind: "light-leak", start: 0.5, duration: 2, intensity: 0.8, enabled: true }];
        d.inPoint = 0.5;
        d.outPoint = 2.5;
        d.loopRegion = { start: 0.5, end: 2.5 };
      },
    ));
    const restored = normalizeTimelineDoc(JSON.parse(JSON.stringify(doc)));
    expect(restored).toEqual(doc);
    expect(normalizeTimelineDoc(restored)).toEqual(restored);
  });
});

describe("clip effects and volume", () => {
  it("merges partial effect patches, clamps values and keeps untouched fields", () => {
    let doc = docWith([makeClip({ id: "a", trackId: "video", kind: "video" })]);
    const patch: ClipEffectsPatch = {
      opacity: 0.5,
      transform: { scale: 1.5 },
      color: { brightness: 25 },
    };
    doc = setClipEffects(doc, "a", patch);
    const fx = doc.clips[0].effects!;
    expect(fx.opacity).toBe(0.5);
    expect(fx.transform.scale).toBe(1.5);
    expect(fx.transform.x).toBe(0);
    expect(fx.color.brightness).toBe(25);
    expect(fx.color.contrast).toBe(0);
    expect(fx.speed).toBe(1);
    expect(clipHasEffectAdjustments(doc.clips[0])).toBe(true);
    // Unchanged patch returns the same document reference.
    expect(setClipEffects(doc, "a", { opacity: 0.5 })).toBe(doc);
    // Locked tracks reject edits.
    doc = { ...doc, tracks: doc.tracks.map((t) => (t.id === "video" ? { ...t, locked: true } : t)) };
    expect(setClipEffects(doc, "a", { opacity: 0.2 })).toBe(doc);
  });

  it("clamps speed and rotation, resets effects and volume", () => {
    let doc = docWith([makeClip({ id: "a", trackId: "video", kind: "video" })]);
    doc = setClipEffects(doc, "a", { speed: 99, transform: { rotation: -720 } });
    expect(doc.clips[0].effects!.speed).toBe(4);
    expect(doc.clips[0].effects!.transform.rotation).toBe(-180);
    doc = setClipVolume(doc, "a", 4);
    expect(doc.clips[0].volume).toBe(2);
    expect(setClipVolume(doc, "a", 2)).toBe(doc);
    doc = setClipVolume(doc, "a", -1);
    expect(doc.clips[0].volume).toBe(0);
    doc = resetClipEffects(doc, "a");
    expect(clipHasEffectAdjustments(doc.clips[0])).toBe(false);
    expect(doc.clips[0].effects).toEqual(normalizeClipEffects(undefined));
    expect(resetClipEffects(doc, "a")).toBe(doc);
  });

  it("clamps speed helper and source span", () => {
    const clip = makeClip({ id: "a", trackId: "video", kind: "video", duration: 4, effects: { speed: 2 } as never });
    expect(clipSpeed(clip)).toBe(2);
    expect(clipSpeed(makeClip({ id: "b", trackId: "video", kind: "video" }))).toBe(1);
  });
});

describe("slip", () => {
  it("shifts only the source offset inside valid bounds", () => {
    const doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 1, duration: 3, offset: 1, sourceDuration: 8 }),
    ]);
    const slipped = slipClips(doc, ["a"], 2);
    expect(slipped.clips[0]).toMatchObject({ start: 1, duration: 3, offset: 3 });
    const clampedHigh = slipClips(doc, ["a"], 100);
    expect(clampedHigh.clips[0].offset).toBe(5);
    const clampedLow = slipClips(doc, ["a"], -100);
    expect(clampedLow.clips[0].offset).toBe(0);
    expect(slipClips(clampedLow, ["a"], -1)).toBe(clampedLow);
  });

  it("accounts for speed and ignores clips without source duration", () => {
    const doc = docWith([
      makeClip({
        id: "fast",
        trackId: "video",
        kind: "video",
        start: 0,
        duration: 2,
        offset: 0,
        sourceDuration: 10,
        effects: { speed: 2 } as never,
      }),
      makeClip({ id: "img", trackId: "video", kind: "image", start: 0, duration: 2, offset: 0 }),
    ]);
    const next = slipClips(doc, ["fast", "img"], 5);
    // span = 2 * 2 = 4, max offset = 10 - 4 = 6.
    expect(next.clips[0].offset).toBe(5);
    expect(next.clips[1].offset).toBe(0);
    expect(slipClips(next, ["fast"], 10).clips[0].offset).toBe(6);
  });

  it("slips all members of a group", () => {
    const doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", offset: 0, sourceDuration: 10, groupId: "g" }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 3, offset: 0, sourceDuration: 10, groupId: "g" }),
    ]);
    const next = slipClips(doc, ["a"], 1);
    expect(next.clips.map((clip) => clip.offset)).toEqual([1, 1]);
  });

  it("respects locked tracks", () => {
    const doc = docWith(
      [makeClip({ id: "a", trackId: "video", kind: "video", offset: 1, sourceDuration: 10 })],
      (d) => {
        d.tracks[1].locked = true;
      },
    );
    expect(slipClips(doc, ["a"], 2)).toBe(doc);
  });
});

describe("ripple delete", () => {
  it("removes selected clips and shifts later clips on the same track", () => {
    const doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 2 }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 2, duration: 2 }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 4, duration: 2 }),
      makeClip({ id: "x", trackId: "text", kind: "text", start: 4, duration: 2 }),
    ]);
    const next = rippleDelete(doc, ["b"]);
    expect(next.clips.map((clip) => [clip.id, clip.start])).toEqual([
      ["a", 0],
      ["c", 2],
      ["x", 4],
    ]);
  });

  it("handles multiple removed gaps cumulatively and leaves earlier clips", () => {
    const doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 1 }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 1, duration: 2 }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 4, duration: 1 }),
      makeClip({ id: "d", trackId: "video", kind: "video", start: 6, duration: 1 }),
    ]);
    const next = rippleDelete(doc, ["b", "c"]);
    expect(next.clips.map((clip) => [clip.id, clip.start])).toEqual([
      ["a", 0],
      ["d", 3],
    ]);
  });

  it("removes whole groups and protects locked tracks", () => {
    const doc = docWith(
      [
        makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 2, groupId: "g" }),
        makeClip({ id: "b", trackId: "video", kind: "video", start: 2, duration: 2, groupId: "g" }),
        makeClip({ id: "c", trackId: "video", kind: "video", start: 4, duration: 2 }),
        makeClip({ id: "locked", trackId: "audio", kind: "audio", start: 0, duration: 1 }),
      ],
      (d) => {
        d.tracks[2].locked = true;
      },
    );
    const next = rippleDelete(doc, ["a", "locked"]);
    // Group (0-4) is removed, so c ripples from 4 to 0; locked audio stays.
    expect(next.clips.map((clip) => [clip.id, clip.start])).toEqual([
      ["c", 0],
      ["locked", 0],
    ]);
  });

  it("returns the same document when nothing is removable", () => {
    const doc = docWith([makeClip({ id: "a", trackId: "video", kind: "video" })]);
    expect(rippleDelete(doc, ["missing"])).toBe(doc);
  });
});

describe("ripple trim", () => {
  it("ripple-trims the end and shifts downstream clips by the delta", () => {
    const doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 2, sourceDuration: 10 }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 2, duration: 2 }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 5, duration: 1 }),
    ]);
    const longer = rippleTrimClip(doc, "a", "end", 1);
    expect(longer.clips.map((clip) => [clip.id, clip.start, clip.duration])).toEqual([
      ["a", 0, 3],
      ["b", 3, 2],
      ["c", 6, 1],
    ]);
    const shorter = rippleTrimClip(doc, "a", "end", -1.5);
    expect(shorter.clips.map((clip) => [clip.id, clip.start, clip.duration])).toEqual([
      ["a", 0, 0.5],
      ["b", 0.5, 2],
      ["c", 3.5, 1],
    ]);
  });

  it("clamps ripple trim end to minimum duration and source limit with speed", () => {
    const doc = docWith([
      makeClip({
        id: "a",
        trackId: "video",
        kind: "video",
        start: 0,
        duration: 2,
        offset: 2,
        sourceDuration: 8,
        effects: { speed: 2 } as never,
      }),
    ]);
    // Available source = 6s, speed 2 -> max duration 3s.
    const next = rippleTrimClip(doc, "a", "end", 10);
    expect(next.clips[0].duration).toBeCloseTo(3, 6);
    const tiny = rippleTrimClip(doc, "a", "end", -100);
    expect(tiny.clips[0].duration).toBeCloseTo(0.1, 6);
  });

  it("ripple-trims the start while keeping timeline start fixed", () => {
    const doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 1, duration: 3, offset: 1, sourceDuration: 10 }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 4, duration: 2 }),
    ]);
    const trimmed = rippleTrimClip(doc, "a", "start", 1);
    expect(trimmed.clips[0]).toMatchObject({ start: 1, duration: 2, offset: 2 });
    expect(trimmed.clips[1].start).toBeCloseTo(3, 6);

    const extended = rippleTrimClip(doc, "a", "start", -0.5);
    expect(extended.clips[0]).toMatchObject({ start: 1, duration: 3.5, offset: 0.5 });
    expect(extended.clips[1].start).toBeCloseTo(4.5, 6);

    // Cannot extend before the source start.
    const bounded = rippleTrimClip(doc, "a", "start", -10);
    expect(bounded.clips[0]).toMatchObject({ start: 1, duration: 4, offset: 0 });
    expect(bounded.clips[1].start).toBeCloseTo(5, 6);

    // Cannot trim below the minimum clip length.
    const minBound = rippleTrimClip(doc, "a", "start", 10);
    expect(minBound.clips[0].duration).toBeCloseTo(0.1, 6);
    expect(minBound.clips[1].start).toBeCloseTo(1.1, 6);
  });

  it("applies speed to the source offset on head trim", () => {
    const doc = docWith([
      makeClip({
        id: "a",
        trackId: "video",
        kind: "video",
        start: 0,
        duration: 2,
        offset: 2,
        sourceDuration: 10,
        effects: { speed: 2 } as never,
      }),
    ]);
    const trimmed = rippleTrimClip(doc, "a", "start", 0.5);
    expect(trimmed.clips[0].duration).toBeCloseTo(1.5, 6);
    expect(trimmed.clips[0].offset).toBeCloseTo(3, 6);
    const extended = rippleTrimClip(doc, "a", "start", -2);
    // offset 2 / speed 2 = 1s max head extension.
    expect(extended.clips[0].offset).toBeCloseTo(0, 6);
    expect(extended.clips[0].duration).toBeCloseTo(3, 6);
  });

  it("respects locked tracks and returns the same doc for no-ops", () => {
    const doc = docWith(
      [makeClip({ id: "a", trackId: "video", kind: "video", duration: 2, sourceDuration: 10 })],
      (d) => {
        d.tracks[1].locked = true;
      },
    );
    expect(rippleTrimClip(doc, "a", "end", 1)).toBe(doc);
    expect(rippleTrimClip(doc, "missing", "end", 1)).toBe(doc);
    const unlocked = { ...doc, tracks: defaultTracks() };
    expect(rippleTrimClip(unlocked, "a", "start", -5)).toBe(unlocked);
    expect(rippleTrimClip(unlocked, "a", "end", 0)).toBe(unlocked);
  });
});

describe("groups and movement", () => {
  it("groups clips, expands selection and ungroups", () => {
    const doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0 }),
      makeClip({ id: "b", trackId: "text", kind: "text", start: 5 }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 9 }),
    ]);
    expect(groupClips(doc, ["a"])).toBe(doc);
    const grouped = groupClips(doc, ["a", "b"]);
    const groupId = grouped.clips[0].groupId;
    expect(groupId).toBeTruthy();
    expect(grouped.clips[1].groupId).toBe(groupId);
    expect(grouped.clips[2].groupId).toBeUndefined();
    expect(Array.from(expandSelectionWithGroups(grouped, ["a"])).sort()).toEqual(["a", "b"]);
    expect(Array.from(expandSelectionWithGroups(grouped, ["c"]))).toEqual(["c"]);

    // Grouping a member with another clip merges the whole existing group.
    const merged = groupClips(grouped, ["a", "c"]);
    expect(new Set(merged.clips.map((clip) => clip.groupId)).size).toBe(1);

    const ungrouped = ungroupClips(merged, ["c"]);
    expect(ungrouped.clips.every((clip) => clip.groupId === undefined)).toBe(true);
    expect(ungroupClips(ungrouped, ["a"])).toBe(ungrouped);
  });

  it("moves all group members together and clamps at zero", () => {
    const doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 1, duration: 2, groupId: "g" }),
      makeClip({ id: "b", trackId: "text", kind: "text", start: 4, duration: 1, groupId: "g" }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 8, duration: 1 }),
    ]);
    const moved = moveClips(doc, ["a"], 2);
    expect(moved.clips.map((clip) => clip.start)).toEqual([3, 6, 8]);
    const clamped = moveClips(doc, ["a"], -10);
    expect(clamped.clips.map((clip) => clip.start)).toEqual([0, 3, 8]);
    expect(moveClips(doc, ["a"], 0)).toBe(doc);
  });

  it("re-groups copies with fresh shared ids", () => {
    const source = [
      makeClip({ id: "a", trackId: "video", kind: "video", groupId: "g1" }),
      makeClip({ id: "b", trackId: "video", kind: "video", groupId: "g1" }),
      makeClip({ id: "c", trackId: "video", kind: "video", groupId: "g2" }),
      makeClip({ id: "d", trackId: "video", kind: "video" }),
    ];
    const copies = regroupClips(source.map((clip) => ({ ...clip, id: `copy-${clip.id}` })));
    expect(copies[0].groupId).toBeTruthy();
    expect(copies[0].groupId).not.toBe("g1");
    expect(copies[1].groupId).toBe(copies[0].groupId);
    expect(copies[2].groupId).not.toBe("g2");
    expect(copies[2].groupId).not.toBe(copies[0].groupId);
    expect(copies[3].groupId).toBeUndefined();
  });

  it("deletes grouped clips and split copies preserve groups", () => {
    const doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 4, groupId: "g", transition: { type: "glitch", duration: 0.3, overlap: 0.3 } }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 5, duration: 1, groupId: "g" }),
    ]);
    const deleted = deleteClips(doc, ["a"]);
    expect(deleted.clips.map((clip) => clip.id)).toEqual([]);
    const [left, right] = splitClipAt(doc.clips[0], 1.5)!;
    expect(left.groupId).toBe("g");
    expect(right.groupId).toBe("g");
    expect(left.transition).toBeUndefined();
    // The outgoing transition moves to the right half, which now precedes the next clip.
    expect(right.transition).toEqual({ type: "glitch", duration: 0.3, overlap: 0.3 });
    expect(right.offset).toBeCloseTo(1.5, 6);
    expect(splitClipAt(doc.clips[0], 0)).toBeNull();
  });
});

describe("transitions", () => {
  function pair(): Doc {
    return docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 4, sourceDuration: 20 }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 4, duration: 3, sourceDuration: 20 }),
      makeClip({ id: "other", trackId: "text", kind: "text", start: 0, duration: 6 }),
    ]);
  }

  it("finds the next clip, maximum overlap and creates a transition on a butt cut", () => {
    const doc = pair();
    expect(nextClipOnTrack(doc, doc.clips[0])?.id).toBe("b");
    expect(nextClipOnTrack(doc, doc.clips[1])).toBeUndefined();
    expect(maxTransitionOverlap(doc, "a")).toBeCloseTo(2.9, 6);
    expect(maxTransitionOverlap(doc, "b")).toBe(0);

    const next = updateClipTransition(doc, "a", { type: "glitch" });
    const a = next.clips[0];
    const b = next.clips[1];
    expect(a.transition).toEqual({ type: "glitch", duration: 0.5, overlap: 0.5 });
    expect(b.start).toBeCloseTo(3.5, 6);
  });

  it("clamps overlap and duration and moves the next clip with overlap edits", () => {
    const doc = pair();
    const wide = updateClipTransition(doc, "a", { type: "zoom", overlap: 10, duration: 10 });
    expect(wide.clips[0].transition).toEqual({ type: "zoom", duration: 2.9, overlap: 2.9 });
    expect(wide.clips[1].start).toBeCloseTo(1.1, 6);

    // Changing only type or duration must not move the next clip.
    const typeOnly = updateClipTransition(wide, "a", { type: "whip" });
    expect(typeOnly.clips[1].start).toBe(wide.clips[1].start);
    expect(typeOnly.clips[0].transition).toEqual({ type: "whip", duration: 2.9, overlap: 2.9 });
    const shorter = updateClipTransition(wide, "a", { duration: 1.2 });
    expect(shorter.clips[1].start).toBe(wide.clips[1].start);
    expect(shorter.clips[0].transition).toEqual({ type: "zoom", duration: 1.2, overlap: 2.9 });
    // Duration clamps to overlap.
    const clampedDuration = updateClipTransition(wide, "a", { duration: 100 });
    expect(clampedDuration.clips[0].transition?.duration).toBe(2.9);

    const smallerOverlap = updateClipTransition(wide, "a", { overlap: 1 });
    expect(smallerOverlap.clips[0].transition).toEqual({ type: "zoom", duration: 1, overlap: 1 });
    expect(smallerOverlap.clips[1].start).toBeCloseTo(3, 6);
  });

  it("overlap 0 removes the transition and places the next clip at the cut", () => {
    const doc = updateClipTransition(pair(), "a", { type: "crossfade", overlap: 1 });
    const closed = updateClipTransition(doc, "a", { overlap: 0 });
    expect(closed.clips[0].transition).toBeUndefined();
    expect(closed.clips[1].start).toBeCloseTo(4, 6);
  });

  it("removes transitions without moving clips and no-ops without a next clip", () => {
    const doc = updateClipTransition(pair(), "a", { type: "slide", overlap: 1 });
    const removed = removeClipTransition(doc, "a");
    expect(removed.clips[0].transition).toBeUndefined();
    expect(removed.clips[1].start).toBe(doc.clips[1].start);
    expect(removeClipTransition(removed, "a")).toBe(removed);
    const standalone = docWith([makeClip({ id: "only", trackId: "video", kind: "video", duration: 3 })]);
    expect(updateClipTransition(standalone, "only", { type: "glitch" })).toBe(standalone);
    expect(updateClipTransition(standalone, "only", { overlap: 1 })).toBe(standalone);
    // Explicit overlap 0 on a butt cut without transition leaves it untouched.
    const buttCut = pair();
    expect(updateClipTransition(buttCut, "a", { overlap: 0 })).toBe(buttCut);
  });

  it("respects locked tracks", () => {
    const doc = pair();
    doc.tracks[1].locked = true;
    expect(updateClipTransition(doc, "a", { type: "glitch" })).toBe(doc);
  });

  it("reports overlap regions with and without transitions", () => {
    let doc = pair();
    // Create an overlap with no transition object.
    doc = {
      ...doc,
      clips: doc.clips.map((clip) => (clip.id === "b" ? { ...clip, start: 3.2 } : clip)),
    };
    const plain = overlapRegions(doc.clips.filter((clip) => clip.trackId === "video"));
    expect(plain).toHaveLength(1);
    expect(plain[0]).toMatchObject({ fromClipId: "a", toClipId: "b", transition: undefined });
    expect(plain[0].start).toBeCloseTo(3.2, 6);
    expect(plain[0].end).toBeCloseTo(4, 6);

    doc = updateClipTransition(doc, "a", { type: "dip-black", overlap: 1.5 });
    const withTransition = overlapRegions(doc.clips.filter((clip) => clip.trackId === "video"));
    expect(withTransition[0].transition).toEqual({ type: "dip-black", duration: 1.5, overlap: 1.5 });
    expect(withTransition[0].start).toBeCloseTo(2.5, 6);
    expect(overlapRegions([])).toEqual([]);
  });

  function chainDoc(): Doc {
    return docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 2 }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 2, duration: 2.5 }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 4.5, duration: 2.5 }),
      makeClip({ id: "d", trackId: "video", kind: "video", start: 7, duration: 2 }),
      makeClip({ id: "other", trackId: "text", kind: "text", start: 2, duration: 6 }),
    ]);
  }

  it("ripples every contiguous downstream clip when overlap increases", () => {
    const doc = chainDoc();
    const originalEnd = Math.max(...doc.clips.filter((clip) => clip.trackId === "video").map((clip) => clip.start + clip.duration));
    expect(originalEnd).toBeCloseTo(9, 6);

    const next = updateClipTransition(doc, "a", { type: "crossfade", overlap: 0.4 });
    const video = next.clips.filter((clip) => clip.trackId === "video");
    expect(video.map((clip) => clip.id)).toEqual(["a", "b", "c", "d"]);
    expect(video.map((clip) => clip.start)).toHaveLength(4);
    [0, 1.6, 4.1, 6.6].forEach((start, index) => {
      expect(video[index].start).toBeCloseTo(start, 6);
    });
    expect(video[1].start - 2).toBeCloseTo(-0.4, 6);
    for (let index = 1; index < video.length - 1; index += 1) {
      const gap = video[index + 1].start - (video[index].start + video[index].duration);
      expect(Math.abs(gap)).toBeLessThan(0.000001);
    }
    expect(video[3].start + video[3].duration).toBeCloseTo(originalEnd - 0.4, 6);
    expect(video[0].transition).toEqual({ type: "crossfade", duration: 0.4, overlap: 0.4 });
    // Other tracks stay untouched.
    expect(next.clips.find((clip) => clip.id === "other")).toBe(doc.clips.find((clip) => clip.id === "other"));

    // Normalization/JSON round-trip preserves the rippled timing and transition.
    const restored = normalizeTimelineDoc(JSON.parse(JSON.stringify(next)));
    expect(restored.clips.map((clip) => [clip.id, clip.start, clip.duration])).toEqual(
      next.clips.map((clip) => [clip.id, clip.start, clip.duration]),
    );
    expect(restored.clips.find((clip) => clip.id === "a")?.transition).toEqual({
      type: "crossfade",
      duration: 0.4,
      overlap: 0.4,
    });
  });

  it("ripples downstream clips back when overlap decreases or is removed", () => {
    const wide = updateClipTransition(chainDoc(), "a", { type: "crossfade", overlap: 0.4 });
    const narrower = updateClipTransition(wide, "a", { overlap: 0.1 });
    const narrowVideo = narrower.clips.filter((clip) => clip.trackId === "video");
    expect(narrowVideo).toHaveLength(4);
    [0, 1.9, 4.4, 6.9].forEach((start, index) => {
      expect(narrowVideo[index].start).toBeCloseTo(start, 6);
    });
    expect(narrowVideo[3].start + narrowVideo[3].duration).toBeCloseTo(8.9, 6);
    expect(narrowVideo[0].transition).toEqual({ type: "crossfade", duration: 0.1, overlap: 0.1 });
    expect(narrowVideo[1].start - 2).toBeCloseTo(-0.1, 6);
    for (let index = 1; index < narrowVideo.length - 1; index += 1) {
      const gap = narrowVideo[index + 1].start - (narrowVideo[index].start + narrowVideo[index].duration);
      expect(Math.abs(gap)).toBeLessThan(0.000001);
    }

    const buttCut = updateClipTransition(wide, "a", { overlap: 0 });
    const buttVideo = buttCut.clips.filter((clip) => clip.trackId === "video");
    expect(buttVideo.map((clip) => clip.start)).toEqual([0, 2, 4.5, 7]);
    expect(buttVideo[3].start + buttVideo[3].duration).toBeCloseTo(9, 6);
    expect(buttVideo[0].transition).toBeUndefined();
  });

  it("stops the ripple chain at a locked downstream clip", () => {
    const doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 2 }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 2, duration: 2 }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 4, duration: 2, locked: true }),
      makeClip({ id: "d", trackId: "video", kind: "video", start: 6, duration: 2 }),
    ]);
    const next = updateClipTransition(doc, "a", { type: "crossfade", overlap: 0.5 });
    const b = next.clips.find((clip) => clip.id === "b")!;
    const c = next.clips.find((clip) => clip.id === "c")!;
    const d = next.clips.find((clip) => clip.id === "d")!;
    expect(b.start).toBeCloseTo(1.5, 6);
    expect(b.start + b.duration).toBeCloseTo(3.5, 6);
    expect(c.start).toBe(4);
    expect(d.start).toBe(6);

    // Decreasing overlap cannot push b into the locked clip: movement is clamped.
    const overlapping = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 2, transition: { type: "crossfade", duration: 0.5, overlap: 0.5 } }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 1.5, duration: 2 }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 3.5, duration: 2, locked: true }),
      makeClip({ id: "d", trackId: "video", kind: "video", start: 5.5, duration: 2 }),
    ]);
    expect(updateClipTransition(overlapping, "a", { overlap: 0 })).toBe(overlapping);

    // With a 0.2 s gap to the locked clip, b may use that room but no more.
    const gapped = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 2, transition: { type: "crossfade", duration: 0.5, overlap: 0.5 } }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 1.5, duration: 2 }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 3.7, duration: 2, locked: true }),
      makeClip({ id: "d", trackId: "video", kind: "video", start: 5.7, duration: 2 }),
    ]);
    const clamped = updateClipTransition(gapped, "a", { overlap: 0 });
    const clampedB = clamped.clips.find((clip) => clip.id === "b")!;
    expect(clampedB.start).toBeCloseTo(1.7, 6);
    expect(clampedB.start + clampedB.duration).toBeCloseTo(3.7, 6);
    expect(clamped.clips.find((clip) => clip.id === "c")?.start).toBe(3.7);
    expect(clamped.clips.find((clip) => clip.id === "d")?.start).toBe(5.7);
    expect(clamped.clips.find((clip) => clip.id === "a")?.transition).toEqual({
      type: "crossfade",
      duration: 0.3,
      overlap: 0.3,
    });
  });

  it("preserves intentional downstream gaps and ripples within 1 ms tolerance", () => {
    const doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 2 }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 2, duration: 2 }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 4.5, duration: 2 }),
      makeClip({ id: "d", trackId: "video", kind: "video", start: 6.5, duration: 2 }),
    ]);
    const next = updateClipTransition(doc, "a", { type: "crossfade", overlap: 0.3 });
    expect(next.clips.find((clip) => clip.id === "b")?.start).toBeCloseTo(1.7, 6);
    expect(next.clips.find((clip) => clip.id === "c")?.start).toBe(4.5);
    expect(next.clips.find((clip) => clip.id === "d")?.start).toBe(6.5);
    expect(next.clips.find((clip) => clip.id === "c")!.start - (next.clips.find((clip) => clip.id === "b")!.start + 2)).toBeCloseTo(0.8, 6);

    const near = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 2 }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 2, duration: 2 }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 4.0005, duration: 2 }),
    ]);
    const nearNext = updateClipTransition(near, "a", { type: "crossfade", overlap: 0.3 });
    expect(nearNext.clips.find((clip) => clip.id === "c")?.start).toBeCloseTo(3.7005, 6);

    const gapped = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 2 }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 2, duration: 2 }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 4.01, duration: 2 }),
    ]);
    const gappedNext = updateClipTransition(gapped, "a", { type: "crossfade", overlap: 0.3 });
    expect(gappedNext.clips.find((clip) => clip.id === "c")?.start).toBeCloseTo(4.01, 6);
  });

  it("clamps decreasing overlap so a gapped follower is not overlapped", () => {
    const doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 2, transition: { type: "crossfade", duration: 0.5, overlap: 0.5 } }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 1.5, duration: 2 }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 3.7, duration: 2 }),
    ]);
    const next = updateClipTransition(doc, "a", { overlap: 0 });
    const b = next.clips.find((clip) => clip.id === "b")!;
    expect(b.start).toBeCloseTo(1.7, 6);
    expect(b.start + b.duration).toBeCloseTo(3.7, 6);
    expect(next.clips.find((clip) => clip.id === "c")?.start).toBe(3.7);
    expect(next.clips.find((clip) => clip.id === "a")?.transition).toEqual({
      type: "crossfade",
      duration: 0.3,
      overlap: 0.3,
    });
  });

  it("moves only the neighbor for a transition between the last two clips", () => {
    const doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 2 }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 2, duration: 2 }),
      makeClip({ id: "audio", trackId: "audio", kind: "audio", start: 0, duration: 4 }),
    ]);
    const next = updateClipTransition(doc, "a", { type: "slide", overlap: 0.5 });
    expect(next.clips.find((clip) => clip.id === "b")?.start).toBeCloseTo(1.5, 6);
    expect(next.clips.find((clip) => clip.id === "b")!.start + 2).toBeCloseTo(3.5, 6);
    expect(next.clips.find((clip) => clip.id === "audio")?.start).toBe(0);
    expect(next.clips.find((clip) => clip.id === "a")?.transition).toEqual({
      type: "slide",
      duration: 0.5,
      overlap: 0.5,
    });
  });

  it("clamps huge overlap against clip durations and never produces negative starts", () => {
    const doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 0, duration: 1 }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 1, duration: 2 }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 3, duration: 2 }),
    ]);
    const next = updateClipTransition(doc, "a", { type: "zoom", overlap: 10, duration: 10 });
    const a = next.clips.find((clip) => clip.id === "a")!;
    const b = next.clips.find((clip) => clip.id === "b")!;
    const c = next.clips.find((clip) => clip.id === "c")!;
    expect(a.transition).toEqual({ type: "zoom", duration: 0.9, overlap: 0.9 });
    expect(b.start).toBeCloseTo(0.1, 6);
    expect(b.start).toBeGreaterThanOrEqual(0);
    expect(b.start + b.duration).toBeCloseTo(2.1, 6);
    expect(c.start).toBeCloseTo(2.1, 6);
    expect(c.start + c.duration).toBeCloseTo(4.1, 6);
    for (const clip of next.clips) {
      expect(clip.start).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("markers, in/out and loop region", () => {
  it("adds, numbers, dedupes, renames and removes markers", () => {
    let doc = docWith([]);
    doc = addMarkerAt(doc, 5);
    doc = addMarkerAt(doc, 2.5);
    expect(doc.markers.map((marker) => [marker.label, marker.time])).toEqual([
      ["M2", 2.5],
      ["M1", 5],
    ]);
    expect(addMarkerAt(doc, 5.005)).toBe(doc);
    doc = addMarkerAt(doc, 8, "Drop");
    expect(doc.markers[2]).toMatchObject({ label: "Drop", time: 8 });
    doc = renameMarker(doc, doc.markers[0].id, "Intro");
    expect(doc.markers[0].label).toBe("Intro");
    expect(renameMarker(doc, doc.markers[0].id, "  ")).toBe(doc);
    doc = removeMarkerById(doc, doc.markers[0].id);
    expect(doc.markers).toHaveLength(2);
    const before = doc;
    expect(removeMarkerById(doc, "missing")).toBe(before);
  });

  it("manages in/out points and loop regions", () => {
    let doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 2, duration: 3 }),
      makeClip({ id: "b", trackId: "video", kind: "video", start: 5, duration: 2 }),
    ]);
    doc = setInPoint(doc, 1.5);
    expect(doc.inPoint).toBe(1.5);
    expect(inOutRange(doc)).toBeNull();
    doc = setOutPoint(doc, 0.5);
    expect(inOutRange(doc)).toBeNull();
    doc = setOutPoint(doc, 6.25);
    expect(inOutRange(doc)).toEqual({ start: 1.5, end: 6.25 });
    expect(setInPoint(doc, 1.5)).toBe(doc);
    const cleared = clearInOutPoints(doc);
    expect(cleared.inPoint).toBeNull();
    expect(cleared.outPoint).toBeNull();
    expect(clearInOutPoints(cleared)).toBe(cleared);

    const looped = setLoopRegionFromContext(doc, []);
    expect(looped.loopRegion).toEqual({ start: 1.5, end: 6.25 });
    expect(validLoopRegion(looped)).toEqual({ start: 1.5, end: 6.25 });

    const selectedOnly = setLoopRegionFromContext(cleared, ["a"]);
    expect(selectedOnly.loopRegion).toEqual({ start: 2, end: 5 });
    expect(selectionRange(cleared, ["b", "a"])).toEqual({ start: 2, end: 7 });
    expect(setLoopRegionFromContext(cleared, [])).toBe(cleared);

    const noRegion = setLoopRegion(looped, null);
    expect(noRegion.loopRegion).toBeNull();
    expect(setLoopRegion(noRegion, null)).toBe(noRegion);
    expect(validLoopRegion(setLoopRegion(looped, { start: 5, end: 5 }))).toBeNull();
    expect(setLoopRegion(looped, { start: 2, end: 2 }).loopRegion).toBeNull();
  });
});

describe("effect and overlay lane", () => {
  it("adds, clamps and sorts overlay effects", () => {
    let doc = docWith([]);
    doc = addOverlayEffect(doc, "grain", { start: 4, end: 8 }, { intensity: 2 });
    doc = addOverlayEffect(doc, "vhs", { start: 1, end: 1.5 });
    expect(doc.effects?.map((effect) => [effect.kind, effect.start, effect.duration])).toEqual([
      ["vhs", 1, 0.5],
      ["grain", 4, 4],
    ]);
    expect(doc.effects?.[1].intensity).toBe(1);
    expect(doc.effects?.[0].intensity).toBe(0.5);
    expect(doc.effects?.every((effect) => effect.enabled)).toBe(true);
  });

  it("toggles kinds on/off without duplicating blocks", () => {
    let doc = docWith([]);
    const range = { start: 2, end: 6 };
    doc = toggleOverlayKind(doc, "grain", range);
    expect(doc.effects).toHaveLength(1);
    expect(doc.effects?.[0]).toMatchObject({ kind: "grain", start: 2, duration: 4, enabled: true });
    expect(overlayKindEnabled(doc, "grain")).toBe(true);

    doc = toggleOverlayKind(doc, "light-leak", range);
    expect(doc.effects).toHaveLength(2);
    expect(overlayKindEnabled(doc, "light-leak")).toBe(true);

    const off = toggleOverlayKind(doc, "grain", range);
    expect(overlayKindEnabled(off, "grain")).toBe(false);
    expect(overlayKindEnabled(off, "light-leak")).toBe(true);
    expect(off.effects).toHaveLength(2);

    const on = toggleOverlayKind(off, "grain", range);
    expect(overlayKindEnabled(on, "grain")).toBe(true);
    expect(on.effects).toHaveLength(2);
  });

  it("updates, activates and removes individual blocks", () => {
    let doc = addOverlayEffect(docWith([]), "glitch", { start: 0, end: 5 });
    const id = doc.effects![0].id;
    expect(setOverlayEffect(doc, id, { enabled: false }).effects![0].enabled).toBe(false);
    const changed = setOverlayEffect(doc, id, { start: 1, duration: 2, intensity: 4, enabled: true });
    expect(changed.effects![0]).toMatchObject({ start: 1, duration: 2, intensity: 1, enabled: true });
    expect(setOverlayEffect(changed, id, { intensity: 1 })).toBe(changed);
    expect(activeOverlaysAt(changed, 1.5).map((effect) => effect.id)).toEqual([id]);
    expect(activeOverlaysAt(changed, 3)).toEqual([]);
    expect(activeOverlaysAt(setOverlayEffect(changed, id, { enabled: false }), 1.5)).toEqual([]);
    doc = removeOverlayEffect(changed, id);
    expect(doc.effects).toEqual([]);
    expect(removeOverlayEffect(doc, id)).toBe(doc);
  });

  it("lays overlapping blocks onto separate rows", () => {
    const layout = layoutOverlayEffects([
      { id: "a", kind: "grain", start: 0, duration: 10, intensity: 0.5, enabled: true },
      { id: "b", kind: "vhs", start: 2, duration: 4, intensity: 0.5, enabled: true },
      { id: "c", kind: "glitch", start: 6, duration: 2, intensity: 0.5, enabled: true },
      { id: "d", kind: "light-leak", start: 10, duration: 3, intensity: 0.5, enabled: true },
    ]);
    expect(layout.rows).toBe(2);
    expect(layout.rowsById.a).toBe(0);
    expect(layout.rowsById.b).toBe(1);
    // c starts at 6, after b ends at 6, so row 1 is free again.
    expect(layout.rowsById.c).toBe(1);
    // d starts at 10, exactly when a ends, so row 0 is free.
    expect(layout.rowsById.d).toBe(0);
    expect(layoutOverlayEffects([]).rows).toBe(1);
  });

  it("picks the default overlay range from selection, section or 4 bars", () => {
    const doc = docWith(
      [
        makeClip({ id: "a", trackId: "video", kind: "video", start: 2, duration: 2 }),
        makeClip({ id: "audio", trackId: "audio", kind: "audio", start: 1, duration: 20, offset: 2 }),
      ],
      (d) => {
        d.analysis = analysisWith([
          { start: 2, end: 6, label: "verse", energy: 0.4 },
          { start: 6, end: 10, label: "chorus", energy: 0.9 },
        ]);
        d.analysisClipId = "audio";
        d.settings.bpm = 120;
        d.settings.beatsPerBar = 4;
      },
    );
    // Selection wins.
    expect(defaultOverlayRange(doc, 7, ["a"])).toEqual({ start: 2, end: 4 });
    // Analysis clip origin = 1 - 2 = -1, so sections map to [1,5] and [5,9].
    expect(analysisSectionsInTimeline(doc)).toEqual([
      { start: 1, end: 5, label: "verse", energy: 0.4 },
      { start: 5, end: 9, label: "chorus", energy: 0.9 },
    ]);
    expect(defaultOverlayRange(doc, 6, [])).toEqual({ start: 5, end: 9 });
    // No selection, no section hit -> four bars from the bar containing playhead (2s bars at 120 BPM).
    expect(defaultOverlayRange(doc, 15, [])).toEqual({ start: 14, end: 22 });
  });
});

describe("track height", () => {
  it("clamps heights, updates documents and computes offsets", () => {
    let doc = docWith([], (d) => {
      d.tracks[0].height = 80;
      d.tracks[2].height = 40;
    });
    expect(trackOffsets(doc.tracks)).toEqual([0, 80, 136, 176]);
    expect(totalTracksHeight(doc.tracks)).toBe(232);
    doc = setTrackHeight(doc, "video", 10);
    expect(trackHeight(doc.tracks[1])).toBe(MIN_TRACK_HEIGHT);
    expect(setTrackHeight(doc, "video", 10)).toBe(doc);
    doc = setTrackHeight(doc, "video", 999);
    expect(trackHeight(doc.tracks[1])).toBe(MAX_TRACK_HEIGHT);
    const normalized = normalizeTimelineDoc({ ...doc, tracks: doc.tracks.map((t) => ({ ...t, height: Number.NaN })) });
    expect(normalized.tracks.every((track) => track.height === LANE_HEIGHT)).toBe(true);
    expect(FX_LANE_HEIGHT).toBeGreaterThan(0);
  });
});

describe("quantize, align and fit to section", () => {
  it("quantizes selected clips to the grid and honours groups and locks", () => {
    const doc = docWith(
      [
        makeClip({ id: "a", trackId: "video", kind: "video", start: 0.13, duration: 1 }),
        makeClip({ id: "b", trackId: "text", kind: "text", start: 0.7, duration: 1 }),
        makeClip({ id: "c", trackId: "video", kind: "video", start: 0.9, duration: 1 }),
      ],
      (d) => {
        d.settings.bpm = 120;
        d.settings.snap = "1/4";
        d.settings.offset = 0.1;
      },
    );
    const quantized = quantizeClips(doc, ["a", "c"]);
    // Step 0.5s, origin 0.1 -> 0.13 -> 0.1, 0.9 -> 1.1.
    expect(quantized.clips.map((clip) => clip.start)).toEqual([0.1, 0.7, 1.1]);
    expect(quantizeClips(quantized, ["a", "c"])).toBe(quantized);

    const explicit = quantizeClips(doc, ["a"], 0.25, 0);
    expect(explicit.clips[0].start).toBe(0.25);

    const snapOff = { ...doc, settings: { ...doc.settings, snap: "off" as const } };
    expect(quantizeClips(snapOff, ["a"])).toBe(snapOff);
    expect(quantizeClips(snapOff, ["a"], 0.25, 0).clips[0].start).toBe(0.25);

    const groupDoc = groupClips(doc, ["a", "c"]);
    const groupedQuantized = quantizeClips(groupDoc, ["a"]);
    expect(groupedQuantized.clips[0].start).toBe(0.1);
    expect(groupedQuantized.clips[2].start).toBe(1.1);

    const lockedDoc = { ...doc, tracks: doc.tracks.map((t) => (t.id === "video" ? { ...t, locked: true } : t)) };
    expect(quantizeClips(lockedDoc, ["a"])).toBe(lockedDoc);
  });

  it("aligns left, right and to the playhead", () => {
    let doc = docWith([
      makeClip({ id: "a", trackId: "video", kind: "video", start: 1, duration: 2 }),
      makeClip({ id: "b", trackId: "text", kind: "text", start: 4, duration: 3 }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 9, duration: 1 }),
    ]);
    const left = alignClips(doc, ["a", "b"], "left");
    expect(left.clips.map((clip) => clip.start)).toEqual([1, 1, 9]);
    const right = alignClips(doc, ["a", "b"], "right");
    // Latest end is 4 + 3 = 7 -> a: 7 - 2 = 5, b: 7 - 3 = 4.
    expect(right.clips.map((clip) => clip.start)).toEqual([5, 4, 9]);
    const toPlayhead = alignClips(doc, ["a", "b"], "playhead", 12.5);
    expect(toPlayhead.clips.map((clip) => clip.start)).toEqual([12.5, 12.5, 9]);
    expect(alignClips(left, ["a", "b"], "left")).toBe(left);

    doc = groupClips(doc, ["a", "b"]);
    const groupedAlign = alignClips(doc, ["a"], "playhead", 3);
    expect(groupedAlign.clips.slice(0, 2).map((clip) => clip.start)).toEqual([3, 3]);
  });

  it("fits the selection proportionally into the mapped analysis section", () => {
    const doc = docWith(
      [
        makeClip({ id: "a", trackId: "video", kind: "video", start: 2, duration: 2 }),
        makeClip({ id: "b", trackId: "text", kind: "text", start: 4, duration: 2 }),
        makeClip({ id: "other", trackId: "video", kind: "video", start: 20, duration: 2 }),
        makeClip({ id: "audio", trackId: "audio", kind: "audio", start: 1, duration: 30, offset: 0 }),
      ],
      (d) => {
        // origin = 1 - 0 = 1; sections map to [1,5] (verse) and [5,9] (chorus).
        d.analysis = analysisWith([
          { start: 0, end: 4, label: "verse", energy: 0.3 },
          { start: 4, end: 8, label: "chorus", energy: 0.9 },
        ]);
        d.analysisClipId = "audio";
      },
    );
    // Selection spans 2..6, midpoint 4 -> verse section [1,5], scale = 4/4 = 1,
    // and the selection slides to the section start.
    const aligned = fitToSection(doc, ["a", "b"]);
    expect(aligned.clips.slice(0, 2).map((clip) => [clip.start, clip.duration])).toEqual([
      [1, 2],
      [3, 2],
    ]);
    expect(fitToSection(aligned, ["a", "b"])).toBe(aligned);

    // Selection 2..6 midpoint 4 still verse; make selection later so midpoint falls in chorus [5,9].
    const shifted = {
      ...doc,
      clips: doc.clips.map((clip) =>
        clip.id === "a" ? { ...clip, start: 2, duration: 2 } : clip.id === "b" ? { ...clip, start: 4, duration: 6 } : clip,
      ),
    };
    // Selection 2..10 midpoint 6 -> chorus [5,9]; scale = 4/8 = 0.5.
    const fitted = fitToSection(shifted, ["a", "b"]);
    expect(fitted.clips[0]).toMatchObject({ start: 5, duration: 1 });
    expect(fitted.clips[1]).toMatchObject({ start: 6, duration: 3 });
    expect(fitted.clips[2]).toBe(shifted.clips[2]);
    expect(fitted.clips[3]).toBe(shifted.clips[3]);

    // Without analysis nothing changes.
    const plain = { ...doc, analysis: undefined };
    expect(fitToSection(plain, ["a", "b"])).toBe(plain);

    // Playhead fallback when the selection is outside every section.
    const far = {
      ...doc,
      clips: doc.clips.map((clip) => (clip.id === "b" ? { ...clip, start: 40, duration: 2 } : clip)),
    };
    const farFit = fitToSection(far, ["a", "b"], 6);
    expect(farFit.clips[0].start).toBeGreaterThanOrEqual(5);
    expect(farFit.clips[0].start).toBeLessThanOrEqual(9);
    expect(farFit.clips[1].start + farFit.clips[1].duration).toBeLessThanOrEqual(9.0001);
  });
});

describe("Stage 5 lyrics integration", () => {
  function sampleLyrics(): LyricsDoc {
    return normalizeLyrics({
      version: 1,
      lines: [
        {
          id: "line-1",
          text: "hello world",
          words: [
            { text: "hello", start: 1, end: 2 },
            { text: "world", start: 2, end: 3 },
          ],
        },
        {
          id: "line-2",
          text: "second line",
          words: [
            { text: "second", start: 5, end: 5.5 },
            { text: "line", start: 5.5, end: 6 },
          ],
        },
      ],
    });
  }

  function linkedClip(
    id: string,
    lineId: string,
    start: number,
    duration: number,
    trackId = "text",
  ): Clip {
    return {
      id,
      trackId,
      kind: "text",
      name: "hello world",
      text: "hello world",
      start,
      duration,
      offset: 0,
      lyricLineId: lineId,
      words: [{ text: "hello", start: 1, end: 2 }],
      wordTimings: [{ text: "hello", start: 1, end: 2 }],
      textStyle: "preset-neon",
      effects: normalizeClipEffects({ opacity: 0.7 }),
      volume: 1,
    } as unknown as Clip;
  }

  function lyricsDoc(clips: Clip[]): Doc {
    const doc = docWith(clips);
    doc.lyrics = sampleLyrics();
    return doc;
  }

  function lineBounds(doc: Doc) {
    return doc.lyrics!.lines.map((line) => [line.start, line.end]);
  }

  it("normalizes lyrics together with Stage 9 fields and round-trips both", () => {
    const doc = lyricsDoc([linkedClip("c1", "line-1", 1, 2)]);
    doc.effects = [
      { id: "fx1", kind: "grain", start: 0, duration: 2, intensity: 0.5, enabled: true },
    ];
    doc.inPoint = 1;
    doc.outPoint = 3;
    doc.loopRegion = { start: 1, end: 3 };
    doc.tracks[1].height = 88;
    const restored = normalizeTimelineDoc(JSON.parse(JSON.stringify(doc)));
    expect(restored.lyrics!.lines).toHaveLength(2);
    expect(restored.lyrics!.lines[0].words.map((word) => word.text)).toEqual([
      "hello",
      "world",
    ]);
    expect(restored.effects).toEqual(doc.effects);
    expect(restored.inPoint).toBe(1);
    expect(restored.outPoint).toBe(3);
    expect(restored.loopRegion).toEqual({ start: 1, end: 3 });
    expect(restored.tracks[1].height).toBe(88);
    expect(restored.clips[0].lyricLineId).toBe("line-1");
    expect(restored.clips[0].textStyle).toBe("preset-neon");
    expect(restored.clips[0].wordTimings).toEqual([{ text: "hello", start: 1, end: 2 }]);
    expect(restored.clips[0].effects?.opacity).toBe(0.7);
    // Old documents without lyrics still normalize to an empty lyrics document.
    const old = normalizeTimelineDoc({ clips: [], tracks: defaultTracks(), markers: [], settings: emptyDoc().settings });
    expect(old.lyrics).toEqual({ version: 1, lines: [] });
  });

  it("preserves linked clip payload fields through edits and unlinks only copies/split tails", () => {
    const doc = lyricsDoc([linkedClip("c1", "line-1", 1, 2)]);
    doc.clips[0] = { ...doc.clips[0], groupId: "grp-lyrics" };
    const clip = doc.clips[0] as unknown as Record<string, unknown>;
    expect(clip.words).toBeTruthy();
    expect(clip.textStyle).toBe("preset-neon");
    expect(clip.wordTimings).toBeTruthy();

    const trimmed = rippleTrimClip(doc, "c1", "end", 0.5);
    const trimmedClip = trimmed.clips[0] as unknown as Record<string, unknown>;
    expect(trimmedClip.lyricLineId).toBe("line-1");
    expect(trimmedClip.words).toEqual(clip.words);
    expect(trimmedClip.textStyle).toEqual(clip.textStyle);
    expect(trimmed.clips[0].effects?.opacity).toBe(0.7);

    // Slip is a no-op for text clips but must not strip any fields.
    const slipped = slipClips(doc, ["c1"], 2);
    expect(slipped).toBe(doc);

    const [left, right] = splitClipAt(doc.clips[0], 2)!;
    expect(left.lyricLineId).toBe("line-1");
    expect((left as unknown as Record<string, unknown>).words).toEqual(clip.words);
    expect((left as unknown as Record<string, unknown>).textStyle).toBe("preset-neon");
    expect((right as unknown as Record<string, unknown>).lyricLineId).toBeUndefined();
    expect((right as unknown as Record<string, unknown>).words).toBeUndefined();
    // Stage 6 text styling and alternate timing payload survive unlink/split.
    expect((right as unknown as Record<string, unknown>).textStyle).toBe("preset-neon");
    expect((right as unknown as Record<string, unknown>).wordTimings).toBeTruthy();
    expect(right.effects?.opacity).toBe(0.7);

    const unlinked = unlinkClipLink(doc.clips[0]);
    const unlinkedRecord = unlinked as unknown as Record<string, unknown>;
    expect(unlinkedRecord.lyricLineId).toBeUndefined();
    expect(unlinkedRecord.words).toBeUndefined();
    expect(unlinkedRecord.textStyle).toBe("preset-neon");
    expect(unlinkedRecord.wordTimings).toBeTruthy();
    expect(unlinked.effects?.opacity).toBe(0.7);
    expect(unlinked.groupId).toBe("grp-lyrics");

    const copy = regroupClips([
      {
        ...unlinkClipLink(doc.clips[0]),
        id: "copy",
        start: 8,
      },
    ]);
    expect((copy[0] as unknown as Record<string, unknown>).words).toBeUndefined();
    expect((copy[0] as unknown as Record<string, unknown>).textStyle).toBe("preset-neon");
    expect((copy[0] as unknown as Record<string, unknown>).wordTimings).toBeTruthy();
    expect(copy[0].groupId).not.toBe("grp-lyrics");
    expect(copy[0].groupId).toBeTruthy();
  });

  it("keeps linked lyric lines in sync with ripple trim, ripple delete and move", () => {
    const doc = lyricsDoc([
      linkedClip("a", "line-1", 1, 2),
      linkedClip("b", "line-2", 5, 1),
    ]);
    expect(lineBounds(doc)).toEqual([
      [1, 3],
      [5, 6],
    ]);

    // Ripple trim end: clip a grows 1s, downstream b and its line shift right 1s.
    const grown = rippleTrimClip(doc, "a", "end", 1);
    expect(grown.clips.map((clip) => [clip.id, clip.start, clip.duration])).toEqual([
      ["a", 1, 3],
      ["b", 6, 1],
    ]);
    expect(lineBounds(grown)).toEqual([
      [1, 4],
      [6, 7],
    ]);
    expect(grown.lyrics!.lines[0].words[1].end).toBe(4);
    expect(grown.clips[0].lyricLineId).toBe("line-1");

    // Ripple trim head: clip a shrinks by 0.5s from its head, line rescales,
    // downstream b and its line shift left 0.5s.
    const trimmed = rippleTrimClip(doc, "a", "start", 0.5);
    expect(trimmed.clips.map((clip) => [clip.id, clip.start, clip.duration])).toEqual([
      ["a", 1, 1.5],
      ["b", 4.5, 1],
    ]);
    expect(lineBounds(trimmed)).toEqual([
      [1, 2.5],
      [4.5, 5.5],
    ]);

    // Ripple delete removes clip a; b slides left by 2s and its lyric line follows.
    const deleted = rippleDelete(doc, ["a"]);
    expect(deleted.clips.map((clip) => [clip.id, clip.start])).toEqual([["b", 3]]);
    expect(lineBounds(deleted)).toEqual([
      [1, 3],
      [3, 4],
    ]);

    // Generic move shifts linked lines and keeps unknown payload fields.
    const moved = moveClips(doc, ["a"], 1.5);
    expect(moved.clips[0].start).toBe(2.5);
    expect(lineBounds(moved)).toEqual([
      [2.5, 4.5],
      [5, 6],
    ]);
    expect((moved.clips[0] as unknown as Record<string, unknown>).words).toEqual(
      (doc.clips[0] as unknown as Record<string, unknown>).words,
    );
  });

  it("shifts a linked next clip's lyric line when a transition moves it into overlap", () => {
    const doc = lyricsDoc([
      makeClip({ id: "a", trackId: "text", kind: "text", start: 0, duration: 4 }),
      linkedClip("b", "line-2", 5, 1),
    ]);
    const next = updateClipTransition(doc, "a", { type: "crossfade", overlap: 0.5 });
    expect(next.clips[1].start).toBeCloseTo(3.5, 6);
    expect(lineBounds(next)[1]).toEqual([3.5, 4.5]);
    expect(next.clips[1].lyricLineId).toBe("line-2");
  });

  it("shifts linked lyric lines on downstream clips rippled by a transition", () => {
    const doc = lyricsDoc([
      makeClip({ id: "a", trackId: "text", kind: "text", start: 0, duration: 2 }),
      linkedClip("b", "line-1", 2, 2),
      linkedClip("c", "line-2", 4, 2),
    ]);
    doc.lyrics = normalizeLyrics({
      version: 1,
      lines: [
        {
          id: "line-1",
          text: "hello world",
          words: [
            { text: "hello", start: 2, end: 3 },
            { text: "world", start: 3, end: 4 },
          ],
        },
        {
          id: "line-2",
          text: "second line",
          words: [
            { text: "second", start: 4, end: 5 },
            { text: "line", start: 5, end: 6 },
          ],
        },
      ],
    });
    expect(lineBounds(doc)).toEqual([
      [2, 4],
      [4, 6],
    ]);

    const rippled = updateClipTransition(doc, "a", { type: "crossfade", overlap: 0.5 });
    expect(rippled.clips.map((clip) => [clip.id, clip.start])).toEqual([
      ["a", 0],
      ["b", 1.5],
      ["c", 3.5],
    ]);
    expect(lineBounds(rippled)).toEqual([
      [1.5, 3.5],
      [3.5, 5.5],
    ]);
    expect(rippled.clips[1].lyricLineId).toBe("line-1");
    expect(rippled.clips[1].words).toEqual(doc.clips[1].words);
    expect(rippled.clips[2].lyricLineId).toBe("line-2");

    const restored = updateClipTransition(rippled, "a", { overlap: 0 });
    expect(restored.clips.map((clip) => [clip.id, clip.start])).toEqual([
      ["a", 0],
      ["b", 2],
      ["c", 4],
    ]);
    expect(lineBounds(restored)).toEqual([
      [2, 4],
      [4, 6],
    ]);

    const reloaded = normalizeTimelineDoc(JSON.parse(JSON.stringify(rippled)));
    expect(reloaded.clips.map((clip) => [clip.id, clip.start])).toEqual([
      ["a", 0],
      ["b", 1.5],
      ["c", 3.5],
    ]);
    expect(lineBounds(reloaded)).toEqual([
      [1.5, 3.5],
      [3.5, 5.5],
    ]);
  });

  it("keeps linked lyric lines in sync with quantize, align and fit to section", () => {
    const doc = lyricsDoc([linkedClip("a", "line-1", 1, 2)]);
    doc.settings.bpm = 120;
    doc.settings.snap = "1/4";
    doc.settings.offset = 0;

    const aligned = alignClips(doc, ["a"], "playhead", 4);
    expect(aligned.clips[0].start).toBe(4);
    expect(lineBounds(aligned)[0]).toEqual([4, 6]);

    const quantizeSource = lyricsDoc([linkedClip("a", "line-1", 1.13, 2)]);
    quantizeSource.settings.bpm = 120;
    quantizeSource.settings.snap = "1/4";
    quantizeSource.settings.offset = 0;
    const quantized = quantizeClips(quantizeSource, ["a"]);
    expect(quantized.clips[0].start).toBe(1);
    // Quantize moved the linked clip by -0.13s, so its lyric line follows.
    expect(lineBounds(quantized)[0]).toEqual([0.87, 2.87]);

    const withSection = lyricsDoc([linkedClip("a", "line-1", 2, 2)]);
    withSection.settings.bpm = 120;
    withSection.settings.snap = "1/4";
    withSection.settings.offset = 0;
    withSection.analysis = analysisWith([
      { start: 2, end: 6, label: "verse", energy: 0.4 },
    ]);
    // Selection spans 2..4, midpoint 3 -> verse [2,6], scale 2.
    const fitted = fitToSection(withSection, ["a"]);
    expect(fitted.clips[0]).toMatchObject({ start: 2, duration: 4 });
    expect(lineBounds(fitted)[0]).toEqual([2, 6]);
  });
});

describe("Stage 8 Pulse integration", () => {
  it("normalizes pulse, generate, lyricLines and clip locks alongside Stage 6/9 fields", () => {
    const doc = docWith(
      [
        makeClip({
          id: "v",
          trackId: "video",
          kind: "video",
          start: 0,
          duration: 2,
          locked: true,
          textStyle: "preset-neon",
          wordTimings: [{ text: "hi", start: 0, end: 1 }],
          effects: normalizeClipEffects({ opacity: 0.5 }),
          volume: 0.6,
        }),
      ],
      (d) => {
        d.pulse = {
          preset: "hype",
          intensity: 0.8,
          points: [
            { time: 0, value: 0.2 },
            { time: 2, value: 1 },
          ],
          timeBase: "media",
        };
        d.generate = {
          seed: 4821,
          preset: "hype",
          intensity: 0.8,
          mode: "auto",
          minShot: 0.4,
          maxShot: 1.5,
          locks: ["v"],
        };
        d.lyricLines = [
          {
            text: "hi there",
            start: 0,
            end: 1,
            words: [{ text: "hi", start: 0, end: 0.5 }],
          },
        ];
        d.effects = [
          { id: "fx1", kind: "grain", start: 0, duration: 2, intensity: 0.4, enabled: true },
        ];
        d.inPoint = 0;
        d.outPoint = 2;
        d.loopRegion = { start: 0, end: 2 };
        d.tracks[1].height = 84;
      },
    );
    const restored = normalizeTimelineDoc(JSON.parse(JSON.stringify(doc)));
    expect(restored.pulse).toEqual(doc.pulse);
    expect(restored.generate).toEqual(doc.generate);
    expect(restored.lyricLines).toEqual(doc.lyricLines);
    expect(restored.clips[0].locked).toBe(true);
    expect(restored.clips[0].textStyle).toBe("preset-neon");
    expect(restored.clips[0].wordTimings).toEqual([{ text: "hi", start: 0, end: 1 }]);
    expect(restored.clips[0].effects?.opacity).toBe(0.5);
    expect(restored.clips[0].volume).toBe(0.6);
    expect(restored.effects).toEqual(doc.effects);
    expect(restored.inPoint).toBe(0);
    expect(restored.outPoint).toBe(2);
    expect(restored.loopRegion).toEqual({ start: 0, end: 2 });
    expect(restored.tracks[1].height).toBe(84);
    expect(normalizeTimelineDoc(restored)).toEqual(restored);
  });

  it("keeps locked clips non-editable while unlocked neighbours still ripple", () => {
    const lockedFx = makeClip({
      id: "a",
      trackId: "video",
      kind: "video",
      start: 0,
      duration: 2,
      sourceDuration: 10,
      locked: true,
      effects: normalizeClipEffects({ opacity: 0.8 }),
    });
    const neighbor = makeClip({
      id: "b",
      trackId: "video",
      kind: "video",
      start: 3,
      duration: 2,
      sourceDuration: 10,
    });
    const tail = makeClip({ id: "c", trackId: "video", kind: "video", start: 6, duration: 2 });
    const doc = docWith([lockedFx, neighbor, tail]);

    expect(setClipEffects(doc, "a", { opacity: 0.2 })).toBe(doc);
    expect(setClipVolume(doc, "a", 0.5)).toBe(doc);
    expect(resetClipEffects(doc, "a")).toBe(doc);
    expect(groupClips(doc, ["a", "b"])).toBe(doc);
    expect(moveClips(doc, ["a"], 1)).toBe(doc);
    expect(deleteClips(doc, ["a", "b"]).clips.map((clip) => clip.id)).toEqual(["a", "c"]);
    expect(rippleDelete(doc, ["a"])).toBe(doc);

    // Ripple trim moves only unlocked downstream clips, never the locked clip.
    const trimDoc = docWith([
      makeClip({ id: "b", trackId: "video", kind: "video", start: 0, duration: 2, sourceDuration: 10 }),
      makeClip({ id: "locked", trackId: "video", kind: "video", start: 4, duration: 2, locked: true }),
      makeClip({ id: "c", trackId: "video", kind: "video", start: 8, duration: 2 }),
    ]);
    const trimmed = rippleTrimClip(trimDoc, "b", "end", 1);
    expect(trimmed.clips.map((clip) => [clip.id, clip.start])).toEqual([
      ["b", 0],
      ["locked", 4],
      ["c", 9],
    ]);
    expect(rippleTrimClip(trimDoc, "locked", "end", 1)).toBe(trimDoc);

    // Quantize skips a locked clip (no change -> same document reference).
    const qDoc = docWith([
      makeClip({ id: "locked", trackId: "video", kind: "video", start: 1.13, duration: 1, locked: true }),
    ]);
    expect(quantizeClips(qDoc, ["locked"], 0.5, 0)).toBe(qDoc);
    expect(alignClips(qDoc, ["locked"], "left")).toBe(qDoc);

    // A transition cannot move a locked following clip into overlap.
    const transitionDoc = docWith([
      makeClip({ id: "t", trackId: "video", kind: "video", start: 0, duration: 2 }),
      makeClip({ id: "locked", trackId: "video", kind: "video", start: 3, duration: 2, locked: true }),
    ]);
    expect(updateClipTransition(transitionDoc, "t", { type: "crossfade", overlap: 0.5 })).toBe(
      transitionDoc,
    );
  });
});

describe("stress scenario and performance", () => {
  it("handles 200 clips through the full Stage 9 operation set", () => {
    const doc = normalizeTimelineDoc(JSON.parse(JSON.stringify(stressDoc(200))));
    expect(doc.clips).toHaveLength(200);
    expect(doc.tracks.map((track) => track.id)).toEqual(["text", "video", "audio", "sfx"]);
    expect(doc.effects?.length).toBeGreaterThan(0);

    const started = performance.now();
    let next = doc;
    // Ripple delete one grouped pair (8 clips) and verify the clip count.
    const groupId = doc.clips.find((clip) => clip.groupId)!.groupId!;
    const groupIds = doc.clips.filter((clip) => clip.groupId === groupId).map((clip) => clip.id);
    next = rippleDelete(next, [groupIds[0]]);
    expect(next.clips).toHaveLength(200 - groupIds.length);

    next = quantizeClips(next, next.clips.slice(0, 40).map((clip) => clip.id));
    next = alignClips(next, next.clips.slice(0, 10).map((clip) => clip.id), "left");
    next = slipClips(next, next.clips.slice(0, 20).map((clip) => clip.id), 0.25);
    for (const clip of next.clips.slice(0, 50)) {
      next = setClipEffects(next, clip.id, { opacity: 0.8, transform: { scale: 1.1 }, color: { contrast: 10 } });
    }
    next = setTrackHeight(next, "video", 88);
    next = toggleOverlayKind(next, "glitch", { start: 0, end: 4 });
    next = updateClipTransition(next, next.clips.find((clip) => clip.trackId === "video")!.id, {
      type: "crossfade",
      overlap: 0.4,
    });
    const normalizedAgain = normalizeTimelineDoc(JSON.parse(JSON.stringify(next)));
    const elapsed = performance.now() - started;

    expect(normalizedAgain.clips.length).toBe(next.clips.length);
    expect(normalizedAgain.clips[0].effects?.opacity).toBe(0.8);
    expect(normalizedAgain.tracks.find((track) => track.id === "video")?.height).toBe(88);
    expect(overlayKindEnabled(normalizedAgain, "glitch")).toBe(true);
    // Generous budget: guards against accidental O(n^2) blow-ups on 200 clips.
    expect(elapsed).toBeLessThan(2000);
  });
});
