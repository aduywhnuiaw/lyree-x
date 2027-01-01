import "./fontAssets";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { isTauri } from "../../lib/tauri";

export type BuiltInFont = {
  /** CSS font-family name (also the id). */
  id: string;
  family: string;
  category: "display" | "sans" | "mono" | "condensed" | "handwritten" | "serif";
  categoryLabel: string;
  weights: number[];
  license: string;
  source: string;
  note: string;
};

export const BUILT_IN_FONTS: BuiltInFont[] = [
  {
    id: "Unbounded",
    family: "Unbounded",
    category: "display",
    categoryLabel: "Акцидентный",
    weights: [400, 500, 600, 700, 800, 900],
    license: "OFL-1.1",
    source: "@fontsource/unbounded",
    note: "Широкий гротеск с кириллицей — основа динамичных пресетов.",
  },
  {
    id: "IBM Plex Sans",
    family: "IBM Plex Sans",
    category: "sans",
    categoryLabel: "Гротеск",
    weights: [400, 500, 600, 700],
    license: "OFL-1.1",
    source: "@fontsource/ibm-plex-sans",
    note: "Нейтральный гротеск для субтитров и караоке.",
  },
  {
    id: "IBM Plex Mono",
    family: "IBM Plex Mono",
    category: "mono",
    categoryLabel: "Моно",
    weights: [400, 500, 600, 700],
    license: "OFL-1.1",
    source: "@fontsource/ibm-plex-mono",
    note: "Моноширинный шрифт для печатной машинки и техничных строк.",
  },
  {
    id: "Oswald",
    family: "Oswald",
    category: "condensed",
    categoryLabel: "Узкий",
    weights: [400, 500, 600, 700],
    license: "OFL-1.1",
    source: "@fontsource/oswald",
    note: "Плотный узкий гротеск для бродкаст-заголовков.",
  },
  {
    id: "Caveat",
    family: "Caveat",
    category: "handwritten",
    categoryLabel: "Рукописный",
    weights: [400, 500, 600, 700],
    license: "OFL-1.1",
    source: "@fontsource/caveat",
    note: "Рукописный почерк с кириллицей.",
  },
  {
    id: "Playfair Display",
    family: "Playfair Display",
    category: "serif",
    categoryLabel: "Антиква",
    weights: [400, 500, 600, 700, 800],
    license: "OFL-1.1",
    source: "@fontsource/playfair-display",
    note: "Контрастная антиква для редакционных строк.",
  },
];

export type CustomFontInfo = {
  id: string;
  family: string;
  cssFamily: string;
  fileName: string;
  path?: string;
  size: number;
};

type RawCustomFontInfo = {
  id: string;
  family: string;
  file_name: string;
  path: string;
  size: number;
};

const FONT_EXTENSIONS = ["ttf", "otf", "woff", "woff2"];
const MAX_FONT_BYTES = 24 * 1024 * 1024;

function hashString(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function customCssFamily(id: string): string {
  const safe = id.replace(/[^A-Za-z0-9_]/g, "_").slice(0, 40);
  return `LXCustom_${safe}_${hashString(id)}`;
}

export function sanitizeFontId(name: string): string {
  const stem = name.replace(/\.[^.]+$/u, "");
  const cleaned = stem
    .replace(/[^\p{L}\p{N} _-]+/gu, "")
    .replace(/^[\s_-]+|[\s_-]+$/g, "")
    .slice(0, 64);
  return cleaned || "font";
}

export function quoteFontFamily(family: string): string {
  return `"${family.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function fontStackFor(family: string): string {
  return `${quoteFontFamily(family)}, "IBM Plex Sans", "Segoe UI", sans-serif`;
}

export function canvasFont(
  family: string,
  weight: number,
  italic: boolean,
  sizePx: number,
): string {
  return `${italic ? "italic " : ""}${Math.round(weight)} ${sizePx}px ${fontStackFor(family)}`;
}

export function fontAvailableWeight(family: string): number[] {
  const builtIn = BUILT_IN_FONTS.find((font) => font.id === family);
  if (builtIn) {
    return builtIn.weights;
  }
  if (family.startsWith("LXCustom_")) {
    return [400, 500, 600, 700, 800, 900];
  }
  return [400, 500, 600, 700, 800, 900];
}

// ---------------------------------------------------------------------------
// Font epoch: bumped whenever a webfont finishes loading so the canvas preview
// knows to repaint with the real face instead of the fallback.

let fontEpoch = 0;

export function getFontEpoch(): number {
  return fontEpoch;
}

export function bumpFontEpoch(): void {
  fontEpoch += 1;
}

const loadedKeys = new Set<string>();
const pendingKeys = new Set<string>();

export async function ensureFontLoaded(
  family: string,
  weight: number,
  italic: boolean,
): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) {
    return;
  }
  const key = `${weight}|${italic ? "i" : "n"}|${family}`;
  if (loadedKeys.has(key) || pendingKeys.has(key)) {
    return;
  }
  pendingKeys.add(key);
  try {
    const spec = `${italic ? "italic " : ""}${Math.round(weight)} 64px ${fontStackFor(family)}`;
    await document.fonts.load(spec, "Я так хочу Lyree X 123");
    loadedKeys.add(key);
    bumpFontEpoch();
  } catch {
    // A missing custom font falls back to the stack in fontStackFor.
  } finally {
    pendingKeys.delete(key);
  }
}

// ---------------------------------------------------------------------------
// Custom font registry (in-memory view of fonts stored in app data / IndexedDB)

let customFonts: CustomFontInfo[] = [];
const customFontListeners = new Set<() => void>();
let customFontsPromise: Promise<void> | null = null;

export function getCustomFonts(): CustomFontInfo[] {
  return customFonts;
}

export function subscribeCustomFonts(listener: () => void): () => void {
  customFontListeners.add(listener);
  return () => {
    customFontListeners.delete(listener);
  };
}

function notifyCustomFonts(): void {
  bumpFontEpoch();
  for (const listener of customFontListeners) {
    listener();
  }
}

function upsertCustomFont(info: CustomFontInfo): void {
  const others = customFonts.filter((font) => font.id !== info.id);
  customFonts = [...others, info].sort((a, b) =>
    a.family.toLowerCase().localeCompare(b.family.toLowerCase(), "ru"),
  );
  notifyCustomFonts();
}

async function registerFontFace(source: string | ArrayBuffer, cssFamily: string): Promise<boolean> {
  if (typeof document === "undefined" || typeof FontFace === "undefined") {
    return false;
  }
  try {
    const face = new FontFace(cssFamily, source, { weight: "100 900", style: "normal" });
    await face.load();
    document.fonts.add(face);
    bumpFontEpoch();
    return true;
  } catch (error) {
    console.warn("custom font failed to load", error);
    return false;
  }
}

// ---------------------------------------------------------------------------
// IndexedDB fallback (browser dev preview; in Tauri fonts live in app data)

const FONT_DB_NAME = "lyree-x-fonts";
const FONT_STORE = "fonts";

type StoredFontRecord = {
  id: string;
  family: string;
  fileName: string;
  size: number;
  data: ArrayBuffer;
};

function openFontDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(FONT_DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(FONT_STORE)) {
          db.createObjectStore(FONT_STORE, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGetAll<T>(storeName: string): Promise<T[]> {
  const db = await openFontDb();
  if (!db) {
    return [];
  }
  return new Promise((resolve) => {
    try {
      const request = db.transaction(storeName, "readonly").objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result as T[]);
      request.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function idbPut(storeName: string, value: unknown): Promise<void> {
  const db = await openFontDb();
  if (!db) {
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const request = db.transaction(storeName, "readwrite").objectStore(storeName).put(value);
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbDelete(storeName: string, key: string): Promise<void> {
  const db = await openFontDb();
  if (!db) {
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const request = db.transaction(storeName, "readwrite").objectStore(storeName).delete(key);
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function rawToInfo(raw: RawCustomFontInfo): CustomFontInfo {
  return {
    id: raw.id,
    family: raw.family,
    cssFamily: customCssFamily(raw.id),
    fileName: raw.file_name,
    path: raw.path,
    size: raw.size,
  };
}

async function registerTauriFont(info: CustomFontInfo): Promise<boolean> {
  // The production CSP restricts font-src to 'self' data:, so custom fonts are
  // read as raw bytes via IPC (tauri::ipc::Response → ArrayBuffer) rather than
  // loaded through the asset protocol URL.
  try {
    const payload = await invoke<ArrayBuffer | number[]>("read_custom_font", { id: info.id });
    const buffer =
      payload instanceof ArrayBuffer ? payload : new Uint8Array(payload).buffer;
    return registerFontFace(buffer, info.cssFamily);
  } catch (error) {
    console.warn("custom font bytes failed to load", error);
    return false;
  }
}

async function loadCustomFontsInternal(): Promise<void> {
  if (isTauri()) {
    try {
      const raw = await invoke<RawCustomFontInfo[]>("list_custom_fonts");
      for (const item of raw) {
        const info = rawToInfo(item);
        const ok = await registerTauriFont(info);
        if (ok) {
          upsertCustomFont(info);
        }
      }
    } catch (error) {
      console.warn("list_custom_fonts failed", error);
    }
    return;
  }

  const records = await idbGetAll<StoredFontRecord>(FONT_STORE);
  for (const record of records) {
    const info: CustomFontInfo = {
      id: record.id,
      family: record.family,
      cssFamily: customCssFamily(record.id),
      fileName: record.fileName,
      size: record.size,
    };
    const ok = await registerFontFace(record.data.slice(0), info.cssFamily);
    if (ok) {
      upsertCustomFont(info);
    }
  }
}

export function loadCustomFonts(): Promise<void> {
  if (!customFontsPromise) {
    customFontsPromise = loadCustomFontsInternal().catch((error) => {
      console.warn("custom fonts failed to load", error);
      customFontsPromise = null;
    });
  }
  return customFontsPromise;
}

function pickFontFileViaInput(): Promise<File | null> {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve(null);
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = FONT_EXTENSIONS.map((extension) => `.${extension}`).join(",");
    input.style.position = "fixed";
    input.style.left = "-9999px";
    document.body.appendChild(input);
    let settled = false;
    const finish = (file: File | null) => {
      if (settled) {
        return;
      }
      settled = true;
      input.remove();
      resolve(file);
    };
    input.addEventListener("change", () => finish(input.files?.[0] ?? null));
    input.addEventListener("cancel", () => finish(null));
    input.click();
  });
}

/**
 * Imports a font file: native dialog + copy to app data in Tauri, or a file
 * picker + IndexedDB in the browser preview. Returns null when cancelled.
 */
export async function importCustomFont(): Promise<CustomFontInfo | null> {
  if (isTauri()) {
    const picked = await openDialog({
      title: "Импорт шрифта",
      multiple: false,
      filters: [{ name: "Шрифты", extensions: FONT_EXTENSIONS }],
    });
    const sourcePath = Array.isArray(picked) ? picked[0] : picked;
    if (!sourcePath) {
      return null;
    }
    try {
      const raw = await invoke<RawCustomFontInfo>("import_custom_font", { path: sourcePath });
      const info = rawToInfo(raw);
      const ok = await registerTauriFont(info);
      if (!ok) {
        throw new Error("Не удалось загрузить шрифт в WebView2");
      }
      upsertCustomFont(info);
      return info;
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : String(error));
    }
  }

  const file = await pickFontFileViaInput();
  if (!file) {
    return null;
  }
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!FONT_EXTENSIONS.includes(extension)) {
    throw new Error("Поддерживаются только TTF, OTF, WOFF и WOFF2");
  }
  if (file.size <= 0) {
    throw new Error("Файл шрифта пуст");
  }
  if (file.size > MAX_FONT_BYTES) {
    throw new Error("Файл шрифта больше 24 МБ");
  }
  const id = sanitizeFontId(file.name);
  const family = file.name.replace(/\.[^.]+$/u, "").trim() || id;
  const buffer = await file.arrayBuffer();
  const info: CustomFontInfo = {
    id,
    family,
    cssFamily: customCssFamily(id),
    fileName: file.name,
    size: file.size,
  };
  const ok = await registerFontFace(buffer.slice(0), info.cssFamily);
  if (!ok) {
    throw new Error("Не удалось загрузить шрифт");
  }
  await idbPut(FONT_STORE, {
    id,
    family,
    fileName: file.name,
    size: file.size,
    data: buffer,
  } satisfies StoredFontRecord);
  upsertCustomFont(info);
  return info;
}

export async function deleteCustomFont(id: string): Promise<void> {
  if (isTauri()) {
    await invoke("delete_custom_font", { id });
  } else {
    await idbDelete(FONT_STORE, id);
  }
  customFonts = customFonts.filter((font) => font.id !== id);
  notifyCustomFonts();
}

export type FontPickerInfo = {
  id: string;
  family: string;
  cssFamily: string;
  categoryLabel: string;
  weights: number[];
  license: string;
  note: string;
  custom: boolean;
  source?: string;
  size?: number;
};

export function listAllFonts(): FontPickerInfo[] {
  const builtIn: FontPickerInfo[] = BUILT_IN_FONTS.map((font) => ({
    id: font.id,
    family: font.family,
    cssFamily: font.id,
    categoryLabel: font.categoryLabel,
    weights: font.weights,
    license: font.license,
    note: font.note,
    custom: false,
    source: font.source,
  }));
  const custom: FontPickerInfo[] = customFonts.map((font) => ({
    id: font.cssFamily,
    family: font.family,
    cssFamily: font.cssFamily,
    categoryLabel: "Свой шрифт",
    weights: [400, 500, 600, 700, 800, 900],
    license: "Лицензия пользователя",
    note: font.fileName,
    custom: true,
    size: font.size,
  }));
  return [...builtIn, ...custom];
}

export function findFont(cssFamily: string): FontPickerInfo | undefined {
  return listAllFonts().find((font) => font.cssFamily === cssFamily);
}

export function initFontSubscriptions(): () => void {
  if (typeof document === "undefined" || !document.fonts) {
    return () => undefined;
  }
  const onDone = () => bumpFontEpoch();
  void document.fonts.ready.then(onDone);
  document.fonts.addEventListener?.("loadingdone", onDone);
  return () => {
    document.fonts.removeEventListener?.("loadingdone", onDone);
  };
}
