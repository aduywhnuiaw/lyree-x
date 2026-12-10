import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./tauri";

let chain: Promise<void> = Promise.resolve();

/**
 * Serializes read-modify-write updates to the autosave so media and timeline
 * patches cannot overwrite each other when they land at the same time.
 */
export function saveProjectPatch(patch: Record<string, unknown>): Promise<void> {
  if (!isTauri()) {
    return Promise.resolve();
  }

  chain = chain
    .then(async () => {
      const current = await invoke<Record<string, unknown> | null>("load_project_state");
      const state = { version: 1, ...(current ?? {}), ...patch };
      await invoke("save_project_state", { state });
    })
    .catch((error) => {
      console.error("project save failed", error);
      window.dispatchEvent(
        new CustomEvent("lyree:save-error", { detail: String(error) }),
      );
    });

  return chain;
}

export function flushProjectSaves(): Promise<void> {
  return chain;
}
