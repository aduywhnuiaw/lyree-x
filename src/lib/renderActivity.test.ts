import { afterEach, describe, expect, it } from "vitest";
import {
  activeRenderKinds,
  beginRenderActivity,
  isRenderBusy,
  renderActivityLabel,
  resetRenderActivityForTests,
  subscribeRenderActivity,
} from "./renderActivity";

afterEach(() => {
  resetRenderActivityForTests();
});

describe("render activity guard", () => {
  it("tracks overlapping activities and ignores duplicate endings", () => {
    expect(isRenderBusy()).toBe(false);
    const endExport = beginRenderActivity("export");
    const endRender = beginRenderActivity("render");
    expect(isRenderBusy()).toBe(true);
    expect(activeRenderKinds()).toEqual(["export", "render"]);
    expect(renderActivityLabel(activeRenderKinds())).toBe("экспорт");

    endExport();
    endExport();
    expect(isRenderBusy()).toBe(true);
    expect(activeRenderKinds()).toEqual(["render"]);

    endRender();
    expect(isRenderBusy()).toBe(false);
    expect(renderActivityLabel(activeRenderKinds())).toBeNull();
  });

  it("notifies subscribers about busy state changes", () => {
    const events: Array<[boolean, string[]]> = [];
    const unsubscribe = subscribeRenderActivity((busy, kinds) => {
      events.push([busy, kinds]);
    });

    const end = beginRenderActivity("transcode");
    end();
    unsubscribe();
    beginRenderActivity("export")();

    expect(events).toEqual([
      [true, ["transcode"]],
      [false, []],
    ]);
  });

  it("supports explicit activity ids", () => {
    const end = beginRenderActivity("export", "export-1");
    beginRenderActivity("export", "export-1");
    end();
    expect(isRenderBusy()).toBe(false);
  });

  it("labels transcode and export activities", () => {
    expect(renderActivityLabel(["transcode"])).toBe("перекодирование");
    expect(renderActivityLabel(["render", "transcode"])).toBe("рендер");
  });
});
