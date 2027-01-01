import { chromium } from "playwright-core";
import { tmpdir } from "node:os";
import { join } from "node:path";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const pages = browser.contexts().flatMap((context) => context.pages());
const page = pages.find((candidate) => candidate.url().includes("localhost:1420")) ?? pages[0];
if (!page) {
  throw new Error("WebView2 page not found");
}

await page.reload();
await page.waitForTimeout(1500);
await page.keyboard.press("Control+a");
await page.keyboard.press("Delete");
await page.waitForTimeout(200);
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
await page.getByRole("button", { name: "Ножницы" }).click();
await page.waitForTimeout(200);
const zoom = await page.evaluate(async () => {
  const state = await window.__TAURI_INTERNALS__.invoke("load_project_state");
  return state?.timeline?.settings?.zoom ?? 48;
});
const lane = await page.locator(".tl-lane.tl-video").boundingBox();
const x = lane.x + 4 * zoom;
const y = lane.y + lane.height / 2;
await page.evaluate(
  ({ clientX, clientY }) => {
    const laneElement = document.querySelector(".tl-lane.tl-video");
    laneElement?.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        clientX,
        clientY,
        pointerType: "mouse",
      }),
    );
  },
  { clientX: x, clientY: y },
);
await page.waitForTimeout(200);
const line = await page.locator(".tl-blade-line").boundingBox();
await page.screenshot({
  path: join(tmpdir(), "lyree-blade-frozen.png"),
  clip: { x: line.x - 70, y: lane.y - 10, width: 140, height: lane.height + 20 },
});
console.log(JSON.stringify({ zoom, line }, null, 2));
process.exit(0);
