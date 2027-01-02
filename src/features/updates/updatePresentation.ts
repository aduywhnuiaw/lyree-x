/**
 * Pure presentation/view-model helpers for the updater UI.
 *
 * Extracted from `UpdateDialog`, `UpdateBanner` and `SettingsPanel` so the
 * version/status/check/install-button logic can be unit-tested with mocked
 * updater objects and states without a DOM framework.
 */
import {
  describeUpdaterStatus,
  downloadProgressPercent,
  formatBytes,
  formatCheckedAt,
  formatUpdateDate,
  type InstallStage,
  type UpdateInfo,
  type UpdaterState,
} from "./updaterState";

export const UPDATE_STAGE_LABEL: Record<InstallStage, string> = {
  downloading: "Загрузка пакета обновления",
  verifying: "Проверка подписи и установка",
  installing: "Установка обновления",
  restarting: "Перезапуск приложения",
};

export const UPDATE_NOTES_FALLBACK =
  "Описание изменений не приложено. Полный список — в CHANGELOG репозитория.";

export type UpdateDialogView = {
  title: string;
  update: UpdateInfo | null;
  description: string;
  notes: string;
  installing: boolean;
  canClose: boolean;
  failedInstall: boolean;
  failedMessage: string | null;
  deferredMessage: string | null;
  stageLabel: string | null;
  percent: number | null;
  progressWidth: number;
  indeterminate: boolean;
  downloaded: number;
  total: number | null;
  sizeLabel: string | null;
  dateLabel: string | null;
  installButtonLabel: string | null;
};

export function describeUpdateDialog(state: UpdaterState): UpdateDialogView {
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
  const percent = installing ? downloadProgressPercent(downloaded, total) : null;
  const stage = phase.kind === "downloading" ? phase.stage : null;
  const failedInstall = phase.kind === "failed" && phase.stage === "install";

  let title = "Обновление Lyree X";
  if (phase.kind === "downloading") {
    if (phase.stage === "restarting") {
      title = "Обновление установлено";
    } else if (phase.stage === "verifying" || phase.stage === "installing") {
      title = `Установка Lyree X ${phase.update.version}`;
    } else {
      title = `Загрузка обновления ${phase.update.version}`;
    }
  } else if (phase.kind === "failed") {
    title = phase.update
      ? `Не удалось установить обновление ${phase.update.version}`
      : "Не удалось проверить обновления";
  } else if (phase.kind === "available") {
    title = `Доступно обновление Lyree X ${phase.update.version}`;
  }

  return {
    title,
    update,
    description: update
      ? `Текущая версия ${update.currentVersion || state.currentVersion || "—"} → новая версия ${update.version}. Проекты, настройки и модель Whisper останутся на месте.`
      : "Проверьте обновления в настройках или повторите попытку позже.",
    notes: update ? (update.notes ?? UPDATE_NOTES_FALLBACK) : "",
    installing,
    canClose: !installing,
    failedInstall,
    failedMessage: phase.kind === "failed" ? phase.message : null,
    deferredMessage: state.deferredMessage,
    stageLabel: stage ? UPDATE_STAGE_LABEL[stage] : null,
    percent,
    progressWidth: percent ?? (stage === "downloading" ? 12 : 100),
    indeterminate: percent === null && stage === "downloading",
    downloaded,
    total,
    sizeLabel: update ? formatBytes(update.sizeBytes) : null,
    dateLabel: update ? formatUpdateDate(update.date) : null,
    installButtonLabel: update
      ? failedInstall
        ? "Повторить установку"
        : "Установить и перезапустить"
      : null,
  };
}

export type UpdateBannerView = {
  failed: boolean;
  title: string;
  meta: string;
  actionLabel: string;
  deferredMessage: string | null;
};

/** Returns null when the banner must stay hidden (no update or dismissed). */
export function describeUpdateBanner(state: UpdaterState): UpdateBannerView | null {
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
    ? (phase.kind === "failed" ? phase.message : "")
    : [
        `Текущая версия ${update.currentVersion || state.currentVersion || "—"}`,
        size ? `Размер ${size}` : null,
        date,
      ]
        .filter(Boolean)
        .join(" · ");

  return {
    failed,
    title: failed
      ? `Не удалось обновить до версии ${update.version}`
      : `Доступно обновление ${update.version}`,
    meta,
    actionLabel: failed ? "Подробнее" : "Обновить",
    deferredMessage: state.deferredMessage,
  };
}

/** Minimal shape of the mocked updater controls passed to the Settings panel. */
export type SettingsUpdaterLike = {
  state: UpdaterState;
  checkNow: () => void;
  install: () => void;
};

export type SettingsView = {
  versionLabel: string;
  status: string;
  isError: boolean;
  unconfiguredReason: string | null;
  checkedLabel: string | null;
  deferredMessage: string | null;
  canCheck: boolean;
  checking: boolean;
  checkLabel: string;
  checkAction: () => void;
  update: UpdateInfo | null;
  showUpdateButton: boolean;
  updateButtonLabel: string | null;
  updateAction: (() => void) | null;
};

export function describeSettingsView(
  updater: SettingsUpdaterLike,
  onOpenUpdate: () => void,
): SettingsView {
  const { state } = updater;
  const phase = state.phase;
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
  const showUpdateButton = Boolean(update && !installing);

  return {
    versionLabel: state.currentVersion ? `v${state.currentVersion}` : "—",
    status: describeUpdaterStatus(state),
    isError: phase.kind === "failed",
    unconfiguredReason: phase.kind === "unconfigured" ? phase.reason : null,
    checkedLabel: formatCheckedAt(state.lastCheckedAt),
    deferredMessage: state.deferredMessage,
    canCheck: !(checking || installing || unconfigured),
    checking,
    checkLabel: checking ? "Проверка…" : "Проверить обновления",
    checkAction: updater.checkNow,
    update,
    showUpdateButton,
    updateButtonLabel: update
      ? failedInstall
        ? "Повторить установку"
        : `Обновить до ${update.version}`
      : null,
    updateAction: showUpdateButton ? (failedInstall ? updater.install : onOpenUpdate) : null,
  };
}
