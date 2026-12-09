import { chromium } from "playwright-core";
import { mkdir, writeFile } from "node:fs/promises";

const cdpUrl = process.env.WEBVIEW2_CDP_URL ?? "http://127.0.0.1:9222";
const browser = await chromium.connectOverCDP(cdpUrl);
const pages = browser.contexts().flatMap((context) => context.pages());
const page = pages.find((candidate) => candidate.url().includes("localhost:1420")) ?? pages[0];

if (!page) {
  throw new Error("WebView2 page not found. Is `npm run tauri dev` running?");
}

console.log("Attached to:", page.url());
await page.goto("http://localhost:1420/?spike=auto", { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => document.title === "SPIKE_DONE", null, {
  timeout: 60_000,
});

const logs = await page.locator(".spike-json").textContent();
const parsed = JSON.parse(logs);
await mkdir("docs/qa", { recursive: true });
await writeFile("docs/qa/stage-0-spike.json", JSON.stringify(parsed, null, 2), "utf8");
await page.screenshot({ path: "docs/qa/stage-0-spike.png", fullPage: false });

const closeButton = page.getByRole("button", { name: "Закрыть" });
if (await closeButton.isVisible().catch(() => false)) {
  await closeButton.click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: "docs/qa/stage-0-shell.png", fullPage: false });
}

console.log(JSON.stringify(parsed, null, 2));
await browser.close();
