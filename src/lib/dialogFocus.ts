import { useRef } from "react";
import type { RefObject } from "react";

type CloseAutoFocusEvent = { preventDefault: () => void };

/**
 * Restores focus to the control that opened an externally-controlled Radix
 * dialog (Dialog.Trigger is not used by these feature dialogs). If that
 * control disappeared while the dialog was open, falls back to a stable
 * selector or an external ref (for example the topbar Export button).
 */
export function useDialogReturnFocus(
  open: boolean,
  fallbackSelector?: string,
  externalFallback?: RefObject<HTMLElement | null>,
) {
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(open);
  if (open && !wasOpenRef.current && typeof document !== "undefined") {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) {
      returnFocusRef.current = active;
    }
  }
  wasOpenRef.current = open;

  return (event: CloseAutoFocusEvent) => {
    const candidates: Array<HTMLElement | null | undefined> = [
      returnFocusRef.current,
      externalFallback?.current,
      fallbackSelector && typeof document !== "undefined"
        ? document.querySelector<HTMLElement>(fallbackSelector)
        : null,
    ];
    const target = candidates.find(
      (element): element is HTMLElement =>
        element instanceof HTMLElement && element.isConnected,
    );
    if (target) {
      event.preventDefault();
      target.focus();
    }
  };
}
