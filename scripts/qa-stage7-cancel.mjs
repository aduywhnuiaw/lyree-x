import { chromium } from "playwright-core";
import { rm } from "node:fs/promises";

const audio = process.env.LYREE_WHISPER_LONG_AUDIO;
if (!audio) {
  throw new Error("Set LYREE_WHISPER_LONG_AUDIO to a longer audio file (e.g. 3 min)");
}

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const pages = browser.contexts().flatMap((context) => context.pages());
const page =
  pages.find((candidate) => candidate.url().includes("localhost:1420")) ?? pages[0];
if (!page) {
  throw new Error("WebView2 page not found");
}

const errors = [];
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
page.on("pageerror", (error) => errors.push(String(error)));

const baseline = await page.evaluate(async () => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const state = await invoke("load_project_state");
  const directory = await invoke("projects_directory");
  const path = `${directory}\\Stage 7 Cancel Baseline.lyrx`;
  await invoke("save_project_to", { path, state });
  return path;
});

await page.evaluate(async (audioPath) => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const state = {
    version: 1,
    media: [
      {
        id: "qa-whisper-long",
        path: audioPath,
        name: audioPath.split(/[\\/]/).pop(),
        kind: "audio",
        duration: 180,
        width: null,
        height: null,
        fps: null,
        thumbnail: null,
      },
    ],
    timeline: {
      version: 1,
      tracks: [
        { id: "text", name: "Text", kind: "text", muted: false, solo: false, locked: false, hidden: false },
        { id: "video", name: "Video", kind: "video", muted: false, solo: false, locked: false, hidden: false },
        { id: "audio", name: "Audio", kind: "audio", muted: false, solo: false, locked: false, hidden: false },
      ],
      clips: [],
      markers: [],
      settings: { bpm: 128, beatsPerBar: 4, offset: 0, fps: 30, snap: "1/4", zoom: 48, loop: false, follow: true, metronome: false },
      lyrics: {
        version: 1,
        language: "ru",
        lines: [
          {
            id: "manual-line",
            text: "Ручная строка",
            start: 1,
            end: 1.5,
            words: [{ id: "manual-w1", text: "Ручная", start: 1, end: 1.5 }],
          },
        ],
      },
    },
    timings: null,
    favorites: [],
    banned: [],
    whisper: null,
  };
  await invoke("save_project_state", { state });
}, audio);

await page.reload();
await page.waitForTimeout(1500);
await page.locator(".lyr-head-actions .whisper-lyr-trigger").click();
await page.waitForSelector(".whisper-dialog .whisper-panel", { timeout: 15000 });
await page.waitForTimeout(500);

await page.locator(".whisper-actions .primary").click();
await page.waitForSelector(".whisper-cancel", { timeout: 15000 });
await page.waitForTimeout(700);

const progressBeforeCancel = await page.evaluate(() => {
  const head = document.querySelector(".whisper-progress-head")?.textContent?.trim() ?? null;
  const fillWidth = document.querySelector(".whisper-progress-fill")?.style?.width ?? null;
  return { head, fillWidth };
});

await page.locator(".whisper-cancel").click();
await page.waitForSelector(".whisper-actions .primary", { timeout: 20000 });
await page.waitForTimeout(600);

const afterCancel = await page.evaluate(async () => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const state = await invoke("load_project_state");
  return {
    notice: document.querySelector(".whisper-notice")?.textContent?.trim() ?? null,
    error: document.querySelector(".whisper-alert")?.textContent?.trim() ?? null,
    running: document.querySelectorAll(".whisper-cancel").length > 0,
    lyricLineIds: state?.timeline?.lyrics?.lines?.map((line) => line.id) ?? null,
    whisperResult: state?.whisper?.result ?? null,
  };
});
await page.screenshot({ path: "docs/qa/stage-7-cancel.png" });

// A second extraction after cancelling must work normally (no stuck job state).
await page.locator(".whisper-actions .primary").click();
await page.waitForSelector(".whisper-cancel", { timeout: 15000 });
await page.locator(".whisper-cancel").click();
await page.waitForSelector(".whisper-actions .primary", { timeout: 20000 });
const secondCancel = await page.evaluate(() => ({
  notice: document.querySelector(".whisper-notice")?.textContent?.trim() ?? null,
  error: document.querySelector(".whisper-alert")?.textContent?.trim() ?? null,
}));

await page.keyboard.press("Escape");
await page.waitForTimeout(500);
await page.getByRole("button", { name: "FILE", exact: true }).click();
await page.waitForTimeout(250);
await page.locator(".file-menu .file-menu-project", { hasText: "Stage 7 Cancel Baseline" }).click();
await page.waitForTimeout(1200);
await rm(baseline, { force: true }).catch(() => undefined);

console.log(
  JSON.stringify(
    { progressBeforeCancel, afterCancel, secondCancel, errors: errors.slice(0, 8) },
    null,
    2,
  ),
);
process.exit(0);
