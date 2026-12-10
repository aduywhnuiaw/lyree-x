import { chromium } from "playwright-core";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const pages = browser.contexts().flatMap((context) => context.pages());
const page = pages.find((candidate) => candidate.url().includes("localhost:1420")) ?? pages[0];
if (!page) throw new Error("WebView2 page not found");

await page.goto("http://localhost:1420/", { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: "Media" }).click();
await page.waitForSelector(".media-panel");
await page.waitForTimeout(1500);
const count = await page.locator(".media-item").count();
const text = await page.locator(".media-panel").innerText();
console.log(JSON.stringify({ count, text }, null, 2));
process.exit(0);
