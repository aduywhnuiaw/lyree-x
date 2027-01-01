import { Download, RefreshCw } from "lucide-react";
import {
  describeUpdaterStatus,
  formatCheckedAt,
} from "../updates/updaterState";
import type { UpdaterControls } from "../updates/useUpdater";

type SettingsPanelProps = {
  updater: UpdaterControls;
  onOpenUpdate: () => void;
};

export function SettingsPanel({ updater, onOpenUpdate }: SettingsPanelProps) {
  const { state, checkNow, install } = updater;
  const phase = state.phase;
  const version = state.currentVersion;
  const checked = formatCheckedAt(state.lastCheckedAt);
  const update =
    phase.kind === "available"
      ? phase.update
      : phase.kind === "failed" && phase.update
        ? phase.update
        : null;
  const checking = phase.kind === "checking";
  const installing = phase.kind === "downloading";
  const unconfigured = phase.kind === "unconfigured";
  const failedInstall = phase.kind === "failed" && phase.stage === "install";
  const status = describeUpdaterStatus(state);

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
          <strong className="mono">{version ? `v${version}` : "—"}</strong>
          <span className="badge">Stable</span>
        </div>
        <p className="settings-note">
          Канал обновлений: только опубликованные стабильные релизы. Черновики и
          пре-релизы приложению не видны.
        </p>
      </div>

      <div className="settings-block">
        <span className="field-label">Обновления</span>
        <p
          className={`settings-status${phase.kind === "failed" ? " is-error" : ""}`}
          role="status"
          aria-live="polite"
        >
          {status}
        </p>
        {unconfigured && phase.reason && <p className="settings-note">{phase.reason}</p>}
        {checked && <p className="settings-note mono">Последняя проверка: {checked}</p>}
        {state.deferredMessage && (
          <p className="settings-warning" role="alert">
            {state.deferredMessage}
          </p>
        )}

        <div className="settings-actions">
          <button
            className="ghost wide"
            type="button"
            onClick={checkNow}
            disabled={checking || installing || unconfigured}
          >
            <RefreshCw size={15} className={checking ? "spin" : undefined} />
            {checking ? "Проверка…" : "Проверить обновления"}
          </button>
          {update && !installing && (
            <button
              className="primary wide"
              type="button"
              onClick={failedInstall ? install : onOpenUpdate}
            >
              <Download size={15} />
              {failedInstall ? "Повторить установку" : `Обновить до ${update.version}`}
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
