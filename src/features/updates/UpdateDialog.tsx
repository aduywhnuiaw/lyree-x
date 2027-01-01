import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, Download, ShieldCheck, X } from "lucide-react";
import { useDialogReturnFocus } from "../../lib/dialogFocus";
import {
  downloadProgressPercent,
  formatBytes,
  formatUpdateDate,
  type InstallStage,
  type UpdaterState,
} from "./updaterState";

type UpdateDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state: UpdaterState;
  onInstall: () => void;
  onDismiss: () => void;
};

const STAGE_LABEL: Record<InstallStage, string> = {
  downloading: "Загрузка пакета обновления",
  verifying: "Проверка подписи и установка",
  installing: "Установка обновления",
  restarting: "Перезапуск приложения",
};

function dialogTitle(state: UpdaterState): string {
  const phase = state.phase;
  if (phase.kind === "downloading") {
    if (phase.stage === "restarting") {
      return "Обновление установлено";
    }
    if (phase.stage === "verifying" || phase.stage === "installing") {
      return `Установка Lyree X ${phase.update.version}`;
    }
    return `Загрузка обновления ${phase.update.version}`;
  }
  if (phase.kind === "failed") {
    return phase.update
      ? `Не удалось установить обновление ${phase.update.version}`
      : "Не удалось проверить обновления";
  }
  if (phase.kind === "available") {
    return `Доступно обновление Lyree X ${phase.update.version}`;
  }
  return "Обновление Lyree X";
}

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
  const phase = state.phase;
  const update =
    phase.kind === "available"
      ? phase.update
      : phase.kind === "downloading"
        ? phase.update
        : phase.kind === "failed"
          ? phase.update
          : null;
  const installing = phase.kind === "downloading";
  const downloaded = phase.kind === "downloading" ? phase.downloaded : 0;
  const total = phase.kind === "downloading" ? phase.total : null;
  const percent = downloadProgressPercent(downloaded, total);
  const size = update ? formatBytes(update.sizeBytes) : null;
  const date = update ? formatUpdateDate(update.date) : null;
  const failedInstall = phase.kind === "failed" && phase.stage === "install";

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
                <h2>{dialogTitle(state)}</h2>
              </Dialog.Title>
              <Dialog.Description id="update-dialog-desc" className="update-dialog-subtitle">
                {update
                  ? `Текущая версия ${update.currentVersion || state.currentVersion || "—"} → новая версия ${update.version}. Проекты, настройки и модель Whisper останутся на месте.`
                  : "Проверьте обновления в настройках или повторите попытку позже."}
              </Dialog.Description>
            </div>
            {!installing && (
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
                  <strong className="mono">{size ?? "уточняется при загрузке"}</strong>
                </div>
                <div>
                  <span className="field-label">Дата</span>
                  <strong>{date ?? "—"}</strong>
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
                <div className="update-notes">
                  {update.notes ?? "Описание изменений не приложено. Полный список — в CHANGELOG репозитория."}
                </div>
              </section>
            )}

            {state.deferredMessage && (
              <p className="update-alert is-warning" role="alert">
                <AlertTriangle size={15} aria-hidden="true" />
                <span>{state.deferredMessage}</span>
              </p>
            )}

            {phase.kind === "failed" && (
              <p className="update-alert is-error" role="alert">
                <AlertTriangle size={15} aria-hidden="true" />
                <span>{phase.message}</span>
              </p>
            )}

            {phase.kind === "downloading" && (
              <div className="update-progress" role="status" aria-live="polite">
                <div
                  className={`update-progress-track${percent === null && phase.stage === "downloading" ? " is-indeterminate" : ""}`}
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent ?? undefined}
                  aria-label={STAGE_LABEL[phase.stage]}
                >
                  <span
                    className="update-progress-fill"
                    style={{
                      width: `${
                        percent ??
                        (phase.stage === "downloading" ? 12 : 100)
                      }%`,
                    }}
                  />
                </div>
                <div className="update-progress-meta mono">
                  <span>{STAGE_LABEL[phase.stage]}</span>
                  <span>
                    {percent !== null ? `${percent}%` : formatBytes(downloaded) ?? ""}
                  </span>
                </div>
                {total !== null && (
                  <div className="update-progress-bytes mono muted">
                    {formatBytes(downloaded) ?? "0 Б"} / {formatBytes(total) ?? ""}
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

            {phase.kind === "downloading" && (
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
                  <Download size={15} /> {STAGE_LABEL[phase.stage]}…
                </button>
              </>
            ) : (
              <>
                <button className="ghost" type="button" onClick={handleLater}>
                  Позже
                </button>
                {update && (
                  <button className="primary" type="button" onClick={onInstall}>
                    <Download size={15} />
                    {failedInstall ? "Повторить установку" : "Установить и перезапустить"}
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
