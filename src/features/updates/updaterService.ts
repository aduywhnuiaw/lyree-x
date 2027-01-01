import { invoke } from "@tauri-apps/api/core";
import {
  check,
  type DownloadEvent,
  type Update,
} from "@tauri-apps/plugin-updater";
import { isTauri } from "../../lib/tauri";
import { extractUpdateSize, type UpdateInfo } from "./updaterState";

/**
 * Typed wrapper around the Tauri updater plugin.
 *
 * The rid / resource handling, signature verification, silent NSIS install
 * and process restart all live in `tauri-plugin-updater`; this module only
 * normalizes its API for the UI and the updater controller.
 */

export type UpdaterInfo = {
  configured: boolean;
  currentVersion: string;
  endpoint: string | null;
  reason: string | null;
};

export type UpdateDownloadEvent =
  | { event: "started"; contentLength: number | null }
  | { event: "progress"; chunkLength: number }
  | { event: "finished" };

export type UpdateHandle = {
  info: UpdateInfo;
  downloadAndInstall(onEvent: (event: UpdateDownloadEvent) => void): Promise<void>;
  close(): Promise<void>;
};

export type UpdaterBackend = {
  info(): Promise<UpdaterInfo>;
  check(): Promise<UpdateHandle | null>;
};

export const CHECK_TIMEOUT_MS = 20_000;
export const DOWNLOAD_TIMEOUT_MS = 30 * 60 * 1000;

export type UpdateLike = Pick<
  Update,
  "currentVersion" | "version" | "date" | "body" | "rawJson"
>;

export function toUpdateInfo(update: UpdateLike): UpdateInfo {
  return {
    version: update.version,
    currentVersion: update.currentVersion,
    date: typeof update.date === "string" ? update.date : null,
    notes: typeof update.body === "string" && update.body.trim() ? update.body.trim() : null,
    sizeBytes: extractUpdateSize(update.rawJson),
  };
}

export function mapDownloadEvent(event: DownloadEvent): UpdateDownloadEvent {
  if (event.event === "Started") {
    const length = event.data.contentLength;
    return {
      event: "started",
      contentLength: typeof length === "number" && length > 0 ? length : null,
    };
  }
  if (event.event === "Progress") {
    const chunk = event.data.chunkLength;
    return { event: "progress", chunkLength: typeof chunk === "number" && chunk > 0 ? chunk : 0 };
  }
  return { event: "finished" };
}

/** True only inside the Tauri shell; keeps the web preview non-fatal. */
export function isUpdaterSupported(): boolean {
  return isTauri();
}

export function createTauriUpdaterBackend(): UpdaterBackend {
  return {
    async info(): Promise<UpdaterInfo> {
      if (!isTauri()) {
        return {
          configured: false,
          currentVersion: "",
          endpoint: null,
          reason: "Веб-предпросмотр: обновления работают только в установленном приложении.",
        };
      }
      return invoke<UpdaterInfo>("updater_info");
    },

    async check(): Promise<UpdateHandle | null> {
      const update = await check({ timeout: CHECK_TIMEOUT_MS });
      if (!update) {
        return null;
      }
      const info = toUpdateInfo(update);
      return {
        info,
        downloadAndInstall: (onEvent) =>
          update.downloadAndInstall(
            (event) => onEvent(mapDownloadEvent(event)),
            { timeout: DOWNLOAD_TIMEOUT_MS, restartAfterInstall: true },
          ),
        close: async () => {
          try {
            await update.close();
          } catch {
            // The resource may already be released after a failed check.
          }
        },
      };
    },
  };
}
