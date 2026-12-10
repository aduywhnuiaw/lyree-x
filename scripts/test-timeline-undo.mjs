import { chromium } from "playwright-core";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const pages = browser.contexts().flatMap((context) => context.pages());
const page = pages.find((candidate) => candidate.url().includes("localhost:1420")) ?? pages[0];
if (!page) {
  throw new Error("WebView2 page not found");
}

await page.goto("http://localhost:1420/?timelineStress=100");
await page.waitForTimeout(1500);
const clips = await page.locator(".tl-clip").count();
const mute = page.getByRole("button", { name: "Mute Audio" });

for (let index = 0; index < 100; index += 1) {
  await mute.click();
}
const mutedAfterEdits = await mute.evaluate((element) => element.classList.contains("active"));

await page.locator(".tl-ruler").click({ position: { x: 40, y: 12 } });
for (let index = 0; index < 100; index += 1) {
  await page.keyboard.press("Control+z");
}
await page.waitForTimeout(300);

const undoDisabled = await page.getByRole("button", { name: "Отменить" }).isDisabled();
const mutedAfterUndo = await mute.evaluate((element) => element.classList.contains("active"));
const clipsAfterUndo = await page.locator(".tl-clip").count();

await page.goto("http://localhost:1420/");
await page.waitForTimeout(1200);

console.log(
  JSON.stringify(
    { clips, mutedAfterEdits, undoDisabled, mutedAfterUndo, clipsAfterUndo },
    null,
    2,
  ),
);
process.exit(0);
