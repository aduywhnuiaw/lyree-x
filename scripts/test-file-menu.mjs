import { chromium } from "playwright-core";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const pages = browser.contexts().flatMap((context) => context.pages());
const page = pages.find((candidate) => candidate.url().includes("localhost:1420")) ?? pages[0];
if (!page) {
  throw new Error("WebView2 page not found");
}

await page.reload();
await page.waitForTimeout(800);

const outline = (locator) =>
  locator.evaluate((element) => {
    const styles = getComputedStyle(element);
    return `${styles.outlineStyle}/${styles.outlineWidth}/${styles.outlineColor}`;
  });

const fileButton = page.getByRole("button", { name: "FILE", exact: true });
const chip = page.locator(".project-chip");

await fileButton.click();
await page.waitForTimeout(250);
const fileOpen = {
  menuVisible: await page.locator(".file-menu").isVisible(),
  fileActive: await fileButton.evaluate((element) => element.classList.contains("active")),
  chipActive: await chip.evaluate((element) => element.classList.contains("active")),
  chipMenuVisible: await page.locator(".project-menu").isVisible(),
  fileOutline: await outline(fileButton),
};
await page.keyboard.press("Escape");
await page.waitForTimeout(150);

const project = await page.evaluate(async () => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const directory = await invoke("projects_directory");
  const state = await invoke("load_project_state");
  const path = `${directory}\\QA Checkpoint.lyrx`;
  await invoke("save_project_to", { path, state });
  return { path, media: state?.media?.length ?? 0 };
});

await chip.click();
await page.waitForTimeout(250);
const projectOpen = {
  menuVisible: await page.locator(".project-menu").isVisible(),
  fileMenuVisible: await page.locator(".file-menu:not(.project-menu)").isVisible(),
  chipActive: await chip.evaluate((element) => element.classList.contains("active")),
  fileActive: await fileButton.evaluate((element) => element.classList.contains("active")),
  chipOutline: await outline(chip),
  listed: await page.locator(".project-menu .file-menu-project-name").allInnerTexts(),
};

const chipName = page.locator(".project-chip .project-name");
const rowName = page.locator(".project-menu .file-menu-project-name").first();
const fontOf = (locator) =>
  locator.evaluate((element) => {
    const styles = getComputedStyle(element);
    return `${styles.fontSize}/${styles.fontWeight}/${styles.letterSpacing}`;
  });
const alignment = {
  chipX: (await chipName.boundingBox()).x,
  rowX: (await rowName.boundingBox()).x,
  chipFont: await fontOf(chipName),
  rowFont: await fontOf(rowName),
  animation: await page
    .locator(".project-menu")
    .evaluate((element) => getComputedStyle(element).animationName),
};

await page.locator(".project-menu .file-menu-project", { hasText: "QA Checkpoint" }).click();
await page.waitForTimeout(600);
const opened = {
  chip: (await chip.innerText()).replace(/\s+/g, " ").trim(),
  menuClosed: !(await page.locator(".project-menu").isVisible()),
  media: await page.evaluate(async () => {
    const state = await window.__TAURI_INTERNALS__.invoke("load_project_state");
    return state?.media?.length ?? 0;
  }),
};

await fileButton.click();
await page.waitForTimeout(250);
await page.locator(".file-menu .file-menu-item", { hasText: "New project" }).click();
await page.waitForTimeout(600);
const afterNew = {
  chip: (await chip.innerText()).replace(/\s+/g, " ").trim(),
  media: await page.evaluate(async () => {
    const state = await window.__TAURI_INTERNALS__.invoke("load_project_state");
    return state?.media?.length ?? 0;
  }),
};

await chip.click();
await page.waitForTimeout(300);
await page.locator(".project-menu .file-menu-project", { hasText: "QA Checkpoint" }).click();
await page.waitForTimeout(600);
const restored = {
  chip: (await chip.innerText()).replace(/\s+/g, " ").trim(),
  media: await page.evaluate(async () => {
    const state = await window.__TAURI_INTERNALS__.invoke("load_project_state");
    return state?.media?.length ?? 0;
  }),
};

await page.screenshot({ path: join(tmpdir(), "lyree-project-menu.png") });
await rm(project.path, { force: true });
await page.reload();
await page.waitForTimeout(800);

console.log(
  JSON.stringify(
    { fileOpen, projectOpen, alignment, opened, afterNew, restored, mediaBefore: project.media },
    null,
    2,
  ),
);
process.exit(0);
