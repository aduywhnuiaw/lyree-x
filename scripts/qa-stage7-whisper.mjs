import { chromium } from "playwright-core";
import { rm } from "node:fs/promises";

const audio = process.env.LYREE_WHISPER_AUDIO;
if (!audio) {
  throw new Error("Set LYREE_WHISPER_AUDIO to a speech WAV/MP3 file");
}
const lyrics =
  process.env.LYREE_WHISPER_LYRICS ??
  "Привет, мир\nЭто проверка локального распознавания речи\nМы хотим выровнять эти слова по звуку";
const reviewShot = process.env.LYREE_WHISPER_REVIEW_SHOT ?? "docs/qa/stage-7-review.png";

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
  const path = `${directory}\\Stage 7 QA Baseline.lyrx`;
  await invoke("save_project_to", { path, state });
  return path;
});

await page.evaluate(async (audioPath) => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const state = {
    version: 1,
    media: [
      {
        id: "qa-whisper-audio",
        path: audioPath,
        name: audioPath.split(/[\\/]/).pop(),
        kind: "audio",
        duration: null,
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
      clips: [
        {
          id: "clip-linked-greeting",
          trackId: "text",
          kind: "text",
          name: "Привет, мир",
          text: "Привет, мир",
          start: 0.2,
          duration: 0.8,
          offset: 0,
          lyricLineId: "existing-greeting",
        },
      ],
      markers: [],
      settings: { bpm: 128, beatsPerBar: 4, offset: 0, fps: 30, snap: "1/4", zoom: 48, loop: false, follow: true, metronome: false },
      lyrics: {
        version: 1,
        language: "ru",
        lines: [
          {
            id: "existing-greeting",
            text: "Привет, мир",
            start: 0.2,
            end: 1,
            words: [
              { id: "greet-w1", text: "Привет,", start: 0.2, end: 0.6 },
              { id: "greet-w2", text: "мир", start: 0.6, end: 1 },
            ],
          },
          {
            id: "manual-line",
            text: "Ручная строка",
            start: 20,
            end: 21,
            words: [
              { id: "manual-w1", text: "Ручная", start: 20, end: 20.5 },
              { id: "manual-w2", text: "строка", start: 20.5, end: 21 },
            ],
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

const panelVisible = await page.locator(".lyr-panel").isVisible();
const triggerCount = await page.locator(".whisper-lyr-trigger").count();
await page.locator(".lyr-head-actions .whisper-lyr-trigger").click();
await page.waitForSelector(".whisper-dialog .whisper-panel", { timeout: 15000 });
await page.waitForTimeout(600);

const statusLine = await page.locator(".whisper-status-line").innerText();
const modelsDir = await page.locator(".whisper-panel .whisper-models-dir").first().innerText();
const modelOptions = await page
  .locator(".whisper-setup select")
  .first()
  .locator("option")
  .allInnerTexts();
const prefilledLyrics = await page.locator(".whisper-lyrics").inputValue();

await page.locator(".whisper-lyrics").fill(lyrics);
await page.locator(".whisper-force input").check();
await page.locator(".whisper-actions .primary").click();

await page.waitForSelector(".whisper-word-table", { timeout: 180000 });
await page.waitForTimeout(400);

const review = await page.evaluate(() => {
  const lines = [...document.querySelectorAll(".whisper-line")].map((element) =>
    element.textContent?.replace(/\s+/g, " ").trim(),
  );
  const words = [...document.querySelectorAll(".whisper-word-row:not(.whisper-word-row-head)")].map(
    (element) => element.textContent?.replace(/\s+/g, " ").trim(),
  );
  const stats = [...document.querySelectorAll(".whisper-stat")].map((element) =>
    element.textContent?.replace(/\s+/g, " ").trim(),
  );
  const notice = document.querySelector(".whisper-notice")?.textContent?.trim() ?? null;
  const error = document.querySelector(".whisper-alert")?.textContent?.trim() ?? null;
  const mergeChecked =
    document.querySelector('input[name="whisper-apply-mode"]:checked')?.parentElement?.textContent?.trim() ??
    null;
  return { lines, words, stats, notice, error, mergeChecked };
});

await page.screenshot({ path: reviewShot });

const cacheCheck = await page.evaluate(
  async ({ audioPath, lyricsText }) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const outcome = await invoke("whisper_extract", {
      request: {
        jobId: "qa-cache-check",
        mediaPath: audioPath,
        lyrics: lyricsText,
        language: null,
        modelPath: null,
        modelId: null,
        force: false,
      },
    });
    return {
      status: outcome.status,
      cached: outcome.cached ?? null,
      lines: outcome.result?.lines?.length ?? 0,
      elapsed_ms: outcome.elapsed_ms ?? null,
    };
  },
  { audioPath: audio, lyricsText: lyrics },
);

await page.locator(".whisper-foot .primary").click();
await page.waitForSelector(".whisper-dialog", { state: "detached", timeout: 15000 });
await page.waitForTimeout(900);

const applied = await page.evaluate(async () => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const state = await invoke("load_project_state");
  const lyrics = state?.timeline?.lyrics;
  const linkedClip = state?.timeline?.clips?.find((clip) => clip.id === "clip-linked-greeting");
  return {
    panelLines: [...document.querySelectorAll(".lyr-line-text")].map((element) => element.textContent?.trim()),
    status: document.querySelector(".lyr-whisper-note")?.textContent?.trim() ?? null,
    timelineLyricsLanguage: lyrics?.language ?? null,
    timelineLyricsLines: lyrics?.lines?.map((line) => ({
      id: line.id,
      text: line.text,
      start: line.start,
      end: line.end,
      words: line.words.map((word) => ({ id: word.id, text: word.text, start: word.start, end: word.end })),
    })),
    linkedClip: linkedClip
      ? { start: linkedClip.start, duration: linkedClip.duration, text: linkedClip.text, lyricLineId: linkedClip.lyricLineId }
      : null,
    whisperResultLines: state?.whisper?.result?.lines?.length ?? 0,
    whisperResultHasConfidence: typeof state?.whisper?.result?.lines?.[0]?.words?.[0]?.confidence === "number",
    whisperAppliedAt: state?.whisper?.appliedAt ?? null,
    whisperApplyMode: state?.whisper?.applyMode ?? null,
    previousTimingsIds: state?.whisper?.previousTimings?.lines?.map((line) => line.id) ?? null,
    legacyTimings: state?.timings ?? null,
  };
});

await page.screenshot({ path: "docs/qa/stage-7-applied.png" });

// Undo must revert lyrics + linked clip in one step.
await page.locator(".tl-toolbar .icon-button").first().click();
await page.waitForTimeout(900);
const afterUndo = await page.evaluate(async () => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const state = await invoke("load_project_state");
  const lyrics = state?.timeline?.lyrics;
  const linkedClip = state?.timeline?.clips?.find((clip) => clip.id === "clip-linked-greeting");
  return {
    lineIds: lyrics?.lines?.map((line) => line.id) ?? [],
    greetingStart: lyrics?.lines?.find((line) => line.id === "existing-greeting")?.start ?? null,
    linkedClip: linkedClip ? { start: linkedClip.start, duration: linkedClip.duration } : null,
  };
});
await page.locator(".tl-toolbar .icon-button").nth(1).click();
await page.waitForTimeout(700);

// Reopen Whisper (saved result) and restore the previous canonical lyrics.
await page.locator(".lyr-head-actions .whisper-lyr-trigger").click();
await page.waitForSelector(".whisper-dialog .whisper-panel", { timeout: 15000 });
await page.waitForTimeout(600);
const reopen = await page.evaluate(() => ({
  hasResult: Boolean(document.querySelector(".whisper-word-table")),
  restoreVisible: [...document.querySelectorAll(".whisper-foot button")].some((button) =>
    button.textContent?.includes("Вернуть предыдущие тайминги"),
  ),
}));
await page.getByRole("button", { name: "Вернуть предыдущие тайминги" }).click();
await page.waitForSelector(".whisper-dialog", { state: "detached", timeout: 15000 });
await page.waitForTimeout(900);
const afterRestore = await page.evaluate(async () => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const state = await invoke("load_project_state");
  const lyrics = state?.timeline?.lyrics;
  const linkedClip = state?.timeline?.clips?.find((clip) => clip.id === "clip-linked-greeting");
  return {
    lineIds: lyrics?.lines?.map((line) => line.id) ?? [],
    greetingStart: lyrics?.lines?.find((line) => line.id === "existing-greeting")?.start ?? null,
    linkedClip: linkedClip ? { start: linkedClip.start, duration: linkedClip.duration } : null,
    previousTimingsIds: state?.whisper?.previousTimings?.lines?.map((line) => line.id) ?? null,
    note: document.querySelector(".lyr-whisper-note")?.textContent?.trim() ?? null,
  };
});

await page.getByRole("button", { name: "FILE", exact: true }).click();
await page.waitForTimeout(250);
await page.locator(".file-menu .file-menu-project", { hasText: "Stage 7 QA Baseline" }).click();
await page.waitForTimeout(1200);
await rm(baseline, { force: true }).catch(() => undefined);

console.log(
  JSON.stringify(
    {
      panelVisible,
      triggerCount,
      prefilledLyrics,
      statusLine,
      modelsDir,
      modelOptions,
      review,
      cacheCheck,
      applied,
      afterUndo,
      reopen,
      afterRestore,
      errors: errors.slice(0, 8),
    },
    null,
    2,
  ),
);
process.exit(0);
