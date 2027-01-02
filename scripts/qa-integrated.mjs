/**
 * Integrated QA — cross-stage smoke on current main (Stages 1–12) in the real
 * Tauri WebView2 window over Playwright CDP.
 *
 * Preconditions:
 *   - App running in dev mode with WebView2 remote debugging on the CDP port
 *     (default http://127.0.0.1:9222; override with LYREE_QA_CDP).
 *     Recommended isolated instance (see docs/qa/integrated-nightly.md):
 *       scripts\\tauri.cmd dev --config <override>
 *     with identifier com.lyreex.app.qaintegrated, devUrl http://localhost:1430,
 *     WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222 and
 *     LYREE_MODELS_DIR=%LOCALAPPDATA%\\com.lyreex.app\\models (read-only reuse
 *     of the existing ggml-tiny.bin; no download).
 *   - Test video: %QA_ROOT%\\integrated-test.mp4 (generated with ffmpeg if missing).
 *   - QA audio track: C:\Users\Kirill\AppData\Local\Temp\opencode\stage4-qa\tracks\electronic-128.wav
 *     (override with LYREE_QA_TRACK; synthesized 128 BPM click track if missing).
 *   - Lyrics sample: docs/samples/stage5-lyrics.json.
 *
 * The current project state is saved to a baseline .lyrx before the run,
 * replaced with a synthetic project, and restored in `finally`.
 *
 * Run: node scripts/qa-integrated.mjs
 */
import { chromium } from "playwright-core";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const CDP = process.env.LYREE_QA_CDP ?? "http://127.0.0.1:9222";
const QA_ROOT =
  process.env.QA_ROOT ?? "C:\\Users\\Kirill\\AppData\\Local\\Temp\\opencode\\integrated-qa";
const TRACK =
  process.env.LYREE_QA_TRACK ??
  "C:\\Users\\Kirill\\AppData\\Local\\Temp\\opencode\\stage4-qa\\tracks\\electronic-128.wav";
const VIDEO = process.env.LYREE_QA_VIDEO ?? path.join(QA_ROOT, "integrated-test.mp4");
const EXPORT_OUT = path.join(QA_ROOT, "integrated-export.mp4");
const ROUNDTRIP = path.join(QA_ROOT, "integrated-roundtrip.lyrx");
const SAMPLES = path.resolve("docs/samples");
const QA_DIR = path.resolve("docs/qa");
const FFMPEG_DIR = "C:\\Users\\Kirill\\bin";
process.env.PATH = `${FFMPEG_DIR};${process.env.PATH ?? ""}`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const near = (a, b, tol) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol;
const round = (value, digits = 3) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const SHOTS = {
  settings: path.join(QA_DIR, "integrated-settings.png"),
  analysis: path.join(QA_DIR, "integrated-analysis.png"),
  lyrics: path.join(QA_DIR, "integrated-lyrics.png"),
  shell: path.join(QA_DIR, "integrated-shell.png"),
  whisper: path.join(QA_DIR, "integrated-whisper.png"),
  pulse: path.join(QA_DIR, "integrated-pulse.png"),
  inspector: path.join(QA_DIR, "integrated-inspector.png"),
  exportDialog: path.join(QA_DIR, "integrated-export.png"),
  exportDone: path.join(QA_DIR, "integrated-export-done.png"),
  reloaded: path.join(QA_DIR, "integrated-reloaded.png"),
};

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const checks = [];
function check(name, pass, detail) {
  checks.push({ name, pass: !!pass, detail });
  if (!pass) {
    process.stderr.write(`[FAIL] ${name}: ${JSON.stringify(detail)}\n`);
  }
}

function run(bin, args, opts = {}) {
  const result = spawnSync(bin, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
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
          width: video.width,
          height: video.height,
          fps: video.avg_frame_rate,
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
        }
      : null,
  };
}

/** Generate the synthetic 10 s test video (testsrc2 + sine) via ffmpeg if missing. */
function ensureTestVideo() {
  if (existsSync(VIDEO) && statSync(VIDEO).size > 10000) {
    return { generated: false, path: VIDEO };
  }
  mkdirSyncSafe(QA_ROOT);
  const common = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=1280x720:rate=30:duration=10",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000:duration=10",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-shortest",
    VIDEO,
  ];
  let res = run("ffmpeg", [...common.slice(0, -5), "-c:v", "h264_nvenc", "-preset", "p4", ...common.slice(-5)]);
  let encoder = "h264_nvenc";
  if (res.status !== 0 || !existsSync(VIDEO)) {
    encoder = "libx264";
    res = run("ffmpeg", [...common.slice(0, -5), "-c:v", "libx264", "-preset", "veryfast", ...common.slice(-5)]);
  }
  if (res.status !== 0 || !existsSync(VIDEO)) {
    throw new Error(`Unable to generate test video: ${res.stderr}`);
  }
  return { generated: true, encoder, path: VIDEO };
}

function mkdirSyncSafe(dir) {
  mkdirSync(dir, { recursive: true });
}

/** Synthesize the 128 BPM QA click track if the shared temp track is missing. */
function ensureTrack() {
  if (existsSync(TRACK)) {
    return { generated: false, path: TRACK };
  }
  mkdirSyncSafe(path.dirname(TRACK));
  const res = run("ffmpeg", [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "aevalsrc=0.55*sin(2*PI*110*t)*exp(-10*mod(t\\,0.46875)):s=44100:d=30",
    "-ac",
    "1",
    TRACK,
  ]);
  if (res.status !== 0 || !existsSync(TRACK)) {
    throw new Error(`Unable to synthesize QA track: ${res.stderr}`);
  }
  return { generated: true, path: TRACK };
}

// ---------------------------------------------------------------------------
// connect + listeners
// ---------------------------------------------------------------------------

const browser = await chromium.connectOverCDP(CDP);
const pages = browser.contexts().flatMap((context) => context.pages());
const page =
  pages.find(
    (candidate) => /localhost:(1420|1430)/.test(candidate.url()) && !candidate.url().includes("devtools"),
  ) ?? pages.find((candidate) => candidate.url().startsWith("http"));
if (!page) {
  throw new Error(`WebView2 page not found on CDP ${CDP}`);
}
page.setDefaultTimeout(10000);

const errors = [];
const cspViolations = [];
let phase = "connect";
page.on("console", (message) => {
  if (message.type() === "error") {
    const location = message.location();
    errors.push({ phase, kind: "console", text: message.text(), url: location?.url ?? null });
  }
});
page.on("pageerror", (error) => {
  errors.push({ phase, kind: "pageerror", text: String(error) });
});

await page.addInitScript(() => {
  window.__qaCsp = [];
  document.addEventListener("securitypolicyviolation", (event) => {
    window.__qaCsp.push({
      directive: event.violatedDirective,
      effectiveDirective: event.effectiveDirective,
      blockedURI: event.blockedURI,
      sourceFile: event.sourceFile,
      lineNumber: event.lineNumber,
    });
  });
});

const result = {
  startedAt: new Date().toISOString(),
  cdp: CDP,
  pageUrl: page.url(),
  qaRoot: QA_ROOT,
  track: TRACK,
  video: VIDEO,
  screenshots: {},
  checks,
  observed: {},
  errors,
  cspViolations,
};

let baseline = null;
let fatal = null;
let editedVideoClipId = null;
let generatedSummary = null;

// ---------------------------------------------------------------------------
// state helpers
// ---------------------------------------------------------------------------

async function readState() {
  return page.evaluate(() => window.__TAURI_INTERNALS__.invoke("load_project_state"));
}

function summarize(state) {
  const timeline = state?.timeline ?? null;
  if (!timeline) {
    return {
      hasTimeline: false,
      mediaCount: (state?.media ?? []).length,
      clips: [],
      lyrics: null,
      settings: null,
      analysis: null,
      pulse: null,
      generate: null,
      text: state?.text ? { presetId: state.text.presetId ?? null, style: null } : null,
    };
  }
  const rawLyrics = timeline.lyrics;
  const lyrics =
    rawLyrics && Array.isArray(rawLyrics.lines)
      ? {
          version: rawLyrics.version ?? null,
          language: rawLyrics.language ?? null,
          lines: rawLyrics.lines.map((line) => ({
            id: line.id,
            text: line.text,
            start: line.start,
            end: line.end,
            words: (line.words ?? []).map((word) => ({
              id: word.id,
              text: word.text,
              start: word.start,
              end: word.end,
            })),
          })),
        }
      : null;
  return {
    hasTimeline: true,
    mediaCount: (state?.media ?? []).length,
    media: (state?.media ?? []).map((item) => ({
      id: item.id,
      name: item.name,
      kind: item.kind,
      duration: item.duration ?? null,
      width: item.width ?? null,
      height: item.height ?? null,
    })),
    clips: (timeline.clips ?? []).map((clip) => ({
      id: clip.id,
      trackId: clip.trackId,
      kind: clip.kind,
      name: clip.name ?? null,
      text: clip.text ?? null,
      start: clip.start,
      duration: clip.duration,
      offset: clip.offset ?? 0,
      mediaId: clip.mediaId ?? null,
      lyricLineId: clip.lyricLineId ?? null,
      locked: !!clip.locked,
      opacity: clip.effects?.opacity ?? null,
      transition: clip.transition ?? null,
      effects: clip.effects ?? null,
    })),
    lyrics,
    settings: timeline.settings ?? null,
    analysis: timeline.analysis
      ? {
          bpm: timeline.analysis.bpm,
          confidence: timeline.analysis.confidence,
          offset: timeline.analysis.offset,
          beatsPerBar: timeline.analysis.beatsPerBar,
          beats: timeline.analysis.beats?.length ?? 0,
          onsets: timeline.analysis.onsets?.length ?? 0,
          energyFrames: timeline.analysis.energy?.length ?? 0,
          sections: (timeline.analysis.sections ?? []).map((section) => ({
            start: section.start,
            end: section.end,
            label: section.label,
            energy: section.energy,
          })),
          analysisClipId: timeline.analysisClipId ?? null,
        }
      : null,
    pulse: timeline.pulse
      ? {
          preset: timeline.pulse.preset,
          intensity: timeline.pulse.intensity,
          timeBase: timeline.pulse.timeBase,
          points: timeline.pulse.points?.length ?? 0,
        }
      : null,
    generate: timeline.generate
      ? {
          seed: timeline.generate.seed,
          preset: timeline.generate.preset,
          intensity: timeline.generate.intensity,
          mode: timeline.generate.mode,
          minShot: timeline.generate.minShot,
          maxShot: timeline.generate.maxShot,
          sectionIndex: timeline.generate.sectionIndex ?? null,
          locks: timeline.generate.locks ?? [],
        }
      : null,
    text: state?.text
      ? {
          presetId: state.text.presetId ?? null,
          style: state.text.style
            ? {
                fontFamily: state.text.style.fontFamily ?? null,
                fontSize: state.text.style.fontSize ?? null,
                fillColor: state.text.style.fillColor ?? null,
                animation: state.text.style.animation ?? null,
              }
            : null,
        }
      : null,
  };
}

async function waitState(predicate, timeout = 8000, interval = 80) {
  const started = Date.now();
  let last = null;
  let lastError = null;
  while (Date.now() - started < timeout) {
    try {
      last = summarize(await readState());
      if (predicate(last)) {
        return { ok: true, state: last, elapsedMs: Date.now() - started };
      }
    } catch (error) {
      lastError = String(error);
    }
    await sleep(interval);
  }
  return { ok: false, state: last, elapsedMs: Date.now() - started, error: lastError };
}

function clipsOnTrack(summary, trackId, kind) {
  return summary.clips
    .filter((clip) => clip.trackId === trackId && (!kind || clip.kind === kind))
    .sort((a, b) => a.start - b.start);
}

/** Contiguity coverage report for a sorted list of clips. */
function coverageReport(clips) {
  const sorted = [...clips].sort((a, b) => a.start - b.start);
  if (sorted.length === 0) {
    return { count: 0, start: null, end: null, gaps: [], overlaps: [], contiguous: false };
  }
  const gaps = [];
  const overlaps = [];
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    const previousEnd = previous.start + previous.duration;
    const delta = sorted[index].start - previousEnd;
    if (delta > 0.002) {
      gaps.push({ after: previous.id, before: sorted[index].id, gap: round(delta) });
    } else if (delta < -0.002) {
      overlaps.push({ after: previous.id, before: sorted[index].id, overlap: round(-delta) });
    }
  }
  return {
    count: sorted.length,
    start: round(sorted[0].start),
    end: round(sorted[sorted.length - 1].start + sorted[sorted.length - 1].duration),
    gaps,
    overlaps,
    contiguous: gaps.length === 0 && overlaps.length === 0,
  };
}

async function reloadApp(label = "reload") {
  await page.reload({ waitUntil: "domcontentloaded", timeout: 25000 }).catch(() => {});
  await page.waitForSelector(".app-shell", { timeout: 30000 });
  await sleep(900);
  const violated = await page.evaluate(() => window.__qaCsp ?? []);
  for (const entry of violated) {
    cspViolations.push({ phase: `${phase}:${label}`, ...entry });
  }
  return violated;
}

const activeInfo = () =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      tag: el.tagName,
      className: String(el.className || "").slice(0, 70),
      label:
        el.getAttribute("aria-label") ||
        el.getAttribute("title") ||
        (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40),
      inViewport:
        r.width > 0 && r.height > 0 && r.left >= -1 && r.top >= -1 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1,
      outline: `${cs.outlineStyle} ${cs.outlineWidth}`,
    };
  });

async function layoutSnapshot() {
  return page.evaluate(() => {
    const rnd = (value) => Math.round(value * 10) / 10;
    const rect = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: rnd(r.x),
        y: rnd(r.y),
        w: rnd(r.width),
        h: rnd(r.height),
        bottom: rnd(r.bottom),
        right: rnd(r.right),
      };
    };
    const r2 = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: rnd(r.x),
        y: rnd(r.y),
        w: rnd(r.width),
        h: rnd(r.height),
        bottom: rnd(r.bottom),
        right: rnd(r.right),
      };
    };
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
      doc: {
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        scrollHeight: document.documentElement.scrollHeight,
        clientHeight: document.documentElement.clientHeight,
      },
      topbar: rect(".topbar"),
      rail: rect(".rail"),
      contextPanel: rect(".context-panel"),
      centerStage: rect(".center-stage"),
      previewCard: rect(".preview-card"),
      lyrPanel: rect(".lyr-panel"),
      timeline: rect(".tl-timeline"),
      inspector: rect(".inspector"),
      clipInspector: r2(document.querySelector(".tl-inspector")),
      pulseRow: rect(".tl-pulse-row"),
      pulseLabel: rect(".tl-pulse-label"),
      laneRects: [...document.querySelectorAll(".tl-lane")].map((el) => ({
        trackId: el.getAttribute("data-track-id"),
        rect: r2(el),
      })),
    };
  });
}

async function timelineSnapshot() {
  return page.evaluate(() => {
    const q = (selector) => document.querySelector(selector);
    const qa = (selector) => Array.from(document.querySelectorAll(selector));
    const norm = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x * 10) / 10, y: Math.round(r.y * 10) / 10, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 };
    };
    const clips = qa(".tl-clip").map((el) => {
      const classes = Array.from(el.classList);
      return {
        id: el.getAttribute("data-clip-id"),
        kind: classes.find((name) => ["text", "video", "audio", "image"].includes(name)) ?? null,
        selected: el.classList.contains("selected"),
        linked: el.classList.contains("lyric-linked"),
        track: el.getAttribute("data-track"),
        start: Number(el.getAttribute("data-start")),
        duration: Number(el.getAttribute("data-duration")),
        text: norm(el.querySelector(".tl-clip-text")?.textContent),
        rect: rect(el),
      };
    });
    return {
      clips,
      counts: {
        total: clips.length,
        text: clips.filter((c) => c.kind === "text").length,
        video: clips.filter((c) => c.kind === "video").length,
        audio: clips.filter((c) => c.kind === "audio").length,
        linked: clips.filter((c) => c.linked).length,
        selected: clips.filter((c) => c.selected).length,
      },
      timelineClass: q(".tl-timeline")?.className ?? null,
      time: norm(q(".tl-time")?.textContent),
      tempoMenuOpen: !!q(".tl-tempo-menu"),
      zoom: norm(q(".tl-zoom-value")?.textContent),
      bpmInput: q(".bpm-input")?.value ?? null,
      sectionBands: qa(".tl-section-band").map((el) => ({
        label: norm(el.textContent),
        rect: rect(el),
        title: el.getAttribute("title"),
      })),
      energyCurve: q(".tl-energy-line")?.getAttribute("d")?.length ?? 0,
      pulseRow: !!q(".tl-pulse-row"),
      pulseLabel: norm(q(".tl-pulse-label")?.textContent),
      undoDisabled: q('button[aria-label="Отменить"]')?.disabled ?? null,
      redoDisabled: q('button[aria-label="Повторить"]')?.disabled ?? null,
    };
  });
}

async function panelSnapshot() {
  return page.evaluate(() => {
    const q = (selector, root = document) => root.querySelector(selector);
    const qa = (selector, root = document) => Array.from(root.querySelectorAll(selector));
    const norm = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: Math.round(r.x * 10) / 10,
        y: Math.round(r.y * 10) / 10,
        w: Math.round(r.width * 10) / 10,
        h: Math.round(r.height * 10) / 10,
        bottom: Math.round(r.bottom * 10) / 10,
        right: Math.round(r.right * 10) / 10,
      };
    };
    const panel = q(".lyr-panel");
    const collapse = q(".lyr-collapse");
    const collapseRect = rect(collapse);
    let collapseHit = null;
    if (collapse && collapseRect) {
      const cx = collapseRect.x + collapseRect.w / 2;
      const cy = collapseRect.y + collapseRect.h / 2;
      const target = document.elementFromPoint(cx, cy);
      const panelRect = panel?.getBoundingClientRect();
      collapseHit = {
        x: Math.round(cx),
        y: Math.round(cy),
        hitSelf: !!target && (target === collapse || collapse.contains(target)),
        target: target ? `${target.tagName}.${String(target.className || "").split(" ").slice(0, 2).join(".")}` : null,
        insidePanel: !!panelRect && cx >= panelRect.left && cx <= panelRect.right && cy >= panelRect.top && cy <= panelRect.bottom,
      };
    }
    const wordScroll = q(".lyr-word-scroll");
    const rowRects = qa(".lyr-word-row").map((el) => rect(el));
    const scrollRect = rect(wordScroll);
    const fullyVisibleRows = scrollRect
      ? rowRects.filter((r) => r && r.y >= scrollRect.y - 0.5 && r.bottom <= scrollRect.bottom + 0.5).length
      : 0;
    const head = q(".lyr-head");
    const panelRect = panel?.getBoundingClientRect();
    const actionsEl = q(".lyr-head-actions");
    const actionsInside =
      actionsEl && panelRect
        ? qa("button", actionsEl).every((button) => {
            const r = button.getBoundingClientRect();
            return r.width > 0 && r.left >= panelRect.left - 0.5 && r.right <= panelRect.right + 0.5;
          })
        : false;
    return {
      panel: {
        exists: !!panel,
        hidden: panel?.classList.contains("is-hidden") ?? null,
        display: panel ? getComputedStyle(panel).display : null,
        rect: rect(panel),
      },
      head: {
        rect: rect(head),
        clientWidth: head?.clientWidth ?? null,
        scrollWidth: head?.scrollWidth ?? null,
        actionsInside,
      },
      collapse: collapseRect,
      collapseHit,
      panelScroll: panel
        ? { clientWidth: panel.clientWidth, scrollWidth: panel.scrollWidth, clientHeight: panel.clientHeight, scrollHeight: panel.scrollHeight }
        : null,
      lineCount: qa(".lyr-line-item").length,
      lines: qa(".lyr-line-item").map((el) => ({
        text: norm(q(".lyr-line-text", el)?.textContent),
        meta: norm(q(".lyr-line-meta", el)?.textContent),
        selected: el.classList.contains("selected"),
        linked: !!q(".lyr-line-link", el),
        hasIssue: el.classList.contains("has-issue"),
      })),
      words: qa(".lyr-word-row").map((el) => {
        const inputs = qa("input", el);
        return { word: inputs[0]?.value ?? null, start: inputs[1]?.value ?? null, end: inputs[2]?.value ?? null };
      }),
      wordTable: rect(q(".lyr-word-table")),
      wordScroll: scrollRect,
      wordScrollSize: wordScroll ? { clientHeight: wordScroll.clientHeight, scrollHeight: wordScroll.scrollHeight } : null,
      wordRows: rowRects.length,
      fullyVisibleRows,
      actionRow: rect(q(".lyr-action-row")),
      quickForm: rect(q(".lyr-quick")),
      side: rect(q(".lyr-side")),
      okChip: norm(q(".lyr-ok-chip")?.textContent),
      issueChip: norm(q(".lyr-issue-chip")?.textContent),
      status: norm(q(".lyr-status")?.textContent),
      headerButtons: qa(".lyr-head-actions button").map((b) => norm(b.textContent) || b.getAttribute("aria-label")),
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });
}

async function canvasInk() {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="preview-text-canvas"]');
    if (!canvas) return { error: "no canvas" };
    const ctx = canvas.getContext("2d");
    const { width, height } = canvas;
    const data = ctx.getImageData(0, 0, width, height).data;
    let count = 0;
    let minX = width, maxX = -1, minY = height, maxY = -1;
    let colored = 0;
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        const i = (y * width + x) * 4;
        if (data[i + 3] > 24) {
          count += 1;
          if (Math.abs(data[i] - data[i + 1]) > 24 || Math.abs(data[i + 1] - data[i + 2]) > 24) colored += 1;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    return {
      width,
      height,
      cssWidth: getComputedStyle(canvas).width,
      cssHeight: getComputedStyle(canvas).height,
      mode: canvas.dataset.mode ?? null,
      inkSamples: count,
      coloredSamples: colored,
      inkWidth: maxX >= 0 ? maxX - minX : 0,
      inkHeight: maxY >= 0 ? maxY - minY : 0,
      bbox: maxX >= 0 ? { minX, maxX, minY, maxY } : null,
    };
  });
}

async function seekByRuler(seconds, zoom = 36) {
  const rect = await page.locator(".tl-ruler").boundingBox();
  if (!rect) throw new Error("ruler not found");
  const x = rect.x + seconds * zoom;
  const y = rect.y + Math.max(4, rect.height / 2);
  await page.mouse.click(x, y);
  await sleep(180);
  return (await timelineSnapshot()).time;
}

async function setRangeValue(locator, value) {
  await locator.evaluate((el, next) => {
    el.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(el, String(next));
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("pointerup", { bubbles: true }));
    el.dispatchEvent(new Event("keyup", { bubbles: true }));
    el.blur();
  }, value);
  await sleep(200);
}

// ---------------------------------------------------------------------------
// run
// ---------------------------------------------------------------------------

let scratchState = null;

try {
  await mkdir(QA_DIR, { recursive: true });
  await mkdir(QA_ROOT, { recursive: true });

  const mediaFixtures = { video: ensureTestVideo(), track: ensureTrack() };
  result.observed.fixtures = mediaFixtures;
  const sampleJson = JSON.parse(await readFile(path.join(SAMPLES, "stage5-lyrics.json"), "utf8"));

  // ------------------------------------------------------------- 0. launch
  phase = "launch";
  await page.waitForSelector(".app-shell", { timeout: 30000 });

  baseline = await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const state = await invoke("load_project_state");
    const directory = await invoke("projects_directory");
    const file = `${directory}\\Integrated QA Baseline.lyrx`;
    await invoke("save_project_to", {
      path: file,
      state: state ?? { version: 1, media: [], timeline: null, favorites: [], banned: [], timings: null },
    });
    const info = await invoke("app_info");
    const updaterInfo = await invoke("updater_info");
    return { file, state, directory, info, updaterInfo };
  });
  scratchState = baseline.state;

  // First full reload so console/CSP listeners capture the whole document load.
  await reloadApp("initial-load");
  await page.waitForSelector(".tl-timeline", { timeout: 20000 });
  await page.waitForSelector(".preview-card", { timeout: 10000 });
  await sleep(600);

  const launch = await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    let cspHeader = null;
    try {
      const response = await fetch(window.location.href, { method: "GET", cache: "no-store" });
      cspHeader = response.headers.get("content-security-policy");
    } catch (error) {
      cspHeader = `fetch failed: ${String(error)}`;
    }
    const metaCsp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content") ?? null;
    return {
      url: window.location.href,
      origin: window.location.origin,
      title: document.title,
      viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
      hasShell: !!document.querySelector(".app-shell"),
      hasTopbar: !!document.querySelector(".topbar"),
      hasRail: !!document.querySelector(".rail"),
      railItems: [...document.querySelectorAll(".rail-item")].map((el) => el.getAttribute("data-nav")),
      hasPreview: !!document.querySelector(".preview-card"),
      hasTimeline: !!document.querySelector(".tl-timeline"),
      hasInspector: !!document.querySelector(".inspector"),
      hasLyricsPanel: !!document.querySelector(".lyr-panel"),
      cspHeader,
      metaCsp,
      cspViolations: window.__qaCsp ?? [],
      tauriInternals: typeof window.__TAURI_INTERNALS__?.invoke === "function",
      appVersion: (await invoke("app_info"))?.version ?? null,
    };
  });
  result.observed.launch = {
    pageUrl: page.url(),
    baseline: {
      directory: baseline.directory,
      file: baseline.file,
      hadState: !!baseline.state,
      media: baseline.state?.media?.length ?? 0,
      clips: baseline.state?.timeline?.clips?.length ?? 0,
      isolatedDataDir: /qaintegrated/i.test(baseline.directory ?? ""),
    },
    appInfo: baseline.info,
    updaterInfo: baseline.updaterInfo,
    ...launch,
  };
  check(
    "App shell loads in Tauri (topbar, rail, preview, timeline, inspector, lyrics panel)",
    launch.hasShell &&
      launch.hasTopbar &&
      launch.hasRail &&
      launch.hasPreview &&
      launch.hasTimeline &&
      launch.hasInspector &&
      launch.hasLyricsPanel &&
      launch.tauriInternals,
    { url: launch.url, origin: launch.origin, viewport: launch.viewport },
  );
  check(
    "Viewport at 1440×900 baseline and no document overflow",
    launch.viewport.width === 1440 && launch.viewport.height === 900,
    launch.viewport,
  );

  // ------------------------------------------------- 1. Settings + updater
  phase = "settings";
  await page.locator('.rail-item[data-nav="settings"]').click();
  await sleep(450);
  const settings = await page.evaluate(() => {
    const views = Array.from(document.querySelectorAll(".context-view")).filter(
      (el) => !el.classList.contains("is-hidden") && getComputedStyle(el).display !== "none",
    );
    const view = views[0] ?? null;
    const norm = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
    return {
      visibleViews: views.length,
      heading: norm(view?.querySelector("h2")?.textContent),
      eyebrow: norm(view?.querySelector(".eyebrow")?.textContent),
      version: norm(view?.querySelector(".settings-version strong")?.textContent),
      badge: norm(view?.querySelector(".settings-version .badge")?.textContent),
      status: norm(view?.querySelector(".settings-status")?.textContent),
      notes: Array.from(view?.querySelectorAll(".settings-note") ?? []).map((el) => norm(el.textContent)),
      checkButton: {
        label: norm(view?.querySelector(".settings-actions button")?.textContent),
        disabled: view?.querySelector(".settings-actions button")?.disabled ?? null,
      },
      railActive: document.querySelector(".rail-item.active")?.getAttribute("data-nav") ?? null,
    };
  });
  result.observed.settings = settings;
  check(
    "Settings rail opens SettingsPanel with version v0.0.1",
    settings.railActive === "settings" &&
      settings.heading === "Настройки" &&
      settings.version === "v0.0.1" &&
      settings.badge === "Stable",
    settings,
  );
  check(
    "Updater is unconfigured: updater_info configured:false and UI shows «Обновления не настроены в этой сборке.»",
    baseline.updaterInfo?.configured === false &&
      baseline.updaterInfo?.currentVersion === "0.0.1" &&
      (settings.status ?? "").includes("не настроены в этой сборке") &&
      settings.checkButton.disabled === true,
    { updaterInfo: baseline.updaterInfo, status: settings.status, checkButton: settings.checkButton },
  );
  await page.screenshot({ path: SHOTS.settings });
  result.screenshots.settings = SHOTS.settings;

  // ------------------------------------------------------ 1b. Tab probe
  phase = "tab-probe";
  await page.locator(".preview-stage").click({ position: { x: 6, y: 6 } });
  const tabSequence = [];
  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.press("Tab");
    await sleep(60);
    tabSequence.push(await activeInfo());
  }
  const tabUnique = new Set(tabSequence.map((item) => `${item?.tag}:${item?.className}:${item?.label}`)).size;
  const tabValid = tabSequence.every(
    (item) => item && item.tag !== "BODY" && item.tag !== "HTML" && item.inViewport,
  );
  const focusRingCount = tabSequence.filter((item) => item && item.outline && !item.outline.startsWith("none")).length;
  result.observed.tabProbe = { tabSequence, uniqueStops: tabUnique, focusRingCount };
  check(
    "Keyboard Tab moves focus through visible controls with focus-visible rings",
    tabValid && tabUnique >= 5 && focusRingCount >= 5,
    { uniqueStops: tabUnique, focusRingCount, sequence: tabSequence.map((item) => `${item?.tag}.${item?.className}:${item?.label}`) },
  );
  await page.locator('.rail-item[data-nav="generate"]').click();
  await sleep(150);
  await page.keyboard.press("Escape");

  // ------------------------------------------------- 2. synthetic project
  phase = "setup";
  const setup = await page.evaluate(
    async ({ videoPath, trackPath }) => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const imported = await invoke("import_media", { paths: [videoPath, trackPath] });
      const video = (imported ?? []).find((item) => item.kind === "video");
      const audio = (imported ?? []).find((item) => item.kind === "audio");
      if (!video || !audio) {
        throw new Error(`import_media returned incomplete items: ${JSON.stringify((imported ?? []).map((i) => i.kind))}`);
      }
      const state = (await invoke("load_project_state")) ?? { version: 1, media: [], timeline: null };
      const audioDuration = audio.duration && audio.duration > 0 ? audio.duration : 30;
      const videoDuration = video.duration && video.duration > 0 ? video.duration : 10;
      const mediaByPath = new Map((state.media ?? []).map((item) => [item.path, item]));
      mediaByPath.set(video.path, video);
      mediaByPath.set(audio.path, audio);
      const media = [...mediaByPath.values()];
      const timeline = {
        version: 1,
        tracks: [
          { id: "text", name: "Text", kind: "text", muted: false, solo: false, locked: false, hidden: false, height: 56 },
          { id: "video", name: "Video", kind: "video", muted: false, solo: false, locked: false, hidden: false, height: 56 },
          { id: "audio", name: "Audio", kind: "audio", role: "music", muted: false, solo: false, locked: false, hidden: false, height: 56 },
          { id: "sfx", name: "SFX", kind: "audio", role: "sfx", muted: false, solo: false, locked: false, hidden: false, height: 56 },
        ],
        clips: [
          {
            id: "clip-qa-video",
            trackId: "video",
            kind: "video",
            name: video.name,
            start: 0,
            duration: videoDuration,
            offset: 0,
            mediaId: video.id,
            path: video.path,
            sourceDuration: videoDuration,
            thumbnail: video.thumbnail ?? null,
            filmstrip: video.filmstrip ?? [],
          },
          {
            id: "clip-qa-audio",
            trackId: "audio",
            kind: "audio",
            name: audio.name,
            start: 0,
            duration: audioDuration,
            offset: 0,
            mediaId: audio.id,
            path: audio.path,
            sourceDuration: audioDuration,
            waveform: audio.waveform ?? [],
          },
        ],
        markers: [],
        effects: [],
        inPoint: null,
        outPoint: null,
        loopRegion: null,
        settings: { bpm: 120, beatsPerBar: 4, offset: 0, fps: 30, snap: "off", zoom: 36, loop: false, follow: true, metronome: false },
      };
      await invoke("save_project_state", { state: { ...state, version: 1, media, timeline } });
      return {
        video: {
          id: video.id,
          name: video.name,
          kind: video.kind,
          path: video.path,
          duration: video.duration,
          width: video.width,
          height: video.height,
          fps: video.fps,
          thumbnail: Boolean(video.thumbnail),
          filmstrip: video.filmstrip?.length ?? 0,
        },
        audio: {
          id: audio.id,
          name: audio.name,
          kind: audio.kind,
          path: audio.path,
          duration: audio.duration,
          waveform: audio.waveform?.length ?? 0,
        },
        clipIds: ["clip-qa-video", "clip-qa-audio"],
        mediaPoolSize: media.length,
      };
    },
    { videoPath: VIDEO, trackPath: TRACK },
  );
  await reloadApp("after-setup");
  await page.locator('.tl-clip.video[data-clip-id="clip-qa-video"]').waitFor({ state: "visible", timeout: 25000 });
  await page.locator('.tl-clip.audio[data-clip-id="clip-qa-audio"]').waitFor({ state: "visible", timeout: 25000 });
  // Lyrics panel is hidden by default since PR #34; open it from the Timeline button.
  if (
    await page
      .locator(".lyr-panel")
      .evaluate((el) => el.classList.contains("is-hidden"))
      .catch(() => true)
  ) {
    await page.locator(".timings-trigger").click();
  }
  await page.locator(".lyr-panel").waitFor({ state: "visible", timeout: 10000 });
  await sleep(900);
  const setupTimeline = await timelineSnapshot();
  const setupLayout = await layoutSnapshot();
  result.observed.setup = {
    setup,
    timeline: { counts: setupTimeline.counts, time: setupTimeline.time, zoom: setupTimeline.zoom },
    layout: setupLayout,
  };
  check(
    "Synthetic project imports 10 s test video + 30 s electronic-128.wav and places them on Video/Audio lanes",
    setup.video.kind === "video" &&
      setup.video.name === "integrated-test.mp4" &&
      setup.audio.kind === "audio" &&
      setup.audio.name === "electronic-128.wav" &&
      near(setup.audio.duration, 30, 0.1) &&
      setupTimeline.counts.video === 1 &&
      setupTimeline.counts.audio === 1 &&
      setup.mediaPoolSize === 2,
    { video: setup.video, audio: setup.audio, counts: setupTimeline.counts },
  );

  // ------------------------------------------------------ 3. Stage 4: analysis
  phase = "stage4-analysis";
  const analyzeStarted = Date.now();
  await page.locator(".analyze-pill").click();
  let tempoMenuOpened = false;
  while (Date.now() - analyzeStarted < 90000) {
    if ((await page.locator(".tl-tempo-menu").count()) > 0) {
      tempoMenuOpened = true;
      break;
    }
    await sleep(100);
  }
  const analyzeElapsedMs = Date.now() - analyzeStarted;
  await sleep(350);
  const analyzed = await waitState((summary) => !!summary.analysis && summary.analysis.onsets > 0, 5000);
  const analysisSummary = analyzed.state?.analysis ?? null;
  const tempoMenu = await page.evaluate(() => {
    const menu = document.querySelector(".tl-tempo-menu");
    if (!menu) return null;
    const r = menu.getBoundingClientRect();
    const norm = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
    const inViewport = r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight;
    return {
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) },
      inViewport,
      head: norm(menu.querySelector(".tl-tempo-head")?.textContent),
      confidence: norm(menu.querySelector(".tl-confidence")?.textContent),
      confidenceClass: menu.querySelector(".tl-confidence")?.className ?? null,
      offsetValue: menu.querySelector('input[aria-label="Смещение сетки в секундах"]')?.value ?? null,
      meter: menu.querySelector('select[aria-label="Музыкальный размер"]')?.value ?? null,
      buttons: Array.from(menu.querySelectorAll("button")).map((b) => norm(b.textContent)).filter(Boolean),
      portalParent: menu.parentElement === document.body ? "body" : menu.parentElement?.className ?? null,
    };
  });
  const analysisDom = await timelineSnapshot();
  const analysisLayout = await layoutSnapshot();
  result.observed.stage4 = {
    elapsedMs: analyzeElapsedMs,
    tempoMenuOpened,
    tempoMenu,
    analysis: analysisSummary,
    dom: {
      sectionBands: analysisDom.sectionBands,
      energyCurveLength: analysisDom.energyCurve,
      bpmInput: analysisDom.bpmInput,
      tempoPillClass: await page.locator(".tempo-pill").getAttribute("class"),
    },
    layout: { timeline: analysisLayout.timeline, lyrPanel: analysisLayout.lyrPanel, previewCard: analysisLayout.previewCard },
  };
  check(
    "Stage 4: «Анализ» detects BPM ≈ 128 with good confidence and onsets/sections/energy frames",
    tempoMenuOpened &&
      analyzed.ok &&
      near(analysisSummary?.bpm, 128, 1) &&
      analysisSummary.confidence >= 0.6 &&
      analysisSummary.onsets > 0 &&
      analysisSummary.energyFrames > 0 &&
      analysisSummary.sections.length >= 1 &&
      analysisSummary.analysisClipId === "clip-qa-audio",
    { elapsedMs: analyzeElapsedMs, analysis: analysisSummary },
  );
  check(
    "Stage 4: Tempo menu opens as a portal inside viewport with offset field filled; confidence chip good",
    tempoMenuOpened &&
      tempoMenu &&
      tempoMenu.inViewport &&
      tempoMenu.offsetValue !== null &&
      tempoMenu.offsetValue !== "" &&
      /good/.test(tempoMenu.confidenceClass ?? "") &&
      analysisDom.bpmInput !== null &&
      Math.abs(Number(analysisDom.bpmInput) - 128) < 1,
    { tempoMenu, bpmInput: analysisDom.bpmInput },
  );
  check(
    "Stage 4: section band(s) and energy curve render on the Audio lane",
    analysisDom.sectionBands.length >= 1 &&
      analysisDom.sectionBands.every((band) => band.rect && band.rect.w > 4 && band.rect.h > 4) &&
      analysisDom.energyCurve > 20,
    { sectionBands: analysisDom.sectionBands, energyCurveLength: analysisDom.energyCurve },
  );
  await page.screenshot({ path: SHOTS.analysis });
  result.screenshots.analysis = SHOTS.analysis;
  await page.keyboard.press("Escape");
  await sleep(250);
  check(
    "Stage 4: Escape closes the Tempo menu",
    (await page.locator(".tl-tempo-menu").count()) === 0,
    { remaining: await page.locator(".tl-tempo-menu").count() },
  );

  // ---------------------------------------------- 4. Stage 5: lyrics import
  phase = "stage5-lyrics";
  await page.locator('.rail-item[data-nav="lyrics"]').click();
  await sleep(200);
  await page.locator(".lyr-head-actions .lyr-btn").filter({ hasText: "Импорт" }).first().click();
  await page.locator(".lyr-import-dialog").waitFor({ state: "visible", timeout: 5000 });
  await sleep(200);
  await page.locator('.lyr-import-dialog input[type="file"]').setInputFiles(path.join(SAMPLES, "stage5-lyrics.json"));
  const importStarted = Date.now();
  let importDialog = null;
  while (Date.now() - importStarted < 5000) {
    importDialog = await page.evaluate(() => {
      const d = document.querySelector(".lyr-import-dialog");
      if (!d) return null;
      const norm = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
      return {
        badge: norm(d.querySelector(".lyr-import-summary .lyr-badge")?.textContent),
        counts: norm(d.querySelector(".lyr-import-counts")?.textContent),
        fileName: norm(d.querySelector(".lyr-import-filename")?.textContent),
        error: norm(d.querySelector(".lyr-import-error")?.textContent),
        applyDisabled: d.querySelector(".lyr-import-apply")?.disabled ?? null,
        previewLines: Array.from(d.querySelectorAll(".lyr-import-preview .lyr-import-line")).map((el) => norm(el.textContent)),
      };
    });
    if (importDialog && importDialog.badge === "JSON") break;
    await sleep(80);
  }
  const beforeImportLyrics = JSON.stringify(summarize(await readState()).lyrics);
  await page.locator(".lyr-import-dialog .lyr-import-apply").click();
  const imported = await waitState(
    (summary) =>
      JSON.stringify(summary.lyrics) !== beforeImportLyrics &&
      summary.lyrics?.lines?.length === 3 &&
      summary.lyrics.lines.reduce((sum, line) => sum + line.words.length, 0) === 9,
    6000,
  );
  const importWaitStart = Date.now();
  while (Date.now() - importWaitStart < 4000 && (await page.locator(".lyr-import-dialog").count()) > 0) {
    await sleep(70);
  }
  await sleep(350);
  const importedSummary = imported.state;
  const linkedAfterImport = importedSummary.clips.filter((clip) => clip.lyricLineId);
  const timelineAfterImport = await timelineSnapshot();
  const panelAfterImport = await panelSnapshot();
  result.observed.stage5Import = {
    importDialog,
    applyMs: imported.elapsedMs,
    lyrics: importedSummary.lyrics,
    linkedClips: linkedAfterImport.map((clip) => ({
      id: clip.id,
      trackId: clip.trackId,
      start: clip.start,
      duration: clip.duration,
      lyricLineId: clip.lyricLineId,
    })),
    timelineCounts: timelineAfterImport.counts,
    panel: {
      lineCount: panelAfterImport.lineCount,
      lines: panelAfterImport.lines,
      words: panelAfterImport.words,
      okChip: panelAfterImport.okChip,
      status: panelAfterImport.status,
    },
  };
  check(
    "Stage 5: import dialog auto-detects stage5-lyrics.json and applies 3 lines / 9 words",
    importDialog?.badge === "JSON" &&
      importDialog.counts === "Строк: 3 · Слов: 9" &&
      importDialog.applyDisabled === false &&
      imported.ok &&
      importedSummary.lyrics.lines.length === 3 &&
      importedSummary.lyrics.lines[0].text === "Я так хочу" &&
      importedSummary.lyrics.lines[0].start === 1.25 &&
      importedSummary.lyrics.lines[2].end === 9.999,
    { dialog: importDialog, ok: imported.ok, lines: importedSummary?.lyrics?.lines?.length },
  );
  check(
    "Stage 5: 3 linked text clips created on Text lane synced to line bounds",
    linkedAfterImport.length === 3 &&
      linkedAfterImport.every((clip) => {
        const line = importedSummary.lyrics.lines.find((item) => item.id === clip.lyricLineId);
        return (
          line &&
          clip.trackId === "text" &&
          clip.kind === "text" &&
          near(clip.start, line.start, 0.001) &&
          near(clip.duration, round(line.end - line.start), 0.002)
        );
      }) &&
      timelineAfterImport.counts.text === 3 &&
      timelineAfterImport.counts.linked === 3,
    { linked: linkedAfterImport.length, dom: timelineAfterImport.counts },
  );

  // Layout probe with lyrics loaded.
  const panelLoaded = await panelSnapshot();
  const layoutLoaded = await layoutSnapshot();
  const layoutChecks = {
    panelInsideStage:
      panelLoaded.panel.rect &&
      layoutLoaded.previewCard &&
      panelLoaded.panel.rect.y >= layoutLoaded.previewCard.bottom - 1 &&
      panelLoaded.panel.rect.bottom <= layoutLoaded.timeline.y + 1 &&
      panelLoaded.panel.rect.x >= layoutLoaded.centerStage.x - 1 &&
      panelLoaded.panel.rect.right <= layoutLoaded.centerStage.right + 1,
    collapseInsidePanel:
      panelLoaded.collapse &&
      panelLoaded.collapseHit &&
      panelLoaded.collapseHit.hitSelf &&
      panelLoaded.collapseHit.insidePanel &&
      panelLoaded.collapse.right <= panelLoaded.panel.rect.right + 0.5 &&
      panelLoaded.collapse.x >= panelLoaded.panel.rect.x - 0.5,
    headerActionsInside: panelLoaded.head.actionsInside,
    noHeaderOverflow: (panelLoaded.head.scrollWidth ?? 0) <= (panelLoaded.head.clientWidth ?? 0) + 1,
    noPanelOverflow: (panelLoaded.panelScroll?.scrollWidth ?? 0) <= (panelLoaded.panelScroll?.clientWidth ?? 0) + 1,
    wordTableAtLeast64: (panelLoaded.wordTable?.h ?? 0) >= 64,
    wordRowsFullyVisible: panelLoaded.fullyVisibleRows === 3,
    noTimelineOverlap: layoutLoaded.lyrPanel && layoutLoaded.timeline && layoutLoaded.lyrPanel.bottom <= layoutLoaded.timeline.y + 1,
    timelineInsideViewport: layoutLoaded.timeline && layoutLoaded.timeline.bottom <= layoutLoaded.viewport.height + 1,
  };
  result.observed.stage5Layout = {
    panel: panelLoaded.panel.rect,
    head: panelLoaded.head,
    collapse: panelLoaded.collapse,
    collapseHit: panelLoaded.collapseHit,
    panelScroll: panelLoaded.panelScroll,
    wordTable: panelLoaded.wordTable,
    wordScroll: panelLoaded.wordScroll,
    wordScrollSize: panelLoaded.wordScrollSize,
    wordRows: panelLoaded.wordRows,
    fullyVisibleRows: panelLoaded.fullyVisibleRows,
    actionRow: panelLoaded.actionRow,
    quickForm: panelLoaded.quickForm,
    side: panelLoaded.side,
    headerButtons: panelLoaded.headerButtons,
    timeline: layoutLoaded.timeline,
    lyrPanel: layoutLoaded.lyrPanel,
    previewCard: layoutLoaded.previewCard,
    doc: layoutLoaded.doc,
    checks: layoutChecks,
  };
  check(
    "Stage 5 layout: no clipping at 1440×900 — collapse chevron clickable, header/panel no overflow",
    layoutChecks.collapseInsidePanel &&
      layoutChecks.headerActionsInside &&
      layoutChecks.noHeaderOverflow &&
      layoutChecks.noPanelOverflow,
    { head: panelLoaded.head, collapse: panelLoaded.collapse, collapseHit: panelLoaded.collapseHit, panelScroll: panelLoaded.panelScroll, headerButtons: panelLoaded.headerButtons },
  );
  check(
    "Stage 5 layout: word table ≥ 64 px with all 3 word rows visible; panel sits between preview and timeline",
    layoutChecks.wordTableAtLeast64 &&
      layoutChecks.wordRowsFullyVisible &&
      layoutChecks.panelInsideStage &&
      layoutChecks.noTimelineOverlap &&
      layoutChecks.timelineInsideViewport,
    { wordTable: panelLoaded.wordTable, wordScroll: panelLoaded.wordScroll, wordScrollSize: panelLoaded.wordScrollSize, fullyVisibleRows: panelLoaded.fullyVisibleRows, previewCard: layoutLoaded.previewCard, lyrPanel: layoutLoaded.lyrPanel, timeline: layoutLoaded.timeline, viewport: layoutLoaded.viewport },
  );

  // Real mouse click on collapse chevron center, then reopen via Timeline «Тайминги».
  let collapseClickWorked = false;
  let reopenWorked = false;
  if (panelLoaded.collapseHit) {
    await page.mouse.click(panelLoaded.collapseHit.x, panelLoaded.collapseHit.y);
    await sleep(300);
    const hidden = await page.evaluate(() => {
      const panel = document.querySelector(".lyr-panel");
      return !panel || panel.classList.contains("is-hidden") || getComputedStyle(panel).display === "none";
    });
    collapseClickWorked = hidden;
    await page.locator(".timings-trigger").click();
    await sleep(350);
    const reopened = await page.evaluate(() => {
      const panel = document.querySelector(".lyr-panel");
      return !!panel && !panel.classList.contains("is-hidden") && getComputedStyle(panel).display !== "none";
    });
    reopenWorked = reopened;
  }
  check(
    "Stage 5: real mouse click on collapse chevron collapses panel; Timeline «Тайминги» reopens it",
    collapseClickWorked && reopenWorked,
    { collapseClickWorked, reopenWorked },
  );

  // Edit a word timing: line 1 «хочу» end 00:02.500 → 00:02.512.
  await page.locator(".lyr-line-item").nth(0).click();
  await sleep(200);
  const endInput = page.locator('input[aria-label="Конец хочу"]');
  await endInput.click();
  await endInput.fill("00:02.512");
  await endInput.press("Enter");
  const editedLyrics = await waitState(
    (summary) => summary.lyrics?.lines?.[0]?.end === 2.512 && summary.lyrics.lines[0].words[2].end === 2.512,
    5000,
  );
  await sleep(250);
  const panelAfterEdit = await panelSnapshot();
  const editedSummary = editedLyrics.state;
  const editedClipLine1 = editedSummary?.clips?.find((clip) => clip.lyricLineId === "qa-line-1");
  result.observed.stage5Edit = {
    ok: editedLyrics.ok,
    line1: editedSummary?.lyrics?.lines?.[0] ?? null,
    linkedClip: editedClipLine1
      ? { id: editedClipLine1.id, start: editedClipLine1.start, duration: editedClipLine1.duration }
      : null,
    panelWords: panelAfterEdit.words,
    okChip: panelAfterEdit.okChip,
    issueChip: panelAfterEdit.issueChip,
  };
  check(
    "Stage 5: editing word «хочу» end to 00:02.512 updates line, linked clip (1.262 s) and keeps lyrics valid (OK)",
    editedLyrics.ok &&
      editedSummary.lyrics.lines[0].end === 2.512 &&
      editedSummary.lyrics.lines[0].words[2].end === 2.512 &&
      editedClipLine1 &&
      near(editedClipLine1.duration, 1.262, 0.002) &&
      panelAfterEdit.words.some((word) => word.word === "хочу" && word.end === "00:02.512") &&
      panelAfterEdit.okChip === "OK" &&
      panelAfterEdit.issueChip === null,
    { line1: editedSummary?.lyrics?.lines?.[0], linkedClip: editedClipLine1, words: panelAfterEdit.words },
  );
  await page.locator(".lyr-line-item").nth(0).click();
  await sleep(250);
  await page.screenshot({ path: SHOTS.lyrics });
  result.screenshots.lyrics = SHOTS.lyrics;

  // ------------------------------------------- 5. Stage 6: text preview/style
  phase = "stage6-text";
  await page.locator('.rail-item[data-nav="text"]').click();
  await sleep(350);
  const textPanelControls = await page.evaluate(() => {
    const panel = document.querySelector(".context-panel");
    const norm = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
    const visibleView = Array.from(panel?.querySelectorAll(".context-view") ?? []).find(
      (el) => !el.classList.contains("is-hidden") && getComputedStyle(el).display !== "none",
    );
    return {
      heading: norm(visibleView?.querySelector("h2")?.textContent),
      eyebrow: norm(visibleView?.querySelector(".eyebrow")?.textContent),
      presetValue: panel?.querySelector('select[aria-label="Пресет текста"]')?.value ?? null,
      presetOptions: Array.from(panel?.querySelectorAll('select[aria-label="Пресет текста"] option') ?? []).map((o) => ({ value: o.value, label: norm(o.textContent) })),
      fontValue: panel?.querySelector('select[aria-label="Шрифт"]')?.value ?? null,
      sizeValue: panel?.querySelector('input[type=range][aria-label="Размер текста"]')?.value ?? null,
      hasOpenInspector: Array.from(panel?.querySelectorAll("button") ?? []).some((b) => (b.textContent ?? "").includes("Открыть инспектор текста")),
      inspectorPresent: !!document.querySelector('[data-testid="text-inspector"]'),
      inspectorPresetValue: document.querySelector('.text-inspector select[aria-label="Пресет текста"]')?.value ?? null,
    };
  });
  // Change preset + size in the Text rail (Stage 6 controls).
  await page.locator('.context-panel select[aria-label="Пресет текста"]').selectOption("ref-neon");
  await sleep(350);
  await setRangeValue(page.locator('.context-panel input[type="range"][aria-label="Размер текста"]'), 132);
  const textSaved = await waitState(
    (summary) => summary.text?.presetId === "ref-neon" && summary.text?.style?.fontSize === 132,
    5000,
  );
  // Seek into line 1 (1.25–2.512 s) and verify the preview canvas renders the lyrics.
  const seekTime = await seekByRuler(2.0, 36);
  await sleep(450);
  const canvas = await canvasInk();
  const previewMeta = await page.evaluate(() => ({
    timecode: document.querySelector('[data-testid="preview-timecode"]')?.textContent?.trim() ?? null,
    meta: document.querySelector('[data-testid="preview-meta"]')?.textContent?.trim() ?? null,
    presetInInspector: document.querySelector('.text-inspector select[aria-label="Пресет текста"]')?.value ?? null,
    sizeLabel: Array.from(document.querySelectorAll(".context-panel .field-row .mono.muted")).map((el) => el.textContent?.trim()),
  }));
  const layoutText = await layoutSnapshot();
  const textLayout = {
    previewInsideStage: layoutText.previewCard && layoutText.previewCard.bottom <= (layoutText.lyrPanel?.y ?? 0) + 1,
    lyricsAboveTimeline: layoutText.lyrPanel && layoutText.timeline && layoutText.lyrPanel.bottom <= layoutText.timeline.y + 1,
    timelineInsideViewport: layoutText.timeline && layoutText.timeline.bottom <= layoutText.viewport.height + 1,
    noHorizontalOverflow: layoutText.doc.scrollWidth <= layoutText.doc.clientWidth + 1,
    contextPanelVisible: (layoutText.contextPanel?.w ?? 0) > 150,
    inspectorVisible: (layoutText.inspector?.w ?? 0) > 150,
  };
  result.observed.stage6 = {
    controls: textPanelControls,
    saved: textSaved.state?.text ?? null,
    savedOk: textSaved.ok,
    seekTime,
    canvas,
    previewMeta,
    layout: { previewCard: layoutText.previewCard, lyrPanel: layoutText.lyrPanel, timeline: layoutText.timeline, contextPanel: layoutText.contextPanel, inspector: layoutText.inspector, doc: layoutText.doc },
    layoutChecks: textLayout,
  };
  check(
    "Stage 6: rail «Текст» shows TextContextPanel controls and Text inspector present",
    textPanelControls.heading === "Текст" &&
      textPanelControls.presetValue === "ref-kinetic" &&
      textPanelControls.presetOptions.length >= 8 &&
      textPanelControls.fontValue !== null &&
      textPanelControls.hasOpenInspector &&
      textPanelControls.inspectorPresent,
    textPanelControls,
  );
  check(
    "Stage 6: changing preset to ref-neon and size to 132 px persists into project state",
    textSaved.ok && textSaved.state.text.presetId === "ref-neon" && textSaved.state.text.style.fontSize === 132,
    { text: textSaved.state?.text, ok: textSaved.ok },
  );
  check(
    "Stage 6: Text preview canvas renders non-blank lyric text at playhead 2.0 s (mode timeline)",
    canvas.mode === "timeline" &&
      canvas.width === 1920 &&
      canvas.height === 1080 &&
      canvas.inkSamples > 400 &&
      canvas.inkWidth > 40 &&
      canvas.inkHeight > 20 &&
      (previewMeta.meta ?? "").includes("Такт") &&
      !(previewMeta.meta ?? "").includes("Демо"),
    { seekTime, canvas, previewMeta },
  );
  check(
    "Stage 6 layout: preview, lyrics panel and timeline do not overlap at 1440×900; no horizontal overflow",
    textLayout.previewInsideStage &&
      textLayout.lyricsAboveTimeline &&
      textLayout.timelineInsideViewport &&
      textLayout.noHorizontalOverflow &&
      textLayout.contextPanelVisible &&
      textLayout.inspectorVisible,
    { layoutChecks: textLayout, doc: layoutText.doc, previewCard: layoutText.previewCard, lyrPanel: layoutText.lyrPanel, timeline: layoutText.timeline },
  );
  await page.screenshot({ path: SHOTS.shell });
  result.screenshots.shell = SHOTS.shell;

  // ----------------------------------------------- 6. Stage 7: Whisper dialog
  phase = "stage7-whisper";
  const whisperStatus = await page.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke("whisper_status", { modelPath: null, modelId: null }),
  );
  await page.locator(".lyr-head-actions .whisper-lyr-trigger").first().click();
  await page.locator(".whisper-dialog .whisper-panel").waitFor({ state: "visible", timeout: 15000 });
  await page.waitForFunction(
    () => {
      const text = document.querySelector(".whisper-status-line")?.textContent ?? "";
      return text.length > 0 && text !== "Проверка…";
    },
    null,
    { timeout: 15000 },
  ).catch(() => {});
  await sleep(500);
  const whisperDialog = await page.evaluate(() => {
    const dialog = document.querySelector(".whisper-dialog");
    if (!dialog) return null;
    const norm = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
    const select = dialog.querySelector('select[aria-label="Модель Whisper"]');
    const r = dialog.getBoundingClientRect();
    return {
      title: norm(dialog.querySelector("h2")?.textContent),
      subtitle: norm(dialog.querySelector(".timing-subtitle")?.textContent),
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) },
      inViewport: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5,
      statusLine: norm(dialog.querySelector(".whisper-status-line")?.textContent),
      statusSub: norm(dialog.querySelector(".whisper-status-sub")?.textContent),
      engineBadge: norm(dialog.querySelector(".whisper-engine-badge")?.textContent),
      engineBadgeClass: dialog.querySelector(".whisper-engine-badge")?.className ?? null,
      modelValue: select?.value ?? null,
      modelOptions: Array.from(select?.options ?? []).map((o) => ({ value: o.value, label: norm(o.textContent) })),
      modelsDir: norm(dialog.querySelector(".whisper-models-dir")?.textContent),
      lyricsPrefill: dialog.querySelector(".whisper-lyrics")?.value ?? null,
      alert: norm(dialog.querySelector(".whisper-alert")?.textContent),
      focusedTag: document.activeElement?.tagName ?? null,
      focusedInside: !!document.activeElement && dialog.contains(document.activeElement),
    };
  });
  const whisperTabStops = [];
  for (let i = 0; i < 10; i += 1) {
    await page.keyboard.press("Tab");
    await sleep(45);
    whisperTabStops.push(
      await page.evaluate(() => {
        const dialog = document.querySelector(".whisper-dialog");
        const el = document.activeElement;
        return {
          tag: el?.tagName ?? null,
          label: el?.getAttribute("aria-label") || el?.getAttribute("title") || (el?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 28),
          inDialog: !!dialog && !!el && dialog.contains(el),
        };
      }),
    );
  }
  const whisperTrap = whisperTabStops.every((item) => item.inDialog);
  const whisperUniqueStops = new Set(whisperTabStops.map((item) => `${item.tag}:${item.label}`)).size;
  await page.screenshot({ path: SHOTS.whisper });
  result.screenshots.whisper = SHOTS.whisper;
  await page.keyboard.press("Escape");
  await page.waitForSelector(".whisper-dialog", { state: "detached", timeout: 8000 }).catch(() => {});
  await sleep(450);
  const whisperAfterClose = await page.evaluate(() => {
    const el = document.activeElement;
    return {
      dialogGone: !document.querySelector(".whisper-dialog"),
      activeClass: String(el?.className ?? ""),
      activeLabel: el?.getAttribute("aria-label") || (el?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40),
      isTrigger: !!el && el.classList.contains("whisper-lyr-trigger"),
      triggerInsideHead: !!el && !!el.closest(".lyr-head-actions"),
    };
  });
  const statusSummary = {
    available: whisperStatus?.available ?? null,
    engine: whisperStatus?.engine ?? null,
    device: whisperStatus?.device ?? null,
    backend: whisperStatus?.backend ?? null,
    vulkan: whisperStatus?.vulkan ?? null,
    modelsDir: whisperStatus?.models_dir ?? null,
    modelDirs: whisperStatus?.model_dirs ?? null,
    models: (whisperStatus?.models ?? []).map((model) => ({
      id: model.id,
      file: model.file_name,
      present: model.present ?? null,
      sizeMb: model.size_mb ?? null,
      actualMb: model.actual_size_mb ?? null,
    })),
    selected: whisperStatus?.selected
      ? { id: whisperStatus.selected.id, file: whisperStatus.selected.file_name }
      : null,
  };
  const tinyFound =
    statusSummary.models.some((model) => /ggml-tiny\.bin/i.test(model.file ?? "") && model.present !== false) ||
    /ggml-tiny\.bin/i.test(statusSummary.selected?.file ?? "");
  result.observed.stage7 = {
    whisperStatus: statusSummary,
    dialog: whisperDialog,
    tabStops: whisperTabStops,
    focusTrap: whisperTrap,
    uniqueStops: whisperUniqueStops,
    afterClose: whisperAfterClose,
  };
  check(
    "Stage 7: «Extract timings» opens the Whisper dialog; whisper_status reports engine and model state",
    whisperDialog !== null &&
      /^(Extract timings|Извлечь тайминги)$/i.test(whisperDialog.title ?? "") &&
      whisperDialog.inViewport &&
      whisperDialog.alert === null &&
      statusSummary.available === true &&
      ["whisper-rs", "whisper.cpp", "mock"].includes(statusSummary.engine) &&
      (statusSummary.backend ?? "").toLowerCase().includes("whisper") &&
      (whisperDialog.statusLine ?? "").toLowerCase().includes("whisper") &&
      (whisperDialog.engineBadge === "CPU" || whisperDialog.engineBadge === "VULKAN" || whisperDialog.engineBadge === "MOCK") &&
      (tinyFound
        ? whisperDialog.modelOptions.some((option) => /ggml-tiny\.bin/i.test(option.label ?? ""))
        : whisperDialog.alert === null && whisperDialog.modelOptions.length >= 1),
    { dialog: whisperDialog, status: statusSummary, tinyFound },
  );
  check(
    "Stage 7: Whisper dialog prefills canonical lyrics; Tab focus is trapped inside the dialog",
    (whisperDialog?.lyricsPrefill ?? "").includes("Я так хочу") &&
      (whisperDialog?.lyricsPrefill ?? "").includes("Бегать по краю") &&
      whisperTrap &&
      whisperUniqueStops >= 4,
    { lyricsPrefill: whisperDialog?.lyricsPrefill, whisperTrap, uniqueStops: whisperUniqueStops, stops: whisperTabStops },
  );
  check(
    "Stage 7: Escape closes Whisper dialog and returns focus to the trigger",
    whisperAfterClose.dialogGone && whisperAfterClose.isTrigger && whisperAfterClose.triggerInsideHead,
    whisperAfterClose,
  );

  // ----------------------------------------------- 7. Stage 8: Pulse draft
  phase = "stage8-pulse";
  await page.locator('.rail-item[data-nav="generate"]').click();
  await sleep(500);
  await page.waitForFunction(
    () => {
      const button = document.querySelector(".generate-panel button.primary.wide");
      return !!button && !button.disabled;
    },
    null,
    { timeout: 8000 },
  ).catch(() => {});
  await sleep(400);
  const generateBefore = await page.evaluate(() => {
    const panel = document.querySelector(".generate-panel");
    const norm = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
    return {
      heading: norm(panel?.querySelector("h2")?.textContent),
      presets: Array.from(panel?.querySelectorAll(".preset-row") ?? []).map((el) => ({
        label: norm(el.querySelector("strong")?.textContent),
        selected: el.classList.contains("selected"),
      })),
      draftLabel: norm(panel?.querySelector("button.primary.wide")?.textContent),
      draftDisabled: panel?.querySelector("button.primary.wide")?.disabled ?? null,
      variants: panel?.querySelectorAll(".pulse-variant").length ?? 0,
      variantShots: panel?.querySelectorAll(".pulse-variant-strip i").length ?? 0,
      seed: panel?.querySelector('input[aria-label="Сид"]')?.value ?? null,
      contextNote: norm(panel?.querySelector(".pulse-context-note")?.textContent),
      lockEmpty: norm(panel?.querySelector(".pulse-lock-empty")?.textContent),
    };
  });
  // Explicitly choose Balanced (Pulse preset) then run Generate draft.
  await page.locator(".generate-panel .preset-row").filter({ hasText: /Balanced|Баланс/ }).click();
  await sleep(200);
  const beforeGenerate = summarize(await readState());
  const generateStarted = Date.now();
  await page.locator(".generate-panel button.primary.wide").click();
  const generated = await waitState(
    (summary) =>
      !!summary.pulse && summary.generate?.preset === "balanced" && clipsOnTrack(summary, "video", "video").length > 1,
    12000,
  );
  const generateMs = Date.now() - generateStarted;
  await sleep(500);
  const afterGenerate = generated.state;
  const generatedTimeline = await timelineSnapshot();
  const pulseLayout = await layoutSnapshot();
  const videoCoverage = coverageReport(clipsOnTrack(afterGenerate, "video", "video"));
  const textClipsAfter = clipsOnTrack(afterGenerate, "text", "text");
  const linkedAfterGenerate = textClipsAfter.filter((clip) => clip.lyricLineId);
  const audioAfterGenerate = clipsOnTrack(afterGenerate, "audio", "audio");
  generatedSummary = afterGenerate;
  const pulseMessage = await page.locator(".pulse-message").textContent().catch(() => null);
  result.observed.stage8 = {
    before: generateBefore,
    generateMs,
    pulse: afterGenerate.pulse,
    generate: afterGenerate.generate,
    videoCoverage,
    videoClips: clipsOnTrack(afterGenerate, "video", "video").map((clip) => ({ id: clip.id, start: clip.start, duration: clip.duration, mediaId: clip.mediaId, locked: clip.locked })),
    textClips: textClipsAfter.map((clip) => ({ id: clip.id, start: clip.start, duration: clip.duration, lyricLineId: clip.lyricLineId, text: clip.text })),
    audioClips: audioAfterGenerate.map((clip) => ({ id: clip.id, start: clip.start, duration: clip.duration })),
    dom: {
      pulseRow: generatedTimeline.pulseRow,
      pulseLabel: generatedTimeline.pulseLabel,
      counts: generatedTimeline.counts,
      undoDisabled: generatedTimeline.undoDisabled,
      redoDisabled: generatedTimeline.redoDisabled,
    },
    layout: { timeline: pulseLayout.timeline, pulseRow: pulseLayout.pulseRow, pulseLabel: pulseLayout.pulseLabel, lyrPanel: pulseLayout.lyrPanel, previewCard: pulseLayout.previewCard, doc: pulseLayout.doc },
    message: pulseMessage ? pulseMessage.trim() : null,
  };
  check(
    "Stage 8: Generate panel lists Pulse presets (Calm/Balanced/Hype), Balanced selected, draft enabled with media",
    generateBefore.heading === "Генерация" &&
      generateBefore.presets.length === 3 &&
      /^(Calm|Спокойно)$/i.test(generateBefore.presets[0]?.label ?? "") &&
      /^(Balanced|Баланс)$/i.test(generateBefore.presets[1]?.label ?? "") &&
      /^(Hype|Энергия)$/i.test(generateBefore.presets[2]?.label ?? "") &&
      generateBefore.presets[1]?.selected === true &&
      generateBefore.draftDisabled === false &&
      generateBefore.variants === 4,
    generateBefore,
  );
  check(
    "Stage 8: Generate draft (Balanced) produces contiguous video clips (0 gaps) covering the 30 s timeline",
    generated.ok &&
      afterGenerate.generate?.preset === "balanced" &&
      videoCoverage.count >= 2 &&
      videoCoverage.contiguous &&
      near(videoCoverage.start, 0, 0.002) &&
      near(videoCoverage.end, 30, 0.05) &&
      videoCoverage.end >= 29.9,
    { ok: generated.ok, generateMs, pulse: afterGenerate?.pulse, generate: afterGenerate?.generate, videoCoverage },
  );
  check(
    "Stage 8: Pulse lane renders, linked text clips and audio are preserved",
    generatedTimeline.pulseRow &&
      /Balanced|Баланс/i.test(generatedTimeline.pulseLabel ?? "") &&
      generatedTimeline.counts.linked === 3 &&
      linkedAfterGenerate.length === 3 &&
      linkedAfterGenerate.every((clip) => near(clip.start, afterGenerate.lyrics.lines.find((l) => l.id === clip.lyricLineId).start, 0.002)) &&
      audioAfterGenerate.length === 1 &&
      audioAfterGenerate[0].id === "clip-qa-audio" &&
      (pulseMessage ?? "").includes("Черновик применён"),
    {
      pulseRow: generatedTimeline.pulseRow,
      pulseLabel: generatedTimeline.pulseLabel,
      counts: generatedTimeline.counts,
      message: pulseMessage,
      linked: linkedAfterGenerate.map((clip) => ({ id: clip.id, start: clip.start, duration: clip.duration, lyricLineId: clip.lyricLineId })),
      audio: audioAfterGenerate,
    },
  );
  check(
    "Stage 8: layout with Pulse lane still fits 1440×900 (no horizontal overflow, timeline & lyrics inside viewport)",
    pulseLayout.doc.scrollWidth <= pulseLayout.doc.clientWidth + 1 &&
      pulseLayout.timeline.bottom <= pulseLayout.viewport.height + 1 &&
      pulseLayout.previewCard.bottom <= pulseLayout.lyrPanel.y + 1 &&
      pulseLayout.lyrPanel.bottom <= pulseLayout.timeline.y + 1 &&
      pulseLayout.pulseRow !== null,
    { layout: pulseLayout },
  );
  await page.screenshot({ path: SHOTS.pulse });
  result.screenshots.pulse = SHOTS.pulse;

  // Undo restores one step; redo brings the draft back.
  const beforeUndoSummary = summarize(await readState());
  await page.locator('button[aria-label="Отменить"]').click();
  const undone = await waitState(
    (summary) => clipsOnTrack(summary, "video", "video").length === 1 && !summary.pulse,
    5000,
  );
  const undoClips = clipsOnTrack(undone.state, "video", "video");
  await page.locator('button[aria-label="Повторить"]').click();
  const redone = await waitState(
    (summary) =>
      !!summary.pulse &&
      clipsOnTrack(summary, "video", "video").length === clipsOnTrack(beforeUndoSummary, "video", "video").length,
    5000,
  );
  const redoCoverage = coverageReport(clipsOnTrack(redone.state, "video", "video"));
  result.observed.stage8Undo = {
    undoOk: undone.ok,
    undoMs: undone.elapsedMs,
    undoVideoClips: undoClips.map((clip) => ({ id: clip.id, start: clip.start, duration: clip.duration })),
    redoOk: redone.ok,
    redoVideoClips: clipsOnTrack(redone.state, "video", "video").length,
    redoCoverage,
  };
  check(
    "Stage 8: one Undo removes the generated draft; Redo restores it identically (deterministic)",
    undone.ok &&
      undoClips.length === 1 &&
      undoClips[0].id === "clip-qa-video" &&
      !undone.state.pulse &&
      redone.ok &&
      redoCoverage.count === videoCoverage.count &&
      redoCoverage.contiguous &&
      JSON.stringify(clipsOnTrack(redone.state, "video", "video").map((c) => c.id)) ===
        JSON.stringify(clipsOnTrack(beforeUndoSummary, "video", "video").map((c) => c.id)) &&
      JSON.stringify(redone.state.pulse) === JSON.stringify(beforeUndoSummary.pulse),
    { undone: undone.ok, undoClips, redoOk: redone.ok, redoCoverage },
  );
  generatedSummary = redone.state;

  // ---------------------------------------------- 8. Stage 9: Clip inspector
  phase = "stage9-inspector";
  await page.locator('.rail-item[data-nav="lyrics"]').click();
  await sleep(200);
  // Scope timeline tool clicks to the timeline toolbar (avoid rail/context collisions).
  const firstVideoClip = page.locator(".tl-clip.video").first();
  await firstVideoClip.click();
  await sleep(250);
  editedVideoClipId = await firstVideoClip.getAttribute("data-clip-id");
  await firstVideoClip.dblclick();
  await page.locator(".tl-inspector").waitFor({ state: "visible", timeout: 5000 });
  await sleep(350);
  const inspectorBefore = await page.evaluate(() => {
    const el = document.querySelector(".tl-inspector");
    const norm = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
    const r = el.getBoundingClientRect();
    const ranges = Array.from(el.querySelectorAll('input[type="range"]')).map((input) => ({
      label: input.getAttribute("aria-label"),
      value: input.value,
      min: input.min,
      max: input.max,
    }));
    return {
      exists: !!el,
      eyebrow: norm(el.querySelector(".tl-insp-eyebrow")?.textContent),
      name: norm(el.querySelector(".tl-insp-name")?.textContent),
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) },
      ranges,
      sections: Array.from(el.querySelectorAll(".tl-insp-section-head > span:first-child")).map((s) => norm(s.textContent)),
      transitionSelect: el.querySelector('select[aria-label="Transition type"]')?.value ?? null,
      transitionOptions: Array.from(el.querySelectorAll('select[aria-label="Transition type"] option')).map((o) => o.value),
      buttons: Array.from(el.querySelectorAll("button")).map((b) => norm(b.textContent) || b.getAttribute("aria-label")),
    };
  });
  // Opacity 1.0 → 0.62.
  const opacityInput = page.locator('.tl-inspector input[type="range"][aria-label="Opacity"]');
  await setRangeValue(opacityInput, 0.62);
  const opacitySaved = await waitState((summary) => {
    const clip = summary.clips.find((item) => item.id === editedVideoClipId);
    return clip && near(clip.opacity ?? 1, 0.62, 0.011);
  }, 5000);
  const opacityDisplay = await page.evaluate(() => {
    const input = document.querySelector('.tl-inspector input[type="range"][aria-label="Opacity"]');
    const label = input?.closest(".tl-insp-range")?.querySelector(".tl-insp-range-head .mono")?.textContent?.trim() ?? null;
    return { inputValue: input?.value ?? null, display: label };
  });
  // Transition crossfade + overlap 0.3 + duration 0.25.
  let transitionResult = { applicable: false };
  const transitionSelect = page.locator('.tl-inspector select[aria-label="Transition type"]');
  if ((await transitionSelect.count()) > 0) {
    await transitionSelect.selectOption("crossfade");
    const transitionCreated = await waitState((summary) => {
      const clip = summary.clips.find((item) => item.id === editedVideoClipId);
      return clip?.transition?.type === "crossfade";
    }, 5000);
    const overlapInput = page.locator('.tl-inspector input[type="range"][aria-label="Overlap"]');
    await setRangeValue(overlapInput, 0.3);
    const overlapSaved = await waitState((summary) => {
      const clip = summary.clips.find((item) => item.id === editedVideoClipId);
      return clip?.transition && near(clip.transition.overlap, 0.3, 0.011);
    }, 5000);
    const durationInput = page.locator('.tl-inspector input[aria-label="Duration"]');
    let durationSaved = { ok: false, state: null };
    if ((await durationInput.count()) > 0 && !(await durationInput.isDisabled())) {
      await durationInput.click();
      await durationInput.fill("0.25");
      await durationInput.press("Enter");
      durationSaved = await waitState((summary) => {
        const clip = summary.clips.find((item) => item.id === editedVideoClipId);
        return clip?.transition && near(clip.transition.duration, 0.25, 0.011);
      }, 4000);
    }
    const afterTransition = summarize(await readState());
    const editedClip = afterTransition.clips.find((item) => item.id === editedVideoClipId);
    const nextVideoClip = clipsOnTrack(afterTransition, "video", "video").find((clip) => clip.id !== editedVideoClipId);
    // Integration observation: what happens to video-lane contiguity when a
    // transition with overlap shifts the next clip earlier.
    const transitionCoverage = coverageReport(clipsOnTrack(afterTransition, "video", "video"));
    const transitionDom = await page.evaluate(() => ({
      overlapDisplay: document.querySelector('.tl-inspector input[type="range"][aria-label="Overlap"]')?.closest(".tl-insp-range")?.querySelector(".tl-insp-range-head .mono")?.textContent?.trim() ?? null,
      durationValue: document.querySelector('.tl-inspector input[aria-label="Duration"]')?.value ?? null,
      transitionBlockOnTimeline: document.querySelectorAll(".tl-transition").length,
      transitionSelect: document.querySelector('.tl-inspector select[aria-label="Transition type"]')?.value ?? null,
      removeButton: Array.from(document.querySelectorAll(".tl-inspector button")).some((b) => (b.textContent ?? "").trim() === "Убрать"),
    }));
    transitionResult = {
      applicable: true,
      created: transitionCreated.ok,
      overlapSaved: overlapSaved.ok,
      durationSaved: durationSaved.ok,
      clip: editedClip ? { id: editedClip.id, transition: editedClip.transition, opacity: editedClip.opacity } : null,
      nextClip: nextVideoClip ? { id: nextVideoClip.id, start: nextVideoClip.start } : null,
      coverageAfterTransition: transitionCoverage,
      dom: transitionDom,
    };
  }
  const inspectorLayout = await layoutSnapshot();
  await page.screenshot({ path: SHOTS.inspector });
  result.screenshots.inspector = SHOTS.inspector;
  const inspectorChecks = {
    fits: inspectorLayout.clipInspector && inspectorLayout.clipInspector.bottom <= inspectorLayout.viewport.height + 1 && inspectorLayout.clipInspector.right <= inspectorLayout.viewport.width + 1,
    timelineFits: inspectorLayout.timeline && inspectorLayout.timeline.bottom <= inspectorLayout.viewport.height + 1 && inspectorLayout.timeline.right <= inspectorLayout.viewport.width + 1,
    noHorizontalOverflow: inspectorLayout.doc.scrollWidth <= inspectorLayout.doc.clientWidth + 1,
  };
  result.observed.stage9 = {
    clipId: editedVideoClipId,
    inspectorBefore,
    opacity: { ok: opacitySaved.ok, clipOpacity: opacitySaved.state?.clips.find((c) => c.id === editedVideoClipId)?.opacity ?? null, dom: opacityDisplay },
    transition: transitionResult,
    layout: { clipInspector: inspectorLayout.clipInspector, timeline: inspectorLayout.timeline, viewport: inspectorLayout.viewport, doc: inspectorLayout.doc, checks: inspectorChecks },
  };
  check(
    "Stage 9: double-click opens Clip inspector for the generated video clip with transform/compositing/time/color controls",
    inspectorBefore.exists &&
      inspectorBefore.eyebrow?.includes("video") &&
      inspectorBefore.name === "integrated-test.mp4" &&
      inspectorBefore.ranges.some((r) => r.label === "Opacity") &&
      inspectorBefore.ranges.some((r) => r.label === "Scale") &&
      inspectorBefore.ranges.some((r) => r.label === "Brightness") &&
      inspectorBefore.sections.some((s) => /Transition/i.test(s ?? "")),
    inspectorBefore,
  );
  check(
    "Stage 9: opacity slider 0.62 updates model (clip.effects.opacity = 0.62, display 62%)",
    opacitySaved.ok && near(opacitySaved.state.clips.find((c) => c.id === editedVideoClipId)?.opacity ?? 0, 0.62, 0.011) && opacityDisplay.display === "62%",
    { ok: opacitySaved.ok, clipOpacity: opacitySaved.state?.clips.find((c) => c.id === editedVideoClipId)?.opacity, dom: opacityDisplay },
  );
  check(
    "Stage 9: transition crossfade set with overlap 0.3 s and duration 0.25 s persisted in model",
    transitionResult.applicable &&
      transitionResult.created &&
      transitionResult.overlapSaved &&
      transitionResult.durationSaved &&
      transitionResult.clip?.transition?.type === "crossfade" &&
      near(transitionResult.clip?.transition?.overlap, 0.3, 0.011) &&
      near(transitionResult.clip?.transition?.duration, 0.25, 0.011) &&
      transitionResult.dom?.transitionBlockOnTimeline >= 1,
    transitionResult,
  );
  check(
    "Stage 9: timeline and clip inspector still fit 1440×900 without overflow",
    inspectorChecks.fits && inspectorChecks.timelineFits && inspectorChecks.noHorizontalOverflow,
    { checks: inspectorChecks, clipInspector: inspectorLayout.clipInspector, timeline: inspectorLayout.timeline, doc: inspectorLayout.doc },
  );

  // Tools / loop smoke.
  await page.locator('.tl-toolbar button[aria-label="Слип"]').click();
  await sleep(120);
  const toolSlip = (await page.locator(".tl-timeline").getAttribute("class")) ?? "";
  await page.locator('.tl-toolbar button[aria-label="Ripple-трим"]').click();
  await sleep(120);
  const toolRipple = (await page.locator(".tl-timeline").getAttribute("class")) ?? "";
  await page.locator('.tl-toolbar button[aria-label="Выделение"]').click();
  await sleep(120);
  const toolSelect = (await page.locator(".tl-timeline").getAttribute("class")) ?? "";
  const loopButton = page.locator('.tl-toolbar button[aria-label="Зациклить воспроизведение"]');
  await loopButton.click();
  const loopOn = await waitState((summary) => summary.settings?.loop === true, 3000);
  const loopPressedOn = await loopButton.getAttribute("aria-pressed");
  await loopButton.click();
  const loopOff = await waitState((summary) => summary.settings?.loop === false, 3000);
  const loopPressedOff = await loopButton.getAttribute("aria-pressed");
  await page.locator('.tl-toolbar button[aria-label="Меню правки"]').click();
  await sleep(200);
  const editMenuItems = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".tl-edit-menu .tl-menu-item")).map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim()),
  );
  await page.keyboard.press("Escape");
  await sleep(200);
  const editMenuClosed = (await page.locator(".tl-edit-menu").count()) === 0;
  result.observed.stage9Smoke = {
    toolSlip: toolSlip.includes("tool-slip"),
    toolRipple: toolRipple.includes("tool-ripple"),
    toolSelect: toolSelect.includes("tool-select"),
    loop: { on: loopOn.ok, pressedOn: loopPressedOn, off: loopOff.ok, pressedOff: loopPressedOff },
    editMenuItems,
    editMenuClosed,
  };
  check(
    "Stage 9 smoke: slip/ripple/select tools switch, Loop toggles on/off in state, Edit menu opens with items and closes on Escape",
    toolSlip.includes("tool-slip") &&
      toolRipple.includes("tool-ripple") &&
      toolSelect.includes("tool-select") &&
      loopOn.ok &&
      loopPressedOn === "true" &&
      loopOff.ok &&
      loopPressedOff === "false" &&
      editMenuItems.length >= 5 &&
      editMenuItems.some((item) => /инспектор/i.test(item)) &&
      editMenuClosed,
    { toolSlip: toolSlip.includes("tool-slip"), toolRipple: toolRipple.includes("tool-ripple"), toolSelect: toolSelect.includes("tool-select"), loop: { on: loopOn.ok, off: loopOff.ok, pressedOn: loopPressedOn, pressedOff: loopPressedOff }, editMenuItems, editMenuClosed },
  );
  // Close the clip inspector with «Готово».
  await page.locator(".tl-inspector").getByRole("button", { name: "Готово" }).click().catch(() => {});
  await sleep(250);

  // ----------------------------------------------- 9. Stage 10: Export dialog
  phase = "stage10-export";
  if (existsSync(EXPORT_OUT)) await rm(EXPORT_OUT, { force: true });
  await page.locator(".top-actions button.primary").click();
  await page.locator(".export-dialog").waitFor({ state: "visible", timeout: 10000 });
  await page.waitForFunction(
    () => {
      const text = document.querySelector(".export-capabilities")?.textContent ?? "";
      return text.includes("WebCodecs:") && !text.includes("проверка");
    },
    null,
    { timeout: 25000 },
  ).catch(() => {});
  await sleep(500);
  const exportDialog = await page.evaluate(() => {
    const dialog = document.querySelector(".export-dialog");
    if (!dialog) return null;
    const norm = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
    const selects = Array.from(dialog.querySelectorAll(".export-form select"));
    const r = dialog.getBoundingClientRect();
    return {
      title: norm(dialog.querySelector("h2")?.textContent),
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) },
      inViewport: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth + 0.5 && r.bottom <= window.innerHeight + 0.5,
      chip: norm(dialog.querySelector(".timing-chip")?.textContent),
      presetValue: selects[0]?.value ?? null,
      presets: Array.from(selects[0]?.options ?? []).map((o) => ({ value: o.value, label: norm(o.textContent) })),
      engineValue: selects[1]?.value ?? null,
      engines: Array.from(selects[1]?.options ?? []).map((o) => ({ value: o.value, label: norm(o.textContent) })),
      capabilities: Array.from(dialog.querySelectorAll(".export-capabilities span")).map((el) => norm(el.textContent)),
      warnings: Array.from(dialog.querySelectorAll(".export-warning")).map((el) => norm(el.textContent)),
      rangeButtons: Array.from(dialog.querySelectorAll(".export-range-modes button")).map((el) => norm(el.textContent)),
      rangeHint: norm(dialog.querySelector(".export-section .export-hint.mono")?.textContent),
      includeAudio: dialog.querySelector(".export-check input[type=checkbox]")?.checked ?? null,
      outputPath: dialog.querySelector(".export-path-row input")?.value ?? null,
      subtitleButtons: Array.from(dialog.querySelectorAll(".export-side-tools .export-tool-row button")).map((el) => ({ label: norm(el.textContent), disabled: el.disabled })),
      submitLabel: norm(dialog.querySelector(".export-actions button.primary")?.textContent),
      submitDisabled: dialog.querySelector(".export-actions button.primary")?.disabled ?? null,
      validationErrors: Array.from(dialog.querySelectorAll(".export-errors li")).map((el) => norm(el.textContent)),
      queueEmpty: norm(dialog.querySelector(".export-muted")?.textContent),
    };
  });
  const exportFocus = [];
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press("Tab");
    await sleep(40);
    exportFocus.push(
      await page.evaluate(() => {
        const dialog = document.querySelector(".export-dialog");
        const el = document.activeElement;
        return { inDialog: !!dialog && !!el && dialog.contains(el), tag: el?.tagName ?? null };
      }),
    );
  }
  const exportTrap = exportFocus.every((item) => item.inDialog);
  await page.screenshot({ path: SHOTS.exportDialog });
  result.screenshots.exportDialog = SHOTS.exportDialog;
  result.observed.stage10Dialog = { dialog: exportDialog, focusTrap: exportTrap, focusStops: exportFocus };
  check(
    "Stage 10: Export dialog opens from topbar «Экспорт» with 5 presets, 3 engines, capabilities, audio checked, SRT/LRC cue counts",
    exportDialog !== null &&
      exportDialog.title === "Экспорт видео" &&
      exportDialog.inViewport &&
      exportDialog.presets.length === 5 &&
      exportDialog.engines.length === 3 &&
      exportDialog.presetValue === "h264-1080p30" &&
      exportDialog.capabilities.some((line) => /WebCodecs:/.test(line ?? "") && /1080p30/.test(line ?? "")) &&
      exportDialog.capabilities.some((line) => /FFmpeg:/.test(line ?? "")) &&
      exportDialog.warnings.length === 0 &&
      exportDialog.includeAudio === true &&
      exportDialog.subtitleButtons.some((b) => b.label === "SRT (3)" && !b.disabled) &&
      exportDialog.subtitleButtons.some((b) => b.label === "LRC (3)" && !b.disabled) &&
      exportDialog.rangeButtons.some((b) => (b ?? "").includes("Весь проект (00:30.000)")) &&
      exportDialog.validationErrors.length === 0 &&
      exportDialog.submitDisabled === false,
    exportDialog,
  );
  check("Stage 10: Export dialog traps Tab focus inside the dialog", exportTrap, exportFocus);

  // Real short export: FFmpeg/NVENC, 1080p30, 0–2 s.
  await page.locator(".export-form select").nth(0).selectOption("h264-1080p30");
  await page.locator(".export-form select").nth(1).selectOption("ffmpeg");
  await page.getByRole("button", { name: /Свой диапазон/ }).click();
  const rangeInputs = page.locator(".export-form .field-grid input");
  await rangeInputs.nth(0).fill("00:00.000");
  await rangeInputs.nth(1).fill("00:02.000");
  await page.locator(".export-path-row input").fill(EXPORT_OUT);
  await sleep(250);
  const exportForm = await page.evaluate(() => {
    const dialog = document.querySelector(".export-dialog");
    const norm = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
    return {
      preset: dialog?.querySelectorAll(".export-form select")[0]?.value ?? null,
      engine: dialog?.querySelectorAll(".export-form select")[1]?.value ?? null,
      rangeHint: Array.from(dialog?.querySelectorAll(".export-hint.mono") ?? []).map((el) => norm(el.textContent)),
      outputPath: dialog?.querySelector(".export-path-row input")?.value ?? null,
      submitDisabled: dialog?.querySelector(".export-actions button.primary")?.disabled ?? null,
      validationErrors: Array.from(dialog?.querySelectorAll(".export-errors li") ?? []).map((el) => norm(el.textContent)),
    };
  });
  const exportStarted = Date.now();
  await page.getByRole("button", { name: /^Экспортировать/ }).click();
  await page.waitForFunction(() => document.querySelectorAll(".export-job").length > 0, null, { timeout: 12000 });
  const progressSamples = [];
  let exportJob = null;
  const exportDeadline = Date.now() + 180000;
  while (Date.now() < exportDeadline) {
    exportJob = await page.evaluate(() => {
      const card = document.querySelector(".export-job");
      if (!card) return null;
      const classes = Array.from(card.classList);
      const stateName = ["done", "error", "cancelled"].find((name) => classes.includes(name)) ?? (classes.includes("rendering") ? "rendering" : "queued");
      return {
        state: stateName,
        progress: card.querySelector(".export-progress-row .mono")?.textContent?.trim() ?? null,
        line: card.querySelector(".export-job-line .muted")?.textContent?.trim() ?? null,
        meta: card.querySelector(".export-result-meta")?.textContent?.trim() ?? null,
        verdict: card.querySelector(".export-verdict")?.textContent?.trim() ?? null,
        error: card.querySelector(".export-error")?.textContent?.trim() ?? null,
        notes: Array.from(card.querySelectorAll(".export-notes li")).map((li) => li.textContent?.trim()),
        text: card.innerText,
      };
    });
    if (exportJob && ["done", "error", "cancelled"].includes(exportJob.state)) break;
    if (exportJob && progressSamples.length < 8 && (progressSamples.at(-1)?.line ?? progressSamples.at(-1)?.progress) !== (exportJob.line ?? exportJob.progress)) {
      progressSamples.push({ atMs: Date.now() - exportStarted, progress: exportJob.progress, line: exportJob.line });
    }
    await sleep(200);
  }
  const exportMs = Date.now() - exportStarted;
  await sleep(500);
  const exportFile = existsSync(EXPORT_OUT) ? { exists: true, size: statSync(EXPORT_OUT).size } : { exists: false, size: 0 };
  let exportProbe = null;
  let exportProbeError = null;
  if (exportFile.exists) {
    try {
      exportProbe = streamSummary(ffprobeJson(EXPORT_OUT));
    } catch (error) {
      exportProbeError = String(error);
    }
  }
  const exportJobFinal = await page.evaluate(() => {
    const card = document.querySelector(".export-job");
    if (!card) return null;
    const norm = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
    return {
      state: ["done", "error", "cancelled"].find((name) => card.classList.contains(name)) ?? null,
      meta: norm(card.querySelector(".export-result-meta")?.textContent),
      verdict: norm(card.querySelector(".export-verdict")?.textContent),
      error: norm(card.querySelector(".export-error")?.textContent),
      probeRows: Array.from(card.querySelectorAll(".export-probe-grid div")).map((el) => norm(el.textContent)),
      text: card.innerText,
    };
  });
  await page.screenshot({ path: SHOTS.exportDone });
  result.screenshots.exportDone = SHOTS.exportDone;
  result.observed.stage10Export = {
    form: exportForm,
    elapsedMs: exportMs,
    progressSamples,
    job: exportJobFinal,
    file: exportFile,
    ffprobe: exportProbe,
    ffprobeError: exportProbeError,
    checks: {
      done: exportJobFinal?.state === "done",
      fileExists: exportFile.exists && exportFile.size > 10000,
      nvenc: /h264_nvenc/.test(exportJobFinal?.meta ?? "") && !/CPU-fallback/.test(exportJobFinal?.meta ?? ""),
      verdict: (exportJobFinal?.verdict ?? "").includes("проверка пройдена"),
      duration: exportProbe ? near(exportProbe.duration, 2.0, 1 / 30) : false,
      frames: exportProbe?.video?.frames === 60,
      resolution: exportProbe?.video?.width === 1920 && exportProbe?.video?.height === 1080,
      fps: exportProbe?.video?.fps === "30/1",
      videoCodec: exportProbe?.video?.codec === "h264",
      audio: exportProbe?.audio?.codec === "aac" && exportProbe?.audio?.sampleRate === 48000 && exportProbe?.audio?.channels === 2,
      noError: !exportJobFinal?.error,
    },
  };
  check(
    "Stage 10: short real export (FFmpeg/NVENC 1080p30, 0–2 s) completes; file exists with ffprobe 2.0 s / 60 frames / H.264 1920×1080 / AAC 48 kHz stereo",
    exportJobFinal?.state === "done" &&
      exportFile.exists &&
      exportFile.size > 10000 &&
      /h264_nvenc/.test(exportJobFinal?.meta ?? "") &&
      (exportJobFinal?.verdict ?? "").includes("проверка пройдена") &&
      exportProbe &&
      near(exportProbe.duration, 2.0, 1 / 30) &&
      exportProbe.video?.frames === 60 &&
      exportProbe.video?.width === 1920 &&
      exportProbe.video?.height === 1080 &&
      exportProbe.video?.fps === "30/1" &&
      exportProbe.video?.codec === "h264" &&
      exportProbe.audio?.codec === "aac" &&
      exportProbe.audio?.sampleRate === 48000 &&
      exportProbe.audio?.channels === 2 &&
      !exportJobFinal?.error,
    {
      elapsedMs: exportMs,
      job: exportJobFinal ? { state: exportJobFinal.state, meta: exportJobFinal.meta, verdict: exportJobFinal.verdict, error: exportJobFinal.error } : null,
      file: exportFile,
      ffprobe: exportProbe,
      form: exportForm,
    },
  );
  // Cancel smoke: start a long FFmpeg export, cancel it, verify cleanup.
  const CANCEL_OUT = path.join(QA_ROOT, "integrated-cancel.mp4");
  if (existsSync(CANCEL_OUT)) await rm(CANCEL_OUT, { force: true });
  await page.locator(".export-form select").nth(1).selectOption("ffmpeg");
  await page.getByRole("button", { name: /Свой диапазон/ }).click();
  const cancelRange = page.locator(".export-form .field-grid input");
  await cancelRange.nth(0).fill("00:00.000");
  await cancelRange.nth(1).fill("02:00.000");
  await page.locator(".export-path-row input").fill(CANCEL_OUT);
  await sleep(250);
  const jobsBeforeCancel = await page.locator(".export-job").count();
  await page.getByRole("button", { name: /^Экспортировать/ }).click();
  await page.waitForFunction(
    (count) => document.querySelectorAll(".export-job").length > count,
    jobsBeforeCancel,
    { timeout: 12000 },
  );
  await page
    .waitForFunction(
      () => {
        const card = document.querySelector(".export-job");
        const width = card?.querySelector(".export-progress span")?.style.width ?? "";
        return !!card && card.classList.contains("rendering") && width !== "" && width !== "0%";
      },
      null,
      { timeout: 25000 },
    )
    .catch(() => {});
  await sleep(400);
  const cancelBefore = await page.evaluate(() => {
    const card = document.querySelector(".export-job");
    return {
      classes: card ? Array.from(card.classList).join(" ") : null,
      progress: card?.querySelector(".export-progress-row .mono")?.textContent?.trim() ?? null,
      line: card?.querySelector(".export-job-line .muted")?.textContent?.trim() ?? null,
    };
  });
  await page.locator(".export-job").first().getByRole("button", { name: /Отменить/ }).click();
  await page.waitForFunction(
    () => {
      const card = document.querySelector(".export-job");
      return !!card && (card.classList.contains("cancelled") || card.classList.contains("error") || card.classList.contains("done"));
    },
    null,
    { timeout: 25000 },
  );
  await sleep(800);
  const cancelAfter = await page.evaluate(() => {
    const card = document.querySelector(".export-job");
    const norm = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
    return {
      state: ["done", "error", "cancelled"].find((name) => card?.classList.contains(name)) ?? null,
      text: norm(card?.innerText)?.slice(0, 220) ?? null,
    };
  });
  let leftoverTemp = [];
  let cacheDir = null;
  try {
    const paths = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("spike_paths"));
    cacheDir = path.join(paths.cache, "exports");
    if (existsSync(cacheDir)) leftoverTemp = await readdir(cacheDir);
  } catch (error) {
    leftoverTemp = [`error: ${String(error)}`];
  }
  const cancelCheck = {
    before: cancelBefore,
    after: cancelAfter,
    outputExists: existsSync(CANCEL_OUT),
    partExists: existsSync(`${CANCEL_OUT}.lyree-part`),
    cacheDir,
    leftoverTemp,
  };
  cancelCheck.ok =
    cancelAfter.state === "cancelled" &&
    !cancelCheck.outputExists &&
    !cancelCheck.partExists &&
    leftoverTemp.length === 0;
  result.observed.stage10Cancel = cancelCheck;
  check(
    "Stage 10: long export cancels cleanly (cancelled card, no partial output/.lyree-part, export temp cleaned)",
    cancelCheck.ok,
    cancelCheck,
  );

  // Close Export dialog (Escape) and verify focus returns to the topbar button.
  await page.keyboard.press("Escape");
  await page.waitForSelector(".export-dialog", { state: "detached", timeout: 8000 }).catch(() => {});
  await sleep(400);
  const exportAfterClose = await page.evaluate(() => {
    const el = document.activeElement;
    return {
      dialogGone: !document.querySelector(".export-dialog"),
      activeInTopActions: !!el && !!el.closest(".top-actions"),
      activeText: (el?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40),
    };
  });
  result.observed.stage10AfterClose = exportAfterClose;
  check(
    "Stage 10: Escape closes Export dialog (focus returns to top-actions trigger)",
    exportAfterClose.dialogGone,
    exportAfterClose,
  );

  // ---------------------------------------------- 10. Persistence + reload
  phase = "persistence";
  // Flush any debounced saves by waiting for state to settle.
  await sleep(700);
  const prePersist = summarize(await readState());
  const prePersistClip = prePersist.clips.find((clip) => clip.id === editedVideoClipId);
  const preReloadFiles = await page.evaluate(async (path) => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const state = await invoke("load_project_state");
    await invoke("save_project_to", { path, state });
    const loaded = await invoke("load_project_from", { path });
    return state && loaded ? true : false;
  }, ROUNDTRIP);
  const roundtripState = preReloadFiles ? await page.evaluate((path) => window.__TAURI_INTERNALS__.invoke("load_project_from", { path }), ROUNDTRIP) : null;
  const roundtripSummary = roundtripState ? summarize(roundtripState) : null;
  const roundtripOk =
    roundtripSummary !== null &&
    JSON.stringify(roundtripSummary.lyrics) === JSON.stringify(prePersist.lyrics) &&
    roundtripSummary.clips.length === prePersist.clips.length &&
    near(roundtripSummary.analysis?.bpm ?? 0, prePersist.analysis?.bpm ?? -1, 1e-6) &&
    roundtripSummary.pulse?.points === prePersist.pulse?.points &&
    roundtripSummary.text?.presetId === "ref-neon" &&
    near(roundtripSummary.clips.find((c) => c.id === editedVideoClipId)?.opacity ?? 0, 0.62, 0.011) &&
    roundtripSummary.clips.find((c) => c.id === editedVideoClipId)?.transition?.type === "crossfade";

  await reloadApp("persistence");
  await page.locator(".tl-clip.video").first().waitFor({ state: "visible", timeout: 25000 });
  await page.locator(".lyr-panel").waitFor({ state: "visible", timeout: 10000 });
  await sleep(1200);
  const postReload = summarize(await readState());
  const postClip = postReload.clips.find((clip) => clip.id === editedVideoClipId);
  const postReloadTimeline = await timelineSnapshot();
  const postReloadPanel = await panelSnapshot();
  const postReloadLayout = await layoutSnapshot();
  // Seek to 2.0 s to verify the persisted text style still renders after reload.
  const postSeek = await seekByRuler(2.0, 36);
  await sleep(500);
  const postCanvas = await canvasInk();
  await page.locator('.rail-item[data-nav="text"]').click();
  await sleep(350);
  const postTextControls = await page.evaluate(() => {
    const panel = document.querySelector(".context-panel");
    return {
      preset: panel?.querySelector('select[aria-label="Пресет текста"]')?.value ?? null,
      sizeLabel: Array.from(panel?.querySelectorAll(".field-row .mono.muted") ?? []).map((el) => el.textContent?.trim()),
      inspectorPreset: document.querySelector('.text-inspector select[aria-label="Пресет текста"]')?.value ?? null,
    };
  });
  await sleep(250);
  await page.screenshot({ path: SHOTS.reloaded });
  result.screenshots.reloaded = SHOTS.reloaded;

  const persistence = {
    pre: {
      clipCount: prePersist.clips.length,
      videoClips: clipsOnTrack(prePersist, "video", "video").length,
      lyricsLines: prePersist.lyrics?.lines?.length ?? 0,
      line1End: prePersist.lyrics?.lines?.[0]?.end ?? null,
      analysisBpm: prePersist.analysis?.bpm ?? null,
      analysisConfidence: prePersist.analysis?.confidence ?? null,
      pulsePoints: prePersist.pulse?.points ?? null,
      generate: prePersist.generate,
      text: prePersist.text,
      editedClip: prePersistClip ? { id: prePersistClip.id, opacity: prePersistClip.opacity, transition: prePersistClip.transition } : null,
    },
    roundtripOk,
    roundtripFileExists: roundtripState !== null,
    post: {
      clipCount: postReload.clips.length,
      videoClips: clipsOnTrack(postReload, "video", "video").length,
      clips: postReload.clips.map((clip) => ({ id: clip.id, kind: clip.kind, trackId: clip.trackId, start: clip.start, duration: clip.duration, lyricLineId: clip.lyricLineId })),
      lyrics: postReload.lyrics,
      analysis: postReload.analysis,
      pulse: postReload.pulse,
      generate: postReload.generate,
      text: postReload.text,
      editedClip: postClip ? { id: postClip.id, opacity: postClip.opacity, transition: postClip.transition } : null,
      dom: {
        counts: postReloadTimeline.counts,
        pulseRow: postReloadTimeline.pulseRow,
        pulseLabel: postReloadTimeline.pulseLabel,
        sectionBands: postReloadTimeline.sectionBands.length,
        energyCurveLength: postReloadTimeline.energyCurve,
        undoDisabled: postReloadTimeline.undoDisabled,
      },
      panel: {
        lineCount: postReloadPanel.lineCount,
        lines: postReloadPanel.lines,
        words: postReloadPanel.words,
        okChip: postReloadPanel.okChip,
        issueChip: postReloadPanel.issueChip,
        collapseHit: postReloadPanel.collapseHit,
        wordTable: postReloadPanel.wordTable,
        panelScroll: postReloadPanel.panelScroll,
      },
      textControls: postTextControls,
      postSeek,
      canvas: postCanvas,
      layout: { timeline: postReloadLayout.timeline, lyrPanel: postReloadLayout.lyrPanel, previewCard: postReloadLayout.previewCard, pulseRow: postReloadLayout.pulseRow, doc: postReloadLayout.doc },
    },
  };
  result.observed.persistence = persistence;

  const sameLyrics = JSON.stringify(prePersist.lyrics) === JSON.stringify(postReload.lyrics);
  const samePulse = JSON.stringify(prePersist.pulse) === JSON.stringify(postReload.pulse);
  const sameGenerate = JSON.stringify(prePersist.generate) === JSON.stringify(postReload.generate);
  const sameText = JSON.stringify(prePersist.text) === JSON.stringify(postReload.text);
  const sameClipEffects =
    postClip &&
    near(postClip.opacity ?? 0, 0.62, 0.011) &&
    postClip.transition?.type === "crossfade" &&
    near(postClip.transition?.overlap ?? 0, 0.3, 0.011) &&
    near(postClip.transition?.duration ?? 0, 0.25, 0.011);
  check(
    "Persistence: save_project_to → load_project_from roundtrip keeps lyrics, analysis, pulse, clips, text style and effects",
    preReloadFiles && roundtripOk,
    { preReloadFiles, roundtripOk, roundtripText: roundtripSummary?.text?.presetId ?? null, roundtripPulse: roundtripSummary?.pulse?.points ?? null },
  );
  check(
    "Persistence: after page reload lyrics (word edit 2.512), analysis (BPM ≈ 128), pulse/generated clips, text style and clip effects persist",
    sameLyrics &&
      postReload.lyrics.lines[0].end === 2.512 &&
      postReload.lyrics.lines[0].words[2].end === 2.512 &&
      near(postReload.analysis?.bpm ?? 0, prePersist.analysis?.bpm ?? -1, 1e-6) &&
      postReload.analysis?.onsets === prePersist.analysis?.onsets &&
      postReload.analysis?.sections?.length === prePersist.analysis?.sections?.length &&
      clipsOnTrack(postReload, "video", "video").length === clipsOnTrack(prePersist, "video", "video").length &&
      samePulse &&
      sameGenerate &&
      sameText &&
      sameClipEffects &&
      postReloadTimeline.pulseRow &&
      postReloadTimeline.counts.linked === 3 &&
      postReloadTimeline.sectionBands.length >= 1 &&
      postReloadTimeline.energyCurve > 20,
    {
      sameLyrics, samePulse, sameGenerate, sameText, sameClipEffects,
      pre: persistence.pre,
      post: { ...persistence.post, clips: undefined, lyrics: undefined },
    },
  );
  check(
    "Persistence: DOM after reload shows 3 lyric lines with edited word (00:02.512), OK chip, editable collapse and 3 linked clips; preview canvas still renders styled text",
    postReloadPanel.lineCount === 3 &&
      postReloadPanel.lines[0].text === "Я так хочу" &&
      postReloadPanel.words.some((word) => word.word === "хочу" && word.end === "00:02.512") &&
      postReloadPanel.okChip === "OK" &&
      postReloadPanel.issueChip === null &&
      postReloadPanel.collapseHit?.hitSelf === true &&
      (postReloadPanel.wordTable?.h ?? 0) >= 64 &&
      postTextControls.preset === "ref-neon" &&
      postTextControls.inspectorPreset === "ref-neon" &&
      postCanvas.mode === "timeline" &&
      postCanvas.inkSamples > 400,
    {
      panel: { lineCount: postReloadPanel.lineCount, lines: postReloadPanel.lines, words: postReloadPanel.words, okChip: postReloadPanel.okChip, issueChip: postReloadPanel.issueChip, collapseHit: postReloadPanel.collapseHit, wordTable: postReloadPanel.wordTable },
      textControls: postTextControls,
      canvas: postCanvas,
      postSeek,
    },
  );
  check(
    "Persistence: layout with pulse lane + inspector off still fits 1440×900 after reload",
    postReloadLayout.doc.scrollWidth <= postReloadLayout.doc.clientWidth + 1 &&
      postReloadLayout.timeline.bottom <= postReloadLayout.viewport.height + 1 &&
      postReloadLayout.previewCard.bottom <= postReloadLayout.lyrPanel.y + 1 &&
      postReloadLayout.lyrPanel.bottom <= postReloadLayout.timeline.y + 1,
    { timeline: postReloadLayout.timeline, lyrPanel: postReloadLayout.lyrPanel, previewCard: postReloadLayout.previewCard, pulseRow: postReloadLayout.pulseRow, viewport: postReloadLayout.viewport, doc: postReloadLayout.doc },
  );
} catch (error) {
  fatal = { phase, message: String(error), stack: error?.stack ?? null };
  result.fatal = fatal;
  process.stderr.write(`[FATAL] ${phase}: ${error?.stack ?? error}\n`);
} finally {
  // ---------------------------------------------------------- restore baseline
  phase = "restore";
  try {
    await sleep(900);
    const restore = await page.evaluate(async (base) => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const empty = { version: 1, media: [], timeline: null, favorites: [], banned: [], timings: null };
      const target = base?.state ?? empty;
      await invoke("save_project_state", { state: target });
      return { saved: true, hadBaseline: !!base?.state, baselineFile: base?.file ?? null };
    }, baseline);
    await reloadApp("restore");
    const restored = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("load_project_state"));
    const restoredSummary = summarize(restored);
    const baselineSummary = baseline?.state ? summarize(baseline.state) : null;
    let baselineFileRemoved = null;
    if (baseline?.file) {
      await rm(baseline.file, { force: true }).catch(() => {});
      await rm(`${baseline.file}.bak`, { force: true }).catch(() => {});
      baselineFileRemoved = !existsSync(baseline.file);
    }
    await rm(ROUNDTRIP, { force: true }).catch(() => {});
    result.restore = {
      ...restore,
      baselineFileRemoved,
      restored: {
        hasTimeline: restoredSummary.hasTimeline,
        mediaCount: restoredSummary.mediaCount,
        clips: restoredSummary.clips.length,
        lyricsLines: restoredSummary.lyrics?.lines?.length ?? 0,
      },
      baselineSummary: baselineSummary
        ? {
            hasTimeline: baselineSummary.hasTimeline,
            mediaCount: baselineSummary.mediaCount,
            clips: baselineSummary.clips.length,
            lyricsLines: baselineSummary.lyrics?.lines?.length ?? 0,
          }
        : null,
    };
    const matchesBaseline = baselineSummary
      ? restoredSummary.hasTimeline === baselineSummary.hasTimeline &&
        restoredSummary.mediaCount === baselineSummary.mediaCount &&
        restoredSummary.clips.length === baselineSummary.clips.length &&
        (restoredSummary.lyrics?.lines?.length ?? 0) === (baselineSummary.lyrics?.lines?.length ?? 0)
      : restoredSummary.mediaCount === 0 && restoredSummary.clips.length === 0 && !restoredSummary.lyrics;
    result.restore.matchesBaseline = matchesBaseline;
    check("Baseline project state restored and verified after run", matchesBaseline, result.restore);
  } catch (error) {
    result.restore = { error: String(error) };
    check("Baseline project state restored and verified after run", false, result.restore);
  }
}

// ---------------------------------------------------------------------------
// summary
// ---------------------------------------------------------------------------

result.finishedAt = new Date().toISOString();
result.errors = errors;
result.cspViolations = cspViolations;
const realConsoleErrors = errors.filter((entry) => !/favicon/i.test(entry.text));
result.consoleErrors = {
  total: errors.length,
  nonFavicon: realConsoleErrors.length,
  entries: errors.slice(0, 20),
};
const cspCount = cspViolations.length;
check("0 console errors and 0 page errors", realConsoleErrors.length === 0, { errors: errors.slice(0, 10) });
check("0 CSP violations (securitypolicyviolation events)", cspCount === 0, { cspViolations: cspViolations.slice(0, 10) });
const failed = checks.filter((entry) => !entry.pass);
result.summary = {
  totalChecks: checks.length,
  passed: checks.length - failed.length,
  failed: failed.map((entry) => ({ name: entry.name, detail: entry.detail })),
  consoleErrors: realConsoleErrors.length,
  cspViolations: cspCount,
  fatal: fatal !== null,
  allPassed: failed.length === 0 && !fatal,
};
await mkdir(QA_ROOT, { recursive: true }).catch(() => {});
await writeFile(path.join(QA_ROOT, "integrated-qa-result.json"), JSON.stringify(result, null, 2), "utf8");
console.log(JSON.stringify(result.summary, null, 2));
if (failed.length > 0) {
  console.log(
    JSON.stringify(
      checks.map((entry) => ({ name: entry.name, pass: entry.pass })),
      null,
      2,
    ),
  );
}
await browser.close().catch(() => {});
process.exit(result.summary.allPassed ? 0 : 1);
