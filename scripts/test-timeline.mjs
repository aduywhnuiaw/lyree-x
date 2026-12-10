import { chromium } from "playwright-core";
import { rm } from "node:fs/promises";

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
  const path = `${directory}\\Timeline QA Baseline.lyrx`;
  await invoke("save_project_to", { path, state });
  return { path, clips: state?.timeline?.clips?.length ?? 0, media: state?.media?.length ?? 0 };
});

await page.reload();
await page.waitForTimeout(1600);

const snapStep = 60 / 128;
const videoClips = () => page.locator(".tl-clip.video");
const allClips = () => page.locator(".tl-clip");
const startOf = async (locator) => Number(await locator.getAttribute("data-start"));
const durationOf = async (locator) => Number(await locator.getAttribute("data-duration"));

await page.keyboard.press("Control+a");
await page.keyboard.press("Delete");
await page.waitForTimeout(250);
const afterClear = await allClips().count();

await page.getByRole("button", { name: "Media", exact: true }).click();
await page.waitForTimeout(350);
for (const name of ["loop_audio.wav", "test_clip.mp4"]) {
  await page
    .locator(".media-item", { hasText: name })
    .getByRole("button", { name: /Добавить на таймлайн/ })
    .click();
  await page.waitForTimeout(250);
}
const added = { all: await allClips().count(), video: await videoClips().count(), audio: await page.locator(".tl-clip.audio").count() };

let video = videoClips().first();
const beforeAlt = await startOf(video);
const box = await video.boundingBox();
await page.keyboard.down("Alt");
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
await page.mouse.down();
await page.mouse.move(box.x + box.width / 2 + 96, box.y + box.height / 2, { steps: 8 });
await page.mouse.up();
await page.keyboard.up("Alt");
await page.waitForTimeout(200);
const afterAlt = await startOf(video);

video = videoClips().first();
const box2 = await video.boundingBox();
await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
await page.mouse.down();
await page.mouse.move(box2.x + box2.width / 2 + 50, box2.y + box2.height / 2, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(200);
const afterSnap = await startOf(video);
const durationAtMove = await durationOf(video);
const snapped =
  Math.abs(afterSnap / snapStep - Math.round(afterSnap / snapStep)) < 0.00001 ||
  Math.abs((afterSnap + durationAtMove) / snapStep - Math.round((afterSnap + durationAtMove) / snapStep)) <
    0.00001;

const trim = video.locator(".tl-trim-right");
const trimBox = await trim.boundingBox();
const beforeTrim = await durationOf(video);
await page.mouse.move(trimBox.x + 2, trimBox.y + trimBox.height / 2);
await page.mouse.down();
await page.mouse.move(trimBox.x - 46, trimBox.y + trimBox.height / 2, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(200);
const afterTrim = await durationOf(video);

const videoCountBeforeBlade = await videoClips().count();
await page.getByRole("button", { name: "Ножницы" }).click();
const bladeBox = await videoClips().first().boundingBox();
await page.mouse.click(bladeBox.x + bladeBox.width / 2, bladeBox.y + bladeBox.height / 2);
await page.waitForTimeout(250);
const videoCountAfterBlade = await videoClips().count();
await page.getByRole("button", { name: "Выделение" }).click();

await page.getByRole("button", { name: "Отменить" }).click();
await page.waitForTimeout(200);
const videoCountAfterUndo = await videoClips().count();
await page.getByRole("button", { name: "Повторить" }).click();
await page.waitForTimeout(200);
const videoCountAfterRedo = await videoClips().count();

await videoClips().first().click();
await page.keyboard.press("Delete");
await page.waitForTimeout(200);
const videoCountAfterDelete = await videoClips().count();

video = videoClips().first();
await video.click();
await page.keyboard.press("Control+d");
await page.waitForTimeout(250);
const videoCountAfterDuplicate = await videoClips().count();
const selectedAfterDuplicate = await page.locator(".tl-clip.selected").count();

await page.keyboard.press("Escape");
const lanes = page.locator(".tl-lanes");
const lanesBox = await lanes.boundingBox();
await page.mouse.move(lanesBox.x + 4, lanesBox.y + 60);
await page.mouse.down();
await page.mouse.move(lanesBox.x + 340, lanesBox.y + 170, { steps: 10 });
await page.mouse.up();
await page.waitForTimeout(250);
const marqueeSelected = await page.locator(".tl-clip.selected").count();

const lockButton = page.getByRole("button", { name: "Lock Video" });
await lockButton.click();
video = videoClips().first();
const lockStart = await startOf(video);
const lockBox = await video.boundingBox();
await page.mouse.move(lockBox.x + lockBox.width / 2, lockBox.y + lockBox.height / 2);
await page.mouse.down();
await page.mouse.move(lockBox.x + lockBox.width / 2 + 60, lockBox.y + lockBox.height / 2, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(200);
const lockStartAfter = await startOf(video);
await lockButton.click();

const muteButton = page.getByRole("button", { name: "Mute Audio" });
await muteButton.click();
const muteActive = await muteButton.evaluate((element) => element.classList.contains("active"));
await muteButton.click();

const contentWidthBefore = (await page.locator(".tl-content").boundingBox()).width;
await page.getByRole("button", { name: "Уменьшить" }).click();
await page.waitForTimeout(300);
const contentWidthAfter = (await page.locator(".tl-content").boundingBox()).width;

const snapshotClip = videoClips().first();
const savedId = await snapshotClip.getAttribute("data-clip-id");
const savedStart = await startOf(snapshotClip);
await page.waitForTimeout(900);
await page.reload();
await page.waitForTimeout(1600);
const reloaded = page.locator(`[data-clip-id="${savedId}"]`);
const reloadedStart = await reloaded.count() ? await startOf(reloaded) : null;

const audio = page.locator("audio.tl-audio-element");
await page.locator(".tl-play").click();
await page.waitForTimeout(1300);
const clock = {
  audio: await audio.evaluate((element) => element.currentTime),
  text: await page.locator(".tl-time").innerText(),
};
await page.locator(".tl-play").click();
const clockSeconds = clock.text.includes(":")
  ? clock.text.split(":").reduce((total, part) => total * 60 + Number(part), 0)
  : Number(clock.text);

await page.goto("http://localhost:1420/?timelineStress=100");
await page.waitForTimeout(1800);
const stressClips = await page.locator(".tl-clip").count();
await page.locator(".tl-play").click();
const fps = await page.evaluate(
  () =>
    new Promise((resolve) => {
      let frames = 0;
      const start = performance.now();
      const tick = () => {
        frames += 1;
        if (performance.now() - start < 2000) {
          requestAnimationFrame(tick);
        } else {
          resolve(frames / ((performance.now() - start) / 1000));
        }
      };
      requestAnimationFrame(tick);
    }),
);
await page.locator(".tl-play").click();
await page.goto("http://localhost:1420/");
await page.waitForTimeout(1600);

await page.getByRole("button", { name: "FILE", exact: true }).click();
await page.waitForTimeout(250);
await page.locator(".file-menu .file-menu-project", { hasText: "Timeline QA Baseline" }).click();
await page.waitForTimeout(1200);
const restoredClips = await page.locator(".tl-clip").count();
await rm(baseline.path, { force: true });

console.log(
  JSON.stringify(
    {
      baseline,
      afterClear,
      added,
      move: { beforeAlt, afterAlt, afterSnap, snapped },
      trim: { beforeTrim, afterTrim },
      blade: { before: videoCountBeforeBlade, after: videoCountAfterBlade },
      undoRedo: { undo: videoCountAfterUndo, redo: videoCountAfterRedo },
      delete: videoCountAfterDelete,
      duplicate: { count: videoCountAfterDuplicate, selected: selectedAfterDuplicate },
      marqueeSelected,
      lock: { start: lockStart, after: lockStartAfter },
      muteActive,
      zoom: { before: contentWidthBefore, after: contentWidthAfter },
      saveLoad: { id: savedId, start: savedStart, reloadedStart },
      audioSync: { audio: clock.audio, clock: clockSeconds, drift: Math.abs(clock.audio - clockSeconds) },
      stress: { clips: stressClips, fps: Math.round(fps * 10) / 10 },
      restoredClips,
    },
    null,
    2,
  ),
);
process.exit(0);
