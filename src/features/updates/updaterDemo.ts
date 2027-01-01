import type { UpdaterBackend } from "./updaterService";
import type { UpdateInfo } from "./updaterState";

/**
 * Dev-only fake backend used by the browser preview with `?updateDemo=1`
 * (`npm run dev` → http://localhost:1420/?updateDemo=1) to review the update
 * banner, dialog and progress UI without a published release or signing key.
 * It is loaded via dynamic import only in dev and never touches the network.
 */
export function createDemoUpdaterBackend(): UpdaterBackend {
  const update: UpdateInfo = {
    version: "0.2.0",
    currentVersion: "0.1.0",
    date: "2027-01-02T10:00:00Z",
    notes: [
      "• Новый рендерер текста: караоке-заливка и плавные переходы.",
      "• Ускорена генерация прокси и миниатюр.",
      "• Исправлена синхронизация бит-сетки на живых записях.",
    ].join("\n"),
    sizeBytes: 48_500_000,
  };

  return {
    async info() {
      return {
        configured: true,
        currentVersion: "0.1.0",
        endpoint: "https://github.com/aduywhnuiaw/lyree-x/releases/latest/download/latest.json",
        reason: null,
      };
    },
    async check() {
      return {
        info: update,
        async downloadAndInstall(onEvent) {
          onEvent({ event: "started", contentLength: update.sizeBytes });
          const chunks = 6;
          for (let index = 0; index < chunks; index += 1) {
            await new Promise((resolve) => window.setTimeout(resolve, 180));
            onEvent({ event: "progress", chunkLength: Math.floor(48_500_000 / chunks) });
          }
          onEvent({ event: "finished" });
          await new Promise((resolve) => window.setTimeout(resolve, 700));
        },
        async close() {
          // Nothing to release in the demo backend.
        },
      };
    },
  };
}
