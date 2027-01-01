import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  activeRenderKinds,
  isRenderBusy,
  renderActivityLabel,
} from "../../lib/renderActivity";
import { createUpdaterController, type UpdaterController } from "./updaterController";
import {
  createInitialUpdaterState,
  CHECK_TICK_MS,
  LAUNCH_CHECK_DELAY_MS,
  type UpdaterState,
} from "./updaterState";
import { createTauriUpdaterBackend } from "./updaterService";

export type UpdaterControls = {
  state: UpdaterState;
  checkNow: () => void;
  install: () => void;
  dismiss: () => void;
};

/**
 * Lifecycle of the in-app updater:
 * - reads updater configuration (placeholder key => "not configured");
 * - checks on launch (after a short delay so startup is not blocked);
 * - checks every 6 hours through a 1-minute heartbeat that skips while an
 *   export/render is active (the check is deferred, not lost);
 * - exposes manual check / install / dismiss actions.
 */
export function useUpdater(): UpdaterControls {
  const [state, setState] = useState<UpdaterState>(createInitialUpdaterState);
  const controllerRef = useRef<UpdaterController | null>(null);

  useEffect(() => {
    let disposed = false;
    let launchTimer: number | undefined;
    let heartbeat: number | undefined;

    void (async () => {
      const useDemo =
        import.meta.env.DEV &&
        typeof window !== "undefined" &&
        new URLSearchParams(window.location.search).has("updateDemo");
      const backend = useDemo
        ? (await import("./updaterDemo")).createDemoUpdaterBackend()
        : createTauriUpdaterBackend();
      if (disposed) {
        return;
      }

      const controller = createUpdaterController({
        backend,
        isBusy: () => isRenderBusy(),
        busyLabel: () => renderActivityLabel(activeRenderKinds()),
        onChange: (next) => {
          if (!disposed) {
            setState(next);
          }
        },
      });
      controllerRef.current = controller;

      await controller.init();
      if (disposed) {
        await controller.close();
        return;
      }
      // Sync the initial state as well (configured / unconfigured).
      setState(controller.getState());
      launchTimer = window.setTimeout(() => {
        void controller.tick();
      }, LAUNCH_CHECK_DELAY_MS);
      heartbeat = window.setInterval(() => {
        void controller.tick();
      }, CHECK_TICK_MS);
    })();

    return () => {
      disposed = true;
      if (launchTimer !== undefined) {
        window.clearTimeout(launchTimer);
      }
      if (heartbeat !== undefined) {
        window.clearInterval(heartbeat);
      }
      const controller = controllerRef.current;
      controllerRef.current = null;
      void controller?.close();
    };
  }, []);

  const checkNow = useCallback(() => {
    void controllerRef.current?.checkNow();
  }, []);
  const install = useCallback(() => {
    void controllerRef.current?.install();
  }, []);
  const dismiss = useCallback(() => {
    controllerRef.current?.dismiss();
  }, []);

  return useMemo(
    () => ({ state, checkNow, install, dismiss }),
    [state, checkNow, install, dismiss],
  );
}
