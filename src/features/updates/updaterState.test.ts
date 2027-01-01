import { describe, expect, it } from "vitest";
import {
  CHECK_TICK_MS,
  SIX_HOURS_MS,
  createInitialUpdaterState,
  describeUpdaterError,
  describeUpdaterStatus,
  downloadProgressPercent,
  extractUpdateSize,
  formatBytes,
  formatCheckedAt,
  formatUpdateDate,
  isCheckDue,
  isUpdateAvailable,
  nextCheckDelay,
  shouldRunScheduledCheck,
  updaterReducer,
  type UpdateInfo,
  type UpdaterState,
} from "./updaterState";

const update: UpdateInfo = {
  version: "0.2.0",
  currentVersion: "0.1.0",
  date: "2027-01-02T10:00:00Z",
  notes: "Новый рендерер текста",
  sizeBytes: 12 * 1024 * 1024,
};

function configuredState(): UpdaterState {
  return updaterReducer(createInitialUpdaterState(), {
    type: "configured",
    currentVersion: "0.1.0",
  });
}

describe("updater reducer", () => {
  it("starts idle and ignores checks before configuration is known", () => {
    const state = createInitialUpdaterState();
    expect(state.phase.kind).toBe("idle");
    expect(updaterReducer(state, { type: "check-started", manual: true })).toBe(state);
  });

  it("moves from configured to checking to available", () => {
    let state = configuredState();
    state = updaterReducer(state, { type: "check-started", manual: true });
    expect(state.phase).toEqual({ kind: "checking", manual: true });

    state = updaterReducer(state, { type: "update-found", at: 1_000, update });
    expect(state.phase).toEqual({ kind: "available", update });
    expect(state.lastCheckedAt).toBe(1_000);
    expect(isUpdateAvailable(state)).toBe(true);
  });

  it("keeps a dismissed update hidden only for the same version", () => {
    let state = updaterReducer(configuredState(), {
      type: "update-found",
      at: 1_000,
      update,
    });
    state = updaterReducer(state, { type: "dismiss" });
    expect(state.dismissedVersion).toBe("0.2.0");
    expect(isUpdateAvailable(state)).toBe(false);

    state = updaterReducer(state, {
      type: "update-found",
      at: 2_000,
      update: { ...update, version: "0.3.0" },
    });
    expect(state.dismissedVersion).toBeNull();
    expect(isUpdateAvailable(state)).toBe(true);
  });

  it("tracks download progress, signature stage and restart", () => {
    let state = updaterReducer(configuredState(), {
      type: "update-found",
      at: 1_000,
      update,
    });
    state = updaterReducer(state, { type: "install-started" });
    expect(state.phase).toMatchObject({
      kind: "downloading",
      stage: "downloading",
      downloaded: 0,
      total: update.sizeBytes,
    });

    state = updaterReducer(state, { type: "download-started", contentLength: 400 });
    state = updaterReducer(state, { type: "download-progress", chunkLength: 150 });
    state = updaterReducer(state, { type: "download-progress", chunkLength: 100 });
    expect(state.phase).toMatchObject({ downloaded: 250, total: 400 });

    state = updaterReducer(state, { type: "download-progress", chunkLength: 500 });
    expect(state.phase).toMatchObject({ downloaded: 400, total: 400 });

    state = updaterReducer(state, { type: "download-finished" });
    expect(state.phase).toMatchObject({ stage: "verifying", downloaded: 400 });

    state = updaterReducer(state, { type: "install-finished" });
    expect(state.phase).toMatchObject({ stage: "restarting" });
  });

  it("keeps the update and the current version after an install failure", () => {
    let state = updaterReducer(configuredState(), {
      type: "update-found",
      at: 1_000,
      update,
    });
    state = updaterReducer(state, { type: "install-started" });
    state = updaterReducer(state, {
      type: "install-failed",
      message: "Подпись обновления не прошла проверку.",
    });
    expect(state.phase).toEqual({
      kind: "failed",
      update,
      stage: "install",
      message: "Подпись обновления не прошла проверку.",
    });
    expect(state.currentVersion).toBe("0.1.0");

    // Retry from the failed phase works.
    state = updaterReducer(state, { type: "install-started" });
    expect(state.phase).toMatchObject({ kind: "downloading", stage: "downloading" });

    // "Позже" after a failure returns to the update-offered state.
    state = updaterReducer(configuredState(), { type: "update-found", at: 1, update });
    state = updaterReducer(state, { type: "install-started" });
    state = updaterReducer(state, { type: "install-failed", message: "network" });
    state = updaterReducer(state, { type: "dismiss" });
    expect(state.phase).toEqual({ kind: "available", update });
    expect(state.dismissedVersion).toBe("0.2.0");
  });

  it("does not allow dismissing or restarting while downloading", () => {
    let state = updaterReducer(configuredState(), {
      type: "update-found",
      at: 1_000,
      update,
    });
    state = updaterReducer(state, { type: "install-started" });
    const before = state;
    expect(updaterReducer(state, { type: "dismiss" })).toBe(before);
    expect(updaterReducer(state, { type: "check-started", manual: true })).toBe(before);
  });

  it("records deferred install warnings without losing the update", () => {
    let state = updaterReducer(configuredState(), {
      type: "update-found",
      at: 1_000,
      update,
    });
    state = updaterReducer(state, {
      type: "install-deferred",
      message: "Идёт экспорт.",
    });
    expect(state.deferredMessage).toBe("Идёт экспорт.");
    expect(state.phase.kind).toBe("available");
    state = updaterReducer(state, { type: "clear-deferred" });
    expect(state.deferredMessage).toBeNull();
  });
});

describe("updater scheduling", () => {
  it("is due immediately when never checked and after six hours", () => {
    expect(isCheckDue(null, 50_000)).toBe(true);
    expect(isCheckDue(1_000, 1_000 + SIX_HOURS_MS - 1)).toBe(false);
    expect(isCheckDue(1_000, 1_000 + SIX_HOURS_MS)).toBe(true);
  });

  it("computes next delay and defers while busy", () => {
    expect(nextCheckDelay(null, 0, false)).toBe(0);
    expect(nextCheckDelay(1_000, 1_000, false)).toBe(SIX_HOURS_MS);
    expect(nextCheckDelay(1_000, 1_000 + SIX_HOURS_MS + 5, false)).toBe(0);
    expect(nextCheckDelay(1_000, 1_000, true)).toBe(CHECK_TICK_MS);
  });

  it("skips scheduled checks during export/render and while an update is pending", () => {
    const fresh = updaterReducer(configuredState(), {
      type: "up-to-date",
      at: 10_000,
    });
    expect(shouldRunScheduledCheck(fresh, 10_000 + 60_000, false)).toBe(false);
    expect(shouldRunScheduledCheck(fresh, 10_000 + SIX_HOURS_MS, false)).toBe(true);
    // Busy: deferred, not checked.
    expect(shouldRunScheduledCheck(fresh, 10_000 + SIX_HOURS_MS, true)).toBe(false);

    const available = updaterReducer(configuredState(), {
      type: "update-found",
      at: 10_000,
      update,
    });
    expect(shouldRunScheduledCheck(available, 10_000 + SIX_HOURS_MS, false)).toBe(false);

    const downloading = updaterReducer(available, { type: "install-started" });
    expect(shouldRunScheduledCheck(downloading, 10_000 + SIX_HOURS_MS, false)).toBe(false);

    const unconfigured = updaterReducer(configuredState(), {
      type: "unconfigured",
      currentVersion: "0.1.0",
      reason: "нет ключа",
    });
    expect(shouldRunScheduledCheck(unconfigured, 10_000 + SIX_HOURS_MS, false)).toBe(false);
  });

  it("retries failed automatic checks only after the interval", () => {
    const failed = updaterReducer(configuredState(), {
      type: "check-failed",
      at: 10_000,
      message: "Нет подключения",
    });
    expect(shouldRunScheduledCheck(failed, 10_000 + 60_000, false)).toBe(false);
    expect(shouldRunScheduledCheck(failed, 10_000 + SIX_HOURS_MS, false)).toBe(true);
  });

  it("allows the launch check right after configuration", () => {
    const state = updaterReducer(configuredState(), {
      type: "check-failed",
      at: 1,
      message: "offline",
    });
    // lastCheckedAt is set by the failed check, so the launch check is not spammed.
    expect(state.lastCheckedAt).toBe(1);
    expect(isCheckDue(state.lastCheckedAt, 2)).toBe(false);
  });
});

describe("update metadata helpers", () => {
  it("reads the app-only package size from the manifest", () => {
    expect(extractUpdateSize(null)).toBeNull();
    expect(extractUpdateSize({})).toBeNull();
    expect(
      extractUpdateSize({
        platforms: {
          "windows-x86_64": { url: "https://example.test/app.exe", signature: "x", size: 999 },
          "windows-x86_64-nsis": { url: "https://example.test/app.exe", signature: "x", size: 555 },
        },
      }),
    ).toBe(555);
    expect(
      extractUpdateSize({
        platforms: {
          "windows-x86_64": { url: "https://example.test/app.exe", signature: "x", size: 999 },
        },
      }),
    ).toBe(999);
    expect(
      extractUpdateSize({
        platforms: { "windows-x86_64": { size: 0 }, other: { size: 7 } },
      }),
    ).toBe(7);
    expect(extractUpdateSize({ platforms: { "windows-x86_64": { size: "big" } } })).toBeNull();
  });

  it("formats sizes and progress", () => {
    expect(formatBytes(0)).toBe("0 Б");
    expect(formatBytes(1536)).toBe("1,5 КБ");
    expect(formatBytes(12.4 * 1024 * 1024)).toBe("12,4 МБ");
    expect(formatBytes(null)).toBeNull();
    expect(downloadProgressPercent(50, 200)).toBe(25);
    expect(downloadProgressPercent(500, 200)).toBe(100);
    expect(downloadProgressPercent(50, null)).toBeNull();
    expect(downloadProgressPercent(50, 0)).toBeNull();
  });

  it("formats dates and rejects invalid input", () => {
    expect(formatUpdateDate(null)).toBeNull();
    expect(formatUpdateDate("not-a-date")).toBeNull();
    expect(formatUpdateDate("2027-01-02T10:00:00Z")).toContain("2027");
    expect(formatCheckedAt(null)).toBeNull();
    expect(formatCheckedAt(Number.NaN)).toBeNull();
    expect(formatCheckedAt(1_700_000_000_000)).toMatch(/\d{2}\.\d{2}, \d{2}:\d{2}/);
  });

  it("maps raw updater errors to clear Russian messages", () => {
    expect(describeUpdaterError("signature verification failed", "fallback")).toContain(
      "Подпись обновления не прошла проверку",
    );
    expect(
      describeUpdaterError(new Error("The update was signed for version 0.1.0 but ..."), "x"),
    ).toContain("Подпись обновления не прошла проверку");
    expect(
      describeUpdaterError(new Error("error sending request for url (https://github.com/...): dns error"), "x"),
    ).toContain("Нет подключения");
    expect(
      describeUpdaterError("Could not fetch a valid release JSON from the remote", "x"),
    ).toContain("не вернул данные о релизе");
    expect(
      describeUpdaterError(
        "None of the fallback platforms `[\"windows-x86_64-nsis\", \"windows-x86_64\"]` were found in the `platforms` object",
        "x",
      ),
    ).toContain("нет пакета обновления");
    expect(describeUpdaterError("что-то странное", "Не удалось проверить обновления.")).toBe(
      "Не удалось проверить обновления. (что-то странное)",
    );
  });

  it("describes each status for the settings panel", () => {
    expect(describeUpdaterStatus(createInitialUpdaterState())).toContain("ещё не выполнялась");
    expect(
      describeUpdaterStatus(
        updaterReducer(configuredState(), { type: "up-to-date", at: 1 }),
      ),
    ).toContain("последняя версия");
    let state = updaterReducer(configuredState(), { type: "update-found", at: 1, update });
    expect(describeUpdaterStatus(state)).toBe("Доступно обновление 0.2.0.");
    state = updaterReducer(state, { type: "dismiss" });
    expect(describeUpdaterStatus(state)).toContain("отложено");
    state = updaterReducer(state, { type: "install-started" });
    state = updaterReducer(state, { type: "download-started", contentLength: 400 });
    state = updaterReducer(state, { type: "download-progress", chunkLength: 100 });
    expect(describeUpdaterStatus(state)).toBe("Загрузка обновления… 25%");
    state = updaterReducer(state, { type: "download-finished" });
    expect(describeUpdaterStatus(state)).toBe("Проверка подписи обновления…");
  });
});
