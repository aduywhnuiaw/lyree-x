/** Pure keyboard mapping + accessible label helper for media library rows. */

export type MediaRowKeyAction = "add" | "select" | "menu";

/**
 * Keyboard mapping for a focused media row:
 * - Enter adds the asset to the timeline (same as double-click),
 * - Space selects the row (same as single click),
 * - ContextMenu / Shift+F10 opens the row context menu.
 */
export function mediaRowKeyAction(
  key: string,
  shiftKey = false,
): MediaRowKeyAction | null {
  if (key === "Enter") {
    return "add";
  }
  if (key === " " || key === "Spacebar") {
    return "select";
  }
  if (key === "ContextMenu" || (shiftKey && key === "F10")) {
    return "menu";
  }
  return null;
}

export function mediaRowLabel(
  name: string,
  meta: string,
  options: { banned?: boolean; missing?: boolean } = {},
): string {
  const parts = [name, meta];
  if (options.banned) {
    parts.push("исключён из пула");
  }
  if (options.missing) {
    parts.push("нет файла");
  }
  return parts.filter(Boolean).join(" · ");
}
