import { chromium } from "playwright-core";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const url = process.env.LYREE_URL ?? "http://127.0.0.1:1431/";
const outDir = "docs/qa";
await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
page.setDefaultTimeout(15000);
const consoleErrors = [];
page.on("pageerror", (error) => consoleErrors.push(`pageerror: ${error.message}`));
page.on("console", (message) => {
  if (message.type() === "error" && !message.text().includes("404")) {
    consoleErrors.push(`console: ${message.text()}`);
  }
});

const report = { steps: [], consoleErrors };

async function shot(name, clip) {
  if (clip) {
    await page.screenshot({ path: `${outDir}/${name}.png`, clip });
  } else {
    await page.screenshot({ path: `${outDir}/${name}.png` });
  }
}

async function shotFrame(name, zoomClip) {
  const frame = page.locator(".preview-frame");
  if (!zoomClip) {
    await frame.screenshot({ path: `${outDir}/${name}.png` });
    return;
  }
  const box = await frame.boundingBox();
  await page.screenshot({
    path: `${outDir}/${name}.png`,
    clip: {
      x: box.x + box.width * zoomClip[0],
      y: box.y + box.height * zoomClip[1],
      width: box.width * zoomClip[2],
      height: box.height * zoomClip[3],
    },
  });
}

async function setColor(label, hex) {
  const input = page.locator(`input[type="color"][aria-label="${label}"]`).first();
  await input.evaluate((el, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, hex);
  await page.waitForTimeout(120);
}

async function setRange(label, value) {
  const input = page
    .locator("label.tx-slider", { hasText: label })
    .locator('input[type="range"]')
    .first();
  await input.evaluate((el, next) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(el, String(next));
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
  await page.waitForTimeout(120);
}

async function inkBox() {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="preview-text-canvas"]');
    const ctx = canvas.getContext("2d");
    const { width, height } = canvas;
    const data = ctx.getImageData(0, 0, width, height).data;
    let minX = width;
    let maxX = -1;
    let minY = height;
    let maxY = -1;
    let count = 0;
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        if (data[(y * width + x) * 4 + 3] > 24) {
          count += 1;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    return count
      ? { count, minX, maxX, minY, maxY, width: maxX - minX, height: maxY - minY }
      : { count: 0 };
  });
}

async function loadTimeline(timeline) {
  await page.evaluate((doc) => {
    window.dispatchEvent(
      new CustomEvent("lyree:project-loaded", { detail: { timeline: doc } }),
    );
  }, timeline);
  await page.waitForTimeout(350);
}

async function scrub(time) {
  const ruler = await page.locator(".tl-ruler").boundingBox();
  if (!ruler) {
    throw new Error("Timeline ruler is not visible");
  }
  const x = ruler.x + time * 48 + 1;
  const y = ruler.y + ruler.height / 2;
  await page.keyboard.down("Alt");
  await page.mouse.click(x, y);
  await page.keyboard.up("Alt");
  await page.waitForTimeout(160);
}

const tracks = [
  { id: "text", name: "Text", kind: "text", muted: false, solo: false, locked: false, hidden: false },
  { id: "video", name: "Video", kind: "video", muted: false, solo: false, locked: false, hidden: false },
  { id: "audio", name: "Audio", kind: "audio", muted: false, solo: false, locked: false, hidden: false },
];
const settings = {
  bpm: 128,
  beatsPerBar: 4,
  offset: 0,
  fps: 30,
  snap: "1/4",
  zoom: 48,
  loop: false,
  follow: true,
  metronome: false,
};

await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
await page.waitForSelector('[data-testid="text-inspector"]', { timeout: 120000 });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(700);
// Stage 5 opens the lyrics/timing panel by default; collapse it so the Stage 6
// preset gallery is captured at the full preview size.
const collapseLyrics = page.getByRole("button", { name: "Свернуть панель таймингов" });
if ((await collapseLyrics.count()) > 0) {
  await collapseLyrics.click();
  await page.waitForTimeout(300);
}

// ---------------------------------------------------------------------------
// 1. First screen + preset gallery (demo line, timeline empty)

const initial = await page.evaluate(() => {
  const canvas = document.querySelector('[data-testid="preview-text-canvas"]');
  return {
    width: canvas?.width,
    height: canvas?.height,
    mode: canvas?.dataset.mode,
    preset: document.querySelector('select[aria-label="Пресет текста"]')?.value,
    inspector: Boolean(document.querySelector('[data-testid="text-inspector"]')),
    canvasCss: canvas ? getComputedStyle(canvas).width : null,
    safeZone: Boolean(document.querySelector(".safe-zone")),
  };
});
await shot("stage-6-kinetic");

const presets = [
  ["ref-kinetic", "kinetic"],
  ["ref-neon", "neon"],
  ["ref-editorial", "editorial"],
  ["ref-broadcast", "broadcast"],
  ["karaoke", "karaoke"],
  ["clean", "clean"],
  ["handwritten", "handwritten"],
  ["typewriter", "typewriter"],
];
for (const [id, name] of presets) {
  await page.locator('select[aria-label="Пресет текста"]').selectOption(id);
  await page.waitForTimeout(320);
  await shotFrame(`stage-6-frame-${name}`);
}
// Zoomed karaoke bottom crop + neon centre for quality review.
await page.locator('select[aria-label="Пресет текста"]').selectOption("karaoke");
await page.waitForTimeout(300);
await shotFrame("stage-6-karaoke-zoom", [0.2, 0.62, 0.6, 0.26]);
await page.locator('select[aria-label="Пресет текста"]').selectOption("ref-neon");
await page.waitForTimeout(300);
await shotFrame("stage-6-neon-zoom", [0.15, 0.28, 0.7, 0.42]);
report.steps.push({ step: "initial+preset-gallery", initial });

// ---------------------------------------------------------------------------
// 2. Inspector: text editing, style controls, wrap/auto-fit, word override

await page.locator('select[aria-label="Пресет текста"]').selectOption("clean");
await page.waitForTimeout(250);
const textarea = page.locator(".text-inspector textarea");
await textarea.fill("Я так хочу\nи снова в ночь");
await page.waitForTimeout(250);
await shotFrame("stage-6-multiline-clean");

// Style controls showcase on editorial preset.
await page.locator('select[aria-label="Пресет текста"]').selectOption("ref-editorial");
await textarea.fill("Я так хочу\nи снова в ночь");
await page.waitForTimeout(200);
await setRange("Размер", 150);
await page.getByLabel("Обводка", { exact: true }).check();
await setColor("Основной цвет", "#fff2d8");
await page.getByLabel("Свечение", { exact: true }).check();
await setRange("Угол градиента", 120).catch(() => undefined);
await page.waitForTimeout(250);
await page.locator(".text-inspector").evaluate((el) => {
  el.scrollTop = 0;
});
await shot("stage-6-custom-style");
await shotFrame("stage-6-custom-frame");

// Word override: pick the word "так" and color it cyan.
await page.locator(".tx-word-chip", { hasText: /^так$/ }).click();
await setColor("Цвет слова", "#7fd6ff");
await page.waitForTimeout(250);
await shotFrame("stage-6-word-override");

// Alignment segmented control.
await page.getByRole("button", { name: "По левому краю" }).click();
await page.waitForTimeout(150);
const leftAligned = await inkBox();
await page.getByRole("button", { name: "По центру" }).click();
await page.waitForTimeout(150);
const centered = await inkBox();
report.steps.push({ step: "alignment", leftAligned, centered });

// Safe zones overlay toggle.
await page.getByLabel("Безопасные зоны", { exact: true }).uncheck();
await page.waitForTimeout(150);
const safeZoneOff = await page.locator(".safe-zone").count();
await page.getByLabel("Безопасные зоны", { exact: true }).check();
await page.waitForTimeout(150);
const safeZoneOn = await page.locator(".safe-zone").count();

// Wrap + auto-fit checks on a long line.
await page.getByRole("button", { name: "По центру" }).click();
await page.locator('select[aria-label="Пресет текста"]').selectOption("clean");
await textarea.fill(
  "Очень длинная строка для проверки переноса и автоматической подгонки размера текста",
);
await page.waitForTimeout(250);
await setRange("Ширина блока", 60);
await page.waitForTimeout(200);
const wrappedBox = await inkBox();
await page.locator(".tx-section", { hasText: "Расположение" }).getByLabel("Перенос строк", { exact: true }).uncheck();
await page.locator(".tx-section", { hasText: "Расположение" }).getByLabel("Авто-подгонка", { exact: true }).check();
await page.waitForTimeout(250);
const singleLineBox = await inkBox();
await shotFrame("stage-6-autofit-single");
await page.locator(".tx-section", { hasText: "Расположение" }).getByLabel("Перенос строк", { exact: true }).check();
await page.waitForTimeout(200);
await shotFrame("stage-6-wrap");
await page.locator(".tx-section", { hasText: "Расположение" }).getByLabel("Перенос строк", { exact: true }).check();
await page.waitForTimeout(120);
report.steps.push({
  step: "safe-zone+wrap",
  safeZoneOff,
  safeZoneOn,
  wrappedBox,
  singleLineBox,
});

// ---------------------------------------------------------------------------
// 3. Preset save / export / import

await page.locator('select[aria-label="Пресет текста"]').selectOption("handwritten");
await textarea.fill("Я так хочу");
await page.waitForTimeout(200);
await setRange("Размер", 180);
await page.getByRole("button", { name: "Сохранить", exact: true }).click();
await page.locator('.tx-save-row input[aria-label="Название пресета"]').fill("Мой почерк");
await page.getByRole("button", { name: "ОК", exact: true }).click();
await page.waitForTimeout(300);
const savedPreset = await page.locator('select[aria-label="Пресет текста"]').inputValue();
const savedOptions = await page
  .locator('select[aria-label="Пресет текста"] option')
  .allTextContents();

const exportPath = `${outDir}/stage-6-preset-export.json`;
const [download] = await Promise.all([
  page.waitForEvent("download"),
  page.getByRole("button", { name: "Экспорт", exact: true }).click(),
]);
await download.saveAs(exportPath);
const exportedJson = JSON.parse(await readFile(exportPath, "utf8"));
const suggestedName = download.suggestedFilename();

// Import the exported file back (creates a second custom preset).
const importPath = `${outDir}/stage-6-preset-import.json`;
const importPayload = JSON.parse(JSON.stringify(exportedJson));
importPayload.preset.name = "Импорт почерка";
importPayload.preset.id = "custom-import-handwriting";
await writeFile(importPath, JSON.stringify(importPayload, null, 2));
const [importChooser] = await Promise.all([
  page.waitForEvent("filechooser"),
  page.getByRole("button", { name: "Импорт", exact: true }).click(),
]);
await importChooser.setFiles(importPath);
await page.waitForTimeout(350);
const importedValue = await page.locator('select[aria-label="Пресет текста"]').inputValue();
const importStatus = await page.locator(".tx-status").textContent();
await shot("stage-6-custom-preset-inspector");
report.steps.push({
  step: "preset-save-export-import",
  savedPreset,
  savedOptions,
  suggestedName,
  exportedKind: exportedJson.kind,
  exportedVersion: exportedJson.version,
  exportedPresetName: exportedJson.preset?.name,
  importedValue,
  importStatus,
});

// ---------------------------------------------------------------------------
// 4. Custom font import / delete (browser fallback stores in IndexedDB)

const fontFile = "node_modules/@fontsource/caveat/files/caveat-cyrillic-700-normal.woff2";
const [fontChooser] = await Promise.all([
  page.waitForEvent("filechooser"),
  page.locator(".tx-details", { hasText: "Менеджер шрифтов" }).locator("summary").click().then(() =>
    page.getByRole("button", { name: /Импортировать шрифт/ }).click(),
  ),
]);
await fontChooser.setFiles(fontFile);
await page.waitForTimeout(900);
const fontState = await page.evaluate(() => {
  const select = document.querySelector('select[aria-label="Шрифт"]');
  return {
    value: select?.value,
    options: Array.from(select?.options ?? []).map((option) => ({
      value: option.value,
      text: option.textContent,
    })),
  };
});
const fontStatus = await page.locator(".tx-status").textContent();
await textarea.fill("Кириллица: Я так хочу!");
await page.waitForTimeout(300);
await shotFrame("stage-6-custom-font");
await shot("stage-6-font-manager");

const customRow = page.locator(".tx-font-row", { hasText: "caveat-cyrillic-700-normal" });
const deleteButton = customRow.locator("button");
await deleteButton.click();
await page.waitForTimeout(500);
const fontAfterDelete = await page.locator('select[aria-label="Шрифт"]').inputValue();
const deleteStatus = await page.locator(".tx-status").textContent();
report.steps.push({
  step: "custom-font",
  fontState,
  fontStatus,
  fontAfterDelete,
  deleteStatus,
});

// ---------------------------------------------------------------------------
// 5. Timeline text clips: adapter, word sync, animations, multi-line, motion

const timeline = {
  version: 1,
  tracks,
  markers: [],
  settings,
  clips: [
    {
      id: "qa-1",
      trackId: "text",
      kind: "text",
      name: "Я так хочу",
      text: "Я так хочу",
      start: 1,
      duration: 4.2,
      offset: 0,
      words: [
        { text: "Я", start: 0.15, end: 0.75 },
        { text: "так", start: 0.85, end: 1.55 },
        { text: "хочу", start: 1.65, end: 3.4 },
      ],
    },
    {
      id: "qa-2",
      trackId: "text",
      kind: "text",
      name: "И снова в ночь",
      text: "И снова в ночь",
      start: 6.2,
      duration: 4.2,
      offset: 0,
      words: [
        { text: "И", start: 0.2, end: 0.5 },
        { text: "снова", start: 0.6, end: 1.5 },
        { text: "в", start: 1.55, end: 1.8 },
        { text: "ночь", start: 1.85, end: 3.2 },
      ],
    },
  ],
};
await loadTimeline(timeline);
// The project switch resets the studio to the default preset; set each preset
// after loading.
await scrubbingTest();

async function scrubbingTest() {
  await scrub(2.2);
  await page.locator('select[aria-label="Пресет текста"]').selectOption("karaoke");
  await page.waitForTimeout(300);
  await scrub(1.4); // "Я" 42% wiped
  await shotFrame("stage-6-sync-karaoke-1");
  await scrub(2.2); // "Я" done, "так" 58%, "хочу" pending
  await shotFrame("stage-6-sync-karaoke-2");
  await scrub(3.4); // "хочу" 35% wiped
  await shotFrame("stage-6-sync-karaoke-3");
  await scrub(9.0); // second clip, "ночь" being sung
  await shotFrame("stage-6-sync-karaoke-4");

  const mode = await page.evaluate(
    () => document.querySelector('[data-testid="preview-text-canvas"]')?.dataset.mode,
  );
  const footer = await page.locator('[data-testid="preview-timecode"]').textContent();
  const meta = await page.locator('[data-testid="preview-meta"]').textContent();

  // Kinetic pop word-by-word sync.
  await page.locator('select[aria-label="Пресет текста"]').selectOption("ref-kinetic");
  await page.waitForTimeout(250);
  await scrub(1.25);
  await shotFrame("stage-6-sync-pop-1");
  await scrub(2.0);
  await shotFrame("stage-6-sync-pop-2");
  await scrub(3.2);
  await shotFrame("stage-6-sync-pop-3");

  // Typewriter sync: after "хочу" starts at 2.65.
  await page.locator('select[aria-label="Пресет текста"]').selectOption("typewriter");
  await page.waitForTimeout(250);
  await scrub(2.82);
  await shotFrame("stage-6-sync-typewriter");
  await scrub(3.4);
  await shotFrame("stage-6-sync-typewriter-done");

  // Glitch burst right after the word starts, then settled.
  await page.locator('select[aria-label="Пресет текста"]').selectOption("ref-broadcast");
  await page.waitForTimeout(250);
  await scrub(2.64);
  await shotFrame("stage-6-sync-glitch");
  await scrub(3.5);
  await shotFrame("stage-6-sync-glitch-settled");

  // Lead-out: line 1 ends at 5.2, leadOut 0.35 -> fading at 5.35.
  await page.locator('select[aria-label="Пресет текста"]').selectOption("karaoke");
  await page.waitForTimeout(250);
  await scrub(5.36);
  const leadOutBox = await inkBox();
  await scrub(5.8);
  const afterLeadOutBox = await inkBox();
  await scrub(0.2);
  const beforeLineBox = await inkBox();
  report.steps.push({
    step: "timeline-sync",
    mode,
    footer,
    meta,
    leadOutBox,
    afterLeadOutBox,
    beforeLineBox,
  });

  // Playback: fps + footer clock + audio-less transport.
  await scrub(1.2);
  await page.locator('select[aria-label="Пресет текста"]').selectOption("ref-neon");
  await page.waitForTimeout(250);
  const fps = await page.evaluate(async () => {
    const play = document.querySelector(".tl-play");
    const timeEl = document.querySelector('[data-testid="preview-timecode"]');
    const before = timeEl?.textContent;
    play.click();
    // Warm up React/timeline playback, then count three rAF windows.
    await new Promise((resolve) => setTimeout(resolve, 350));
    const runs = [];
    for (let run = 0; run < 3; run += 1) {
      const frames = await new Promise((resolve) => {
        let count = 0;
        const start = performance.now();
        const tick = (now) => {
          count += 1;
          if (now - start >= 1200) {
            resolve({ count, elapsed: now - start });
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      runs.push(frames.count / (frames.elapsed / 1000));
    }
    play.click();
    const after = timeEl?.textContent;
    return {
      bestFps: Math.round(Math.max(...runs) * 10) / 10,
      avgFps: Math.round((runs.reduce((sum, value) => sum + value, 0) / runs.length) * 10) / 10,
      runs: runs.map((value) => Math.round(value * 10) / 10),
      before,
      after,
    };
  });
  await page.waitForTimeout(200);
  report.steps.push({ step: "playback-fps", fps });

  // Reduced motion: at t=0.85 no word has started yet (words start at 1.15);
  // normal mode shows nothing, reduced motion shows the whole line instantly.
  await page.locator('select[aria-label="Пресет текста"]').selectOption("ref-kinetic");
  await page.waitForTimeout(200);
  await scrub(0.85);
  const normalMotionBox = await inkBox();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(250);
  await scrub(0.86);
  const reducedMotionBox = await inkBox();
  await shotFrame("stage-6-reduced-motion");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForTimeout(200);

  // Multiple lines on screen (multi-line clip + overlapping second clip).
  const multilineTimeline = {
    version: 1,
    tracks,
    markers: [],
    settings,
    clips: [
      {
        id: "qa-multi-1",
        trackId: "text",
        kind: "text",
        name: "Первая строка",
        text: "Первая строка\nвторая строка",
        start: 1,
        duration: 5,
        offset: 0,
        words: [
          { text: "Первая", start: 0.2, end: 0.9 },
          { text: "строка", start: 0.9, end: 1.6 },
          { text: "вторая", start: 1.7, end: 2.5 },
          { text: "строка", start: 2.5, end: 3.3 },
        ],
      },
      {
        id: "qa-multi-2",
        trackId: "text",
        kind: "text",
        name: "Вторая строка",
        text: "и третья строка",
        start: 1.5,
        duration: 5,
        offset: 0,
        words: [
          { text: "и", start: 0.1, end: 0.3 },
          { text: "третья", start: 0.35, end: 0.9 },
          { text: "строка", start: 0.95, end: 1.5 },
        ],
      },
    ],
  };
  await loadTimeline(multilineTimeline);
  await page.locator('select[aria-label="Пресет текста"]').selectOption("clean");
  await page.waitForTimeout(250);
  await scrub(2.2);
  await shotFrame("stage-6-multiline-stack");
  const multiBox = await inkBox();
  report.steps.push({ step: "reduced-motion+multi", normalMotionBox, reducedMotionBox, multiBox });
}

// ---------------------------------------------------------------------------
// 5a. Stage 5 canonical lyrics integration: TimelineDoc.lyrics drives the
// preview; linked clip textStyle overrides the line style; inspector edits
// lyrics and syncs linked clips.

const lyricsTimeline = {
  version: 1,
  tracks,
  markers: [],
  settings,
  clips: [
    {
      id: "lyr-clip-1",
      trackId: "text",
      kind: "text",
      name: "Я так хочу",
      text: "Я так хочу",
      start: 1,
      duration: 4,
      offset: 0,
      lyricLineId: "line-1",
      textStyle: "karaoke",
    },
  ],
  lyrics: {
    version: 1,
    language: "ru",
    lines: [
      {
        id: "line-1",
        text: "Я так хочу",
        start: 1,
        end: 5,
        words: [
          { id: "w1", text: "Я", start: 1.2, end: 1.8 },
          { id: "w2", text: "так", start: 1.9, end: 2.6 },
          { id: "w3", text: "хочу", start: 2.7, end: 4.4 },
        ],
      },
      {
        id: "line-2",
        text: "И снова в ночь",
        start: 6.2,
        end: 10.2,
        words: [
          { id: "w4", text: "И", start: 6.4, end: 6.8 },
          { id: "w5", text: "снова", start: 6.9, end: 7.7 },
          { id: "w6", text: "в", start: 7.8, end: 8.1 },
          { id: "w7", text: "ночь", start: 8.2, end: 9.6 },
        ],
      },
    ],
  },
};
await loadTimeline(lyricsTimeline);
await page.locator('select[aria-label="Пресет текста"]').selectOption("ref-kinetic");
await page.waitForTimeout(250);
await scrub(2.2);
// Open the Stage 5 lyrics panel to capture the merged shell, then collapse it.
if ((await page.locator(".lyr-panel.is-hidden").count()) > 0) {
  await page.locator(".timings-trigger").click();
  await page.waitForTimeout(350);
}
await shot("stage-6-lyrics-panel");
if ((await page.getByRole("button", { name: "Свернуть панель таймингов" }).count()) > 0) {
  await page.getByRole("button", { name: "Свернуть панель таймингов" }).click();
  await page.waitForTimeout(350);
}
await scrub(2.2);
const lyricMode = await page.evaluate(
  () => document.querySelector('[data-testid="preview-text-canvas"]')?.dataset.mode,
);
const lyricBox = await inkBox();
await shotFrame("stage-6-lyrics-karaoke");
await scrub(6.75);
await shotFrame("stage-6-lyrics-pop");
const lyricOptions = await page.locator('select[aria-label="Строка lyrics"] option').allTextContents();
// Edit linked line-1 text from the inspector: lyric line words retime,
// linked clip syncs, and the preview renders the new text.
const lyricEditor = page.locator(".text-inspector textarea");
await lyricEditor.fill("Я очень хочу");
await lyricEditor.blur();
await page.waitForTimeout(400);
const lyricClipText = await page.locator(".tl-clip-text").allTextContents();
const editedOptions = await page.locator('select[aria-label="Строка lyrics"] option').allTextContents();
await scrub(2.4);
await shotFrame("stage-6-lyrics-edited");
await page.locator(".preview-stage").click({ position: { x: 5, y: 5 } });
await page.keyboard.press("Control+z");
await page.waitForTimeout(350);
const undoneLyricClipText = await page.locator(".tl-clip-text").allTextContents();
report.steps.push({
  step: "stage5-lyrics-integration",
  lyricMode,
  lyricBox,
  lyricOptions,
  lyricClipText,
  editedOptions,
  undoneLyricClipText,
});

// ---------------------------------------------------------------------------
// 5b. Editing a timeline clip's text from the inspector (undoable commit)

await loadTimeline({
  version: 1,
  tracks,
  markers: [],
  settings,
  clips: [
    {
      id: "edit-1",
      trackId: "text",
      kind: "text",
      name: "Старый текст",
      text: "Старый текст",
      start: 0.5,
      duration: 4,
      offset: 0,
      words: [
        { text: "Старый", start: 0, end: 1.5 },
        { text: "текст", start: 1.5, end: 3 },
      ],
    },
  ],
});
await page.locator('select[aria-label="Пресет текста"]').selectOption("clean");
await scrub(1.6);
const clipEditor = page.locator(".text-inspector textarea");
await clipEditor.fill("Новый текст");
await clipEditor.blur();
await page.waitForTimeout(350);
const editedClipText = await page.locator(".tl-clip-text").allTextContents();
await shotFrame("stage-6-clip-text-edited");
await page.locator(".preview-stage").click({ position: { x: 5, y: 5 } });
await page.keyboard.press("Control+z");
await page.waitForTimeout(300);
const undoneClipText = await page.locator(".tl-clip-text").allTextContents();
report.steps.push({ step: "clip-text-edit", editedClipText, undoneClipText });

// ---------------------------------------------------------------------------
// 6. Renderer benchmark (offscreen 1080p frames, karaoke + glow)

const bench = await page.evaluate(async () => {
  const renderer = await import("/src/features/text/renderer.ts");
  const presets = await import("/src/features/text/presets.ts");
  const adapter = await import("/src/features/text/adapter.ts");
  const canvas = document.createElement("canvas");
  const line = {
    id: "bench",
    text: "Я так хочу и снова в ночь",
    start: 0,
    end: 6,
    words: adapter.alignWordTimings(
      "Я так хочу и снова в ночь",
      [
        { text: "Я", start: 0.2, end: 0.5 },
        { text: "так", start: 0.6, end: 1.0 },
        { text: "хочу", start: 1.1, end: 1.8 },
        { text: "и", start: 1.9, end: 2.1 },
        { text: "снова", start: 2.2, end: 2.9 },
        { text: "в", start: 3.0, end: 3.2 },
        { text: "ночь", start: 3.3, end: 4.2 },
      ],
      0,
      6,
    ),
  };
  const results = {};
  for (const id of ["karaoke", "ref-neon", "ref-broadcast", "ref-kinetic"]) {
    const style = presets.getBuiltInPreset(id);
    const frames = 90;
    const start = performance.now();
    for (let index = 0; index < frames; index += 1) {
      renderer.renderTextFrame(canvas, {
        width: 1920,
        height: 1080,
        style,
        lines: [line],
        time: 0.4 + (index / frames) * 4.5,
        reducedMotion: false,
      });
    }
    const elapsed = performance.now() - start;
    results[id] = { msPerFrame: elapsed / frames, frames };
  }
  return results;
});
report.steps.push({ step: "renderer-bench", bench });

// ---------------------------------------------------------------------------
// 6b. Fresh-page playback FPS (same timeline, neon karaoke) to avoid the
// screenshot/font-churn state of the long QA session.

const perfPage = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
await perfPage.goto(url, { waitUntil: "domcontentloaded", timeout: 120000 });
await perfPage.waitForSelector('[data-testid="text-inspector"]', { timeout: 120000 });
await perfPage.evaluate(() => document.fonts.ready);
const perfCollapse = perfPage.getByRole("button", { name: "Свернуть панель таймингов" });
if ((await perfCollapse.count()) > 0) {
  await perfCollapse.click();
  await perfPage.waitForTimeout(250);
}
await perfPage.evaluate((doc) => {
  window.dispatchEvent(new CustomEvent("lyree:project-loaded", { detail: { timeline: doc } }));
}, timeline);
await perfPage.waitForTimeout(350);
await perfPage.locator('select[aria-label="Пресет текста"]').selectOption("ref-neon");
await perfPage.waitForTimeout(250);
const perfRuler = await perfPage.locator(".tl-ruler").boundingBox();
await perfPage.keyboard.down("Alt");
await perfPage.mouse.click(perfRuler.x + 1.2 * 48 + 1, perfRuler.y + perfRuler.height / 2);
await perfPage.keyboard.up("Alt");
await perfPage.waitForTimeout(200);
const freshFps = await perfPage.evaluate(async () => {
  const play = document.querySelector(".tl-play");
  play.click();
  await new Promise((resolve) => setTimeout(resolve, 350));
  const runs = [];
  for (let run = 0; run < 3; run += 1) {
    const frames = await new Promise((resolve) => {
      let count = 0;
      const start = performance.now();
      const tick = (now) => {
        count += 1;
        if (now - start >= 1200) {
          resolve({ count, elapsed: now - start });
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    runs.push(frames.count / (frames.elapsed / 1000));
  }
  play.click();
  const rounded = runs.map((value) => Math.round(value * 10) / 10);
  return {
    bestFps: Math.max(...rounded),
    avgFps: Math.round((runs.reduce((sum, value) => sum + value, 0) / runs.length) * 10) / 10,
    runs: rounded,
    displaySize: [window.innerWidth, window.innerHeight],
  };
});
await perfPage.close();
report.steps.push({ step: "playback-fps-fresh", freshFps });

// ---------------------------------------------------------------------------
// 7. Browser-fallback font persistence (IndexedDB survives reload)

const fontDetails = page.locator(".tx-details", { hasText: "Менеджер шрифтов" });
if (!(await fontDetails.evaluate((element) => element.open))) {
  await fontDetails.locator("summary").click();
}
const [persistChooser] = await Promise.all([
  page.waitForEvent("filechooser"),
  page.getByRole("button", { name: /Импортировать шрифт/ }).click(),
]);
await persistChooser.setFiles(fontFile);
await page.waitForTimeout(700);
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForSelector('[data-testid="text-inspector"]');
let persistedFont = false;
for (let attempt = 0; attempt < 20 && !persistedFont; attempt += 1) {
  await page.waitForTimeout(200);
  persistedFont = await page.evaluate(() =>
    Array.from(document.querySelectorAll('select[aria-label="Шрифт"] option')).some((option) =>
      option.textContent?.includes("caveat-cyrillic-700-normal"),
    ),
  );
}
const loadedFaces = await page.evaluate(() =>
  Array.from(document.fonts)
    .filter((face) => face.family.startsWith("LXCustom_"))
    .map((face) => ({ family: face.family, status: face.status })),
);
report.steps.push({ step: "font-persistence", persistedFont, loadedFaces });

await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(500);
await shot("stage-6-final-shell");
report.consoleErrors = consoleErrors;
await writeFile(`${outDir}/stage-6-report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
await browser.close();
