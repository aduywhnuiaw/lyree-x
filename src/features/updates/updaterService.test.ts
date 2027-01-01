import { describe, expect, it } from "vitest";
import { mapDownloadEvent, toUpdateInfo } from "./updaterService";

describe("updater service mapping", () => {
  it("maps download events from the Tauri plugin", () => {
    expect(mapDownloadEvent({ event: "Started", data: { contentLength: 2048 } })).toEqual({
      event: "started",
      contentLength: 2048,
    });
    expect(mapDownloadEvent({ event: "Started", data: { contentLength: 0 } })).toEqual({
      event: "started",
      contentLength: null,
    });
    expect(mapDownloadEvent({ event: "Started", data: {} })).toEqual({
      event: "started",
      contentLength: null,
    });
    expect(mapDownloadEvent({ event: "Progress", data: { chunkLength: 512 } })).toEqual({
      event: "progress",
      chunkLength: 512,
    });
    expect(mapDownloadEvent({ event: "Progress", data: { chunkLength: -1 } })).toEqual({
      event: "progress",
      chunkLength: 0,
    });
    expect(mapDownloadEvent({ event: "Finished" })).toEqual({ event: "finished" });
  });

  it("normalizes update metadata and reads size from rawJson", () => {
    const info = toUpdateInfo({
      currentVersion: "0.1.0",
      version: "0.2.0",
      date: "2027-01-02T10:00:00Z",
      body: "  Что нового  ",
      rawJson: {
        version: "0.2.0",
        platforms: {
          "windows-x86_64": { signature: "sig", url: "https://example.test/app.exe", size: 123456 },
        },
      },
    });
    expect(info).toEqual({
      version: "0.2.0",
      currentVersion: "0.1.0",
      date: "2027-01-02T10:00:00Z",
      notes: "Что нового",
      sizeBytes: 123456,
    });
  });

  it("handles missing notes, date and size", () => {
    const info = toUpdateInfo({
      currentVersion: "0.1.0",
      version: "0.2.0",
      rawJson: {},
    });
    expect(info.date).toBeNull();
    expect(info.notes).toBeNull();
    expect(info.sizeBytes).toBeNull();
  });
});
