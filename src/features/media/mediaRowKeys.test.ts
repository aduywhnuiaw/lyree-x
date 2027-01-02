import { describe, expect, it } from "vitest";
import { mediaRowKeyAction, mediaRowLabel } from "./mediaRowKeys";

describe("mediaRowKeyAction", () => {
  it("maps Enter to add and Space to select", () => {
    expect(mediaRowKeyAction("Enter")).toBe("add");
    expect(mediaRowKeyAction(" ")).toBe("select");
    expect(mediaRowKeyAction("Spacebar")).toBe("select");
  });

  it("opens the context menu with ContextMenu or Shift+F10 only", () => {
    expect(mediaRowKeyAction("ContextMenu")).toBe("menu");
    expect(mediaRowKeyAction("F10", true)).toBe("menu");
    expect(mediaRowKeyAction("F10", false)).toBeNull();
  });

  it("ignores unrelated keys and modifiers", () => {
    expect(mediaRowKeyAction("Tab")).toBeNull();
    expect(mediaRowKeyAction("Escape")).toBeNull();
    expect(mediaRowKeyAction("ArrowDown")).toBeNull();
    expect(mediaRowKeyAction("m")).toBeNull();
  });
});

describe("mediaRowLabel", () => {
  it("joins name, meta and status flags", () => {
    expect(mediaRowLabel("intro.mp4", "00:18 · 1920×1080")).toBe(
      "intro.mp4 · 00:18 · 1920×1080",
    );
    expect(
      mediaRowLabel("old.png", "--:--", { banned: true, missing: true }),
    ).toBe("old.png · --:-- · исключён из пула · нет файла");
  });
});
