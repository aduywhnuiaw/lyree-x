import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  ExportEncoderCapabilities,
  ExportProbe,
  ExportProbeExpectation,
  ExportProgressEvent,
  NativeExportFinished,
  NativeExportPlan,
} from "./types";

export const WRITE_CHUNK_SIZE = 2 * 1024 * 1024;

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    const slice = bytes.subarray(offset, Math.min(offset + chunk, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export function sanitizeTaskId(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 64);
  return cleaned || `task-${Date.now().toString(36)}`;
}

function abortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

export async function getExportCapabilities(): Promise<ExportEncoderCapabilities> {
  return invoke<ExportEncoderCapabilities>("export_capabilities");
}

export async function getDefaultExportDir(): Promise<string> {
  return invoke<string>("export_default_dir");
}

export async function getExportTempPath(taskId: string, filename: string): Promise<string> {
  return invoke<string>("export_temp_path", { taskId, filename });
}

export async function cleanupExportTask(taskId: string): Promise<void> {
  await invoke("export_cleanup_task", { taskId });
}

export async function checkExportPaths(paths: string[]): Promise<string[]> {
  if (paths.length === 0) {
    return [];
  }
  return invoke<string[]>("export_check_paths", { paths });
}

export async function probeExportFile(
  path: string,
  expected?: ExportProbeExpectation,
): Promise<ExportProbe> {
  return invoke<ExportProbe>("export_probe", { path, expected: expected ?? null });
}

export async function openExportFolder(path: string): Promise<void> {
  await invoke("export_open_folder", { path });
}

export async function saveTextFile(path: string, content: string): Promise<void> {
  await invoke("export_save_text", { path, content });
}

export async function readFileBase64(path: string): Promise<ArrayBuffer> {
  const base64 = await invoke<string>("export_read_file_base64", { path });
  const bytes = base64ToBytes(base64);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Streams bytes to a file through temp file + atomic rename (cancellable). */
export async function writeFileChunked(
  writerId: string,
  targetPath: string,
  bytes: Uint8Array,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    throw abortError();
  }
  await invoke("export_file_begin", { taskId: writerId, targetPath });
  try {
    for (let offset = 0; offset < bytes.length; offset += WRITE_CHUNK_SIZE) {
      if (signal?.aborted) {
        throw abortError();
      }
      const slice = bytes.subarray(
        offset,
        Math.min(offset + WRITE_CHUNK_SIZE, bytes.length),
      );
      await invoke("export_file_chunk", {
        taskId: writerId,
        chunkBase64: bytesToBase64(slice),
      });
    }
    if (signal?.aborted) {
      throw abortError();
    }
    await invoke("export_file_finish", { taskId: writerId });
  } catch (error) {
    try {
      await invoke("export_file_abort", { taskId: writerId });
    } catch {
      // Writer may already be closed.
    }
    if (signal?.aborted) {
      throw abortError();
    }
    throw error;
  }
}

export async function cancelNativeExport(taskId: string): Promise<void> {
  try {
    await invoke("export_cancel", { taskId });
  } catch {
    // Nothing to cancel.
  }
}

export type NativeProgressHandler = (progress: number, outTime?: number, speed?: string | null) => void;

export async function startNativeExport(
  plan: NativeExportPlan,
  taskId: string,
  onProgress: NativeProgressHandler,
  signal?: AbortSignal,
): Promise<NativeExportFinished> {
  if (signal?.aborted) {
    throw abortError();
  }
  const unlisteners: UnlistenFn[] = [];
  let finishedResolve!: (value: NativeExportFinished) => void;
  const finished = new Promise<NativeExportFinished>((resolve) => {
    finishedResolve = resolve;
  });

  let onAbort: (() => void) | null = null;
  try {
    unlisteners.push(
      await listen<ExportProgressEvent>("export-progress", (event) => {
        if (event.payload.taskId !== taskId) {
          return;
        }
        onProgress(event.payload.progress, event.payload.outTime, event.payload.speed);
      }),
    );
    unlisteners.push(
      await listen<NativeExportFinished>("export-finished", (event) => {
        if (event.payload.taskId !== taskId) {
          return;
        }
        finishedResolve(event.payload);
      }),
    );
    onAbort = () => {
      void cancelNativeExport(taskId);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) {
      throw abortError();
    }
    await invoke("export_native_start", { taskId, plan });
    const result = await finished;
    if (result.status === "cancelled") {
      throw abortError();
    }
    if (result.status === "error") {
      throw new Error(result.error ?? "FFmpeg завершился с ошибкой.");
    }
    return result;
  } finally {
    if (onAbort) {
      signal?.removeEventListener("abort", onAbort);
    }
    for (const unlisten of unlisteners) {
      unlisten();
    }
  }
}

export async function muxExportAv(
  taskId: string,
  videoPath: string,
  audioPath: string,
  outputPath: string,
  audioBitrate: number,
  onProgress: NativeProgressHandler,
  signal?: AbortSignal,
): Promise<ExportProbe> {
  if (signal?.aborted) {
    throw abortError();
  }
  let unlisten: UnlistenFn | null = null;
  const onAbort = () => {
    void cancelNativeExport(taskId);
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    unlisten = await listen<ExportProgressEvent>("export-progress", (event) => {
      if (event.payload.taskId !== taskId) {
        return;
      }
      onProgress(event.payload.progress, event.payload.outTime, event.payload.speed);
    });
    const probe = await invoke<ExportProbe>("export_mux_av", {
      taskId,
      videoPath,
      audioPath,
      outputPath,
      audioBitrate,
    });
    return probe;
  } catch (error) {
    if (signal?.aborted) {
      throw abortError();
    }
    throw error;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    unlisten?.();
  }
}
