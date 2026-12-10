import { chromium } from "playwright-core";
import { rm } from "node:fs/promises";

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

const baseline = await page.evaluate(async () => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const state = await invoke("load_project_state");
  const directory = await invoke("projects_directory");
  const path = `${directory}\\Review UI Baseline.lyrx`;
  await invoke("save_project_to", { path, state });
  return path;
});

await page.reload();
await page.waitForTimeout(1600);

const beforeMax = await page.evaluate(() => ({ w: window.outerWidth, h: window.outerHeight }));
await page.getByRole("button", { name: "Развернуть" }).click();
await page.waitForTimeout(700);
const maximized = await page.evaluate(() => ({ w: window.outerWidth, h: window.outerHeight }));
await page.getByRole("button", { name: "Развернуть" }).click();
await page.waitForTimeout(700);
const restoredWindow = await page.evaluate(() => ({ w: window.outerWidth, h: window.outerHeight }));

const fileButton = page.getByRole("button", { name: "FILE", exact: true });
const chip = page.locator(".project-chip");
await fileButton.click();
await page.waitForTimeout(250);
const fileOpen = {
  visible: await page.locator(".file-menu").isVisible(),
  items: await page.locator(".file-menu .file-menu-item").allInnerTexts(),
  chipActive: await chip.evaluate((element) => element.classList.contains("active")),
};
await page.keyboard.press("Escape");
await page.waitForTimeout(200);

await page.getByRole("button", { name: "EDIT", exact: true }).click();
await page.waitForTimeout(200);
const placeholderOpenedMenu = await page.locator(".file-menu").count();

await chip.click();
await page.waitForTimeout(300);
const chipOpen = {
  visible: await page.locator(".project-menu").isVisible(),
  fileVisible: await page.locator(".file-menu:not(.project-menu)").isVisible(),
  width: (await page.locator(".project-menu").boundingBox()).width,
  chipWidth: (await chip.boundingBox()).width,
};
await page.keyboard.press("Escape");
await page.waitForTimeout(200);

const bodySelect = await page.evaluate(() => getComputedStyle(document.body).userSelect);
const label = page.locator(".inspector .field-label").first();
const labelBox = await label.boundingBox();
await page.mouse.move(labelBox.x + 2, labelBox.y + 2);
await page.mouse.down();
await page.mouse.move(labelBox.x + labelBox.width - 2, labelBox.y + labelBox.height - 2, { steps: 6 });
await page.mouse.up();
const labelSelection = await page.evaluate(() => window.getSelection()?.toString() ?? "");

const textarea = page.locator(".inspector textarea").first();
await textarea.click();
await page.keyboard.press("Control+a");
const inputSelection = await page.evaluate(() => window.getSelection()?.toString() ?? "");

const clipsBeforeTimings = await page.locator(".tl-clip").count();
await page.getByRole("button", { name: "Timings" }).click();
await page.waitForTimeout(500);
const dialogVisible = await page.locator(".timing-dialog").isVisible();
const timingInput = page.locator(".word-row input").first();
await timingInput.click();
await page.keyboard.type("s");
await page.keyboard.press("Space");
await page.waitForTimeout(250);
const clipsDuringTimings = await page.locator(".tl-clip").count();
const playingDuringTimings = await page.locator(".tl-play.playing").count();
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
const dialogClosed = (await page.locator(".timing-dialog").count()) === 0;

await page.emulateMedia({ reducedMotion: "reduce" });
await chip.click();
await page.waitForTimeout(250);
const reducedAnimation = await page
  .locator(".project-menu")
  .evaluate((element) => getComputedStyle(element).animationName);
await page.keyboard.press("Escape");
await page.emulateMedia({ reducedMotion: "no-preference" });

await page.getByRole("button", { name: "FILE", exact: true }).click();
await page.waitForTimeout(250);
await page.locator(".file-menu .file-menu-project", { hasText: "Review UI Baseline" }).click();
await page.waitForTimeout(1000);
await rm(baseline, { force: true });

console.log(
  JSON.stringify(
    {
      window: { beforeMax, maximized, restoredWindow },
      fileOpen,
      placeholderOpenedMenu,
      chipOpen,
      selection: { bodySelect, labelSelection, inputSelection },
      timings: {
        dialogVisible,
        dialogClosed,
        clipsBeforeTimings,
        clipsDuringTimings,
        playingDuringTimings,
      },
      reducedAnimation,
      errors: errors.slice(0, 8),
    },
    null,
    2,
  ),
);
process.exit(0);
