import { chromium } from "playwright-core";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const pages = browser.contexts().flatMap((context) => context.pages());
const page = pages.find((candidate) => candidate.url().includes("localhost:1420")) ?? pages[0];
if (!page) {
  throw new Error("WebView2 page not found");
}

const before = await page.evaluate(() => ({
  outerWidth: window.outerWidth,
  outerHeight: window.outerHeight,
  screenX: window.screenX,
  screenY: window.screenY,
}));

await page.getByRole("button", { name: "Развернуть" }).click();
await page.waitForTimeout(700);
const maximized = await page.evaluate(() => ({
  outerWidth: window.outerWidth,
  outerHeight: window.outerHeight,
  screenX: window.screenX,
  screenY: window.screenY,
}));

await page.getByRole("button", { name: "Развернуть" }).click();
await page.waitForTimeout(700);
const restored = await page.evaluate(() => ({
  outerWidth: window.outerWidth,
  outerHeight: window.outerHeight,
  screenX: window.screenX,
  screenY: window.screenY,
}));

console.log(JSON.stringify({ before, maximized, restored }, null, 2));
process.exit(0);
