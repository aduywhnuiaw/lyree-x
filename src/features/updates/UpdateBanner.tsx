import { AlertTriangle, Download } from "lucide-react";
import type { UpdaterState } from "./updaterState";
import { describeUpdateBanner } from "./updatePresentation";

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
  const view = describeUpdateBanner(state);
  if (!view) {
    return null;
  }

  return (
    <section
      className={`update-banner${view.failed ? " is-error" : ""}`}
      role="status"
      aria-live="polite"
      aria-label="Обновление Lyree X"
    >
      <span className="update-banner-icon" aria-hidden="true">
        {view.failed ? <AlertTriangle size={17} /> : <Download size={17} />}
      </span>
      <div className="update-banner-body">
        <strong>{view.title}</strong>
        <span className="update-banner-meta">{view.meta}</span>
        {view.deferredMessage && (
          <span className="update-banner-warn">{view.deferredMessage}</span>
        )}
      </div>
      <div className="update-banner-actions">
        <button className="ghost compact" type="button" onClick={onDismiss}>
          Позже
        </button>
        <button className="primary compact" type="button" onClick={onReview}>
          {view.actionLabel}
        </button>
      </div>
    </section>
  );
}
