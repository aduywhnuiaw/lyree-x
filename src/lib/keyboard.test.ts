import { describe, expect, it } from "vitest";
import {
  hasOpenDialog,
  isGlobalHotkeyBlocked,
  isTypingTarget,
} from "./keyboard";

function fakeTarget(overrides: Record<string, unknown>) {
  return { ...overrides } as unknown as EventTarget;
}

describe("isTypingTarget", () => {
  it("blocks inputs, textareas and selects", () => {
    expect(isTypingTarget(fakeTarget({ tagName: "INPUT" }))).toBe(true);
    expect(isTypingTarget(fakeTarget({ tagName: "TEXTAREA" }))).toBe(true);
    expect(isTypingTarget(fakeTarget({ tagName: "SELECT" }))).toBe(true);
  });

  it("blocks contenteditable nodes and descendants", () => {
    expect(isTypingTarget(fakeTarget({ tagName: "DIV", isContentEditable: true }))).toBe(true);
    expect(
      isTypingTarget(
        fakeTarget({
          tagName: "SPAN",
          isContentEditable: false,
          closest: (selector: string) => (selector.includes("contenteditable") ? {} : null),
        }),
      ),
    ).toBe(true);
  });

  it("allows buttons, body and other non-editable targets", () => {
    expect(isTypingTarget(fakeTarget({ tagName: "BUTTON" }))).toBe(false);
    expect(isTypingTarget(fakeTarget({ tagName: "BODY" }))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});

describe("hasOpenDialog", () => {
  const root = (found: boolean) =>
    ({ querySelector: () => (found ? {} : null) }) as unknown as ParentNode;

  it("detects open dialogs via role or native dialog[open]", () => {
    expect(hasOpenDialog(root(true))).toBe(true);
    expect(hasOpenDialog(root(false))).toBe(false);
  });
});

describe("isGlobalHotkeyBlocked", () => {
  const noDialog = { querySelector: () => null } as unknown as ParentNode;
  const dialog = { querySelector: () => ({}) } as unknown as ParentNode;

  it("blocks typing targets and open dialogs", () => {
    expect(isGlobalHotkeyBlocked(fakeTarget({ tagName: "INPUT" }), noDialog)).toBe(true);
    expect(isGlobalHotkeyBlocked(fakeTarget({ tagName: "BODY" }), dialog)).toBe(true);
  });

  it("allows hotkeys on the page with no dialog", () => {
    expect(isGlobalHotkeyBlocked(fakeTarget({ tagName: "BODY" }), noDialog)).toBe(false);
    expect(isGlobalHotkeyBlocked(fakeTarget({ tagName: "BUTTON" }), noDialog)).toBe(false);
  });
});
