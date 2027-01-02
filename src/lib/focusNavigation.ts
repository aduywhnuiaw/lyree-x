/**
 * Pure + lightweight DOM helpers for roving focus in menus and trapping focus
 * inside modal dialogs. Kept dependency-free so components can reuse it.
 */

export const ENABLED_MENU_ITEM_SELECTOR = [
  '[role="menuitem"]:not([disabled])',
  '[role="menuitemcheckbox"]:not([disabled])',
  '[role="menuitemradio"]:not([disabled])',
].join(", ");

export const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type=hidden])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

export type FocusableMenuItem = {
  disabled?: boolean;
  hidden?: boolean;
  focus?: () => void;
  getAttribute?: (name: string) => string | null;
};

/**
 * Resolves the next focusable index for a menu navigation key.
 * Returns null for keys that are not menu navigation keys (or an empty menu).
 */
export function menuFocusIndex(
  key: string,
  currentIndex: number,
  count: number,
): number | null {
  if (count <= 0) {
    return null;
  }
  if (key === "ArrowDown") {
    return currentIndex < 0 || currentIndex >= count ? 0 : (currentIndex + 1) % count;
  }
  if (key === "ArrowUp") {
    return currentIndex <= 0 || currentIndex >= count ? count - 1 : currentIndex - 1;
  }
  if (key === "Home") {
    return 0;
  }
  if (key === "End") {
    return count - 1;
  }
  return null;
}

/** Resolves the next index inside a wrapping focus trap (Tab / Shift+Tab). */
export function trapFocusIndex(
  currentIndex: number,
  count: number,
  shiftKey: boolean,
): number {
  if (count <= 0) {
    return -1;
  }
  if (currentIndex < 0) {
    return shiftKey ? count - 1 : 0;
  }
  if (shiftKey) {
    return currentIndex === 0 ? count - 1 : currentIndex - 1;
  }
  return currentIndex === count - 1 ? 0 : currentIndex + 1;
}

/**
 * Returns enabled menu items in DOM order. Disabled buttons, `aria-disabled`
 * items and hidden elements are excluded so roving focus skips them.
 */
export function getEnabledMenuItems(menu: HTMLElement | null): FocusableMenuItem[] {
  if (!menu) {
    return [];
  }
  return Array.from(menu.querySelectorAll(ENABLED_MENU_ITEM_SELECTOR)).filter(
    (item): item is HTMLElement & FocusableMenuItem => {
      const candidate = item as unknown as FocusableMenuItem;
      if (candidate.disabled || candidate.hidden) {
        return false;
      }
      return candidate.getAttribute?.("aria-disabled") !== "true";
    },
  ) as unknown as FocusableMenuItem[];
}

/**
 * Moves focus within a menu for ArrowUp/ArrowDown/Home/End. Returns true when
 * the key was handled. Enter/Space activation is left to the native button.
 */
export function handleMenuNavigation(
  menu: HTMLElement | null,
  key: string,
  active: Element | null = typeof document !== "undefined" ? document.activeElement : null,
): boolean {
  const items = getEnabledMenuItems(menu);
  if (items.length === 0) {
    return false;
  }
  const current = items.indexOf(active as unknown as FocusableMenuItem);
  const next = menuFocusIndex(key, current, items.length);
  if (next === null) {
    return false;
  }
  items[next]?.focus?.();
  return true;
}

/** Returns visible, enabled tabbable elements inside a container in DOM order. */
export function getFocusableElements(root: ParentNode | null): HTMLElement[] {
  if (!root) {
    return [];
  }
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hidden || el.getAttribute("aria-hidden") === "true") {
      return false;
    }
    if (el.closest("[hidden]")) {
      return false;
    }
    const style = typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
    if (style && (style.display === "none" || style.visibility === "hidden")) {
      return false;
    }
    return true;
  });
}

export type MenuTabDirection = "forward" | "backward";

/** Tab inside an open menu dismisses it instead of trapping focus. */
export function menuTabDirection(
  key: string,
  shiftKey: boolean,
): MenuTabDirection | null {
  if (key !== "Tab") {
    return null;
  }
  return shiftKey ? "backward" : "forward";
}

/**
 * Resolves the adjacent tabbable index when Tab leaves a menu. Menus close on
 * Tab and focus continues naturally: forward moves past the anchor, backward
 * moves before it. At either edge the result is null (no wrap / no trap), so
 * the caller can keep focus on the anchor.
 */
export function menuTabExitIndex(
  anchorIndex: number,
  count: number,
  shiftKey: boolean,
): number | null {
  if (count <= 0) {
    return null;
  }
  if (anchorIndex < 0) {
    return shiftKey ? count - 1 : 0;
  }
  const direction = menuTabDirection("Tab", shiftKey);
  const next = anchorIndex + (direction === "backward" ? -1 : 1);
  return next >= 0 && next < count ? next : null;
}

/**
 * Picks the element that should receive focus after a menu closes on Tab.
 * `menu` is excluded from the tabbable set because it unmounts on close;
 * `anchor` is the trigger or control that opened the menu; `fallback` covers
 * context menus whose opener is not itself tabbable (e.g. the timeline
 * section). Returns null when there is no sensible target.
 */
export function menuTabExitTarget(
  menu: HTMLElement | null,
  anchor: HTMLElement | null,
  shiftKey: boolean,
  fallback?: HTMLElement | null,
): HTMLElement | null {
  if (typeof document === "undefined") {
    return null;
  }
  const focusables = getFocusableElements(document).filter(
    (element) => !menu?.contains(element),
  );
  if (focusables.length === 0) {
    return anchor ?? fallback ?? null;
  }
  let anchorIndex = anchor ? focusables.indexOf(anchor) : -1;
  if (anchorIndex < 0 && fallback) {
    const fallbackIndex = focusables.indexOf(fallback);
    if (fallbackIndex >= 0) {
      anchorIndex = fallbackIndex;
    } else {
      return fallback;
    }
  }
  const next = menuTabExitIndex(anchorIndex, focusables.length, shiftKey);
  return next === null ? null : focusables[next] ?? null;
}
