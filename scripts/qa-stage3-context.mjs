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
  const path = `${directory}\\Context QA.lyrx`;
  await invoke("save_project_to", { path, state });
  return path;
});

await page.reload();
await page.waitForTimeout(1600);
await page.keyboard.press("Control+a");
await page.keyboard.press("Delete");
await page.waitForTimeout(200);
await page.locator(".tl-snap select").selectOption("1/4");
await page.evaluate(() => {
  const scroll = document.querySelector(".tl-scroll");
  if (scroll) {
    scroll.scrollLeft = 0;
  }
});
await page.getByRole("button", { name: "Media", exact: true }).click();
await page.waitForTimeout(250);
await page.locator(".media-item", { hasText: "test_clip.mp4" }).locator(".media-name").dblclick();
await page.waitForTimeout(300);

const zoom = await page.evaluate(async () => {
  const state = await window.__TAURI_INTERNALS__.invoke("load_project_state");
  return state?.timeline?.settings?.zoom ?? 48;
});
const ruler = page.locator(".tl-ruler");
const playheadLeft = async () =>
  page.locator(".tl-playhead").evaluate((element) => parseFloat(element.style.left));

await ruler.click({ position: { x: 4 * zoom, y: 12 } });
await page.waitForTimeout(200);
const snappedPlayhead = (await playheadLeft()) / zoom;
await page.keyboard.down("Alt");
await ruler.click({ position: { x: 4 * zoom, y: 12 } });
await page.keyboard.up("Alt");
await page.waitForTimeout(200);
const freePlayhead = (await playheadLeft()) / zoom;

const clip = page.locator(".tl-clip.video").first();
await clip.click({ button: "right" });
await page.waitForTimeout(250);
const clipMenu = await page.locator(".tl-context-menu .tl-menu-item").allInnerTexts();
await page.locator(".tl-context-menu .tl-menu-item", { hasText: "Copy" }).click();
await page.waitForTimeout(200);
const countAfterCopy = await page.locator(".tl-clip.video").count();
await ruler.click({ position: { x: 6 * zoom, y: 12 } });
await page.keyboard.press("Control+v");
await page.waitForTimeout(300);
const countAfterPaste = await page.locator(".tl-clip.video").count();
await page.getByRole("button", { name: "Отменить" }).click();
await page.waitForTimeout(200);

await page.locator(".tl-clip.video").first().click();
await page.getByRole("button", { name: "Копировать" }).click();
await page.waitForTimeout(200);
const countAfterToolbarCopy = await page.locator(".tl-clip.video").count();
await page.getByRole("button", { name: "Вставить" }).click();
await page.waitForTimeout(300);
const countAfterToolbarPaste = await page.locator(".tl-clip.video").count();
await page.getByRole("button", { name: "Отменить" }).click();
await page.waitForTimeout(200);

const audioLane = await page.locator(".tl-lane.tl-audio").boundingBox();
await page.mouse.click(audioLane.x + 2 * zoom, audioLane.y + audioLane.height / 2, {
  button: "right",
});
await page.waitForTimeout(250);
const laneMenu = await page.locator(".tl-context-menu .tl-menu-item").allInnerTexts();
const markersBefore = await page.locator(".tl-marker").count();
await page.locator(".tl-context-menu .tl-menu-item", { hasText: "Add marker here" }).click();
await page.waitForTimeout(300);
const markersAfter = await page.locator(".tl-marker").count();
await page.mouse.click(audioLane.x + 2 * zoom, audioLane.y + audioLane.height / 2, {
  button: "right",
});
await page.waitForTimeout(250);
await page.locator(".tl-context-menu .tl-menu-item", { hasText: "Paste here" }).click();
await page.waitForTimeout(300);
const countAfterPasteHere = await page.locator(".tl-clip").count();

const markerListButton = page.locator(".tl-marker-list-button");
await markerListButton.click();
await page.waitForTimeout(250);
const markerMenuVisible = await page.locator(".tl-marker-menu").isVisible();
const markerRows = await page.locator(".tl-marker-row").count();
const markerJump = page.locator(".tl-marker-jump").first();
const markerTimeText = await markerJump.locator(".mono").innerText();
await markerJump.click();
await page.waitForTimeout(250);
const playheadAfterMarker = (await playheadLeft()) / zoom;
const markersBeforeDelete = await page.locator(".tl-marker").count();
await markerListButton.click();
await page.waitForTimeout(200);
await page.locator(".tl-marker-remove").first().click();
await page.waitForTimeout(250);
const markersAfterDelete = await page.locator(".tl-marker").count();

await page.evaluate(() => {
  window.__contextPrevented = null;
  document.addEventListener("contextmenu", (event) => {
    window.setTimeout(() => {
      window.__contextPrevented = event.defaultPrevented;
    }, 0);
  });
});
const preview = await page.locator(".preview-stage").boundingBox();
await page.mouse.click(preview.x + preview.width / 2, preview.y + preview.height / 2, {
  button: "right",
});
await page.waitForTimeout(250);
const nativeMenuSuppressed = await page.evaluate(() => window.__contextPrevented);
const strayMenus = await page.locator(".tl-context-menu").count();

await page.getByRole("button", { name: "FILE", exact: true }).click();
await page.waitForTimeout(250);
await page.locator(".file-menu .file-menu-project", { hasText: "Context QA" }).click();
await page.waitForTimeout(1000);
await rm(baseline, { force: true });
await rm(`${baseline}.bak`, { force: true });

console.log(
  JSON.stringify(
    {
      zoom,
      scrub: { snappedPlayhead, freePlayhead },
      clipMenu,
      countAfterCopy,
      countAfterPaste,
      countAfterToolbarCopy,
      countAfterToolbarPaste,
      laneMenu,
      markersBefore,
      markersAfter,
      countAfterPasteHere,
      markerMenuVisible,
      markerRows,
      markerTimeText,
      playheadAfterMarker,
      markersBeforeDelete,
      markersAfterDelete,
      nativeMenuSuppressed,
      strayMenus,
      errors: errors.slice(0, 8),
    },
    null,
    2,
  ),
);
process.exit(0);
