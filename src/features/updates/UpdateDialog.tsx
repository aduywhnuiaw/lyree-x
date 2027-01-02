import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, Download, ShieldCheck, X } from "lucide-react";
import { useDialogReturnFocus } from "../../lib/dialogFocus";
import { formatBytes, type UpdaterState } from "./updaterState";
import { describeUpdateDialog } from "./updatePresentation";

type UpdateDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state: UpdaterState;
  onInstall: () => void;
  onDismiss: () => void;
};

export function UpdateDialog({
  open,
  onOpenChange,
  state,
  onInstall,
  onDismiss,
}: UpdateDialogProps) {
  // Return focus to the control that opened the dialog (banner "Обновить" or
  // the Settings update button); fall back to the Settings rail item
  // (data-nav from the shell) when that control unmounted.
  const onCloseAutoFocus = useDialogReturnFocus(open, '[data-nav="settings"]');
  const view = describeUpdateDialog(state);
  const { update, installing } = view;

  function handleOpenChange(next: boolean) {
    // Never let an accidental Escape/outside click interrupt a download or install.
    if (!next && installing) {
      return;
    }
    onOpenChange(next);
  }

  function handleLater() {
    onDismiss();
    onOpenChange(false);
  }

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="timing-overlay update-overlay" />
        <Dialog.Content
          className="update-dialog"
          aria-describedby="update-dialog-desc"
          onCloseAutoFocus={onCloseAutoFocus}
        >
          <header className="update-dialog-head">
            <div>
              <p className="eyebrow">Обновления Lyree X</p>
              <Dialog.Title asChild>
                <h2>{view.title}</h2>
              </Dialog.Title>
              <Dialog.Description id="update-dialog-desc" className="update-dialog-subtitle">
                {view.description}
              </Dialog.Description>
            </div>
            {view.canClose && (
              <Dialog.Close asChild>
                <button className="icon-button" type="button" aria-label="Закрыть окно обновления">
                  <X size={15} />
                </button>
              </Dialog.Close>
            )}
          </header>

          <div className="update-dialog-body">
            {update && (
              <div className="update-meta">
                <div>
                  <span className="field-label">Версия</span>
                  <strong className="mono">{update.version}</strong>
                </div>
                <div>
                  <span className="field-label">Размер</span>
                  <strong className="mono">{view.sizeLabel ?? "уточняется при загрузке"}</strong>
                </div>
                <div>
                  <span className="field-label">Дата</span>
                  <strong>{view.dateLabel ?? "—"}</strong>
                </div>
                <div>
                  <span className="field-label">Канал</span>
                  <strong>Стабильный</strong>
                </div>
              </div>
            )}

            {update && (
              <section className="update-notes-block" aria-label="Что нового">
                <span className="field-label">Что нового</span>
                <div className="update-notes">{view.notes}</div>
              </section>
            )}

            {view.deferredMessage && (
              <p className="update-alert is-warning" role="alert">
                <AlertTriangle size={15} aria-hidden="true" />
                <span>{view.deferredMessage}</span>
              </p>
            )}

            {view.failedMessage && (
              <p className="update-alert is-error" role="alert">
                <AlertTriangle size={15} aria-hidden="true" />
                <span>{view.failedMessage}</span>
              </p>
            )}

            {view.installing && (
              <div className="update-progress" role="status" aria-live="polite">
                <div
                  className={`update-progress-track${view.indeterminate ? " is-indeterminate" : ""}`}
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={view.percent ?? undefined}
                  aria-label={view.stageLabel ?? undefined}
                >
                  <span
                    className="update-progress-fill"
                    style={{ width: `${view.progressWidth}%` }}
                  />
                </div>
                <div className="update-progress-meta mono">
                  <span>{view.stageLabel}</span>
                  <span>
                    {view.percent !== null
                      ? `${view.percent}%`
                      : (formatBytes(view.downloaded) ?? "")}
                  </span>
                </div>
                {view.total !== null && (
                  <div className="update-progress-bytes mono muted">
                    {formatBytes(view.downloaded) ?? "0 Б"} / {formatBytes(view.total) ?? ""}
                  </div>
                )}
              </div>
            )}

            {!installing && (
              <p className="update-shield-note">
                <ShieldCheck size={15} aria-hidden="true" />
                <span>
                  Пакет обновления скачивается с GitHub Releases и устанавливается только после
                  проверки цифровой подписи Tauri. Черновики и неопубликованные релизы приложению
                  не видны.
                </span>
              </p>
            )}

            {installing && (
              <p className="update-shield-note">
                <ShieldCheck size={15} aria-hidden="true" />
                <span>
                  Не закрывайте приложение: после установки оно перезапустится автоматически.
                  Текущая версия останется рабочей, если загрузка или проверка подписи не удастся.
                </span>
              </p>
            )}
          </div>

          <footer className="update-dialog-foot">
            {installing ? (
              <>
                <span className="mono muted">Не выключайте компьютер</span>
                <button className="primary" type="button" disabled>
                  <Download size={15} /> {view.stageLabel}…
                </button>
              </>
            ) : (
              <>
                <button className="ghost" type="button" onClick={handleLater}>
                  Позже
                </button>
                {update && view.installButtonLabel && (
                  <button className="primary" type="button" onClick={onInstall}>
                    <Download size={15} />
                    {view.installButtonLabel}
                  </button>
                )}
              </>
            )}
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
