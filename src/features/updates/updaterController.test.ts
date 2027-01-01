import { describe, expect, it } from "vitest";
import { createUpdaterController } from "./updaterController";
import type {
  UpdateDownloadEvent,
  UpdateHandle,
  UpdaterBackend,
  UpdaterInfo,
} from "./updaterService";
import { SIX_HOURS_MS, type UpdateInfo, type UpdaterState } from "./updaterState";

const configuredInfo: UpdaterInfo = {
  configured: true,
  currentVersion: "0.1.0",
  endpoint: "https://github.com/aduywhnuiaw/lyree-x/releases/latest/download/latest.json",
  reason: null,
};

const updateInfo: UpdateInfo = {
  version: "0.2.0",
  currentVersion: "0.1.0",
  date: "2027-01-02T10:00:00Z",
  notes: "Что нового",
  sizeBytes: 1_000,
};

type FakeBackend = UpdaterBackend & {
  checkCalls: number;
  closeCalls: number;
  installCalls: number;
  emit(event: UpdateDownloadEvent): void;
  resolveInstall(): void;
  rejectInstall(error: unknown): void;
  setNextCheck(result: "update" | "none" | "error", error?: unknown): void;
};

function createFakeBackend(info: UpdaterInfo = configuredInfo): FakeBackend {
  let next: "update" | "none" | "error" = "update";
  let nextError: unknown = new Error("offline");
  let onEvent: ((event: UpdateDownloadEvent) => void) | null = null;
  let resolveInstall: (() => void) | null = null;
  let rejectInstall: ((error: unknown) => void) | null = null;

  const backend: FakeBackend = {
    checkCalls: 0,
    closeCalls: 0,
    installCalls: 0,
    async info() {
      return info;
    },
    async check(): Promise<UpdateHandle | null> {
      backend.checkCalls += 1;
      if (next === "error") {
        throw nextError;
      }
      if (next === "none") {
        return null;
      }
      const handle: UpdateHandle = {
        info: updateInfo,
        downloadAndInstall(handler) {
          backend.installCalls += 1;
          onEvent = handler;
          return new Promise<void>((resolve, reject) => {
            resolveInstall = resolve;
            rejectInstall = reject;
          });
        },
        async close() {
          backend.closeCalls += 1;
        },
      };
      return handle;
    },
    emit(event) {
      onEvent?.(event);
    },
    resolveInstall() {
      resolveInstall?.();
    },
    rejectInstall(error) {
      rejectInstall?.(error);
    },
    setNextCheck(result, error) {
      next = result;
      if (error !== undefined) {
        nextError = error;
      }
    },
  };
  return backend;
}

function setup(options?: {
  info?: UpdaterInfo;
  busy?: boolean;
  now?: number;
}) {
  const backend = createFakeBackend(options?.info);
  let now = options?.now ?? 1_000_000;
  let busy = options?.busy ?? false;
  const states: UpdaterState[] = [];
  const controller = createUpdaterController({
    backend,
    now: () => now,
    isBusy: () => busy,
    busyLabel: () => (busy ? "экспорт" : null),
    onChange: (state) => states.push(state),
  });
  return {
    backend,
    controller,
    states,
    advance(ms: number) {
      now += ms;
    },
    setBusy(value: boolean) {
      busy = value;
    },
  };
}

describe("updater controller", () => {
  it("checks on launch and found an update", async () => {
    const { backend, controller } = setup();
    await controller.init();
    expect(controller.getState().currentVersion).toBe("0.1.0");
    expect(controller.getState().phase.kind).toBe("idle");

    await controller.tick();
    expect(backend.checkCalls).toBe(1);
    expect(controller.getState().phase).toEqual({ kind: "available", update: updateInfo });
    expect(controller.getState().lastCheckedAt).toBe(1_000_000);
  });

  it("does not check again during the six hour interval, then checks again", async () => {
    const { backend, controller, advance } = setup();
    await controller.init();
    backend.setNextCheck("none");
    await controller.tick();
    expect(backend.checkCalls).toBe(1);
    expect(controller.getState().phase).toEqual({ kind: "up-to-date", checkedAt: 1_000_000 });

    advance(60_000);
    await controller.tick();
    expect(backend.checkCalls).toBe(1);

    advance(SIX_HOURS_MS);
    await controller.tick();
    expect(backend.checkCalls).toBe(2);
  });

  it("defers automatic checks while an export/render is active", async () => {
    const { backend, controller, setBusy, advance, states } = setup({ busy: true });
    await controller.init();
    await controller.tick();
    expect(backend.checkCalls).toBe(0);
    expect(controller.getState().lastCheckedAt).toBeNull();

    advance(60_000);
    await controller.tick();
    expect(backend.checkCalls).toBe(0);

    setBusy(false);
    await controller.tick();
    expect(backend.checkCalls).toBe(1);
    expect(states.some((state) => state.phase.kind === "checking")).toBe(true);
  });

  it("still allows a manual check during export, but defers installation", async () => {
    const { backend, controller, setBusy } = setup({ busy: true });
    await controller.init();
    await controller.checkNow();
    expect(backend.checkCalls).toBe(1);
    expect(controller.getState().phase.kind).toBe("available");

    await controller.install();
    expect(backend.installCalls).toBe(0);
    expect(controller.getState().phase.kind).toBe("available");
    expect(controller.getState().deferredMessage).toContain("экспорт");

    setBusy(false);
    const installPromise = controller.install();
    expect(backend.installCalls).toBe(1);
    expect(controller.getState().phase.kind).toBe("downloading");
    backend.resolveInstall();
    await installPromise;
  });

  it("downloads with progress, verifies and restarts", async () => {
    const { backend, controller } = setup();
    await controller.init();
    await controller.tick();

    const installPromise = controller.install();
    expect(controller.getState().phase).toMatchObject({
      kind: "downloading",
      stage: "downloading",
      downloaded: 0,
      total: 1_000,
    });

    backend.emit({ event: "started", contentLength: 1_000 });
    backend.emit({ event: "progress", chunkLength: 400 });
    backend.emit({ event: "progress", chunkLength: 100 });
    expect(controller.getState().phase).toMatchObject({ downloaded: 500, total: 1_000 });

    backend.emit({ event: "finished" });
    expect(controller.getState().phase).toMatchObject({
      stage: "verifying",
      downloaded: 1_000,
    });

    backend.resolveInstall();
    await installPromise;
    expect(controller.getState().phase).toMatchObject({ stage: "restarting" });
  });

  it("keeps the current version and explains a bad signature", async () => {
    const { backend, controller } = setup();
    await controller.init();
    await controller.tick();

    const first = controller.install();
    backend.emit({ event: "finished" });
    backend.rejectInstall(new Error("signature verification failed: invalid signature"));
    await first;

    const failed = controller.getState();
    expect(failed.currentVersion).toBe("0.1.0");
    expect(failed.phase.kind).toBe("failed");
    if (failed.phase.kind === "failed") {
      expect(failed.phase.stage).toBe("install");
      expect(failed.phase.update).toEqual(updateInfo);
      expect(failed.phase.message).toContain("Подпись обновления не прошла проверку");
    }

    // Retry works without re-checking.
    const retry = controller.install();
    expect(controller.getState().phase.kind).toBe("downloading");
    backend.resolveInstall();
    await retry;
    expect(controller.getState().phase).toMatchObject({ stage: "restarting" });
  });

  it("handles offline check failures gracefully and keeps the app usable", async () => {
    const { backend, controller, advance } = setup();
    await controller.init();
    backend.setNextCheck(
      "error",
      new Error("error sending request for url (https://github.com/x): dns error"),
    );
    await controller.tick();
    const failed = controller.getState();
    expect(failed.phase.kind).toBe("failed");
    if (failed.phase.kind === "failed") {
      expect(failed.phase.stage).toBe("check");
      expect(failed.phase.update).toBeNull();
      expect(failed.phase.message).toContain("Нет подключения");
    }
    expect(failed.lastCheckedAt).toBe(1_000_000);

    // No automatic retry every minute.
    advance(60_000);
    await controller.tick();
    expect(backend.checkCalls).toBe(1);

    // Manual check recovers.
    backend.setNextCheck("none");
    await controller.checkNow();
    expect(backend.checkCalls).toBe(2);
    expect(controller.getState().phase.kind).toBe("up-to-date");
  });

  it("reports updater as unconfigured when the public key is a placeholder", async () => {
    const { backend, controller } = setup({
      info: {
        configured: false,
        currentVersion: "0.1.0",
        endpoint: "https://github.com/aduywhnuiaw/lyree-x/releases/latest/download/latest.json",
        reason: "нет ключа",
      },
    });
    await controller.init();
    expect(controller.getState().phase).toEqual({ kind: "unconfigured", reason: "нет ключа" });
    expect(controller.getState().currentVersion).toBe("0.1.0");

    await controller.tick();
    await controller.checkNow();
    await controller.install();
    expect(backend.checkCalls).toBe(0);
    expect(backend.installCalls).toBe(0);
  });

  it("releases the previous update handle when checking again", async () => {
    const { backend, controller } = setup();
    await controller.init();
    await controller.tick();
    expect(backend.closeCalls).toBe(0);
    backend.setNextCheck("none");
    await controller.checkNow();
    expect(backend.closeCalls).toBe(1);
    expect(controller.getState().phase.kind).toBe("up-to-date");
  });

  it("hides the banner on Позже and shows it again for a newer version", async () => {
    const { backend, controller } = setup();
    await controller.init();
    await controller.tick();
    controller.dismiss();
    expect(controller.getState().dismissedVersion).toBe("0.2.0");
    expect(controller.getState().phase.kind).toBe("available");

    // Manual re-check returning the same version keeps it dismissed.
    await controller.checkNow();
    expect(controller.getState().dismissedVersion).toBe("0.2.0");
    expect(backend.checkCalls).toBe(2);
  });
});
