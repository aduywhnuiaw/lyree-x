/**
 * Shared guard for global timeline/editor hotkeys.
 *
 * Single-letter shortcuts and Space-to-play must not fire while the user is
 * typing in a form control or while a dialog/popover is open. Tab navigation
 * is never blocked here.
 */
export type KeyboardTargetLike = {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
};

export function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as unknown as KeyboardTargetLike | null;
  if (!element) {
    return false;
  }
  if (element.isContentEditable) {
    return true;
  }
  const tag = element.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (typeof element.closest === "function") {
    return Boolean(element.closest('[contenteditable="true"]'));
  }
  return false;
}

export function hasOpenDialog(root: ParentNode = document): boolean {
  return Boolean(
    root.querySelector(
      '[role="dialog"], [role="alertdialog"], dialog[open]',
    ),
  );
}

export function isGlobalHotkeyBlocked(
  target: EventTarget | null,
  root: ParentNode = document,
): boolean {
  return isTypingTarget(target) || hasOpenDialog(root);
}
