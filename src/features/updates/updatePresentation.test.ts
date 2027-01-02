import { describe, expect, it, vi } from "vitest";
import {
  createInitialUpdaterState,
  updaterReducer,
  type UpdateInfo,
  type UpdaterState,
} from "./updaterState";
import {
  UPDATE_NOTES_FALLBACK,
  UPDATE_STAGE_LABEL,
  describeSettingsView,
  describeUpdateBanner,
  describeUpdateDialog,
} from "./updatePresentation";

const update: UpdateInfo = {
  version: "0.2.0",
  currentVersion: "0.1.0",
  date: "2027-01-02T10:00:00Z",
  notes: "Новый рендерер текста",
  sizeBytes: 12 * 1024 * 1024,
};

function configured(): UpdaterState {
  return updaterReducer(createInitialUpdaterState(), {
    type: "configured",
    currentVersion: "0.1.0",
  });
}

function withUpdate(): UpdaterState {
  return updaterReducer(configured(), { type: "update-found", at: 1_000, update });
}

describe("update dialog view model", () => {
  it("renders an idle dialog without an update", () => {
    const view = describeUpdateDialog(createInitialUpdaterState());
    expect(view.title).toBe("Обновление Lyree X");
    expect(view.update).toBeNull();
    expect(view.notes).toBe("");
    expect(view.description).toContain("Проверьте обновления");
    expect(view.installing).toBe(false);
    expect(view.canClose).toBe(true);
    expect(view.installButtonLabel).toBeNull();
    expect(view.failedMessage).toBeNull();
  });

  it("shows available update metadata, notes and fallback notes", () => {
    const view = describeUpdateDialog(withUpdate());
    expect(view.title).toBe("Доступно обновление Lyree X 0.2.0");
    expect(view.description).toContain("0.1.0 → новая версия 0.2.0");
    expect(view.description).toContain("модель Whisper останутся на месте");
    expect(view.notes).toBe("Новый рендерер текста");
    expect(view.sizeLabel).toContain("12");
    expect(view.dateLabel).toContain("2027");
    expect(view.installButtonLabel).toBe("Установить и перезапустить");
    expect(view.canClose).toBe(true);

    const noNotes = describeUpdateDialog(
      updaterReducer(configured(), {
        type: "update-found",
        at: 1_000,
        update: { ...update, notes: null, sizeBytes: null, date: null },
      }),
    );
    expect(noNotes.notes).toBe(UPDATE_NOTES_FALLBACK);
    expect(noNotes.sizeLabel).toBeNull();
    expect(noNotes.dateLabel).toBeNull();
  });

  it("tracks download progress, unknown total and signature/install stages", () => {
    let state = updaterReducer(withUpdate(), { type: "install-started" });
    let view = describeUpdateDialog(state);
    expect(view.title).toBe("Загрузка обновления 0.2.0");
    expect(view.installing).toBe(true);
    expect(view.canClose).toBe(false);
    expect(view.stageLabel).toBe(UPDATE_STAGE_LABEL.downloading);
    expect(view.percent).toBe(0);
    expect(view.progressWidth).toBe(0);

    // Unknown Content-Length: indeterminate bar, no percent.
    const withoutSize = updaterReducer(configured(), {
      type: "update-found",
      at: 1_000,
      update: { ...update, sizeBytes: null },
    });
    state = updaterReducer(withoutSize, { type: "install-started" });
    state = updaterReducer(state, { type: "download-progress", chunkLength: 123 });
    view = describeUpdateDialog(state);
    expect(view.percent).toBeNull();
    expect(view.indeterminate).toBe(true);
    expect(view.progressWidth).toBe(12);
    expect(view.downloaded).toBe(123);
    expect(view.total).toBeNull();

    // Known Content-Length: 25 %.
    state = updaterReducer(withUpdate(), { type: "install-started" });
    state = updaterReducer(state, { type: "download-started", contentLength: 400 });
    state = updaterReducer(state, { type: "download-progress", chunkLength: 100 });
    view = describeUpdateDialog(state);
    expect(view.percent).toBe(25);
    expect(view.progressWidth).toBe(25);
    expect(view.downloaded).toBe(100);
    expect(view.total).toBe(400);
    expect(view.indeterminate).toBe(false);

    // Download finished -> signature verification/install stage.
    state = updaterReducer(state, { type: "download-finished" });
    view = describeUpdateDialog(state);
    expect(view.title).toBe("Установка Lyree X 0.2.0");
    expect(view.stageLabel).toBe(UPDATE_STAGE_LABEL.verifying);
    expect(view.progressWidth).toBe(100);
    expect(view.installing).toBe(true);
    expect(view.canClose).toBe(false);

    // Install finished -> restart stage.
    state = updaterReducer(state, { type: "install-finished" });
    view = describeUpdateDialog(state);
    expect(view.title).toBe("Обновление установлено");
    expect(view.stageLabel).toBe(UPDATE_STAGE_LABEL.restarting);
    expect(view.installButtonLabel).toBe("Установить и перезапустить");
  });

  it("shows install and check failures with retry labels", () => {
    let state = updaterReducer(withUpdate(), { type: "install-started" });
    state = updaterReducer(state, {
      type: "install-failed",
      message: "Подпись обновления не прошла проверку.",
    });
    let view = describeUpdateDialog(state);
    expect(view.title).toBe("Не удалось установить обновление 0.2.0");
    expect(view.failedInstall).toBe(true);
    expect(view.failedMessage).toBe("Подпись обновления не прошла проверку.");
    expect(view.installButtonLabel).toBe("Повторить установку");
    expect(view.canClose).toBe(true);

    state = updaterReducer(configured(), {
      type: "check-failed",
      at: 1_000,
      message: "Нет подключения к серверу обновлений.",
    });
    view = describeUpdateDialog(state);
    expect(view.title).toBe("Не удалось проверить обновления");
    expect(view.update).toBeNull();
    expect(view.failedInstall).toBe(false);
    expect(view.failedMessage).toContain("Нет подключения");
    expect(view.installButtonLabel).toBeNull();
    expect(view.notes).toBe("");
  });
});

describe("update banner view model", () => {
  it("shows version, current version, size/date and actions for an offered update", () => {
    const view = describeUpdateBanner(withUpdate());
    expect(view).not.toBeNull();
    expect(view?.title).toBe("Доступно обновление 0.2.0");
    expect(view?.meta).toContain("Текущая версия 0.1.0");
    expect(view?.meta).toContain("Размер");
    expect(view?.meta).toContain("2027");
    expect(view?.actionLabel).toBe("Обновить");
    expect(view?.failed).toBe(false);
  });

  it("hides for idle/downloading states and dismissed versions only", () => {
    expect(describeUpdateBanner(createInitialUpdaterState())).toBeNull();
    expect(
      describeUpdateBanner(updaterReducer(withUpdate(), { type: "install-started" })),
    ).toBeNull();

    const dismissed = updaterReducer(withUpdate(), { type: "dismiss" });
    expect(describeUpdateBanner(dismissed)).toBeNull();
    const newer = updaterReducer(dismissed, {
      type: "update-found",
      at: 2_000,
      update: { ...update, version: "0.3.0" },
    });
    expect(describeUpdateBanner(newer)?.title).toBe("Доступно обновление 0.3.0");
  });

  it("shows a failure banner with details action and deferred warning", () => {
    let state = updaterReducer(withUpdate(), { type: "install-started" });
    state = updaterReducer(state, { type: "install-failed", message: "Нет сети" });
    state = updaterReducer(state, { type: "install-deferred", message: "Идёт экспорт." });
    const view = describeUpdateBanner(state);
    expect(view?.failed).toBe(true);
    expect(view?.title).toBe("Не удалось обновить до версии 0.2.0");
    expect(view?.meta).toBe("Нет сети");
    expect(view?.actionLabel).toBe("Подробнее");
    expect(view?.deferredMessage).toBe("Идёт экспорт.");
  });
});

describe("settings panel view model (mocked updater)", () => {
  function mockedUpdater(state: UpdaterState) {
    return {
      state,
      checkNow: vi.fn(),
      install: vi.fn(),
    };
  }

  it("shows version, idle status and wires the check button to the updater", () => {
    const updater = mockedUpdater(configured());
    const onOpenUpdate = vi.fn();
    const view = describeSettingsView(updater, onOpenUpdate);
    expect(view.versionLabel).toBe("v0.1.0");
    expect(view.status).toBe("Проверка обновлений ещё не выполнялась.");
    expect(view.canCheck).toBe(true);
    expect(view.checking).toBe(false);
    expect(view.checkLabel).toBe("Проверить обновления");
    expect(view.showUpdateButton).toBe(false);
    expect(view.updateAction).toBeNull();

    view.checkAction();
    expect(updater.checkNow).toHaveBeenCalledTimes(1);
  });

  it("shows — before configuration and disables check when unconfigured", () => {
    const initial = describeSettingsView(mockedUpdater(createInitialUpdaterState()), vi.fn());
    expect(initial.versionLabel).toBe("—");

    const unconfiguredState = updaterReducer(configured(), {
      type: "unconfigured",
      currentVersion: "0.1.0",
      reason: "В сборку не встроен ключ подписи.",
    });
    const view = describeSettingsView(mockedUpdater(unconfiguredState), vi.fn());
    expect(view.versionLabel).toBe("v0.1.0");
    expect(view.status).toBe("Обновления не настроены в этой сборке.");
    expect(view.unconfiguredReason).toBe("В сборку не встроен ключ подписи.");
    expect(view.canCheck).toBe(false);
    expect(view.showUpdateButton).toBe(false);
  });

  it("disables the check button while checking or downloading and shows checked time", () => {
    let state = updaterReducer(configured(), { type: "check-started", manual: true });
    let view = describeSettingsView(mockedUpdater(state), vi.fn());
    expect(view.checking).toBe(true);
    expect(view.canCheck).toBe(false);
    expect(view.checkLabel).toBe("Проверка…");

    state = updaterReducer(withUpdate(), { type: "install-started" });
    view = describeSettingsView(mockedUpdater(state), vi.fn());
    expect(view.checking).toBe(false);
    expect(view.canCheck).toBe(false);
    expect(view.showUpdateButton).toBe(false);
    expect(view.checkedLabel).not.toBeNull();
  });

  it("opens the dialog for an available update and retries install after failure", () => {
    const updater = mockedUpdater(withUpdate());
    const onOpenUpdate = vi.fn();
    let view = describeSettingsView(updater, onOpenUpdate);
    expect(view.update).toEqual(update);
    expect(view.showUpdateButton).toBe(true);
    expect(view.updateButtonLabel).toBe("Обновить до 0.2.0");
    expect(view.checkedLabel).not.toBeNull();
    view.updateAction?.();
    expect(onOpenUpdate).toHaveBeenCalledTimes(1);
    expect(updater.install).not.toHaveBeenCalled();

    let failed = updaterReducer(withUpdate(), { type: "install-started" });
    failed = updaterReducer(failed, { type: "install-failed", message: "Подпись не прошла" });
    const retryUpdater = mockedUpdater(failed);
    const retryOpen = vi.fn();
    view = describeSettingsView(retryUpdater, retryOpen);
    expect(view.isError).toBe(true);
    expect(view.status).toBe("Подпись не прошла");
    expect(view.showUpdateButton).toBe(true);
    expect(view.updateButtonLabel).toBe("Повторить установку");
    view.updateAction?.();
    expect(retryUpdater.install).toHaveBeenCalledTimes(1);
    expect(retryOpen).not.toHaveBeenCalled();
  });

  it("surfaces deferred install warnings from the state", () => {
    let state = updaterReducer(withUpdate(), {
      type: "install-deferred",
      message: "Идёт экспорт. Обновление можно установить после его завершения.",
    });
    const view = describeSettingsView(mockedUpdater(state), vi.fn());
    expect(view.deferredMessage).toContain("Идёт экспорт");
    expect(view.status).toBe("Доступно обновление 0.2.0.");
    state = updaterReducer(state, { type: "clear-deferred" });
    expect(describeSettingsView(mockedUpdater(state), vi.fn()).deferredMessage).toBeNull();
  });
});
