import { chromium } from "playwright-core";
import { mkdir } from "node:fs/promises";

const browser = await chromium.launch({ channel: "msedge", headless: true });
await mkdir("docs/qa", { recursive: true });

const viewports = [
  { width: 1440, height: 900, suffix: "" },
  { width: 1280, height: 800, suffix: "-1280" },
];

for (const viewport of viewports) {
  const page = await browser.newPage({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
  });
  await page.goto("http://localhost:1420/", { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `docs/qa/stage-1-shell${viewport.suffix}.png` });
  await page.getByRole("button", { name: "Timings", exact: true }).click();
  await page.waitForSelector(".timing-dialog");
  await page.waitForTimeout(250);
  await page.screenshot({ path: `docs/qa/stage-1-timings${viewport.suffix}.png` });
  await page.close();
  console.log(`captured ${viewport.width}x${viewport.height}`);
}

await browser.close();
