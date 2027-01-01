import { afterEach, describe, expect, it } from "vitest";
import {
  activeRenderKinds,
  isRenderBusy,
  resetRenderActivityForTests,
} from "../../lib/renderActivity";
import { ExportQueue, type QueueExecutor } from "./queue";
import type { ExportResult } from "./types";

afterEach(() => {
  resetRenderActivityForTests();
});

function fakeResult(outputPath: string): ExportResult {
  return {
    outputPath,
    method: "ffmpeg",
    usedCodec: "h264_nvenc",
    fallback: false,
    frames: 90,
    duration: 3,
    hasAudio: true,
    probe: null,
    notes: [],
    elapsedMs: 10,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("ExportQueue", () => {
  it("runs jobs sequentially and reports progress and completion", async () => {
    const order: string[] = [];
    const first = deferred<void>();
    const executor: QueueExecutor = async ({ job, setStage, setProgress }) => {
      order.push(`start:${job.id}`);
      setStage("rendering", "render");
      setProgress(0.5, "half");
      if (job.id === "job-1") {
        await first.promise;
      }
      order.push(`end:${job.id}`);
      return fakeResult(job.outputPath);
    };
    const queue = new ExportQueue(executor, {
      idFactory: (() => {
        let index = 0;
        return () => `job-${++index}`;
      })(),
    });
    const snapshots: string[] = [];
    queue.subscribe((jobs) => {
      snapshots.push(jobs.map((job) => job.status).join(","));
    });

    queue.enqueue({
      presetId: "h264-1080p30",
      engine: "auto",
      range: { start: 0, end: 3 },
      outputPath: "a.mp4",
    });
    queue.enqueue({
      presetId: "h264-1080p30",
      engine: "auto",
      range: { start: 0, end: 3 },
      outputPath: "b.mp4",
    });

    expect(order).toEqual(["start:job-1"]);
    expect(queue.get("job-2")?.status).toBe("queued");
    first.resolve();
    await queue.waitForIdle();
    expect(order).toEqual(["start:job-1", "end:job-1", "start:job-2", "end:job-2"]);
    const jobs = queue.snapshot();
    expect(jobs.map((job) => job.status)).toEqual(["done", "done"]);
    expect(jobs[0].progress).toBe(1);
    expect(jobs[0].result?.outputPath).toBe("a.mp4");
    expect(snapshots.some((entry) => entry.includes("rendering"))).toBe(true);
  });

  it("cancels queued jobs without running them", async () => {
    const block = deferred<void>();
    const order: string[] = [];
    const queue = new ExportQueue(async ({ job }) => {
      order.push(job.id);
      if (job.id === "j1") {
        await block.promise;
      }
      return fakeResult(job.outputPath);
    });
    const first = queue.enqueue({
      presetId: "h264-1080p30",
      engine: "auto",
      range: { start: 0, end: 1 },
      outputPath: "1.mp4",
    });
    const second = queue.enqueue({
      presetId: "h264-1080p30",
      engine: "auto",
      range: { start: 0, end: 1 },
      outputPath: "2.mp4",
    });
    await queue.cancel(second.id);
    expect(queue.get(second.id)?.status).toBe("cancelled");
    block.resolve();
    await queue.waitForIdle();
    expect(order).toEqual([first.id]);
    expect(queue.get(first.id)?.status).toBe("done");
    expect(queue.get(second.id)?.status).toBe("cancelled");
  });

  it("aborts a running job, invokes the cancel hook and cleans partial files", async () => {
    let hookJobId: string | null = null;
    let aborted = false;
    const queue = new ExportQueue(
      async ({ job, signal, setProgress }) => {
        setProgress(0.3);
        await new Promise<void>((_, reject) => {
          signal.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
        return fakeResult(job.outputPath);
      },
      {
        onCancelJob: (job) => {
          hookJobId = job.id;
        },
      },
    );
    const job = queue.enqueue({
      presetId: "h264-1080p30",
      engine: "auto",
      range: { start: 0, end: 1 },
      outputPath: "cancel.mp4",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await queue.cancel(job.id);
    await queue.waitForIdle();
    expect(aborted).toBe(true);
    expect(hookJobId).toBe(job.id);
    expect(queue.get(job.id)?.status).toBe("cancelled");
    expect(queue.get(job.id)?.error).toBeNull();
  });

  it("records executor errors and clears finished jobs", async () => {
    const queue = new ExportQueue(async () => {
      throw new Error("FFmpeg не найден");
    });
    const job = queue.enqueue({
      presetId: "h264-1080p30",
      engine: "ffmpeg",
      range: { start: 0, end: 1 },
      outputPath: "fail.mp4",
    });
    await queue.waitForIdle();
    const failed = queue.get(job.id);
    expect(failed?.status).toBe("error");
    expect(failed?.error).toContain("FFmpeg не найден");
    queue.clearFinished();
    expect(queue.snapshot()).toEqual([]);
  });

  it("holds the render-activity guard while a job runs so updater checks defer", async () => {
    const block = deferred<void>();
    let busyInside: boolean | null = null;
    let kindsInside: string[] = [];
    const queue = new ExportQueue(
      async ({ job }) => {
        busyInside = isRenderBusy();
        kindsInside = activeRenderKinds();
        await block.promise;
        return fakeResult(job.outputPath);
      },
      { idFactory: () => "busy-1" },
    );
    expect(isRenderBusy()).toBe(false);
    queue.enqueue({
      presetId: "h264-1080p30",
      engine: "auto",
      range: { start: 0, end: 1 },
      outputPath: "busy.mp4",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(isRenderBusy()).toBe(true);
    block.resolve();
    await queue.waitForIdle();
    expect(busyInside).toBe(true);
    expect(kindsInside).toContain("export");
    expect(queue.get("busy-1")?.status).toBe("done");
    expect(isRenderBusy()).toBe(false);
  });

  it("releases the render-activity guard after failures and cancellation", async () => {
    const failing = new ExportQueue(async () => {
      throw new Error("boom");
    });
    failing.enqueue({
      presetId: "h264-1080p30",
      engine: "ffmpeg",
      range: { start: 0, end: 1 },
      outputPath: "fail.mp4",
    });
    await failing.waitForIdle();
    expect(isRenderBusy()).toBe(false);

    const queue = new ExportQueue(async ({ job, signal }) => {
      await new Promise<void>((_, reject) => {
        signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      });
      return fakeResult(job.outputPath);
    });
    const job = queue.enqueue({
      presetId: "h264-1080p30",
      engine: "auto",
      range: { start: 0, end: 1 },
      outputPath: "cancel.mp4",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(isRenderBusy()).toBe(true);
    await queue.cancel(job.id);
    await queue.waitForIdle();
    expect(queue.get(job.id)?.status).toBe("cancelled");
    expect(isRenderBusy()).toBe(false);
  });

  it("ignores a late success after cancellation", async () => {
    const result = deferred<ExportResult>();
    const queue = new ExportQueue(async () => result.promise);
    const job = queue.enqueue({
      presetId: "h264-1080p30",
      engine: "auto",
      range: { start: 0, end: 1 },
      outputPath: "late.mp4",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await queue.cancel(job.id);
    result.resolve(fakeResult("late.mp4"));
    await queue.waitForIdle();
    expect(queue.get(job.id)?.status).toBe("cancelled");
    expect(queue.get(job.id)?.result).toBeNull();
  });
});
