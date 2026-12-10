import { chromium } from "playwright-core";
import { copyFile, rm } from "node:fs/promises";
import { join } from "node:path";

const root = process.env.LYREE_REVIEW;
if (!root) {
  throw new Error("Set LYREE_REVIEW");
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

const projectsDir = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("projects_directory"));
const baseline = `${projectsDir}\\Review Fix Baseline.lyrx`;
await page.evaluate(async (path) => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const state = await invoke("load_project_state");
  await invoke("save_project_to", { path, state });
}, baseline);

await page.reload();
await page.waitForTimeout(1500);

async function addAudio() {
  await page.getByRole("button", { name: "Media", exact: true }).click();
  await page.waitForTimeout(250);
  await page
    .locator(".media-item", { hasText: "loop_audio.wav" })
    .getByRole("button", { name: /Добавить на таймлайн/ })
    .click();
  await page.waitForTimeout(300);
}

// Recovery backup on New.
await addAudio();
const beforeNew = {
  clips: await page.locator(".tl-clip").count(),
  media: await page.locator(".media-item").count(),
};
await page.getByRole("button", { name: "FILE", exact: true }).click();
await page.waitForTimeout(200);
await page.locator(".file-menu .file-menu-item", { hasText: "New project" }).click();
await page.waitForTimeout(900);
const notice = await page.locator(".app-notice").innerText().catch(() => "");
const recovered = await page.evaluate(async () => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const directory = await invoke("projects_directory");
  try {
    const state = await invoke("load_project_from", {
      path: `${directory}\\Recovered project.lyrx`,
    });
    return { clips: state?.timeline?.clips?.length ?? 0, media: state?.media?.length ?? 0 };
  } catch (error) {
    return { error: String(error) };
  }
});

// Restore baseline.
await page.getByRole("button", { name: "FILE", exact: true }).click();
await page.waitForTimeout(200);
await page.locator(".file-menu .file-menu-project", { hasText: "Review Fix Baseline" }).click();
await page.waitForTimeout(1000);
await rm(`${projectsDir}\\Recovered project.lyrx`, { force: true });

// Settings timer vs clip edit.
await addAudio();
const audioClip = page.locator(".tl-clip.audio").first();
const clipId = await audioClip.getAttribute("data-clip-id");
const widthBefore = (await page.locator(".tl-content").boundingBox()).width;
await page.getByRole("button", { name: "Уменьшить" }).click();
const box = await audioClip.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
await page.mouse.move(box.x + box.width / 2 + 96, box.y + box.height / 2, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(200);
const movedStart = Number(await audioClip.getAttribute("data-start"));
await page.waitForTimeout(900);
await page.reload();
await page.waitForTimeout(1600);
const reloadedAudio = page.locator(`[data-clip-id="${clipId}"]`);
const settingsRace = {
  widthBefore,
  widthAfterReload: (await page.locator(".tl-content").boundingBox()).width,
  movedStart,
  reloadedStart: (await reloadedAudio.count()) ? Number(await reloadedAudio.getAttribute("data-start")) : null,
};

// Relink propagation.
const copyPath = join(root, "mixed", "loop_audio_copy.wav");
await copyFile(join(root, "mixed", "loop_audio.wav"), copyPath);
const oldMediaId = await page.evaluate(async () => {
  const state = await window.__TAURI_INTERNALS__.invoke("load_project_state");
  const clip = state?.timeline?.clips?.find((item) => item.kind === "audio");
  return { id: clip?.mediaId, path: clip?.path };
});
const relinkResult = await page.evaluate(
  async ({ oldId, oldPath, path }) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const media = await invoke("relink_media", { path });
    window.dispatchEvent(
      new CustomEvent("lyree:media-relinked", {
        detail: { oldId, oldPath, media },
      }),
    );
    return { id: media.id, name: media.name, path: media.path };
  },
  { oldId: oldMediaId.id, oldPath: oldMediaId.path, path: copyPath },
);
await page.waitForTimeout(400);
const clipAfterRelink = await page.locator(".tl-clip.audio").first().getAttribute("data-media-id");

// Phantom clips: media present, timeline null.
await page.evaluate(async () => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const state = await invoke("load_project_state");
  await invoke("save_project_state", { state: { ...state, timeline: null } });
});
await page.reload();
await page.waitForTimeout(1600);
const phantomClips = await page.locator(".tl-clip").count();

// Restore baseline.
await page.getByRole("button", { name: "FILE", exact: true }).click();
await page.waitForTimeout(200);
await page.locator(".file-menu .file-menu-project", { hasText: "Review Fix Baseline" }).click();
await page.waitForTimeout(1000);
const restored = {
  clips: await page.locator(".tl-clip").count(),
  media: await page.locator(".media-item").count(),
};
await rm(baseline, { force: true });
await rm(`${baseline}.bak`, { force: true });
await rm(copyPath, { force: true });

console.log(
  JSON.stringify(
    {
      beforeNew,
      notice,
      recovered,
      settingsRace,
      relink: { oldMediaId, relinkResult, clipAfterRelink },
      phantomClips,
      restored,
      errors: errors.slice(0, 8),
    },
    null,
    2,
  ),
);
process.exit(0);
