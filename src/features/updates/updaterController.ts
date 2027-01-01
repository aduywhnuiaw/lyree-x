import {
  createInitialUpdaterState,
  describeUpdaterError,
  shouldRunScheduledCheck,
  updaterReducer,
  type UpdaterAction,
  type UpdaterState,
} from "./updaterState";
import type { UpdateHandle, UpdaterBackend } from "./updaterService";

export type UpdaterControllerDeps = {
  backend: UpdaterBackend;
  now?: () => number;
  /** True while an export/render/transcode is running. */
  isBusy?: () => boolean;
  /** Human-readable Russian label for the active work ("экспорт", "рендер"). */
  busyLabel?: () => string | null;
  onChange?: (state: UpdaterState) => void;
};

export type UpdaterController = {
  getState(): UpdaterState;
  /** Reads `updater_info` and decides whether updates are available at all. */
  init(): Promise<void>;
  /** Scheduled heartbeat: checks only when due and not deferred. */
  tick(): Promise<void>;
  /** Manual "Проверить обновления": ignores the 6h interval and busy state. */
  checkNow(): Promise<void>;
  /** Starts download + signature verification + silent install. */
  install(): Promise<void>;
  /** "Позже": hides the banner without forgetting the available update. */
  dismiss(): void;
  close(): Promise<void>;
};

export function createUpdaterController(deps: UpdaterControllerDeps): UpdaterController {
  let state = createInitialUpdaterState();
  let handle: UpdateHandle | null = null;
  let installing = false;
  let disposed = false;

  const now = deps.now ?? Date.now;
  const isBusy = deps.isBusy ?? (() => false);

  function dispatch(action: UpdaterAction): void {
    const next = updaterReducer(state, action);
    if (next === state) {
      return;
    }
    state = next;
    if (!disposed) {
      deps.onChange?.(state);
    }
  }

  async function releaseHandle(): Promise<boolean> {
    if (!handle) {
      return true;
    }
    const current = handle;
    handle = null;
    try {
      await current.close();
    } catch {
      // Releasing a stale resource is best-effort.
    }
    return true;
  }

  async function runCheck(manual: boolean): Promise<void> {
    if (installing || state.configured !== true) {
      return;
    }
    if (state.phase.kind === "checking" || state.phase.kind === "downloading") {
      return;
    }
    if (state.phase.kind === "unconfigured") {
      return;
    }
    if (!manual && (state.phase.kind === "available" || (state.phase.kind === "failed" && state.phase.update))) {
      return;
    }

    dispatch({ type: "check-started", manual });
    await releaseHandle();
    try {
      const found = await deps.backend.check();
      const at = now();
      if (!found) {
        dispatch({ type: "up-to-date", at });
        return;
      }
      handle = found;
      dispatch({ type: "update-found", at, update: found.info });
    } catch (error) {
      dispatch({
        type: "check-failed",
        at: now(),
        message: describeUpdaterError(error, "Не удалось проверить обновления."),
      });
    }
  }

  return {
    getState: () => state,

    async init() {
      try {
        const info = await deps.backend.info();
        if (info.configured) {
          dispatch({ type: "configured", currentVersion: info.currentVersion });
        } else {
          dispatch({
            type: "unconfigured",
            currentVersion: info.currentVersion || null,
            reason: info.reason,
          });
        }
      } catch (error) {
        dispatch({
          type: "unconfigured",
          currentVersion: null,
          reason: describeUpdaterError(error, "Не удалось определить состояние обновлений."),
        });
      }
    },

    async tick() {
      if (disposed) {
        return;
      }
      if (!shouldRunScheduledCheck(state, now(), isBusy())) {
        return;
      }
      await runCheck(false);
    },

    async checkNow() {
      await runCheck(true);
    },

    async install() {
      if (installing) {
        return;
      }
      const phase = state.phase;
      const update =
        phase.kind === "available"
          ? phase.update
          : phase.kind === "failed" && phase.update
            ? phase.update
            : null;
      if (!update) {
        return;
      }
      if (isBusy()) {
        const label = deps.busyLabel?.() ?? "экспорт или рендер";
        dispatch({
          type: "install-deferred",
          message: `Идёт ${label}. Обновление можно установить после его завершения — текущая версия продолжает работать.`,
        });
        return;
      }
      if (!handle) {
        dispatch({
          type: "install-deferred",
          message: "Данные об обновлении устарели. Проверьте обновления ещё раз.",
        });
        return;
      }

      const activeHandle = handle;
      installing = true;
      dispatch({ type: "install-started" });
      try {
        await activeHandle.downloadAndInstall((event) => {
          if (event.event === "started") {
            dispatch({ type: "download-started", contentLength: event.contentLength });
          } else if (event.event === "progress") {
            dispatch({ type: "download-progress", chunkLength: event.chunkLength });
          } else {
            dispatch({ type: "download-finished" });
          }
        });
        // On Windows the plugin exits the process before this resolves; the
        // NSIS installer restarts the app with `/R`. Non-Windows builds (and
        // tests) land here and show the "restart" state.
        dispatch({ type: "install-finished" });
        installing = false;
      } catch (error) {
        installing = false;
        dispatch({
          type: "install-failed",
          message: describeUpdaterError(
            error,
            "Не удалось установить обновление. Текущая версия сохранена.",
          ),
        });
      }
    },

    dismiss() {
      dispatch({ type: "dismiss" });
    },

    async close() {
      disposed = true;
      await releaseHandle();
    },
  };
}
