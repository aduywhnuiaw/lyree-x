import { chromium } from "playwright-core";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const QA_ROOT =
  process.env.QA_ROOT ?? "C:\\Users\\Kirill\\AppData\\Local\\Temp\\opencode\\lyree-stage10";
const MEDIA = path.join(QA_ROOT, "media");
const OUT = path.join(QA_ROOT, "out");
const REPORT_DIR = path.resolve("docs/qa");
const CDP = process.env.WEBVIEW2_CDP_URL ?? "http://127.0.0.1:9230";
const FFMPEG_DIR = "C:\\Users\\Kirill\\bin";
process.env.PATH = `${FFMPEG_DIR};${process.env.PATH ?? ""}`;

mkdirSync(OUT, { recursive: true });
mkdirSync(REPORT_DIR, { recursive: true });
for (const name of [
  "webcodecs.mp4",
  "webcodecs60.mp4",
  "nvenc-full.mp4",
  "hevc-4k.mp4",
  "prores.mov",
  "cancelled.mp4",
  "overlay.mov",
]) {
  const target = path.join(OUT, name);
  if (existsSync(target)) rmSync(target, { force: true });
}

const report = {
  startedAt: new Date().toISOString(),
  environment: {},
  tests: {},
  consoleErrors: [],
};

function run(bin, args, opts = {}) {
  const result = spawnSync(bin, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    ...opts,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function ffprobeJson(file) {
  const result = run("ffprobe", [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    file,
  ]);
  if (result.status !== 0) {
    throw new Error(`ffprobe failed for ${file}: ${result.stderr}`);
  }
  return JSON.parse(result.stdout);
}

function safeSummary(file) {
  if (!existsSync(file)) {
    return null;
  }
  try {
    return streamSummary(ffprobeJson(file));
  } catch (error) {
    return { error: String(error) };
  }
}

function streamSummary(probe) {
  const video = probe.streams.find((s) => s.codec_type === "video");
  const audio = probe.streams.find((s) => s.codec_type === "audio");
  return {
    format: probe.format.format_name,
    duration: Number(probe.format.duration),
    size: Number(probe.format.size),
    video: video
      ? {
          codec: video.codec_name,
          codecTag: video.codec_tag_string,
          profile: video.profile,
          width: video.width,
          height: video.height,
          pixFmt: video.pix_fmt,
          fps: video.avg_frame_rate,
          rFps: video.r_frame_rate,
          frames: Number(video.nb_frames),
          duration: Number(video.duration),
        }
      : null,
    audio: audio
      ? {
          codec: audio.codec_name,
          sampleRate: Number(audio.sample_rate),
          channels: audio.channels,
          duration: Number(audio.duration),
          bitRate: Number(audio.bit_rate ?? 0),
        }
      : null,
  };
}

function audioOnset(file) {
  const result = run("ffmpeg", [
    "-hide_banner",
    "-i",
    file,
    "-af",
    "silencedetect=noise=-40dB:d=0.1",
    "-f",
    "null",
    "-",
  ]);
  const text = `${result.stdout}\n${result.stderr}`;
  const matches = [...text.matchAll(/silence_end: ([0-9.]+)/g)].map((m) => Number(m[1]));
  return matches.length > 0 ? matches[0] : null;
}

function extractFrame(file, time, target) {
  const result = run("ffmpeg", [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-ss",
    String(time),
    "-i",
    file,
    "-frames:v",
    "1",
    "-update",
    "1",
    target,
  ]);
  if (result.status !== 0) {
    throw new Error(`frame extraction failed: ${result.stderr}`);
  }
}

function alphaStats(file, time) {
  const result = run("ffmpeg", [
    "-hide_banner",
    "-ss",
    String(time),
    "-i",
    file,
    "-frames:v",
    "1",
    "-vf",
    "alphaextract,signalstats,metadata=print",
    "-f",
    "null",
    "-",
  ]);
  const text = `${result.stdout}\n${result.stderr}`;
  const read = (key) => {
    const match = text.match(new RegExp(`lavfi\\.signalstats\\.${key}=([0-9.]+)`));
    return match ? Number(match[1]) : null;
  };
  return { ymin: read("YMIN"), yavg: read("YAVG"), ymax: read("YMAX") };
}

rmSync(path.join(REPORT_DIR, "stage-10-export.json"), { force: true });

const browser = await chromium.connectOverCDP(CDP);
const pages = browser.contexts().flatMap((context) => context.pages());
const page = pages.find((candidate) => candidate.url().includes("localhost:1430")) ?? pages[0];
if (!page) {
  throw new Error("WebView2 page not found on CDP " + CDP);
}
page.on("console", (message) => {
  if (message.type() === "error") report.consoleErrors.push(message.text());
});
page.on("pageerror", (error) => report.consoleErrors.push(`pageerror: ${error}`));

await page.waitForSelector(".app-shell", { timeout: 30000 });

const videoPath = path.join(MEDIA, "clip30.mp4");
const imagePath = path.join(MEDIA, "still.png");
const audioPath = path.join(MEDIA, "tone.wav");

const fixtureState = {
  version: 1,
  media: [
    {
      id: "m-video",
      name: "clip30.mp4",
      kind: "video",
      path: videoPath,
      duration: 30,
      width: 1920,
      height: 1080,
      fps: 30,
      thumbnail: null,
      filmstrip: [],
      waveform: null,
      vfr: false,
    },
    {
      id: "m-image",
      name: "still.png",
      kind: "image",
      path: imagePath,
      duration: null,
      width: 1920,
      height: 1080,
      fps: null,
      thumbnail: null,
      filmstrip: [],
      waveform: null,
    },
    {
      id: "m-audio",
      name: "tone.wav",
      kind: "audio",
      path: audioPath,
      duration: 30,
      width: null,
      height: null,
      fps: null,
      thumbnail: null,
      filmstrip: [],
      waveform: null,
    },
  ],
  timeline: {
    version: 1,
    tracks: [
      { id: "text", name: "Text", kind: "text", muted: false, solo: false, locked: false, hidden: false },
      { id: "video", name: "Video", kind: "video", muted: false, solo: false, locked: false, hidden: false },
      { id: "audio", name: "Audio", kind: "audio", muted: false, solo: false, locked: false, hidden: false },
    ],
    clips: [
      {
        id: "v1",
        trackId: "video",
        kind: "video",
        name: "clip30.mp4",
        start: 0,
        duration: 30,
        offset: 0.5,
        mediaId: "m-video",
        path: videoPath,
        sourceDuration: 30,
      },
      {
        id: "img1",
        trackId: "video",
        kind: "image",
        name: "still.png",
        start: 10,
        duration: 2,
        offset: 0,
        mediaId: "m-image",
        path: imagePath,
        fit: "contain",
        opacity: 0.85,
      },
      {
        id: "t1",
        trackId: "text",
        kind: "text",
        name: "Я ТАК ХОЧУ",
        text: "Я ТАК ХОЧУ",
        start: 0.5,
        duration: 3.5,
        offset: 0,
        words: [
          { text: "Я", start: 0, end: 0.5 },
          { text: "ТАК", start: 0.5, end: 1.2 },
          { text: "ХОЧУ", start: 1.2, end: 2.4 },
        ],
      },
      {
        id: "t2",
        trackId: "text",
        kind: "text",
        name: "БЕГАТЬ ПО КРАЮ",
        text: "БЕГАТЬ ПО КРАЮ",
        start: 20,
        duration: 4,
        offset: 0,
      },
      {
        id: "a1",
        trackId: "audio",
        kind: "audio",
        name: "tone.wav",
        start: 0.25,
        duration: 29.5,
        offset: 0,
        mediaId: "m-audio",
        path: audioPath,
        sourceDuration: 30,
      },
    ],
    markers: [],
    settings: {
      bpm: 128,
      beatsPerBar: 4,
      offset: 0,
      fps: 30,
      snap: "1/4",
      zoom: 24,
      loop: false,
      follow: true,
      metronome: false,
    },
  },
  favorites: [],
  banned: [],
  timings: {
    lines: [
      {
        id: "line-1",
        text: "Я так хочу",
        words: [
          { id: "w-1", text: "Я", start: "00:00.500", end: "00:00.900" },
          { id: "w-2", text: "так", start: "00:00.900", end: "00:01.200" },
          { id: "w-3", text: "хочу", start: "00:01.200", end: "00:02.400" },
        ],
      },
      {
        id: "line-2",
        text: "Бегать по краю",
        words: [
          { id: "w-4", text: "Бегать", start: "00:20.000", end: "00:21.000" },
          { id: "w-5", text: "по", start: "00:21.000", end: "00:21.400" },
          { id: "w-6", text: "краю", start: "00:21.400", end: "00:22.000" },
        ],
      },
    ],
  },
};

await page.evaluate(async (state) => {
  await window.__TAURI_INTERNALS__.invoke("save_project_state", { state });
}, fixtureState);
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForSelector(".app-shell", { timeout: 30000 });
await page.waitForTimeout(1500);

report.environment.capabilities = await page.evaluate(async () => {
  if (window.__TAURI_INTERNALS__?.invoke) {
    return await window.__TAURI_INTERNALS__.invoke("export_capabilities");
  }
  return null;
});

// Open export dialog through the real top-bar button.
await page.locator(".top-actions button.primary").click();
await page.waitForSelector(".export-dialog", { timeout: 10000 });
await page.waitForFunction(
  () => {
    const text = document.querySelector(".export-capabilities")?.textContent ?? "";
    return text.includes("WebCodecs:") && !text.includes("проверка");
  },
  null,
  { timeout: 20000 },
);
await page.waitForTimeout(500);
report.environment.capabilitiesText = (
  await page.locator(".export-capabilities").innerText()
)
  .split("\n")
  .map((line) => line.trim())
  .filter(Boolean);

await page.screenshot({ path: path.join(REPORT_DIR, "stage-10-export-dialog.png") });

async function setForm({ presetId, engine, range, outputPath }) {
  await page.locator(".export-form select").nth(0).selectOption(presetId);
  await page.locator(".export-form select").nth(1).selectOption(engine);
  if (range) {
    await page.getByRole("button", { name: /Свой диапазон/ }).click();
    const inputs = page.locator(".export-form .field-grid input");
    await inputs.nth(0).fill(range.start);
    await inputs.nth(1).fill(range.end);
  } else {
    await page.getByRole("button", { name: /Весь проект/ }).click();
  }
  await page.locator(".export-path-row input").fill(outputPath);
  await page.waitForTimeout(150);
}

async function jobCount() {
  return page.locator(".export-job").count();
}

async function startJob(options, timeoutMs = 180000) {
  await setForm(options);
  const before = await jobCount();
  await page.getByRole("button", { name: /^Экспортировать/ }).click();
  await page.waitForFunction(
    (count) => document.querySelectorAll(".export-job").length > count,
    before,
    { timeout: 10000 },
  );
  const startedAt = Date.now();
  await page.waitForFunction(
    () => {
      const card = document.querySelector(".export-job");
      if (!card) return false;
      return (
        card.classList.contains("done") ||
        card.classList.contains("error") ||
        card.classList.contains("cancelled")
      );
    },
    null,
    { timeout: timeoutMs },
  );
  const elapsedMs = Date.now() - startedAt;
  const info = await page.evaluate(() => {
    const card = document.querySelector(".export-job");
    const status = ["done", "error", "cancelled"].find((name) => card.classList.contains(name));
    return {
      status,
      text: card.innerText,
      meta: card.querySelector(".export-result-meta")?.textContent ?? null,
      notes: [...card.querySelectorAll(".export-notes li")].map((li) => li.textContent),
      verdict: card.querySelector(".export-verdict")?.textContent ?? null,
      error: card.querySelector(".export-error")?.textContent ?? null,
    };
  });
  return { ...info, elapsedMs };
}

const TOLERANCE_FRAME = 1 / 30 + 0.002;

// 1. WebCodecs path (auto) 1080p30, custom range 0..4 s with video + text + audio.
{
  const outputPath = path.join(OUT, "webcodecs.mp4");
  const job = await startJob({
    presetId: "h264-1080p30",
    engine: "auto",
    range: { start: "00:00.000", end: "00:04.000" },
    outputPath,
  });
  const summary = safeSummary(outputPath);
  const onset = existsSync(outputPath) ? audioOnset(outputPath) : null;
  if (existsSync(outputPath)) {
    extractFrame(outputPath, 1.0, path.join(REPORT_DIR, "stage-10-webcodecs-frame.png"));
  }
  report.tests.webcodecs_1080p30_range = {
    job,
    ffprobe: summary,
    audioOnset: onset,
    expectedOnset: 1.25,
    onsetDelta: onset === null ? null : Math.abs(onset - 1.25),
    checks: {
      jobDone: job.status === "done",
      methodWebCodecs: (job.meta ?? "").includes("WebCodecs"),
      duration4s: summary !== null && Math.abs(summary.duration - 4) <= 1 / 30,
      frames120: summary?.video?.frames === 120,
      resolution: summary?.video?.width === 1920 && summary?.video?.height === 1080,
      fps30: summary?.video?.fps === "30/1",
      audioAac: summary?.audio?.codec === "aac" && summary?.audio?.channels === 2,
      syncWithinOneFrame:
        summary?.video && summary?.audio
          ? Math.abs(summary.video.duration - summary.audio.duration) <= TOLERANCE_FRAME
          : false,
      audioOnsetWithinFrame: onset !== null && Math.abs(onset - 1.25) <= TOLERANCE_FRAME,
    },
  };
}

// 2. WebCodecs 1080p60, 1 second.
{
  const outputPath = path.join(OUT, "webcodecs60.mp4");
  const job = await startJob({
    presetId: "h264-1080p60",
    engine: "auto",
    range: { start: "00:00.000", end: "00:01.000" },
    outputPath,
  });
  const summary = safeSummary(outputPath);
  report.tests.webcodecs_1080p60 = {
    job,
    ffprobe: summary,
    checks: {
      jobDone: job.status === "done",
      duration1s: summary !== null && Math.abs(summary.duration - 1) <= 1 / 60,
      frames60: summary?.video?.frames === 60,
      fps60: summary?.video?.fps === "60/1",
    },
  };
}

// 3. FFmpeg NVENC full 30-second project (1080p30).
{
  const outputPath = path.join(OUT, "nvenc-full.mp4");
  const job = await startJob(
    { presetId: "h264-1080p30", engine: "ffmpeg", range: null, outputPath },
    240000,
  );
  const summary = safeSummary(outputPath);
  const onset = existsSync(outputPath) ? audioOnset(outputPath) : null;
  if (existsSync(outputPath)) {
    extractFrame(outputPath, 1.0, path.join(REPORT_DIR, "stage-10-nvenc-frame.png"));
    extractFrame(outputPath, 21.0, path.join(REPORT_DIR, "stage-10-nvenc-frame-21s.png"));
  }
  report.tests.nvenc_1080p30_full_30s = {
    job,
    ffprobe: summary,
    audioOnset: onset,
    expectedOnset: 1.25,
    onsetDelta: onset === null ? null : Math.abs(onset - 1.25),
    checks: {
      jobDone: job.status === "done",
      usedNvenc: (job.text ?? "").includes("h264_nvenc") && !(job.text ?? "").includes("CPU-fallback"),
      duration30s: summary !== null && Math.abs(summary.duration - 30) <= 1 / 30,
      frames900: summary?.video?.frames === 900,
      resolution: summary?.video?.width === 1920 && summary?.video?.height === 1080,
      fps30: summary?.video?.fps === "30/1",
      audioAac: summary?.audio?.codec === "aac" && summary?.audio?.sampleRate === 48000,
      probeValid: (job.verdict ?? "").includes("проверка пройдена"),
      syncWithinOneFrame:
        summary?.video && summary?.audio
          ? Math.abs(summary.video.duration - summary.audio.duration) <= TOLERANCE_FRAME
          : false,
      audioOnsetWithinFrame: onset !== null && Math.abs(onset - 1.25) <= TOLERANCE_FRAME,
    },
  };
}

// 4. HEVC 4K NVENC (optional preset), 2 seconds.
{
  const outputPath = path.join(OUT, "hevc-4k.mp4");
  const job = await startJob(
    {
      presetId: "hevc-4k30",
      engine: "ffmpeg",
      range: { start: "00:00.000", end: "00:02.000" },
      outputPath,
    },
    180000,
  );
  const summary = safeSummary(outputPath);
  report.tests.hevc_4k30 = {
    job,
    ffprobe: summary,
    checks: {
      jobDone: job.status === "done",
      codecHevc: summary?.video?.codec === "hevc" && summary?.video?.codecTag === "hvc1",
      resolution4k: summary?.video?.width === 3840 && summary?.video?.height === 2160,
      frames60: summary?.video?.frames === 60,
      usedNvenc: (job.text ?? "").includes("hevc_nvenc"),
      noFallbackInResult:
        (job.meta ?? "").includes("hevc_nvenc") && !(job.meta ?? "").includes("CPU-fallback"),
    },
  };
}

// 5. ProRes 422 HQ 1080p30 (optional preset), range 10..12 s (includes image overlay + text).
{
  const outputPath = path.join(OUT, "prores.mov");
  const job = await startJob(
    {
      presetId: "prores-1080p30",
      engine: "ffmpeg",
      range: { start: "00:10.000", end: "00:12.000" },
      outputPath,
    },
    180000,
  );
  const summary = safeSummary(outputPath);
  report.tests.prores_1080p30 = {
    job,
    ffprobe: summary,
    checks: {
      jobDone: job.status === "done",
      codecProres: summary?.video?.codec === "prores",
      pixFmt422p10: summary?.video?.pixFmt === "yuv422p10le",
      frames60: summary?.video?.frames === 60,
      duration2s: summary !== null && Math.abs(summary.duration - 2) <= 1 / 30,
      audioAac: summary?.audio?.codec === "aac",
    },
  };
}

// 6. Cancel a long FFmpeg export: partial output and temp files must be removed.
{
  const outputPath = path.join(OUT, "cancelled.mp4");
  await setForm({
    presetId: "h264-1080p30",
    engine: "ffmpeg",
    range: { start: "00:00.000", end: "00:02:00.000" },
    outputPath,
  });
  const before = await jobCount();
  await page.getByRole("button", { name: /^Экспортировать/ }).click();
  await page.waitForFunction(
    (count) => document.querySelectorAll(".export-job").length > count,
    before,
    { timeout: 10000 },
  );
  await page.waitForFunction(
    () => {
      const card = document.querySelector(".export-job");
      return (
        card &&
        card.classList.contains("rendering") &&
        card.querySelector(".export-progress span")?.style.width !== "0%"
      );
    },
    null,
    { timeout: 20000 },
  );
  const progressBeforeCancel = await page.evaluate(
    () => document.querySelector(".export-job .export-progress-row .mono")?.textContent ?? "",
  );
  await page.locator(".export-job").first().getByRole("button", { name: /Отменить/ }).click();
  await page.waitForFunction(
    () => {
      const card = document.querySelector(".export-job");
      return card && card.classList.contains("cancelled");
    },
    null,
    { timeout: 20000 },
  );
  await page.waitForTimeout(800);
  const cache = await page.evaluate(async () => {
    const paths = await window.__TAURI_INTERNALS__.invoke("spike_paths");
    return paths;
  });
  let leftoverTemp = [];
  const exportsDir = path.join(cache.cache, "exports");
  if (existsSync(exportsDir)) {
    leftoverTemp = await readdir(exportsDir);
  }
  report.tests.cancel = {
    progressBeforeCancel,
    outputExists: existsSync(outputPath),
    partExists: existsSync(`${outputPath}.lyree-part`),
    leftoverTempDirs: leftoverTemp,
    checks: {
      cancelled:
        (await page.locator(".export-job").first().getAttribute("class"))?.includes("cancelled") ??
        false,
      noOutput: !existsSync(outputPath),
      noPart: !existsSync(`${outputPath}.lyree-part`),
      tempCleaned: leftoverTemp.length === 0,
    },
  };
}

// 7. Transparent text overlay via the native Tauri command (same plan shape as buildOverlayPlan).
{
  const outputPath = path.join(OUT, "overlay.mov");
  const overlayPlan = {
    output_path: outputPath,
    width: 1920,
    height: 1080,
    fps: 30,
    duration: 2,
    video_codec: "prores_ks",
    video_bitrate: 0,
    audio_bitrate: 0,
    allow_cpu_fallback: false,
    background: "#000000",
    transparent: true,
    layers: [
      {
        kind: "text",
        text: "Я ТАК ХОЧУ",
        start: 0.5,
        duration: 1,
        font_size: 92,
        color: "#ffffff",
        accent: "#b48cff",
        fade_ms: 180,
        words: [],
      },
    ],
    audio: [],
    notes: [],
  };
  const taskId = `qa-overlay-${Date.now().toString(36)}`;
  await page.evaluate(
    async ({ taskId, overlayPlan }) => {
      await window.__TAURI_INTERNALS__.invoke("export_native_start", {
        taskId,
        plan: overlayPlan,
      });
    },
    { taskId, overlayPlan },
  );
  const deadline = Date.now() + 90000;
  let overlayProbe = null;
  let overlayError = null;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    if (!existsSync(outputPath)) {
      continue;
    }
    try {
      const candidate = await page.evaluate(
        async (target) =>
          await window.__TAURI_INTERNALS__.invoke("export_probe", {
            path: target,
            expected: null,
          }),
        outputPath,
      );
      if (candidate?.video?.frames === 60) {
        overlayProbe = candidate;
        overlayError = null;
        break;
      }
    } catch (error) {
      overlayError = String(error);
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
  const alphaAtText = existsSync(outputPath) ? alphaStats(outputPath, 1.0) : null;
  const alphaBeforeText = existsSync(outputPath) ? alphaStats(outputPath, 0.2) : null;
  if (existsSync(outputPath)) {
    extractFrame(outputPath, 1.0, path.join(REPORT_DIR, "stage-10-overlay-frame.png"));
  }
  report.tests.transparent_overlay = {
    probe: overlayProbe,
    error: overlayError,
    alphaAtText,
    alphaBeforeText,
    checks: {
      fileExists: existsSync(outputPath),
      prores4444:
        overlayProbe?.video?.codec === "prores" &&
        overlayProbe?.video?.pixFmt === "yuva444p10le",
      frames60: overlayProbe?.video?.frames === 60,
      alphaVisible: alphaAtText !== null && alphaAtText.ymax > 1000,
      alphaTransparentBeforeText: alphaBeforeText !== null && alphaBeforeText.ymax < 100,
    },
  };
}

// 8. SRT/LRC buttons present and enabled (dialogs are native; file command verified directly).
{
  const srtButton = page.getByRole("button", { name: /SRT \(/ });
  const lrcButton = page.getByRole("button", { name: /LRC \(/ });
  const srtText = await srtButton.innerText();
  const lrcText = await lrcButton.innerText();
  const textPath = path.join(OUT, "subtitles-command-test.srt");
  await page.evaluate(
    async ({ target, content }) => {
      await window.__TAURI_INTERNALS__.invoke("export_save_text", { path: target, content });
    },
    {
      target: textPath,
      content: "1\n00:00:00,500 --> 00:00:02,400\nЯ так хочу\n",
    },
  );
  const saved = await readFile(textPath, "utf8");
  report.tests.subtitles = {
    srtButton: srtText,
    lrcButton: lrcText,
    savedFile: saved.trim(),
    checks: {
      cuesDetected: srtText.includes("(2)") && lrcText.includes("(2)"),
      saveCommandWorks: saved.includes("Я так хочу"),
    },
  };
}

await page.locator(".export-queue").evaluate((element) => {
  element.scrollTop = 0;
});
await page.screenshot({ path: path.join(REPORT_DIR, "stage-10-export-results.png") });

report.consoleErrors = report.consoleErrors.filter((text) => !text.includes("favicon"));
report.finishedAt = new Date().toISOString();
const allChecks = Object.entries(report.tests).flatMap(([name, test]) =>
  Object.entries(test.checks ?? {}).map(([check, ok]) => ({ name, check, ok })),
);
report.summary = {
  total: allChecks.length,
  passed: allChecks.filter((entry) => entry.ok).length,
  failed: allChecks.filter((entry) => !entry.ok),
};

await writeFile(
  path.join(REPORT_DIR, "stage-10-export.json"),
  JSON.stringify(report, null, 2),
  "utf8",
);
console.log(JSON.stringify(report.summary, null, 2));
console.log(
  JSON.stringify(
    Object.fromEntries(
      Object.entries(report.tests).map(([name, test]) => [
        name,
        {
          status: test.job?.status,
          meta: test.job?.meta,
          checks: test.checks,
        },
      ]),
    ),
    null,
    2,
  ),
);
await browser.close();
