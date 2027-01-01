import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { saveProjectPatch } from "../../lib/projectStore";
import { isTauri } from "../../lib/tauri";
import { DEMO_TEXT } from "./adapter";
import { initFontSubscriptions, loadCustomFonts } from "./fonts";
import {
  BUILT_IN_PRESETS,
  applyStylePatch,
  baseStyle,
  cloneStyle,
  getBuiltInPreset,
  parsePresetFile,
  sanitizeStyle,
  slugifyPresetName,
  uniquePresetId,
  type StylePatch,
} from "./presets";
import {
  DEFAULT_RESOLUTION,
  normalizeWord,
  type TextResolution,
  type TextStyle,
  type WordOverride,
} from "./types";

export const DEFAULT_PRESET_ID = "ref-kinetic";
const PERSIST_DEBOUNCE_MS = 220;

export type TextStudioState = {
  style: TextStyle;
  presetId: string;
  customPresets: TextStyle[];
  safeZones: boolean;
  demoText: string;
  resolution: TextResolution;
  /** True after the working style diverges from the selected preset. */
  dirty: boolean;
  hydrated: boolean;
};

function makeDefaultState(resolution: TextResolution = DEFAULT_RESOLUTION): TextStudioState {
  const style = getBuiltInPreset(DEFAULT_PRESET_ID) ?? baseStyle();
  return {
    style,
    presetId: DEFAULT_PRESET_ID,
    customPresets: [],
    safeZones: true,
    demoText: DEMO_TEXT,
    resolution,
    dirty: false,
    hydrated: false,
  };
}

let state: TextStudioState = makeDefaultState();
const listeners = new Set<() => void>();

function emit(next: TextStudioState): void {
  state = next;
  for (const listener of listeners) {
    listener();
  }
}

export function getTextStudioState(): TextStudioState {
  return state;
}

export function subscribeTextStudio(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTextStudio(): TextStudioState {
  return useSyncExternalStore(subscribeTextStudio, getTextStudioState, getTextStudioState);
}

export function useResolution(): TextResolution {
  return useSyncExternalStore(
    subscribeTextStudio,
    () => state.resolution,
    () => DEFAULT_RESOLUTION,
  );
}

// ---------------------------------------------------------------------------
// Persistence

let persistTimer: ReturnType<typeof setTimeout> | undefined;
let persistPending = false;
let touchedSinceInit = false;

function textPatch(): Record<string, unknown> {
  return {
    text: {
      version: 1,
      presetId: state.presetId,
      style: state.style,
      customPresets: state.customPresets,
      safeZones: state.safeZones,
      demoText: state.demoText,
      dirty: state.dirty,
    },
  };
}

function persistTextNow(): Promise<void> {
  if (!state.hydrated || typeof window === "undefined" || !persistPending) {
    return Promise.resolve();
  }
  persistPending = false;
  return saveProjectPatch(textPatch());
}

/** Writes any debounced text-studio change immediately (used before project
 * switches, saves and window close so the last style tweak is never lost). */
export function flushTextStudioSaves(): Promise<void> {
  if (persistTimer !== undefined) {
    clearTimeout(persistTimer);
    persistTimer = undefined;
  }
  return persistTextNow();
}

function schedulePersist(): void {
  if (!state.hydrated || typeof window === "undefined") {
    return;
  }
  persistPending = true;
  if (persistTimer !== undefined) {
    clearTimeout(persistTimer);
  }
  persistTimer = setTimeout(() => {
    persistTimer = undefined;
    void persistTextNow();
  }, PERSIST_DEBOUNCE_MS);
}

function applyResolutionVars(resolution: TextResolution): void {
  if (typeof document === "undefined") {
    return;
  }
  const root = document.documentElement.style;
  root.setProperty("--preview-w", String(resolution.width));
  root.setProperty("--preview-h", String(resolution.height));
}

function parseResolution(value: unknown): TextResolution | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const width = Number(record.width);
  const height = Number(record.height);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 240 ||
    height < 240 ||
    width > 7680 ||
    height > 7680
  ) {
    return undefined;
  }
  return { width: Math.round(width), height: Math.round(height) };
}

function parseSavedPresets(value: unknown): TextStyle[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const presets: TextStyle[] = [];
  for (const item of value.slice(0, 80)) {
    if (typeof item !== "object" || item === null) {
      continue;
    }
    const sanitized = sanitizeStyle(item);
    sanitized.category = "custom";
    if (!sanitized.id.startsWith("custom-")) {
      sanitized.id = `custom-${slugifyPresetName(sanitized.name)}`;
    }
    if (!presets.some((preset) => preset.id === sanitized.id)) {
      presets.push(sanitized);
    }
  }
  return presets;
}

/**
 * Replaces the studio state from a project state object (autosave, opened
 * project, new project). Works with old projects that have no `text` block.
 */
export function hydrateFromProjectState(projectState: unknown): void {
  if (persistTimer !== undefined) {
    clearTimeout(persistTimer);
    persistTimer = undefined;
  }
  persistPending = false;
  const record =
    typeof projectState === "object" && projectState !== null
      ? (projectState as Record<string, unknown>)
      : {};
  const resolution = parseResolution(record.sequence) ?? DEFAULT_RESOLUTION;
  const saved =
    typeof record.text === "object" && record.text !== null
      ? (record.text as Record<string, unknown>)
      : null;

  if (saved && typeof saved.style === "object" && saved.style !== null) {
    const customPresets = parseSavedPresets(saved.customPresets);
    const style = sanitizeStyle(saved.style);
    const savedPresetId = typeof saved.presetId === "string" ? saved.presetId : "custom";
    const presetExists =
      getBuiltInPreset(savedPresetId) !== undefined ||
      customPresets.some((preset) => preset.id === savedPresetId);
    const next: TextStudioState = {
      style,
      presetId: presetExists ? savedPresetId : "custom",
      customPresets,
      safeZones: typeof saved.safeZones === "boolean" ? saved.safeZones : true,
      demoText: typeof saved.demoText === "string" ? saved.demoText : DEMO_TEXT,
      resolution,
      dirty: typeof saved.dirty === "boolean" ? saved.dirty : !presetExists,
      hydrated: true,
    };
    applyResolutionVars(resolution);
    emit(next);
    return;
  }

  const next = makeDefaultState(resolution);
  next.hydrated = true;
  applyResolutionVars(resolution);
  emit(next);
}

// ---------------------------------------------------------------------------
// Actions

function mutate(updater: (current: TextStudioState) => TextStudioState, persist = true): void {
  touchedSinceInit = true;
  emit({ ...updater(state), hydrated: true });
  if (persist) {
    schedulePersist();
  }
}

export function selectPreset(id: string, options: { persist?: boolean } = {}): boolean {
  const builtIn = getBuiltInPreset(id);
  const preset = builtIn ?? state.customPresets.find((item) => item.id === id);
  if (!preset) {
    return false;
  }
  mutate(
    (current) => ({
      ...current,
      style: cloneStyle(preset),
      presetId: id,
      dirty: false,
    }),
    options.persist !== false,
  );
  return true;
}

export function updateTextStyle(patch: StylePatch): void {
  mutate((current) => ({
    ...current,
    style: applyStylePatch(current.style, patch),
    dirty: true,
  }));
}

function cleanOverride(override: WordOverride): WordOverride | null {
  const cleaned: WordOverride = { word: override.word };
  if (override.color !== undefined) cleaned.color = override.color;
  if (override.activeColor !== undefined) cleaned.activeColor = override.activeColor;
  if (override.gradientFrom !== undefined) cleaned.gradientFrom = override.gradientFrom;
  if (override.gradientTo !== undefined) cleaned.gradientTo = override.gradientTo;
  if (override.scale !== undefined) cleaned.scale = override.scale;
  if (override.weight !== undefined) cleaned.weight = override.weight;
  if (override.rotation !== undefined) cleaned.rotation = override.rotation;
  const hasStyle =
    cleaned.color !== undefined ||
    cleaned.activeColor !== undefined ||
    cleaned.gradientFrom !== undefined ||
    cleaned.gradientTo !== undefined ||
    cleaned.scale !== undefined ||
    cleaned.weight !== undefined ||
    cleaned.rotation !== undefined;
  return hasStyle ? cleaned : null;
}

/**
 * Updates (or removes with `patch: null`) the style override of a word. Words
 * are keyed case-insensitively by their text, matching the renderer.
 */
export function setWordOverride(
  word: string,
  patch: Partial<Omit<WordOverride, "word">> | null,
): void {
  const trimmed = word.trim();
  if (!trimmed) {
    return;
  }
  const key = normalizeWord(trimmed);
  mutate((current) => {
    const overrides = [...current.style.wordOverrides];
    const index = overrides.findIndex(
      (override) => normalizeWord(override.word) === key && key.length > 0,
    );
    if (patch === null) {
      if (index >= 0) {
        overrides.splice(index, 1);
      }
    } else {
      const existing = index >= 0 ? overrides[index] : { word: trimmed };
      const merged: WordOverride = { ...existing, ...patch, word: existing.word };
      for (const field of Object.keys(patch) as (keyof typeof patch)[]) {
        if (patch[field] === undefined) {
          delete merged[field];
        }
      }
      const cleaned = cleanOverride(merged);
      if (cleaned) {
        if (index >= 0) {
          overrides[index] = cleaned;
        } else {
          overrides.push(cleaned);
        }
      } else if (index >= 0) {
        overrides.splice(index, 1);
      }
    }
    return {
      ...current,
      style: { ...current.style, wordOverrides: overrides },
      dirty: true,
    };
  });
}

export function clearWordOverrides(): void {
  mutate((current) => ({
    ...current,
    style: { ...current.style, wordOverrides: [] },
    dirty: true,
  }));
}

export function savePresetAs(name: string): TextStyle {
  const cleanName = name.trim().slice(0, 60) || "Мой пресет";
  const taken = [
    ...state.customPresets.map((preset) => preset.id),
    ...BUILT_IN_PRESETS.map((preset) => preset.id),
  ];
  const id = uniquePresetId(`custom-${slugifyPresetName(cleanName)}`, taken);
  const saved: TextStyle = {
    ...cloneStyle(state.style),
    id,
    name: cleanName,
    description: "Пользовательский пресет",
    category: "custom",
  };
  mutate((current) => ({
    ...current,
    style: cloneStyle(saved),
    presetId: id,
    customPresets: [...current.customPresets, saved],
    dirty: false,
  }));
  return saved;
}

export function deleteCustomPreset(id: string): void {
  mutate((current) => {
    const customPresets = current.customPresets.filter((preset) => preset.id !== id);
    if (current.presetId === id) {
      return { ...current, customPresets, presetId: "custom", dirty: true };
    }
    return { ...current, customPresets };
  });
}

/** Parses and registers an imported preset, then selects it. */
export function importPresetText(input: string | unknown): TextStyle {
  const parsed = parsePresetFile(input);
  const taken = [
    ...state.customPresets.map((preset) => preset.id),
    ...BUILT_IN_PRESETS.map((preset) => preset.id),
  ];
  const id = uniquePresetId(parsed.id, taken);
  const preset: TextStyle = { ...parsed, id, category: "custom" };
  mutate((current) => ({
    ...current,
    style: cloneStyle(preset),
    presetId: id,
    customPresets: [...current.customPresets, preset],
    dirty: false,
  }));
  return preset;
}

export function resetStyleToPreset(): void {
  const builtIn = getBuiltInPreset(state.presetId);
  const preset =
    builtIn ?? state.customPresets.find((item) => item.id === state.presetId);
  if (preset) {
    selectPreset(preset.id);
  } else {
    selectPreset(DEFAULT_PRESET_ID);
  }
}

export function setSafeZones(visible: boolean): void {
  mutate((current) => ({ ...current, safeZones: visible }));
}

export function setDemoText(text: string): void {
  mutate((current) => ({ ...current, demoText: text }));
}

export function findPresetById(
  id: string,
  customPresets: TextStyle[],
): TextStyle | undefined {
  return getBuiltInPreset(id) ?? customPresets.find((preset) => preset.id === id);
}

// ---------------------------------------------------------------------------
// Initialization

let initStarted = false;

/**
 * Hydrates the store from the autosaved Tauri project, loads custom fonts and
 * follows project switches (`lyree:project-loaded`). Idempotent.
 */
export function ensureTextStudioInit(): void {
  if (initStarted || typeof window === "undefined") {
    return;
  }
  initStarted = true;
  initFontSubscriptions();

  const onProjectLoaded = (event: Event) => {
    touchedSinceInit = true;
    hydrateFromProjectState((event as CustomEvent<unknown>).detail);
  };
  window.addEventListener("lyree:project-loaded", onProjectLoaded);

  void loadCustomFonts();

  if (isTauri()) {
    void invoke<Record<string, unknown> | null>("load_project_state")
      .then((projectState) => {
        if (!touchedSinceInit) {
          hydrateFromProjectState(projectState);
        }
      })
      .catch(() => {
        if (!touchedSinceInit) {
          hydrateFromProjectState(null);
        }
      });
  } else {
    hydrateFromProjectState(null);
  }
}
