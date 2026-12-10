import { chromium } from "playwright-core";
import { rename, rm } from "node:fs/promises";

const accept = process.env.LYREE_ACCEPTANCE;
if (!accept) {
  throw new Error("Set LYREE_ACCEPTANCE to the acceptance media folder");
}

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const pages = browser.contexts().flatMap((context) => context.pages());
const page = pages.find((candidate) => candidate.url().includes("localhost:1420")) ?? pages[0];
if (!page) {
  throw new Error("WebView2 page not found");
}

const baseline = await page.evaluate(async () => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const state = await invoke("load_project_state");
  const directory = await invoke("projects_directory");
  const path = `${directory}\\Baseline QA.lyrx`;
  await invoke("save_project_to", { path, state });
  await invoke("save_project_state", { state: { version: 1, media: [] } });
  return path;
});

await page.goto(`http://localhost:1420/?mediaSample=${encodeURIComponent(accept)}`);
await page.waitForTimeout(1400);
await page.getByRole("button", { name: "Media", exact: true }).click();
await page.waitForTimeout(400);
await page.getByRole("button", { name: "Import folder" }).click();
await page.waitForTimeout(5000);
await page.screenshot({ path: "docs/qa/stage-2c-import.png" });

const deadline = Date.now() + 10 * 60 * 1000;
while (Date.now() < deadline) {
  await page.waitForTimeout(1000);
  if ((await page.locator(".import-progress").count()) === 0) {
    break;
  }
}

const sceneItem = page.locator(".media-item", { hasText: "scene_cuts.mp4" });
await sceneItem.click({ button: "right" });
await page.locator(".tl-context-menu .tl-menu-item", { hasText: "Найти сцены" }).click();
await page.waitForTimeout(3500);

await page.evaluate(async () => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const state = await invoke("load_project_state");
  if (!state?.media) {
    return;
  }
  const media = state.media.map((item) =>
    item.name === "test_clip.mp4" ? { ...item, vfr: true } : item,
  );
  await invoke("save_project_state", { state: { ...state, media } });
});

const titlePath = `${accept}\\title_card.png`;
await rename(titlePath, `${titlePath}.bak`);
await page.reload();
await page.waitForTimeout(1600);
await page.getByRole("button", { name: "Media", exact: true }).click();
await page.waitForTimeout(700);
await page.locator(".media-list").evaluate((element) => {
  element.scrollTop = element.scrollHeight;
});
await page.waitForTimeout(400);
await page.screenshot({ path: "docs/qa/stage-2c-media.png" });

await rename(`${titlePath}.bak`, titlePath);
await page.getByRole("button", { name: "FILE", exact: true }).click();
await page.waitForTimeout(250);
await page.locator(".file-menu .file-menu-project", { hasText: "Baseline QA" }).click();
await page.waitForTimeout(1200);
const restored = await page.locator(".media-item").count();
await rm(baseline, { force: true });

console.log(JSON.stringify({ restored }, null, 2));
process.exit(0);
