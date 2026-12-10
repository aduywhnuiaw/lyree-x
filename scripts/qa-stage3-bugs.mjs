import { chromium } from "playwright-core";
import { rm } from "node:fs/promises";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const pages = browser.contexts().flatMap((context) => context.pages());
const page = pages.find((candidate) => candidate.url().includes("localhost:1420")) ?? pages[0];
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
  const path = `${directory}\\Bugs Stage3 QA.lyrx`;
  await invoke("save_project_to", { path, state });
  return path;
});

await page.reload();
await page.waitForTimeout(1600);
await page.keyboard.press("Control+a");
await page.keyboard.press("Delete");
await page.waitForTimeout(200);
await page.evaluate(() => {
  const scroll = document.querySelector(".tl-scroll");
  if (scroll) {
    scroll.scrollLeft = 0;
  }
});

const bpm = page.locator(".bpm-input");
await bpm.fill("90");
await bpm.press("Enter");
await page.waitForTimeout(300);
const bpmState = await page.evaluate(async () => {
  const state = await window.__TAURI_INTERNALS__.invoke("load_project_state");
  return state?.timeline?.settings?.bpm;
});

await page.getByRole("button", { name: "Media", exact: true }).click();
await page.waitForTimeout(250);
await page.locator(".media-item", { hasText: "test_clip.mp4" }).locator(".media-name").dblclick();
await page.waitForTimeout(300);
const zoom = await page.evaluate(async () => {
  const state = await window.__TAURI_INTERNALS__.invoke("load_project_state");
  return state?.timeline?.settings?.zoom ?? 48;
});

const clip = () => page.locator(".tl-clip.video").first();
const readStart = async () => Number(await clip().getAttribute("data-start"));
const isMultiple = (value, step) =>
  Math.abs(value / step - Math.round(value / step)) < 0.0001;

const snapSelect = page.locator(".tl-snap select");
async function dragBy(pixels, alt = false) {
  const box = await clip().boundingBox();
  if (alt) {
    await page.keyboard.down("Alt");
  }
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + pixels, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  if (alt) {
    await page.keyboard.up("Alt");
  }
  await page.waitForTimeout(250);
}

await snapSelect.selectOption("1/4");
await dragBy(50);
const startQuarter = await readStart();
const quarterStep = 60 / 90;

await snapSelect.selectOption("1/8");
await dragBy(30);
const startEighth = await readStart();
const eighthStep = quarterStep / 2;

await snapSelect.selectOption("bar");
await dragBy(30);
const startBar = await readStart();
const barStep = quarterStep * 4;

await snapSelect.selectOption("1/4");
const beforeAlt = await readStart();
await dragBy(50, true);
const afterAlt = await readStart();

// Clip context menu.
await clip().click({ button: "right" });
await page.waitForTimeout(250);
const clipMenu = await page.locator(".tl-context-menu").isVisible();
const clipMenuItems = await page.locator(".tl-context-menu .tl-menu-item").allInnerTexts();
await page.locator(".tl-context-menu .tl-menu-item", { hasText: "Duplicate" }).click();
await page.waitForTimeout(250);
const afterDuplicate = await page.locator(".tl-clip.video").count();
await page.getByRole("button", { name: "Отменить" }).click();
await page.waitForTimeout(250);
const afterUndo = await page.locator(".tl-clip.video").count();
await clip().click({ button: "right" });
await page.waitForTimeout(200);
await page.locator(".tl-context-menu .tl-menu-item", { hasText: "Delete" }).click();
await page.waitForTimeout(250);
const afterDelete = await page.locator(".tl-clip.video").count();

// Fresh clip for marker snapping.
await page.keyboard.press("Escape");
await page.locator(".media-item", { hasText: "test_clip.mp4" }).locator(".media-name").dblclick();
await page.waitForTimeout(300);
const ruler = page.locator(".tl-ruler");
await ruler.click({ position: { x: 4 * zoom, y: 12 } });
await page.waitForTimeout(150);
await page.keyboard.press("m");
await page.waitForTimeout(250);
const markerTime = await page.evaluate(async () => {
  const state = await window.__TAURI_INTERNALS__.invoke("load_project_state");
  return state?.timeline?.markers?.[0]?.time ?? null;
});
const beforeMarker = await readStart();
await dragBy(markerTime * zoom - 4);
const afterMarker = await readStart();

// Marker context menu.
const marker = page.locator(".tl-marker").first();
await marker.click({ button: "right" });
await page.waitForTimeout(200);
const markerMenuItems = await page.locator(".tl-context-menu .tl-menu-item").allInnerTexts();
await page.locator(".tl-context-menu .tl-menu-item", { hasText: "Delete marker" }).click();
await page.waitForTimeout(200);
const markersAfter = await page.locator(".tl-marker").count();

// Timings playhead + persistence.
const playheadTime = 3 * zoom;
await ruler.click({ position: { x: playheadTime, y: 12 } });
await page.waitForTimeout(150);
await page.getByRole("button", { name: "Timings" }).click();
await page.waitForTimeout(500);
const firstStart = page.locator('input[aria-label^="Начало "]').first();
await page.getByRole("button", { name: "Start = playhead" }).click();
await page.waitForTimeout(300);
const timingStart = await firstStart.inputValue();
await page.locator('input[aria-label^="Слово "]').first().fill("Я тест");
await page.getByRole("button", { name: "Apply" }).click();
await page.waitForTimeout(600);
const timingsState = await page.evaluate(async () => {
  const state = await window.__TAURI_INTERNALS__.invoke("load_project_state");
  return state?.timings?.lines?.[0]?.words?.[0] ?? null;
});
await page.getByRole("button", { name: "Timings" }).click();
await page.waitForTimeout(500);
const timingPersisted = await page.locator(".word-row input").first().inputValue();
await page.keyboard.press("Escape");

// Media context menu + favorite.
await page.getByRole("button", { name: "Media", exact: true }).click();
await page.waitForTimeout(250);
const titleItem = page.locator(".media-item", { hasText: "title_card.png" });
await titleItem.click({ button: "right" });
await page.waitForTimeout(200);
const mediaMenuItems = await page.locator(".tl-context-menu .tl-menu-item").allInnerTexts();
await page.locator(".tl-context-menu .tl-menu-item", { hasText: "Добавить на таймлайн" }).click();
await page.waitForTimeout(300);
const imageClips = await page.locator(".tl-clip.image").count();
await titleItem.click({ button: "right" });
await page.waitForTimeout(200);
await page.locator(".tl-context-menu .tl-menu-item", { hasText: "Исключить" }).click();
await page.waitForTimeout(250);
const bannedClass = await titleItem.getAttribute("class");
await titleItem.click({ button: "right" });
await page.waitForTimeout(200);
await page.locator(".tl-context-menu .tl-menu-item", { hasText: "Вернуть" }).click();
await page.waitForTimeout(250);

// Tab should not focus chrome.
await page.getByRole("button", { name: "Timings" }).click();
await page.waitForTimeout(250);
await page.keyboard.press("Escape");
await page.waitForTimeout(200);
await page.getByRole("button", { name: "Ножницы" }).click();
await page.keyboard.press("Tab");
const activeAfterTab = await page.evaluate(() => ({
  tag: document.activeElement?.tagName,
  cls: document.activeElement?.className,
}));

await page.getByRole("button", { name: "FILE", exact: true }).click();
await page.waitForTimeout(250);
await page.locator(".file-menu .file-menu-project", { hasText: "Bugs Stage3 QA" }).click();
await page.waitForTimeout(1000);
await rm(baseline, { force: true });
await rm(`${baseline}.bak`, { force: true });

console.log(
  JSON.stringify(
    {
      bpmState,
      zoom,
      snap: {
        quarter: startQuarter,
        quarterOk: isMultiple(startQuarter, quarterStep),
        eighth: startEighth,
        eighthOk: isMultiple(startEighth, eighthStep),
        bar: startBar,
        barOk: isMultiple(startBar, barStep),
      },
      alt: { beforeAlt, afterAlt },
      clipMenu,
      clipMenuItems,
      afterDuplicate,
      afterUndo,
      afterDelete,
      marker: { markerTime, beforeMarker, afterMarker, snapOk: Math.abs(afterMarker - markerTime) < 0.002 },
      markerMenuItems,
      markersAfter,
      timings: { timingStart, timingsState, timingPersisted },
      mediaMenuItems,
      imageClips,
      bannedClass,
      activeAfterTab,
      errors: errors.slice(0, 8),
    },
    null,
    2,
  ),
);
process.exit(0);
