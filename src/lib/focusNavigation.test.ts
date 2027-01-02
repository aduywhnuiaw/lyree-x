import { describe, expect, it, vi } from "vitest";
import {
  getEnabledMenuItems,
  handleMenuNavigation,
  menuFocusIndex,
  menuTabDirection,
  menuTabExitIndex,
  trapFocusIndex,
} from "./focusNavigation";

describe("menuFocusIndex", () => {
  it("moves down and wraps", () => {
    expect(menuFocusIndex("ArrowDown", -1, 4)).toBe(0);
    expect(menuFocusIndex("ArrowDown", 0, 4)).toBe(1);
    expect(menuFocusIndex("ArrowDown", 3, 4)).toBe(0);
  });

  it("moves up and wraps", () => {
    expect(menuFocusIndex("ArrowUp", -1, 4)).toBe(3);
    expect(menuFocusIndex("ArrowUp", 0, 4)).toBe(3);
    expect(menuFocusIndex("ArrowUp", 2, 4)).toBe(1);
  });

  it("handles Home and End", () => {
    expect(menuFocusIndex("Home", 2, 4)).toBe(0);
    expect(menuFocusIndex("End", 1, 4)).toBe(3);
  });

  it("ignores other keys and empty menus", () => {
    expect(menuFocusIndex("Enter", 1, 4)).toBeNull();
    expect(menuFocusIndex(" ", 1, 4)).toBeNull();
    expect(menuFocusIndex("ArrowDown", 0, 0)).toBeNull();
  });
});

describe("trapFocusIndex", () => {
  it("wraps forward and backward", () => {
    expect(trapFocusIndex(0, 3, false)).toBe(1);
    expect(trapFocusIndex(2, 3, false)).toBe(0);
    expect(trapFocusIndex(0, 3, true)).toBe(2);
    expect(trapFocusIndex(1, 3, true)).toBe(0);
  });

  it("handles empty containers and focus outside", () => {
    expect(trapFocusIndex(0, 0, false)).toBe(-1);
    expect(trapFocusIndex(-1, 3, false)).toBe(0);
    expect(trapFocusIndex(-1, 3, true)).toBe(2);
  });
});

function fakeMenu(items: Array<{ disabled?: boolean; ariaDisabled?: string; hidden?: boolean }>) {
  const nodes = items.map((item) => ({
    disabled: item.disabled,
    hidden: item.hidden,
    getAttribute: (name: string) => (name === "aria-disabled" ? item.ariaDisabled ?? null : null),
    focus: vi.fn(),
  }));
  const menu = {
    querySelectorAll: () => nodes,
  } as unknown as HTMLElement;
  return { menu, nodes };
}

describe("getEnabledMenuItems", () => {
  it("skips disabled, aria-disabled and hidden items", () => {
    const { menu } = fakeMenu([
      { disabled: true },
      {},
      { ariaDisabled: "true" },
      { hidden: true },
      {},
    ]);
    expect(getEnabledMenuItems(menu)).toHaveLength(2);
  });
});

describe("menuTabDirection / menuTabExitIndex", () => {
  it("only reports a direction for Tab", () => {
    expect(menuTabDirection("Tab", false)).toBe("forward");
    expect(menuTabDirection("Tab", true)).toBe("backward");
    expect(menuTabDirection("Escape", false)).toBeNull();
    expect(menuTabDirection("ArrowDown", false)).toBeNull();
    expect(menuTabDirection("Enter", true)).toBeNull();
  });

  it("moves to the adjacent tabbable element without wrapping", () => {
    expect(menuTabExitIndex(2, 5, false)).toBe(3);
    expect(menuTabExitIndex(2, 5, true)).toBe(1);
    expect(menuTabExitIndex(4, 5, false)).toBeNull();
    expect(menuTabExitIndex(0, 5, true)).toBeNull();
  });

  it("falls back to the first/last element for an unknown anchor", () => {
    expect(menuTabExitIndex(-1, 4, false)).toBe(0);
    expect(menuTabExitIndex(-1, 4, true)).toBe(3);
  });

  it("returns null for an empty tab order", () => {
    expect(menuTabExitIndex(0, 0, false)).toBeNull();
    expect(menuTabExitIndex(-1, 0, true)).toBeNull();
  });
});

describe("handleMenuNavigation", () => {
  it("skips disabled entries and wraps among enabled items", () => {
    const { menu, nodes } = fakeMenu([{ disabled: true }, {}, { disabled: true }, {}]);
    const enabled = getEnabledMenuItems(menu);
    const first = enabled[0];
    expect(handleMenuNavigation(menu, "ArrowDown", first as unknown as Element)).toBe(true);
    expect(nodes[3].focus).toHaveBeenCalledTimes(1);
    expect(handleMenuNavigation(menu, "ArrowDown", nodes[3] as unknown as Element)).toBe(true);
    expect(nodes[1].focus).toHaveBeenCalledTimes(1);
    expect(handleMenuNavigation(menu, "End", nodes[1] as unknown as Element)).toBe(true);
    expect(nodes[3].focus).toHaveBeenCalledTimes(2);
    expect(handleMenuNavigation(menu, "Home", nodes[3] as unknown as Element)).toBe(true);
    expect(nodes[1].focus).toHaveBeenCalledTimes(2);
  });

  it("returns false for non-navigation keys", () => {
    const { menu } = fakeMenu([{}]);
    expect(handleMenuNavigation(menu, "Enter", null)).toBe(false);
  });
});
