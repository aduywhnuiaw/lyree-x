import { AlertTriangle, Download } from "lucide-react";
import { formatBytes, formatUpdateDate } from "./updaterState";
import type { UpdaterState } from "./updaterState";

type UpdateBannerProps = {
  state: UpdaterState;
  /** Opens the update dialog (details, release notes, size, install). */
  onReview: () => void;
  onDismiss: () => void;
};

/**
 * Non-blocking update notification. The user can postpone it ("Позже") or
 * open the update dialog ("Обновить"). It never steals focus or blocks work.
 */
export function UpdateBanner({ state, onReview, onDismiss }: UpdateBannerProps) {
  const phase = state.phase;
  const update =
    phase.kind === "available"
      ? phase.update
      : phase.kind === "failed" && phase.update
        ? phase.update
        : null;
  if (!update || state.dismissedVersion === update.version) {
    return null;
  }

  const failed = phase.kind === "failed";
  const size = formatBytes(update.sizeBytes);
  const date = formatUpdateDate(update.date);
  const meta = failed
    ? phase.message
    : [
        `Текущая версия ${update.currentVersion || state.currentVersion || "—"}`,
        size ? `Размер ${size}` : null,
        date,
      ]
        .filter(Boolean)
        .join(" · ");

  return (
    <section
      className={`update-banner${failed ? " is-error" : ""}`}
      role="status"
      aria-live="polite"
      aria-label="Обновление Lyree X"
    >
      <span className="update-banner-icon" aria-hidden="true">
        {failed ? <AlertTriangle size={17} /> : <Download size={17} />}
      </span>
      <div className="update-banner-body">
        <strong>
          {failed
            ? `Не удалось обновить до версии ${update.version}`
            : `Доступно обновление ${update.version}`}
        </strong>
        <span className="update-banner-meta">{meta}</span>
        {state.deferredMessage && (
          <span className="update-banner-warn">{state.deferredMessage}</span>
        )}
      </div>
      <div className="update-banner-actions">
        <button className="ghost compact" type="button" onClick={onDismiss}>
          Позже
        </button>
        <button className="primary compact" type="button" onClick={onReview}>
          {failed ? "Подробнее" : "Обновить"}
        </button>
      </div>
    </section>
  );
}
