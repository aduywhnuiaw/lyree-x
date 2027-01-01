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
await page.getByRole("button", { name: "Ножницы" }).click();
await page.waitForTimeout(200);

const zoom = await page.evaluate(async () => {
  const state = await window.__TAURI_INTERNALS__.invoke("load_project_state");
  return state?.timeline?.settings?.zoom ?? 48;
});
const lane = await page.locator(".tl-lane.tl-video").boundingBox();
const x = lane.x + 4 * zoom;
await page.mouse.move(x, lane.y + lane.height / 2);
await page.waitForTimeout(300);
const line = await page.locator(".tl-blade-line").evaluate((element) => ({
  left: parseFloat(element.style.left),
  top: parseFloat(element.style.top),
  height: parseFloat(element.style.height),
}));
const caps = await page.locator(".tl-blade-cap").count();
await page.screenshot({
  path: join(tmpdir(), "lyree-blade-fl.png"),
  clip: { x: lane.x + 2 * zoom, y: lane.y - 6, width: 3 * zoom, height: lane.height + 12 },
});

await page.mouse.click(x, lane.y + lane.height / 2);
await page.waitForTimeout(300);
const first = Number(await page.locator(".tl-clip.video").first().getAttribute("data-duration"));
await page.getByRole("button", { name: "Отменить" }).click();
await page.waitForTimeout(200);

await page.keyboard.down("Alt");
await page.mouse.move(x, lane.y + lane.height / 2);
await page.waitForTimeout(250);
const altLine = await page.locator(".tl-blade-line").evaluate((element) => ({
  left: parseFloat(element.style.left),
}));
await page.mouse.click(x, lane.y + lane.height / 2);
await page.keyboard.up("Alt");
await page.waitForTimeout(300);
const altFirst = Number(await page.locator(".tl-clip.video").first().getAttribute("data-duration"));

console.log(JSON.stringify({ zoom, line, caps, first, altLine, altFirst }, null, 2));
process.exit(0);
