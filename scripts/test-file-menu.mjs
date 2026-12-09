import { chromium } from "playwright-core";
import { rm } from "node:fs/promises";
import { join } from "node:path";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const pages = browser.contexts().flatMap((context) => context.pages());
const page = pages.find((candidate) => candidate.url().includes("localhost:1420")) ?? pages[0];
if (!page) {
  throw new Error("WebView2 page not found");
}

const result = await page.evaluate(async () => {
  const invoke = window.__TAURI_INTERNALS__?.invoke;
  if (!invoke) {
    return { error: "invoke unavailable" };
  }
  const directory = await invoke("projects_directory");
  const empty = await invoke("list_projects");
  const state = await invoke("load_project_state");
  const path = `${directory}\\QA Checkpoint.lyrx`;
  await invoke("save_project_to", { path, state });
  const listed = await invoke("list_projects");
  return { directory, emptyCount: empty.length, path, listed };
});

await page.getByRole("button", { name: "FILE", exact: true }).click();
await page.waitForTimeout(300);

const menu = page.locator(".file-menu");
const visible = await menu.isVisible();
const items = await page.locator(".file-menu-item").allInnerTexts();
const projectButton = page.locator(".file-menu-project", { hasText: "QA Checkpoint" });
const projectVisible = await projectButton.isVisible();
await projectButton.click();
await page.waitForTimeout(700);

const chip = await page.locator(".project-chip").innerText();
const chipOutline = await page.locator(".project-chip").evaluate((element) => {
  const styles = getComputedStyle(element);
  return { outlineStyle: styles.outlineStyle, outlineColor: styles.outlineColor };
});
const mediaCount = await page.evaluate(async () => {
  const state = await window.__TAURI_INTERNALS__.invoke("load_project_state");
  return state?.media?.length ?? 0;
});

await page.screenshot({ path: "C:/Users/Kirill/AppData/Local/Temp/opencode/lyree-file-menu.png" });
await rm(result.path, { force: true });

console.log(
  JSON.stringify(
    {
      visible,
      items,
      projectVisible,
      chip: chip.replace(/\s+/g, " ").trim(),
      chipOutline,
      mediaCount,
      projects: { before: result.emptyCount, listed: result.listed.map((project) => project.name) },
    },
    null,
    2,
  ),
);
process.exit(0);
