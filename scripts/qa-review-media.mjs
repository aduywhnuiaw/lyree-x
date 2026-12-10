import { chromium } from "playwright-core";
import { rename, rm } from "node:fs/promises";

const root = process.env.LYREE_REVIEW;
if (!root) {
  throw new Error("Set LYREE_REVIEW to the review folder");
}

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
  const path = `${directory}\\Review Media Baseline.lyrx`;
  await invoke("save_project_to", { path, state });
  return path;
});

await page.reload();
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "FILE", exact: true }).click();
await page.waitForTimeout(200);
await page.locator(".file-menu .file-menu-item", { hasText: "New project" }).click();
await page.waitForTimeout(800);

async function importFrom(folder) {
  await page.goto(`http://localhost:1420/?mediaSample=${encodeURIComponent(folder)}`);
  await page.waitForTimeout(1300);
  await page.getByRole("button", { name: "Media", exact: true }).click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "Import folder" }).click();
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    await page.waitForTimeout(500);
    if ((await page.locator(".import-progress").count()) === 0) {
      break;
    }
  }
  return {
    count: await page.locator(".media-item").count(),
    names: await page.locator(".media-name").allInnerTexts(),
    error: await page.locator(".media-error").innerText().catch(() => ""),
    busy: (await page.locator(".import-progress").count()) > 0,
  };
}

const empty = await importFrom(`${root}\\empty`);
const unsupported = await importFrom(`${root}\\unsupported`);
const corrupt = await importFrom(`${root}\\corrupt`);
const mixed = await importFrom(`${root}\\mixed`);
const mixedAgain = await importFrom(`${root}\\mixed`);

const sceneItem = page.locator(".media-item", { hasText: "scene_cuts.mp4" });
await sceneItem.click({ button: "right" });
await page.locator(".tl-context-menu .tl-menu-item", { hasText: "Найти сцены" }).click();
await page.waitForTimeout(3500);
const scenes = {
  badge: await sceneItem.locator(".media-badge.scene").innerText().catch(() => ""),
  markers: await sceneItem.locator(".media-scene-marks i").count(),
};

await page.evaluate(async () => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const state = await invoke("load_project_state");
  const media = state.media.map((item) =>
    item.name === "test_clip.mp4" ? { ...item, vfr: true } : item,
  );
  await invoke("save_project_state", { state: { ...state, media } });
});
await page.reload();
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "Media", exact: true }).click();
await page.waitForTimeout(500);
const vfrBadges = await page.locator(".media-badge.vfr").count();

const titlePath = `${root}\\mixed\\title_card.png`;
await rename(titlePath, `${titlePath}.bak`);
await page.reload();
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "Media", exact: true }).click();
await page.waitForTimeout(500);
const missingItem = page.locator(".media-item", { hasText: "title_card.png" });
await missingItem.click({ button: "right" });
const missing = {
  rows: await page.locator(".media-item.missing").count(),
  badge: await page.locator(".media-badge.missing").innerText().catch(() => ""),
  relink: await page.locator(".tl-context-menu .tl-menu-item", { hasText: "Перепривязать" }).count(),
};
await page.keyboard.press("Escape");
await rename(`${titlePath}.bak`, titlePath);
await page.reload();
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "Media", exact: true }).click();
await page.waitForTimeout(400);
const missingAfter = await page.locator(".media-item.missing").count();

await page.getByRole("button", { name: "FILE", exact: true }).click();
await page.waitForTimeout(250);
await page.locator(".file-menu .file-menu-project", { hasText: "Review Media Baseline" }).click();
await page.waitForTimeout(1000);
const restored = {
  media: await page.locator(".media-item").count(),
  clips: await page.locator(".tl-clip").count(),
};
await rm(baseline, { force: true });

console.log(
  JSON.stringify(
    {
      empty,
      unsupported,
      corrupt,
      mixed,
      mixedAgain,
      scenes,
      vfrBadges,
      missing,
      missingAfter,
      restored,
      errors: errors.slice(0, 8),
    },
    null,
    2,
  ),
);
process.exit(0);
