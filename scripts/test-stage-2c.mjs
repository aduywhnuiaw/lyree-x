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
  return { path, media: state?.media?.length ?? 0 };
});

await page.goto(`http://localhost:1420/?mediaSample=${encodeURIComponent(accept)}`);
await page.waitForTimeout(1400);
await page.getByRole("button", { name: "Media", exact: true }).click();
await page.waitForTimeout(400);

const started = Date.now();
await page.getByRole("button", { name: "Import folder" }).click();
const snapshots = [];
let responsive = false;
let sawError = "";
const deadline = started + 10 * 60 * 1000;

while (Date.now() < deadline) {
  await page.waitForTimeout(1000);
  const progress = page.locator(".import-progress");
  const busy = await progress.count();
  if (busy > 0) {
    snapshots.push({
      seconds: Math.round((Date.now() - started) / 1000),
      text: (await progress.innerText()).replace(/\n/g, " | "),
    });
  }

  if (!responsive && Date.now() - started > 1500) {
    await page.getByRole("button", { name: "Generate", exact: true }).click();
    await page.waitForTimeout(250);
    await page.getByRole("button", { name: "Media", exact: true }).click();
    responsive = true;
  }

  if (busy === 0) {
    const error = await page.locator(".media-error").innerText().catch(() => "");
    if (error) {
      sawError = error;
      break;
    }
    if ((await page.locator(".media-item").count()) > 0) {
      break;
    }
  }
}

const importSeconds = Math.round((Date.now() - started) / 10) / 100;
const count = await page.locator(".media-item").count();
const longMeta = await page
  .locator(".media-item", { hasText: "long_30min.mp4" })
  .locator(".media-meta")
  .innerText()
  .catch(() => "");

const sceneItem = page.locator(".media-item", { hasText: "scene_cuts.mp4" });
await sceneItem.click({ button: "right" });
await page.locator(".tl-context-menu .tl-menu-item", { hasText: "Найти сцены" }).click();
await page.waitForTimeout(4000);
const sceneBadge = await sceneItem
  .locator(".media-badge.scene")
  .innerText()
  .catch(() => "");
const sceneMarkers = await sceneItem.locator(".media-scene-marks i").count();

const titlePath = `${accept}\\title_card.png`;
await rename(titlePath, `${titlePath}.bak`);
await page.reload();
await page.waitForTimeout(1600);
await page.getByRole("button", { name: "Media", exact: true }).click();
await page.waitForTimeout(800);
const missingItem = page.locator(".media-item", { hasText: "title_card.png" });
await missingItem.click({ button: "right" });
const missingInfo = {
  className: await missingItem.getAttribute("class"),
  badge: await missingItem.locator(".media-badge.missing").innerText().catch(() => ""),
  relinkItems: await page
    .locator(".tl-context-menu .tl-menu-item", { hasText: "Перепривязать" })
    .count(),
  missingCommand: await page.evaluate(async (paths) => {
    return await window.__TAURI_INTERNALS__.invoke("missing_media", { paths });
  }, [titlePath]),
};
await page.keyboard.press("Escape");

const relinkProbe = await page.evaluate(async (path) => {
  try {
    const item = await window.__TAURI_INTERNALS__.invoke("relink_media", { path });
    return { ok: true, name: item.name, id: item.id };
  } catch (cause) {
    return { ok: false, error: String(cause) };
  }
}, `${titlePath}.bak`);

await rename(`${titlePath}.bak`, titlePath);
await page.reload();
await page.waitForTimeout(1600);
await page.getByRole("button", { name: "Media", exact: true }).click();
await page.waitForTimeout(700);
const missingAfterRestore = await page.locator(".media-item.missing").count();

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
await page.reload();
await page.waitForTimeout(1500);
await page.getByRole("button", { name: "Media", exact: true }).click();
await page.waitForTimeout(600);
const vfrBadges = await page.locator(".media-badge.vfr").count();

await page.getByRole("button", { name: "FILE", exact: true }).click();
await page.waitForTimeout(250);
await page.locator(".file-menu .file-menu-project", { hasText: "Baseline QA" }).click();
await page.waitForTimeout(1200);
const restoredCount = await page.locator(".media-item").count();
await rm(baseline.path, { force: true });

console.log(
  JSON.stringify(
    {
      baseline,
      importSeconds,
      responsive,
      sawError,
      snapshots: snapshots.slice(0, 12),
      count,
      longMeta,
      scenes: { badge: sceneBadge, markers: sceneMarkers },
      missing: missingInfo,
      relinkProbe,
      missingAfterRestore,
      vfrBadges,
      restoredCount,
    },
    null,
    2,
  ),
);
process.exit(0);
