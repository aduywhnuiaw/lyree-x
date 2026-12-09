import { chromium } from "playwright-core";
import { mkdir } from "node:fs/promises";

const browser = await chromium.launch({ channel: "msedge", headless: true });
await mkdir("docs/qa", { recursive: true });

const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});

await page.goto("http://localhost:1420/", { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: "docs/qa/stage-2-shell.png" });
await page.getByRole("button", { name: "Timings", exact: true }).click();
await page.waitForSelector(".timing-dialog");
await page.waitForTimeout(250);
await page.screenshot({ path: "docs/qa/stage-2-timings.png" });

console.log("captured 1440x900");
await browser.close();
