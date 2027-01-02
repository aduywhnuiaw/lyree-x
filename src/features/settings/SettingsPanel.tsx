import { Download, RefreshCw } from "lucide-react";
import type { UpdaterControls } from "../updates/useUpdater";
import { describeSettingsView } from "../updates/updatePresentation";

type SettingsPanelProps = {
  updater: UpdaterControls;
  onOpenUpdate: () => void;
};

export function SettingsPanel({ updater, onOpenUpdate }: SettingsPanelProps) {
  const view = describeSettingsView(updater, onOpenUpdate);

  return (
    <>
      <div className="panel-heading">
        <div>
          <p className="eyebrow">Lyree X</p>
          <h2>Настройки</h2>
        </div>
        <span className="status-dot" />
      </div>

      <div className="settings-block">
        <span className="field-label">Версия приложения</span>
        <div className="settings-version">
          <strong className="mono">{view.versionLabel}</strong>
          <span className="badge">Стабильная</span>
        </div>
        <p className="settings-note">
          Канал обновлений: только опубликованные стабильные релизы. Черновики и
          пре-релизы приложению не видны.
        </p>
      </div>

      <div className="settings-block">
        <span className="field-label">Обновления</span>
        <p
          className={`settings-status${view.isError ? " is-error" : ""}`}
          role="status"
          aria-live="polite"
        >
          {view.status}
        </p>
        {view.unconfiguredReason && <p className="settings-note">{view.unconfiguredReason}</p>}
        {view.checkedLabel && (
          <p className="settings-note mono">Последняя проверка: {view.checkedLabel}</p>
        )}
        {view.deferredMessage && (
          <p className="settings-warning" role="alert">
            {view.deferredMessage}
          </p>
        )}

        <div className="settings-actions">
          <button
            className="ghost wide"
            type="button"
            onClick={view.checkAction}
            disabled={!view.canCheck}
          >
            <RefreshCw size={15} className={view.checking ? "spin" : undefined} />
            {view.checkLabel}
          </button>
          {view.showUpdateButton && view.updateButtonLabel && view.updateAction && (
            <button className="primary wide" type="button" onClick={view.updateAction}>
              <Download size={15} />
              {view.updateButtonLabel}
            </button>
          )}
        </div>

        <p className="settings-note">
          Автопроверка: при запуске и каждые 6 часов. Во время экспорта или рендера
          проверка и установка откладываются.
        </p>
      </div>
    </>
  );
}
