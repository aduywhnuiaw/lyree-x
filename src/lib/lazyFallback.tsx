import { LoaderCircle } from "lucide-react";

/**
 * Lightweight fallbacks shown while a code-split feature chunk loads.
 * They reuse the existing tokens and spinner motion, and reserve layout space
 * in panels so lazy loading never causes a visible jump.
 */

export function DialogLoadingFallback({ label = "Загрузка…" }: { label?: string }) {
  return (
    <>
      <div className="timing-overlay lazy-overlay" aria-hidden="true" />
      <div className="lazy-dialog-fallback" role="status" aria-live="polite">
        <LoaderCircle size={16} className="spin" aria-hidden="true" />
        <span>{label}</span>
      </div>
    </>
  );
}

export function PanelLoadingFallback({
  label = "Загрузка…",
  className,
}: {
  label?: string;
  className?: string;
}) {
  return (
    <div
      className={`lazy-panel-fallback${className ? ` ${className}` : ""}`}
      role="status"
      aria-live="polite"
    >
      <LoaderCircle size={15} className="spin" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
