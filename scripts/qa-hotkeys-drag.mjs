import { chromium } from "playwright-core";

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

await page.reload();
await page.waitForTimeout(1700);

const setState = async (state) =>
  page.evaluate(async (next) => {
    await window.__TAURI_INTERNALS__.invoke("save_project_state", { state: next });
  }, state);

const readState = async () =>
  page.evaluate(() => window.__TAURI_INTERNALS__.invoke("load_project_state"));

const baseline = await readState();
const media = baseline.media ?? [];

const track = (id, name, kind) => ({
  id,
  name,
  kind,
  muted: false,
  solo: false,
  locked: false,
  hidden: false,
});

const clean = {
  ...baseline,
  timeline: {
    version: 1,
    tracks: [track("text", "Text", "text"), track("video", "Video", "video"), track("audio", "Audio", "audio")],
    clips: [
      {
        id: "hk-text-1",
        trackId: "text",
        kind: "text",
        name: "ONE",
        text: "ONE",
        start: 1.875,
        duration: 4,
        offset: 0,
      },
    ],
    markers: [],
    settings: { bpm: 128, beatsPerBar: 4, fps: 30, snap: "1/4", zoom: 48, loop: false, follow: true },
  },
  favorites: [],
  banned: [],
  timings: null,
  media,
};

await setState(clean);
await page.reload();
await page.waitForTimeout(1700);
await page.evaluate(() => {
  const scroll = document.querySelector(".tl-scroll");
  if (scroll) scroll.scrollLeft = 0;
});

const count = async () => page.locator(".tl-clip").count();
const playing = async () => page.locator(".tl-play.playing").count();
const activeTag = async () =>
  page.evaluate(() => ({
    tag: document.activeElement?.tagName ?? "",
    cls: String(document.activeElement?.className ?? ""),
  }));
const tool = async () =>
  page.evaluate(() => {
    const root = document.querySelector(".tl-timeline");
    return root ? [...root.classList].find((name) => name.startsWith("tool-")) ?? "" : "";
  });

const results = { counts: {}, keys: {}, russian: {}, drag: {}, errors };

const clip = page.locator(".tl-clip").first();
await clip.click();
results.counts.start = await count();

await page.keyboard.press("Delete");
await page.waitForTimeout(200);
results.counts.afterDelete = await count();

await page.keyboard.press("Control+z");
await page.waitForTimeout(200);
results.counts.afterUndo = await count();

await page.locator(".tl-clip").first().click();
await page.keyboard.press("Control+c");
await page.keyboard.press("Control+v");
await page.waitForTimeout(250);
results.counts.afterCopyPaste = await count();
await page.keyboard.press("Control+z");
await page.waitForTimeout(200);
results.counts.afterPasteUndo = await count();

// Playhead at 3.5 s (inside the clip) then S.
const zoom = 48;
const ruler = page.locator(".tl-ruler");
await ruler.click({ position: { x: 3.5 * zoom, y: 12 } });
await page.waitForTimeout(150);
results.rulerPlayhead = await page.locator(".tl-playhead").evaluate((element) => element.style.left);
await page.keyboard.press("s");
await page.waitForTimeout(250);
results.counts.afterSplit = await count();
await page.keyboard.press("Control+z");
await page.waitForTimeout(200);

await page.keyboard.press("b");
await page.waitForTimeout(150);
results.keys.afterB = await tool();
await page.keyboard.press("v");
await page.waitForTimeout(150);
results.keys.afterV = await tool();

await page.keyboard.press(" ");
await page.waitForTimeout(300);
results.keys.playingAfterSpace1 = await playing();
await page.keyboard.press(" ");
await page.waitForTimeout(200);
results.keys.playingAfterSpace2 = await playing();

await page.keyboard.press("Tab");
await page.waitForTimeout(100);
results.keys.afterTab = await activeTag();

// Focus the BPM input, then click the clip: the field must blur and Delete must work.
await page.locator(".bpm-input").click();
results.keys.bpmActive = await activeTag();
await page.locator(".tl-clip").first().click();
results.keys.afterClipClick = await activeTag();
const beforeFieldDelete = await count();
await page.keyboard.press("Delete");
await page.waitForTimeout(200);
results.keys.afterFieldDelete = await count();
await page.keyboard.press("Control+z");
await page.waitForTimeout(200);

// Russian layout: physical code still fires the shortcut, key is Cyrillic.
await page.evaluate(() => {
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ы", code: "KeyS", bubbles: true }),
  );
});
await page.waitForTimeout(250);
results.russian.afterSplit = await count();
await page.evaluate(() => {
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "я", code: "KeyZ", ctrlKey: true, bubbles: true }),
  );
});
await page.waitForTimeout(250);
results.russian.afterUndo = await count();

// Drag: 10 px free, 20 px magnets, back to start returns, release snaps.
await setState(clean);
await page.reload();
await page.waitForTimeout(1700);
await page.evaluate(() => {
  const scroll = document.querySelector(".tl-scroll");
  if (scroll) scroll.scrollLeft = 0;
});
const box = await page.locator(".tl-clip").first().boundingBox();
const leftOf = async () =>
  page.locator(".tl-clip").first().evaluate((element) => parseFloat(element.style.left));
const guideLeft = async () =>
  page.locator(".tl-snap-guide").count()
    ? page.locator(".tl-snap-guide").evaluate((element) => parseFloat(element.style.left))
    : null;
const startLeft = await leftOf();
const x0 = box.x + Math.min(20, box.width / 2);
const y0 = box.y + box.height / 2;

await page.mouse.move(x0, y0);
await page.mouse.down();
await page.mouse.move(x0 + 10, y0, { steps: 4 });
await page.waitForTimeout(100);
results.drag.leftAfter10 = await leftOf();
results.drag.guideAfter10 = await guideLeft();
results.drag.dragClass = await page.locator(".tl-timeline.dragging").count();
results.drag.transition = await page
  .locator(".tl-clip")
  .first()
  .evaluate((element) => getComputedStyle(element).transitionDuration);
await page.mouse.move(x0 + 20, y0, { steps: 4 });
await page.waitForTimeout(100);
results.drag.leftAfter20 = await leftOf();
results.drag.guideAfter20 = await guideLeft();
await page.mouse.move(x0, y0, { steps: 4 });
await page.waitForTimeout(100);
results.drag.leftBack = await leftOf();
await page.mouse.move(x0 + 20, y0, { steps: 4 });
await page.mouse.up();
await page.waitForTimeout(300);
const afterDrop = await readState();
results.drag.startLeft = startLeft;
results.drag.persisted = afterDrop?.timeline?.clips?.[0]?.start;
results.drag.expectedSnap = 2.34375;

// Release in a free gap must still land on the grid.
await setState(clean);
await page.reload();
await page.waitForTimeout(1500);
let freshBox = await page.locator(".tl-clip").first().boundingBox();
let freshX = freshBox.x + Math.min(20, freshBox.width / 2);
let freshY = freshBox.y + freshBox.height / 2;
await page.mouse.move(freshX, freshY);
await page.mouse.down();
await page.mouse.move(freshX + 35, freshY, { steps: 5 });
await page.waitForTimeout(100);
results.releaseFreePreview = await leftOf();
await page.mouse.up();
await page.waitForTimeout(300);
const freeDrop = await readState();
results.releaseFreePersisted = freeDrop?.timeline?.clips?.[0]?.start;
results.releaseFreeExpected = 2.8125;

// Alt must stay free on release.
await setState(clean);
await page.reload();
await page.waitForTimeout(1500);
freshBox = await page.locator(".tl-clip").first().boundingBox();
freshX = freshBox.x + Math.min(20, freshBox.width / 2);
freshY = freshBox.y + freshBox.height / 2;
await page.keyboard.down("Alt");
await page.mouse.move(freshX, freshY);
await page.mouse.down();
await page.mouse.move(freshX + 20, freshY, { steps: 5 });
await page.mouse.up();
await page.keyboard.up("Alt");
await page.waitForTimeout(300);
const altDrop = await readState();
results.altPersisted = altDrop?.timeline?.clips?.[0]?.start;
results.altExpected = 1.875 + 20 / 48;

console.log(JSON.stringify(results, null, 2));
process.exit(0);
