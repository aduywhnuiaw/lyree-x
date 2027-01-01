/**
 * Pure updater state machine and scheduling helpers.
 *
 * Everything in this file is framework-free so the update flow (including
 * deferred checks during export/render and signature errors) can be unit
 * tested without Tauri.
 */

export const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
export const CHECK_TICK_MS = 60 * 1000;
export const LAUNCH_CHECK_DELAY_MS = 3000;

export type UpdateInfo = {
  version: string;
  currentVersion: string;
  date: string | null;
  notes: string | null;
  sizeBytes: number | null;
};

export type InstallStage = "downloading" | "verifying" | "installing" | "restarting";

export type UpdaterPhase =
  | { kind: "idle" }
  | { kind: "unconfigured"; reason: string | null }
  | { kind: "checking"; manual: boolean }
  | { kind: "up-to-date"; checkedAt: number }
  | { kind: "available"; update: UpdateInfo }
  | {
      kind: "downloading";
      update: UpdateInfo;
      stage: InstallStage;
      downloaded: number;
      total: number | null;
    }
  | {
      kind: "failed";
      update: UpdateInfo | null;
      stage: "check" | "install";
      message: string;
    };

export type UpdaterState = {
  phase: UpdaterPhase;
  currentVersion: string | null;
  /** null until `updater_info` answered; false when the build has no pubkey. */
  configured: boolean | null;
  lastCheckedAt: number | null;
  /** Set when the user pressed "Позже" for a specific version (this session). */
  dismissedVersion: string | null;
  /** Warning shown when an update was requested during export/render. */
  deferredMessage: string | null;
};

export type UpdaterAction =
  | { type: "configured"; currentVersion: string }
  | { type: "unconfigured"; currentVersion: string | null; reason: string | null }
  | { type: "check-started"; manual: boolean }
  | { type: "up-to-date"; at: number }
  | { type: "update-found"; at: number; update: UpdateInfo }
  | { type: "check-failed"; at: number; message: string }
  | { type: "dismiss" }
  | { type: "install-started" }
  | { type: "install-deferred"; message: string }
  | { type: "download-started"; contentLength: number | null }
  | { type: "download-progress"; chunkLength: number }
  | { type: "download-finished" }
  | { type: "install-finished" }
  | { type: "install-failed"; message: string }
  | { type: "clear-deferred" };

export function createInitialUpdaterState(): UpdaterState {
  return {
    phase: { kind: "idle" },
    currentVersion: null,
    configured: null,
    lastCheckedAt: null,
    dismissedVersion: null,
    deferredMessage: null,
  };
}

function isInstallingPhase(phase: UpdaterPhase): boolean {
  return phase.kind === "downloading";
}

export function updaterReducer(state: UpdaterState, action: UpdaterAction): UpdaterState {
  switch (action.type) {
    case "configured":
      return {
        ...state,
        configured: true,
        currentVersion: action.currentVersion,
        phase:
          state.phase.kind === "unconfigured" || state.phase.kind === "idle"
            ? { kind: "idle" }
            : state.phase,
      };

    case "unconfigured":
      return {
        ...state,
        configured: false,
        currentVersion: action.currentVersion,
        phase: { kind: "unconfigured", reason: action.reason },
      };

    case "check-started":
      if (state.configured !== true) {
        return state;
      }
      if (state.phase.kind === "downloading" || state.phase.kind === "checking") {
        return state;
      }
      if (state.phase.kind === "unconfigured") {
        return state;
      }
      return {
        ...state,
        phase: { kind: "checking", manual: action.manual },
        deferredMessage: null,
      };

    case "up-to-date":
      return {
        ...state,
        phase: { kind: "up-to-date", checkedAt: action.at },
        lastCheckedAt: action.at,
        deferredMessage: null,
      };

    case "update-found": {
      const sameDismissed = state.dismissedVersion === action.update.version;
      return {
        ...state,
        phase: { kind: "available", update: action.update },
        lastCheckedAt: action.at,
        dismissedVersion: sameDismissed ? state.dismissedVersion : null,
        deferredMessage: null,
      };
    }

    case "check-failed":
      return {
        ...state,
        phase: { kind: "failed", update: null, stage: "check", message: action.message },
        lastCheckedAt: action.at,
        deferredMessage: null,
      };

    case "dismiss": {
      if (state.phase.kind === "downloading" || state.phase.kind === "checking") {
        return state;
      }
      if (state.phase.kind === "available") {
        return {
          ...state,
          dismissedVersion: state.phase.update.version,
          deferredMessage: null,
        };
      }
      if (state.phase.kind === "failed" && state.phase.update) {
        return {
          ...state,
          phase: { kind: "available", update: state.phase.update },
          dismissedVersion: state.phase.update.version,
          deferredMessage: null,
        };
      }
      if (state.phase.kind === "failed" && state.phase.stage === "check") {
        return {
          ...state,
          phase: { kind: "idle" },
          deferredMessage: null,
        };
      }
      return state;
    }

    case "install-started": {
      const update =
        state.phase.kind === "available"
          ? state.phase.update
          : state.phase.kind === "failed" && state.phase.update
            ? state.phase.update
            : null;
      if (!update) {
        return state;
      }
      return {
        ...state,
        phase: {
          kind: "downloading",
          update,
          stage: "downloading",
          downloaded: 0,
          total: update.sizeBytes,
        },
        dismissedVersion: null,
        deferredMessage: null,
      };
    }

    case "install-deferred":
      return { ...state, deferredMessage: action.message };

    case "download-started": {
      if (state.phase.kind !== "downloading") {
        return state;
      }
      const total =
        action.contentLength !== null && action.contentLength > 0
          ? action.contentLength
          : state.phase.total;
      return { ...state, phase: { ...state.phase, stage: "downloading", total } };
    }

    case "download-progress": {
      if (state.phase.kind !== "downloading" || action.chunkLength <= 0) {
        return state;
      }
      if (state.phase.stage !== "downloading") {
        return state;
      }
      const next = state.phase.downloaded + action.chunkLength;
      const downloaded =
        state.phase.total !== null ? Math.min(next, state.phase.total) : next;
      return { ...state, phase: { ...state.phase, downloaded } };
    }

    case "download-finished": {
      if (state.phase.kind !== "downloading") {
        return state;
      }
      return {
        ...state,
        phase: {
          ...state.phase,
          stage: "verifying",
          downloaded: state.phase.total ?? state.phase.downloaded,
        },
      };
    }

    case "install-finished": {
      if (state.phase.kind !== "downloading") {
        return state;
      }
      return {
        ...state,
        phase: {
          ...state.phase,
          stage: "restarting",
          downloaded: state.phase.total ?? state.phase.downloaded,
        },
      };
    }

    case "install-failed": {
      if (state.phase.kind !== "downloading") {
        return state;
      }
      return {
        ...state,
        phase: {
          kind: "failed",
          update: state.phase.update,
          stage: "install",
          message: action.message,
        },
      };
    }

    case "clear-deferred":
      return state.deferredMessage === null ? state : { ...state, deferredMessage: null };

    default:
      return state;
  }
}

/** True when a scheduled (non-manual) check is due. `null` means never checked. */
export function isCheckDue(
  lastCheckedAt: number | null,
  now: number,
  intervalMs: number = SIX_HOURS_MS,
): boolean {
  if (lastCheckedAt === null) {
    return true;
  }
  return now - lastCheckedAt >= intervalMs;
}

/**
 * Delay until the next scheduled check. While an export/render is active the
 * check is deferred until the next heartbeat tick instead of being dropped.
 */
export function nextCheckDelay(
  lastCheckedAt: number | null,
  now: number,
  busy: boolean,
  intervalMs: number = SIX_HOURS_MS,
): number {
  if (busy) {
    return CHECK_TICK_MS;
  }
  if (lastCheckedAt === null) {
    return 0;
  }
  const elapsed = now - lastCheckedAt;
  return elapsed >= intervalMs ? 0 : intervalMs - elapsed;
}

/**
 * Scheduling policy for automatic checks:
 * - never during an active export/render (deferred, not skipped);
 * - never while an update is already offered/downloading (avoid re-checking);
 * - otherwise every `intervalMs` (or immediately after launch / failure).
 */
export function shouldRunScheduledCheck(
  state: UpdaterState,
  now: number,
  busy: boolean,
  intervalMs: number = SIX_HOURS_MS,
): boolean {
  if (busy || isInstallingPhase(state.phase) || state.configured !== true) {
    return false;
  }
  switch (state.phase.kind) {
    case "idle":
      return isCheckDue(state.lastCheckedAt, now, intervalMs);
    case "unconfigured":
    case "checking":
      return false;
    case "available":
      return false;
    case "failed":
      return state.phase.update === null && isCheckDue(state.lastCheckedAt, now, intervalMs);
    case "up-to-date":
      return isCheckDue(state.lastCheckedAt, now, intervalMs);
    default:
      return false;
  }
}

export function isUpdateAvailable(state: UpdaterState): boolean {
  return state.phase.kind === "available" && state.dismissedVersion !== state.phase.update.version;
}

export function extractUpdateSize(rawJson: unknown): number | null {
  if (!rawJson || typeof rawJson !== "object") {
    return null;
  }
  const platforms = (rawJson as { platforms?: unknown }).platforms;
  if (!platforms || typeof platforms !== "object") {
    return null;
  }
  const entries = platforms as Record<string, unknown>;
  const preferred = [
    "windows-x86_64-nsis",
    "windows-x86_64",
    "windows-x86_64-msi",
    ...Object.keys(entries),
  ];
  for (const key of preferred) {
    const platform = entries[key];
    if (!platform || typeof platform !== "object") {
      continue;
    }
    const record = platform as Record<string, unknown>;
    for (const field of ["size", "sizeBytes", "contentLength"]) {
      const value = record[field];
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        return value;
      }
    }
  }
  return null;
}

const BYTE_UNITS = ["Б", "КБ", "МБ", "ГБ"] as const;

export function formatBytes(bytes: number | null | undefined): string | null {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return null;
  }
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const digits = unitIndex === 0 ? 0 : value >= 100 ? 0 : 1;
  const formatted = new Intl.NumberFormat("ru-RU", {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  }).format(value);
  return `${formatted} ${BYTE_UNITS[unitIndex]}`;
}

export function downloadProgressPercent(downloaded: number, total: number | null): number | null {
  if (total === null || total <= 0) {
    return null;
  }
  return Math.max(0, Math.min(100, Math.round((downloaded / total) * 100)));
}

export function formatUpdateDate(iso: string | null | undefined): string | null {
  if (!iso) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

export function formatCheckedAt(timestamp: number | null): string | null {
  if (timestamp === null) {
    return null;
  }
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

/** One-line status text shared by the Settings panel. */
export function describeUpdaterStatus(state: UpdaterState): string {
  const phase = state.phase;
  switch (phase.kind) {
    case "idle":
      return "Проверка обновлений ещё не выполнялась.";
    case "unconfigured":
      return "Обновления не настроены в этой сборке.";
    case "checking":
      return "Проверка обновлений…";
    case "up-to-date":
      return "Установлена последняя версия.";
    case "available":
      return state.dismissedVersion === phase.update.version
        ? `Доступно обновление ${phase.update.version} (отложено до следующего запуска или ручной проверки).`
        : `Доступно обновление ${phase.update.version}.`;
    case "downloading": {
      if (phase.stage === "verifying") {
        return "Проверка подписи обновления…";
      }
      if (phase.stage === "installing") {
        return "Установка обновления…";
      }
      if (phase.stage === "restarting") {
        return "Обновление установлено, приложение перезапускается…";
      }
      const percent = downloadProgressPercent(phase.downloaded, phase.total);
      return percent === null
        ? `Загрузка обновления… ${formatBytes(phase.downloaded) ?? ""}`.trim()
        : `Загрузка обновления… ${percent}%`;
    }
    case "failed":
      return phase.message;
    default:
      return "";
  }
}

function rawErrorMessage(error: unknown): string {
  if (typeof error === "string") {
    return error;
  }
  if (error instanceof Error) {
    return error.message;
  }
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") {
      return message;
    }
  }
  return error === null || error === undefined ? "" : String(error);
}

/**
 * Maps raw updater/plugin errors to user-facing Russian messages while keeping
 * the underlying error code readable in parentheses when it adds context.
 */
export function describeUpdaterError(error: unknown, fallback: string): string {
  const raw = rawErrorMessage(error);
  const text = raw.toLowerCase();

  if (
    /signature|minisign|verif|signed.?version|signed for version|trusted.?comment|base64|corrupt/.test(
      text,
    )
  ) {
    return "Подпись обновления не прошла проверку. Установка отменена, текущая версия продолжает работать.";
  }
  if (
    /target.*not found|targetsnotfound|targetnotfound|platform.*not found|fallback platforms|platforms.*were found/.test(
      text,
    )
  ) {
    return "В опубликованном релизе нет пакета обновления для этой версии Windows.";
  }
  if (/empty endpoints|does not have any endpoints/.test(text)) {
    return "В сборке не настроен адрес сервера обновлений.";
  }
  if (
    /could not fetch a valid release json|release not found|status:? ?(404|403|410)|404 not found|no such file/.test(
      text,
    )
  ) {
    return "Сервер обновлений не вернул данные о релизе. Возможно, стабильный релиз ещё не опубликован.";
  }
  if (
    /error sending request|failed to lookup|dns|connect|network|timed out|timeout|tcp|tls|ssl|proxy|offline|unreachable|status client error|request failed|download request failed/.test(
      text,
    )
  ) {
    return "Нет подключения к серверу обновлений. Проверьте интернет и повторите попытку позже.";
  }
  const detail = raw.trim();
  return detail ? `${fallback} (${detail})` : fallback;
}
