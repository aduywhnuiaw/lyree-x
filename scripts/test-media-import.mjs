import { chromium } from "playwright-core";

const sample = process.env.LYREE_MEDIA_SAMPLE;
if (!sample) {
  throw new Error("Set LYREE_MEDIA_SAMPLE to a folder path");
}

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const pages = browser.contexts().flatMap((context) => context.pages());
const page = pages.find((candidate) => candidate.url().includes("localhost:1420")) ?? pages[0];
if (!page) {
  throw new Error("WebView2 page not found");
}

await page.goto(`http://localhost:1420/?mediaSample=${encodeURIComponent(sample)}`, {
  waitUntil: "domcontentloaded",
});
await page.getByRole("button", { name: "Media" }).click();
await page.waitForSelector(".media-panel", { timeout: 10_000 });
await page.locator(".media-panel .primary").click();
await page.waitForSelector(".media-item", { timeout: 45_000 });
await page.waitForTimeout(400);
const text = await page.locator(".media-panel").innerText();
// Keep automated QA screenshots out of the public repo: they may contain user media names.
console.log(text);
process.exit(0);
