import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { isTauri } from "../../lib/tauri";
import { slugifyPresetName } from "./presets";

function pickJsonFileViaInput(): Promise<string | null> {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve(null);
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.style.position = "fixed";
    input.style.left = "-9999px";
    document.body.appendChild(input);
    let settled = false;
    const finish = (file: File | null) => {
      if (settled) {
        return;
      }
      settled = true;
      if (!file) {
        input.remove();
        resolve(null);
        return;
      }
      void file
        .text()
        .then((text) => resolve(text))
        .catch(() => resolve(null))
        .finally(() => input.remove());
    };
    input.addEventListener("change", () => finish(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => finish(null));
    input.click();
  });
}

/** Reads preset JSON text through the native open dialog (or file input). */
export async function readPresetTextFromDisk(): Promise<string | null> {
  if (isTauri()) {
    const picked = await openDialog({
      title: "Импорт пресета текста",
      multiple: false,
      filters: [{ name: "Пресет текста Lyree X", extensions: ["json"] }],
    });
    const path = Array.isArray(picked) ? picked[0] : picked;
    if (!path) {
      return null;
    }
    return invoke<string>("read_text_file", { path });
  }
  return pickJsonFileViaInput();
}

export type PresetExportResult =
  | { mode: "tauri"; path: string }
  | { mode: "download"; fileName: string };

/**
 * Exports preset JSON: native save dialog + Rust write in Tauri, or a Blob
 * download in the browser preview.
 */
export async function writePresetTextToDisk(
  json: string,
  presetName: string,
): Promise<PresetExportResult | null> {
  const fileName = `${slugifyPresetName(presetName)}.lyree-text.json`;
  if (isTauri()) {
    const target = await saveDialog({
      title: "Экспорт пресета текста",
      defaultPath: fileName,
      filters: [{ name: "Пресет текста Lyree X", extensions: ["json"] }],
    });
    if (!target) {
      return null;
    }
    const path = await invoke<string>("write_text_file", { path: target, contents: json });
    return { mode: "tauri", path };
  }

  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { mode: "download", fileName };
}
