import { beginRenderActivity } from "../../lib/renderActivity";
import type {
  ExportEngine,
  ExportJob,
  ExportJobStatus,
  ExportPresetId,
  ExportRange,
  ExportResult,
} from "./types";

export type QueueExecutorContext = {
  job: ExportJob;
  signal: AbortSignal;
  setStage: (status: ExportJobStatus, message?: string) => void;
  setProgress: (progress: number, message?: string) => void;
};

export type QueueExecutor = (context: QueueExecutorContext) => Promise<ExportResult>;

export type QueueOptions = {
  /** Kills native processes / removes partial files when a job is cancelled. */
  onCancelJob?: (job: ExportJob) => Promise<void> | void;
  now?: () => number;
  idFactory?: () => string;
};

export type EnqueueInput = {
  presetId: ExportPresetId;
  engine: ExportEngine;
  range: ExportRange;
  outputPath: string;
  includeAudio?: boolean;
};

const ACTIVE_STATUSES: ExportJobStatus[] = [
  "queued",
  "preparing",
  "rendering",
  "muxing",
  "validating",
];

function isActive(status: ExportJobStatus): boolean {
  return ACTIVE_STATUSES.includes(status);
}

function cloneJob(job: ExportJob): ExportJob {
  return {
    ...job,
    range: { ...job.range },
    result: job.result ? { ...job.result, notes: [...job.result.notes] } : null,
  };
}

export function emitExportEvent(name: "lyree:export-progress" | "lyree:export-finished", job: ExportJob): void {
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(name, { detail: cloneJob(job) }));
  }
}

/**
 * Sequential background export queue. Jobs run one at a time (GPU and disk
 * contention), progress is observable via subscribe()/window events, and
 * cancellation aborts the executor and triggers native cleanup.
 */
export class ExportQueue {
  private jobs: ExportJob[] = [];
  private listeners = new Set<(jobs: ExportJob[]) => void>();
  private controllers = new Map<string, AbortController>();
  private cancelHooks = new Map<string, () => void>();
  private running = false;
  private sequence = 0;
  private readonly executor: QueueExecutor;
  private readonly options: QueueOptions;
  private idleWaiters: Array<() => void> = [];

  constructor(executor: QueueExecutor, options: QueueOptions = {}) {
    this.executor = executor;
    this.options = options;
  }

  subscribe(listener: (jobs: ExportJob[]) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  snapshot(): ExportJob[] {
    return this.jobs.map(cloneJob);
  }

  get(id: string): ExportJob | undefined {
    const job = this.jobs.find((candidate) => candidate.id === id);
    return job ? cloneJob(job) : undefined;
  }

  enqueue(input: EnqueueInput): ExportJob {
    this.sequence += 1;
    const now = this.options.now ?? (() => Date.now());
    const idFactory =
      this.options.idFactory ?? (() => `exp-${Date.now().toString(36)}-${this.sequence}`);
    const job: ExportJob = {
      id: idFactory(),
      createdAt: now(),
      presetId: input.presetId,
      engine: input.engine,
      range: { ...input.range },
      outputPath: input.outputPath,
      includeAudio: input.includeAudio ?? true,
      status: "queued",
      progress: 0,
      message: "В очереди",
      error: null,
      result: null,
    };
    this.jobs = [...this.jobs, job];
    this.notify(job, "progress");
    void this.pump();
    return cloneJob(job);
  }

  async cancel(id: string): Promise<void> {
    const job = this.jobs.find((candidate) => candidate.id === id);
    if (!job || !isActive(job.status)) {
      return;
    }
    if (job.status === "queued") {
      const cancelled = this.patch(id, {
        status: "cancelled",
        message: "Отменено",
        error: null,
      });
      this.notify(cancelled, "finished");
      return;
    }
    const controller = this.controllers.get(id);
    this.patch(id, { message: "Отмена…" });
    this.notify(this.findJob(id), "progress");
    controller?.abort();
    const hook = this.cancelHooks.get(id);
    try {
      hook?.();
      if (this.options.onCancelJob) {
        await this.options.onCancelJob(cloneJob(this.findJob(id) ?? job));
      }
    } catch (error) {
      console.error("export cancel hook failed", error);
    }
  }

  clearFinished(): void {
    const before = this.jobs.length;
    this.jobs = this.jobs.filter((job) => isActive(job.status));
    if (this.jobs.length !== before) {
      this.emit();
    }
  }

  /** Resolves when no job is queued or running (used by tests/QA). */
  waitForIdle(): Promise<void> {
    if (!this.hasActive()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  hasActive(): boolean {
    return this.running || this.jobs.some((job) => isActive(job.status));
  }

  private findJob(id: string): ExportJob | undefined {
    return this.jobs.find((candidate) => candidate.id === id);
  }

  private patch(id: string, patch: Partial<ExportJob>): ExportJob | undefined {
    const current = this.findJob(id);
    if (!current) {
      return undefined;
    }
    let changed = false;
    const next: ExportJob = { ...current };
    for (const key of Object.keys(patch) as Array<keyof ExportJob>) {
      const value = patch[key];
      if (value !== undefined && next[key] !== value) {
        (next as Record<string, unknown>)[key] = value;
      }
      if (value !== undefined) {
        changed = true;
      }
    }
    if (!changed) {
      return current;
    }
    this.jobs = this.jobs.map((job) => (job.id === id ? next : job));
    return next;
  }

  private notify(job: ExportJob | undefined, kind: "progress" | "finished"): void {
    if (kind === "progress") {
      if (job) {
        emitExportEvent("lyree:export-progress", job);
      }
    } else if (job) {
      emitExportEvent("lyree:export-finished", job);
    }
    this.emit();
  }

  private emit(): void {
    const snapshot = this.snapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private resolveIdleWaiters(): void {
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const resolve of waiters) {
      resolve();
    }
  }

  private async pump(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      for (;;) {
        const next = this.jobs.find((job) => job.status === "queued");
        if (!next) {
          break;
        }
        await this.runJob(next.id);
      }
    } finally {
      this.running = false;
      if (!this.hasActive()) {
        this.resolveIdleWaiters();
      }
    }
  }

  private async runJob(id: string): Promise<void> {
    const job = this.findJob(id);
    if (!job) {
      return;
    }
    const controller = new AbortController();
    this.controllers.set(id, controller);
    const executorJob = cloneJob(job);
    // The in-app updater must never restart the app while an export is
    // preparing, rendering, muxing or validating. This covers both the
    // WebCodecs path and the FFmpeg/NVENC fallback (and cancels/errors via the
    // matching end call in `finally`).
    const endRenderActivity = beginRenderActivity("export", `export-${id}`);

    const setStage = (status: ExportJobStatus, message?: string) => {
      if (this.findJob(id)?.status === "cancelled" && status !== "cancelled") {
        return;
      }
      const updated = this.patch(id, {
        status,
        ...(message !== undefined ? { message } : {}),
      });
      if (updated) {
        this.notify(updated, "progress");
      }
    };

    const setProgress = (progress: number, message?: string) => {
      const current = this.findJob(id);
      if (!current || current.status === "cancelled") {
        return;
      }
      const clamped = Math.min(1, Math.max(0, progress));
      const updated = this.patch(id, {
        progress: clamped,
        ...(message !== undefined ? { message } : {}),
      });
      if (updated) {
        this.notify(updated, "progress");
      }
    };

    this.patch(id, { status: "preparing", message: "Подготовка…", progress: 0 });
    this.notify(this.findJob(id), "progress");
    this.cancelHooks.set(id, () => {
      controller.abort();
    });

    try {
      const result = await this.executor({
        job: executorJob,
        signal: controller.signal,
        setStage,
        setProgress,
      });
      const current = this.findJob(id);
      if (controller.signal.aborted || current?.status === "cancelled") {
        // The job was cancelled while the executor was finishing.
        if (current?.status !== "cancelled") {
          this.patch(id, { status: "cancelled", message: "Отменено" });
          this.notify(this.findJob(id), "finished");
        }
        return;
      }
      const finished = this.patch(id, {
        status: "done",
        progress: 1,
        message: "Готово",
        error: null,
        result,
      });
      this.notify(finished, "finished");
    } catch (error) {
      const current = this.findJob(id);
      if (controller.signal.aborted || current?.status === "cancelled") {
        const cancelled = this.patch(id, {
          status: "cancelled",
          message: "Отменено",
          error: null,
        });
        if (cancelled) {
          this.notify(cancelled, "finished");
        }
      } else {
        const message =
          error instanceof Error ? error.message : String(error ?? "Неизвестная ошибка");
        const failed = this.patch(id, {
          status: "error",
          message: "Ошибка экспорта",
          error: message,
        });
        this.notify(failed, "finished");
      }
    } finally {
      endRenderActivity();
      this.controllers.delete(id);
      this.cancelHooks.delete(id);
    }
  }
}
