/**
 * Lyree X — UI / accessibility / performance audit (repeatable).
 *
 * Runs against the production-like Vite build (`dist/`) served by a local
 * static server that applies the production CSP from `src-tauri/tauri.conf.json`.
 * Tauri IPC is mocked in the page (same shape as `@tauri-apps/api` expects), so
 * the audit is deterministic and never touches real user projects or ports
 * 1420/9222.
 *
 * Usage:
 *   npm.cmd run build
 *   node scripts/audit-ui.mjs
 *
 * Outputs:
 *   docs/qa/audit-*.png
 *   docs/qa/audit-ui-results.json
 */
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const QA_DIR = path.join(ROOT, "docs", "qa");
const PORT = Number(process.env.AUDIT_PORT || 4197);
const EDGE =
  process.env.AUDIT_BROWSER ||
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

if (!existsSync(path.join(DIST, "index.html"))) {
  console.error("dist/index.html not found — run `npm.cmd run build` first.");
  process.exit(1);
}
await mkdir(QA_DIR, { recursive: true });

const tauriConf = JSON.parse(
  await readFile(path.join(ROOT, "src-tauri", "tauri.conf.json"), "utf8"),
);
const PROD_CSP = tauriConf.app.security.csp;

/* ------------------------------------------------------------------ */
/* Static server with production CSP                                   */
/* ------------------------------------------------------------------ */

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    let rel = decodeURIComponent(url.pathname);
    if (rel === "/") rel = "/index.html";
    let file = path.join(DIST, rel);
    if (!file.startsWith(DIST)) {
      res.writeHead(403);
      res.end();
      return;
    }
    let info = null;
    try {
      info = await stat(file);
    } catch {
      info = null;
    }
    if (!info || !info.isFile()) {
      file = path.join(DIST, "index.html");
    }
    const body = await readFile(file);
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Content-Security-Policy": PROD_CSP,
      "Cache-Control": "no-store",
    });
    res.end(body);
  } catch {
    // Never echo stack traces or filesystem paths to the HTTP client.
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Internal server error");
  }
});
await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
const BASE = `http://127.0.0.1:${PORT}/`;

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

function makeWaveform(n, seed = 1) {
  let s = seed;
  const rand = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  return Array.from({ length: n }, (_, i) => {
    const envelope = 0.35 + 0.3 * Math.sin((i / n) * Math.PI * 3 + seed);
    return Math.max(0.05, Math.min(1, envelope * (0.55 + 0.45 * rand())));
  });
}

function makeEnergy(n = 300) {
  return Array.from({ length: n }, (_, i) => {
    const t = i / 10;
    const section = t < 4 ? 0.3 : t < 11 ? 0.5 : t < 19 ? 0.86 : t < 22 ? 0.38 : 0.46;
    const rms = Math.max(0.03, section * (0.82 + 0.18 * Math.sin(i * 0.61)));
    return {
      time: Number(t.toFixed(3)),
      rms: Number(rms.toFixed(4)),
      low: Number((rms * 0.9).toFixed(4)),
      mid: Number((rms * 0.65).toFixed(4)),
      high: Number((rms * 0.4).toFixed(4)),
      spectral_flux: Number((rms * 0.5).toFixed(4)),
    };
  });
}

function buildAnalysisRaw() {
  return {
    bpm: 127.96,
    confidence: 0.94,
    offset: 0.14,
    beats_per_bar: 4,
    duration: 30,
    beats: Array.from({ length: 64 }, (_, i) => Number((0.14 + i * 0.4689).toFixed(4))),
    downbeats: Array.from({ length: 16 }, (_, i) => Number((0.14 + i * 1.8756).toFixed(4))),
    onsets: Array.from({ length: 96 }, (_, i) => Number((0.14 + i * 0.3125).toFixed(4))),
    energy: makeEnergy(300),
    sections: [
      { start: 0, end: 4, label: "intro", energy: 0.3 },
      { start: 4, end: 11, label: "verse", energy: 0.5 },
      { start: 11, end: 19, label: "chorus", energy: 0.86 },
      { start: 19, end: 22, label: "break", energy: 0.38 },
      { start: 22, end: 30, label: "outro", energy: 0.46 },
    ],
  };
}

function buildAnalysis() {
  const raw = buildAnalysisRaw();
  return {
    bpm: raw.bpm,
    confidence: raw.confidence,
    offset: raw.offset,
    beatsPerBar: raw.beats_per_bar,
    duration: raw.duration,
    beats: raw.beats,
    downbeats: raw.downbeats,
    onsets: raw.onsets,
    energy: raw.energy.map((f) => ({
      time: f.time,
      rms: f.rms,
      low: f.low,
      mid: f.mid,
      high: f.high,
      spectralFlux: f.spectral_flux,
    })),
    sections: raw.sections,
  };
}

const media = [
  {
    id: "m-vid-1",
    path: "C:\\Media\\intro_city_street_4k_25fps_v2.mp4",
    name: "intro_city_street_4k_25fps_v2.mp4",
    kind: "video",
    duration: 18.24,
    width: 3840,
    height: 2160,
    fps: 25,
    thumbnail: "C:\\Media\\intro_thumb.jpg",
    filmstrip: ["C:\\Media\\intro_f1.jpg", "C:\\Media\\intro_f2.jpg", "C:\\Media\\intro_f3.jpg"],
    vfr: true,
    scenes: [2.4, 6.1, 11.8],
  },
  {
    id: "m-vid-2",
    path: "C:\\Media\\chorus_wide_shot.mp4",
    name: "chorus_wide_shot.mp4",
    kind: "video",
    duration: 12.5,
    width: 1920,
    height: 1080,
    fps: 30,
    thumbnail: "C:\\Media\\chorus_thumb.jpg",
    filmstrip: ["C:\\Media\\chorus_f1.jpg", "C:\\Media\\chorus_f2.jpg", "C:\\Media\\chorus_f3.jpg"],
    scenes: [3.2],
  },
  {
    id: "m-vid-3",
    path: "C:\\Media\\neon_rain_closeup_b-roll.mov",
    name: "neon_rain_closeup_b-roll.mov",
    kind: "video",
    duration: 9.8,
    width: 1920,
    height: 1080,
    fps: 59.94,
    thumbnail: "C:\\Media\\neon_thumb.jpg",
    filmstrip: ["C:\\Media\\neon_f1.jpg", "C:\\Media\\neon_f2.jpg", "C:\\Media\\neon_f3.jpg"],
    vfr: true,
    scenes: [1.2, 4.8],
  },
  {
    id: "m-vid-missing",
    path: "C:\\Media\\missing\\bridge_take_03.mov",
    name: "bridge_take_03.mov",
    kind: "video",
    duration: 22.0,
    width: 1920,
    height: 1080,
    fps: 24,
    thumbnail: "C:\\Media\\bridge_thumb.jpg",
    filmstrip: ["C:\\Media\\bridge_f1.jpg", "C:\\Media\\bridge_f2.jpg", "C:\\Media\\bridge_f3.jpg"],
  },
  {
    id: "m-aud-1",
    path: "C:\\Media\\electronic-128.wav",
    name: "electronic-128.wav",
    kind: "audio",
    duration: 30,
    width: null,
    height: null,
    fps: null,
    thumbnail: null,
    waveform: makeWaveform(160, 3),
  },
  {
    id: "m-aud-2",
    path: "C:\\Media\\slow-90.mp3",
    name: "slow-90.mp3",
    kind: "audio",
    duration: 30,
    width: null,
    height: null,
    fps: null,
    thumbnail: null,
    waveform: makeWaveform(160, 7),
  },
  {
    id: "m-img-1",
    path: "C:\\Media\\poster_frame.png",
    name: "poster_frame.png",
    kind: "image",
    duration: null,
    width: 1920,
    height: 1080,
    fps: null,
    thumbnail: "C:\\Media\\poster_thumb.jpg",
  },
  {
    id: "m-banned",
    path: "C:\\Media\\old_logo_draft.png",
    name: "old_logo_draft.png",
    kind: "image",
    duration: null,
    width: 800,
    height: 600,
    fps: null,
    thumbnail: "C:\\Media\\logo_thumb.jpg",
  },
];

const trackNames = { text: "Text", video: "Video", audio: "Audio" };

function defaultTracks() {
  return [
    { id: "text", name: trackNames.text, kind: "text", muted: false, solo: false, locked: false, hidden: false },
    { id: "video", name: trackNames.video, kind: "video", muted: false, solo: false, locked: false, hidden: false },
    { id: "audio", name: trackNames.audio, kind: "audio", muted: false, solo: false, locked: false, hidden: false },
  ];
}

function baselineState() {
  const wave = makeWaveform(160, 3);
  return {
    version: 1,
    media,
    favorites: ["m-vid-2"],
    banned: ["m-banned"],
    timings: null,
    timeline: {
      version: 1,
      tracks: defaultTracks(),
      markers: [
        { id: "marker-1", time: 8, label: "M1" },
        { id: "marker-2", time: 16, label: "M2" },
      ],
      settings: {
        bpm: 127.96,
        beatsPerBar: 4,
        offset: 0.14,
        fps: 30,
        snap: "1/4",
        zoom: 48,
        loop: false,
        follow: true,
        metronome: false,
      },
      clips: [
        {
          id: "clip-text-1",
          trackId: "text",
          kind: "text",
          name: "Я ТАК ХОЧУ",
          text: "Я ТАК ХОЧУ",
          start: 2,
          duration: 5.4,
          offset: 0,
        },
        {
          id: "clip-text-2",
          trackId: "text",
          kind: "text",
          name: "БЕГАТЬ ПО КРАЮ",
          text: "БЕГАТЬ ПО КРАЮ",
          start: 11.2,
          duration: 7.4,
          offset: 0,
        },
        {
          id: "clip-vid-1",
          trackId: "video",
          kind: "video",
          name: "intro_city_street_4k_25fps_v2.mp4",
          start: 0,
          duration: 8,
          offset: 0,
          mediaId: "m-vid-1",
          path: "C:\\Media\\intro_city_street_4k_25fps_v2.mp4",
          sourceDuration: 18.24,
          thumbnail: "C:\\Media\\intro_thumb.jpg",
          filmstrip: ["C:\\Media\\intro_f1.jpg", "C:\\Media\\intro_f2.jpg", "C:\\Media\\intro_f3.jpg"],
        },
        {
          id: "clip-vid-2",
          trackId: "video",
          kind: "video",
          name: "chorus_wide_shot.mp4",
          start: 8.4,
          duration: 8.2,
          offset: 0,
          mediaId: "m-vid-2",
          path: "C:\\Media\\chorus_wide_shot.mp4",
          sourceDuration: 12.5,
          thumbnail: "C:\\Media\\chorus_thumb.jpg",
          filmstrip: ["C:\\Media\\chorus_f1.jpg", "C:\\Media\\chorus_f2.jpg", "C:\\Media\\chorus_f3.jpg"],
        },
        {
          id: "clip-aud-1",
          trackId: "audio",
          kind: "audio",
          name: "electronic-128.wav",
          start: 0,
          duration: 30,
          offset: 0,
          mediaId: "m-aud-1",
          path: "C:\\Media\\electronic-128.wav",
          sourceDuration: 30,
          waveform: wave,
        },
      ],
      analysis: buildAnalysis(),
      analysisClipId: "clip-aud-1",
    },
  };
}

function emptyState() {
  return {
    version: 1,
    media: [],
    favorites: [],
    banned: [],
    timings: null,
    timeline: {
      version: 1,
      tracks: defaultTracks(),
      markers: [],
      settings: {
        bpm: 128,
        beatsPerBar: 4,
        offset: 0,
        fps: 30,
        snap: "1/4",
        zoom: 48,
        loop: false,
        follow: true,
        metronome: false,
      },
      clips: [],
    },
  };
}

function stressState(count = 200) {
  const tracks = defaultTracks();
  const clips = [];
  for (let index = 0; index < count; index += 1) {
    const track = tracks[index % tracks.length];
    const kind = track.kind === "audio" ? "audio" : track.kind === "text" ? "text" : "video";
    clips.push({
      id: `stress-${index}`,
      trackId: track.id,
      kind,
      name: `Clip ${index + 1}`,
      text: track.kind === "text" ? `Строка ${index + 1}` : undefined,
      start: Math.round(Math.floor(index / tracks.length) * 1.6 * 1000) / 1000,
      duration: 1.4,
      offset: 0,
    });
  }
  return {
    version: 1,
    media: [],
    favorites: [],
    banned: [],
    timings: null,
    timeline: {
      version: 1,
      tracks,
      markers: [
        { id: "marker-1", time: 16, label: "M1" },
        { id: "marker-2", time: 48, label: "M2" },
      ],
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
      clips,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Tauri internals mock (runs in every page before app scripts)        */
/* ------------------------------------------------------------------ */

function tauriMock({ seed, analysisRaw, projects }) {
  const KEY = "__lyree_audit_state__";
  const seedObj = JSON.parse(seed);
  const projectList = projects ? JSON.parse(projects) : null;
  let memory = seedObj;
  let storageOk = true;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) memory = JSON.parse(raw);
    else localStorage.setItem(KEY, seed);
  } catch {
    storageOk = false;
  }
  const persist = (next) => {
    memory = next;
    if (!storageOk) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };
  const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
  window.__auditCalls = [];
  window.__auditUnknown = [];
  let callbackId = 1;
  const callbacks = new Map();
  const svgFor = (filePath) => {
    let hash = 0;
    const text = String(filePath || "media");
    for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
    const hue = hash % 360;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 24% 26%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 18% 11%)"/></linearGradient></defs><rect width="160" height="90" fill="url(#g)"/><circle cx="${40 + (hash % 80)}" cy="${30 + (hash % 30)}" r="18" fill="hsl(${(hue + 60) % 360} 30% 42%)" opacity="0.55"/></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  };
  const command = (cmd, args = {}) => {
    window.__auditCalls.push(cmd);
    switch (cmd) {
      case "load_project_state":
        return clone(memory);
      case "save_project_state":
        persist(clone(args.state));
        return null;
      case "save_project_to":
        persist(clone(args.state));
        return args.path ?? null;
      case "load_project_from":
        return clone(memory);
      case "projects_directory":
        return "C:\\Users\\Kirill\\AppData\\Local\\Lyree X\\projects";
      case "list_projects":
        if (projectList) return clone(projectList);
        return [
          { name: "Night Drive (final cut).lyrx", path: "C:\\Users\\Kirill\\AppData\\Local\\Lyree X\\projects\\Night Drive (final cut).lyrx", modified: 1798732800 },
          { name: "Recovered project.lyrx", path: "C:\\Users\\Kirill\\AppData\\Local\\Lyree X\\projects\\Recovered project.lyrx", modified: 1798646400 },
        ];
      case "missing_media":
        return (args.paths ?? []).filter((p) => /missing/i.test(String(p)));
      case "analyze_audio":
        return clone(analysisRaw);
      case "import_media":
        return [];
      case "detect_scenes":
        return [1.2, 4.8];
      case "ffmpeg_version":
        return "ffmpeg version 7.0.2";
      default:
        if (String(cmd).startsWith("plugin:")) return cmd === "plugin:event|listen" ? 1 : null;
        window.__auditUnknown.push(String(cmd));
        return null;
    }
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    invoke: async (cmd, args) => command(cmd, args),
    transformCallback: (callback, once) => {
      const id = callbackId++;
      callbacks.set(id, { callback, once });
      return id;
    },
    unregisterCallback: (id) => {
      callbacks.delete(id);
    },
    convertFileSrc: (filePath) => svgFor(filePath),
  };
}

/* ------------------------------------------------------------------ */
/* Browser & helpers                                                   */
/* ------------------------------------------------------------------ */

const analysisRaw = buildAnalysisRaw();
const browser = await chromium.launch({
  executablePath: EDGE,
  headless: true,
  args: ["--enable-precise-memory-info", "--force-device-scale-factor=1", "--hide-scrollbars=false"],
});

const results = {
  startedAt: new Date().toISOString(),
  baseUrl: BASE,
  screenshots: [],
  layouts: {},
  a11y: {},
  contrast: {},
  motion: {},
  performance: {},
  csp: {},
  console: [],
};

function watchPage(page, label) {
  const entry = { label, consoleErrors: [], pageErrors: [], cspViolations: [] };
  results.console.push(entry);
  page.on("console", (message) => {
    if (message.type() === "error") entry.consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => entry.pageErrors.push(String(error)));
  page.on("response", (response) => {
    if (response.status() >= 400) entry.consoleErrors.push(`HTTP ${response.status()} ${response.url()}`);
  });
  return entry;
}

async function newAppContext(state, options = {}) {
  const context = await browser.newContext({
    viewport: options.viewport ?? { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: "ru-RU",
    reducedMotion: options.reducedMotion ?? "no-preference",
  });
  await context.addInitScript(tauriMock, {
    seed: JSON.stringify(state),
    analysisRaw: JSON.stringify(analysisRaw),
    projects: options.projects ? JSON.stringify(options.projects) : null,
  });
  const page = await context.newPage();
  const log = watchPage(page, options.label ?? "app");
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__cspViolations.push({
        violatedDirective: event.violatedDirective,
        blockedURI: event.blockedURI,
        sourceFile: event.sourceFile,
        lineNumber: event.lineNumber,
        sample: event.sample,
      });
    });
  });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(350);
  return { context, page, log };
}

async function shot(page, name) {
  const file = path.join(QA_DIR, name);
  await page.screenshot({ path: file, animations: "allow" });
  results.screenshots.push(`docs/qa/${name}`);
}

/* ------------------------------------------------------------------ */
/* 1. Layout checks                                                    */
/* ------------------------------------------------------------------ */

async function measureLayout(page) {
  return page.evaluate(() => {
    const round = (n) => Math.round(n * 10) / 10;
    const rect = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: round(r.x),
        y: round(r.y),
        w: round(r.width),
        h: round(r.height),
        right: round(r.right),
        bottom: round(r.bottom),
      };
    };
    const overlap = (a, b) => {
      if (!a || !b) return false;
      return a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y;
    };
    const toolbar = document.querySelector(".tl-toolbar");
    const toolbarRect = rect(".tl-toolbar");
    const status = document.querySelector(".timeline-status");
    const statusRect = rect(".timeline-status");
    const tempo = document.querySelector(".tempo-pill");
    const analyze = document.querySelector(".analyze-pill");
    const timings = document.querySelector(".timings-trigger");
    const bpm = document.querySelector(".bpm-pill");
    const toolbarChildren = toolbar
      ? [...toolbar.children].map((child) => {
          const r = child.getBoundingClientRect();
          return {
            className: child.className,
            left: round(r.left),
            right: round(r.right),
            visibleInToolbar:
              r.left >= toolbarRect.x - 0.5 && r.right <= toolbarRect.right + 0.5,
          };
        })
      : [];
    const scroll = document.querySelector(".tl-scroll");
    const scrollRect = rect(".tl-scroll");
    const lanes = document.querySelector(".tl-lanes");
    const previewHudOverlap = (() => {
      const hud = document.querySelector(".preview-hud");
      const safe = document.querySelector(".safe-zone");
      if (!hud || !safe) return null;
      const spans = [...hud.children].map((el) => el.getBoundingClientRect());
      const safeRect = safe.getBoundingClientRect();
      const before = getComputedStyle(safe, "::before");
      const labelHeight = parseFloat(before.fontSize) + 2;
      const labelWidth = 28;
      const label = {
        left: safeRect.right - labelWidth,
        right: safeRect.right,
        top: safeRect.top - 16,
        bottom: safeRect.top - 16 + labelHeight,
      };
      const hit = spans.find(
        (r) => r.left < label.right && r.right > label.left && r.top < label.bottom && r.bottom > label.top,
      );
      return {
        overlaps: !!hit,
        safeLabel: label,
        hudSpans: spans.map((r) => ({ left: round(r.left), right: round(r.right), top: round(r.top), bottom: round(r.bottom) })),
        safeLabelTop: round(label.top),
        safeLabelLeft: round(label.left),
      };
    })();
    const stage = rect(".preview-stage");
    const frame = rect(".preview-frame");
    let letterbox = null;
    if (stage && frame) {
      letterbox = {
        left: round(frame.x - stage.x),
        right: round(stage.x + stage.w - frame.right),
        top: round(frame.y - stage.y),
        bottom: round(stage.y + stage.h - frame.bottom),
        aspect: round(frame.w / frame.h),
      };
    }
    const clip = (selector, text) =>
      [...document.querySelectorAll(selector)]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        })
        .map((el) => {
          const r = el.getBoundingClientRect();
          const textContent = text ? (el.innerText || el.textContent || "").trim() : el.textContent;
          const lines = text && textContent ? textContent.split("\n").length : 0;
          return {
            selector,
            text: textContent.slice(0, 40),
            lines: text ? lines : undefined,
            textArea: text ? el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1 : undefined,
          };
        });
    const clipped = [];
    for (const el of document.querySelectorAll(
      ".topbar button, .rail-item, .tl-toolbar button, .tl-toolbar select, .tl-toolbar .timeline-status, .transport button, .inspector-tabs button, .primary, .ghost, .top-actions button",
    )) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      let ancestor = el.parentElement;
      let clipRect = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
      let clippedBy = null;
      while (ancestor && ancestor !== document.body) {
        const style = getComputedStyle(ancestor);
        if (/(hidden|auto|scroll|clip)/.test(style.overflowX + style.overflowY)) {
          const ar = ancestor.getBoundingClientRect();
          const next = {
            left: Math.max(clipRect.left, ar.left),
            top: Math.max(clipRect.top, ar.top),
            right: Math.min(clipRect.right, ar.right),
            bottom: Math.min(clipRect.bottom, ar.bottom),
          };
          if (next.left > clipRect.left || next.right < clipRect.right || next.top > clipRect.top || next.bottom < clipRect.bottom) {
            clipRect = next;
            clippedBy = ancestor.className || ancestor.tagName;
          }
        }
        ancestor = ancestor.parentElement;
      }
      if (r.left < clipRect.left - 0.5 || r.right > clipRect.right + 0.5 || r.top < clipRect.top - 0.5 || r.bottom > clipRect.bottom + 0.5) {
        clipped.push({
          tag: el.tagName,
          className: String(el.className).slice(0, 60),
          label: (el.getAttribute("aria-label") || el.innerText || el.textContent || "").trim().slice(0, 30),
          rect: { left: round(r.left), right: round(r.right), top: round(r.top), bottom: round(r.bottom) },
          clippedBy,
        });
      }
    }

    const smallText = [];
    const seenSmall = new Map();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const value = (node.textContent || "").trim();
      if (!value) continue;
      const el = node.parentElement;
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "none") continue;
      const size = parseFloat(style.fontSize);
      if (size < 10) {
        const key = `${Math.round(size * 10) / 10}px|${String(el.className).split(" ")[0] || el.tagName}|${value.slice(0, 16)}`;
        seenSmall.set(key, (seenSmall.get(key) || 0) + 1);
      }
    }
    for (const [key, count] of seenSmall) {
      const [size, cls, sample] = key.split("|");
      smallText.push({ size, selector: cls, sample, count });
    }

    const scrollers = {};
    for (const selector of [".context-panel", ".media-list", ".inspector-body", ".tl-scroll", ".timeline", ".workspace"]) {
      const el = document.querySelector(selector);
      if (el) {
        scrollers[selector] = {
          clientW: el.clientWidth,
          clientH: el.clientHeight,
          scrollW: el.scrollWidth,
          scrollH: el.scrollHeight,
          overflowX: getComputedStyle(el).overflowX,
          overflowY: getComputedStyle(el).overflowY,
          scrollableY: el.scrollHeight > el.clientHeight + 1,
          scrollableX: el.scrollWidth > el.clientWidth + 1,
        };
      }
    }

    const snapSelect = document.querySelector(".tl-snap select");
    const snapRect = snapSelect?.getBoundingClientRect();
    return {
      snapSelect: snapSelect
        ? { value: snapSelect.value, w: round(snapRect.width), h: round(snapRect.height) }
        : null,
      viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
      htmlOverflow: {
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
        scrollH: document.documentElement.scrollHeight,
        clientH: document.documentElement.clientHeight,
      },
      shell: rect(".app-shell"),
      topbar: rect(".topbar"),
      workspace: rect(".workspace"),
      timeline: rect(".timeline"),
      timelineBody: rect(".timeline-body"),
      timelineToolbar: {
        ...toolbarRect,
        scrollW: toolbar?.scrollWidth ?? null,
        clientW: toolbar?.clientWidth ?? null,
        scrollH: toolbar?.scrollHeight ?? null,
        clientH: toolbar?.clientHeight ?? null,
        overflowX: toolbar ? getComputedStyle(toolbar).overflowX : null,
        overflowY: toolbar ? getComputedStyle(toolbar).overflowY : null,
        horizontallyOverflowing: toolbar ? toolbar.scrollWidth > toolbar.clientWidth + 1 : null,
        scrollLeft: toolbar?.scrollLeft ?? null,
        children: toolbarChildren,
      },
      statusRect,
      tempoPill: rect(".tempo-pill"),
      analyzePill: rect(".analyze-pill"),
      timelineStatusVisible: !!(
        status &&
        statusRect &&
        toolbarRect &&
        statusRect.right <= toolbarRect.right + 0.5 &&
        statusRect.x >= toolbarRect.x - 0.5
      ),
      timelineStatusHeight: statusRect ? statusRect.h : null,
      timelineStatusWrap: status ? getComputedStyle(status).flexWrap + "/" + statusRect.h : null,
      timelineStatusText: status ? status.innerText : null,
      scroll: {
        ...scrollRect,
        clientH: scroll?.clientHeight ?? null,
        scrollH: scroll?.scrollHeight ?? null,
        clientW: scroll?.clientWidth ?? null,
        scrollW: scroll?.scrollWidth ?? null,
        overflowY: scroll ? getComputedStyle(scroll).overflowY : null,
      },
      lanes: lanes ? { ...rect(".tl-lanes"), top: round(lanes.getBoundingClientRect().top) } : null,
      labels: rect(".tl-labels"),
      emptyBelowLanes: scrollRect && lanes ? round(scrollRect.bottom - lanes.getBoundingClientRect().bottom) : null,
      previewStage: stage,
      previewFrame: frame,
      previewHudOverlap,
      letterbox,
      previewCard: rect(".preview-card"),
      contextPanel: {
        ...rect(".context-panel"),
        clientH: document.querySelector(".context-panel")?.clientHeight ?? null,
        scrollH: document.querySelector(".context-panel")?.scrollHeight ?? null,
      },
      inspector: {
        ...rect(".inspector"),
        clientH: document.querySelector(".inspector")?.clientHeight ?? null,
        scrollH: document.querySelector(".inspector")?.scrollHeight ?? null,
      },
      rail: rect(".rail"),
      transport: rect(".transport"),
      topActionsOverlapChip: overlap(rect(".project-chip-wrap"), rect(".top-actions")),
      topActionsOverlapWindow: overlap(rect(".top-actions"), rect(".window-controls")),
      appMenuRight: rect(".app-menu")?.right ?? null,
      projectChipLeft: rect(".project-chip-wrap")?.x ?? null,
      clipped,
      scrollers,
      smallText: smallText.sort((a, b) => parseFloat(a.size) - parseFloat(b.size)).slice(0, 40),
      smallTextGroups: smallText.length,
      smallTextElements: smallText.reduce((sum, item) => sum + item.count, 0),
      visibleClips: document.querySelectorAll(".tl-clip").length,
      markerCount: document.querySelectorAll(".tl-marker").length,
      sectionBands: document.querySelectorAll(".tl-section-band").length,
    };
  });
}

const baselineSeed = baselineState();

/* ------------------------------------------------------------------ */
/* 1b. Layout at 4 viewports                                           */
/* ------------------------------------------------------------------ */

for (const [name, viewport] of [
  ["1440x900", { width: 1440, height: 900 }],
  ["1280x800", { width: 1280, height: 800 }],
  ["1920x1080", { width: 1920, height: 1080 }],
  ["1440x800", { width: 1440, height: 800 }],
]) {
  const { context, page } = await newAppContext(baselineSeed, { viewport, label: `layout-${name}` });
  const layout = await measureLayout(page);
  // Media panel view
  await page.locator(".rail-item", { hasText: "Media" }).click();
  await page.waitForTimeout(200);
  const layoutMedia = await measureLayout(page);
  results.layouts[name] = { generateView: layout, mediaView: layoutMedia };
  await shot(page, `audit-${name}-media.png`);
  if (name === "1440x900") {
    await page.locator(".rail-item", { hasText: "Generate" }).click();
    await page.waitForTimeout(200);
    await shot(page, "audit-1440x900-generate.png");
    // toolbar scroll position after scrolling to right
    const overflow = await page.evaluate(() => {
      const tb = document.querySelector(".tl-toolbar");
      if (!tb) return null;
      tb.scrollLeft = tb.scrollWidth;
      return { scrollLeft: tb.scrollLeft, max: tb.scrollWidth - tb.clientWidth };
    });
    results.layouts["1440x900"].toolbarScroll = overflow;
    await shot(page, "audit-1440x900-toolbar-scrolled.png");
  }
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 2. Accessibility: keyboard, focus visibility, names, targets        */
/* ------------------------------------------------------------------ */

async function activeInfo(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    return {
      tag: el.tagName,
      className: String(el.className || "").slice(0, 70),
      label: (el.getAttribute?.("aria-label") || el.innerText || el.textContent || "").trim().slice(0, 40),
      inDialog: !!el.closest?.('[role="dialog"]'),
    };
  });
}

{
  const { context, page } = await newAppContext(baselineSeed, { label: "a11y" });

  const tabSequence = [];
  for (let index = 0; index < 10; index += 1) {
    await page.keyboard.press("Tab");
    tabSequence.push(await activeInfo(page));
  }
  const shiftTabSequence = [];
  for (let index = 0; index < 3; index += 1) {
    await page.keyboard.press("Shift+Tab");
    shiftTabSequence.push(await activeInfo(page));
  }

  await page.keyboard.press("Shift");
  const focusProbes = await page.evaluate(() => {
    const props = [
      "outlineStyle",
      "outlineWidth",
      "outlineColor",
      "boxShadow",
      "borderColor",
      "backgroundColor",
      "color",
    ];
    const read = (el) => {
      const style = getComputedStyle(el);
      const out = {};
      for (const prop of props) out[prop] = style[prop];
      return out;
    };
    const targets = [
      ["FILE menu button", ".app-menu-item"],
      ["project chip", ".project-chip"],
      ["window control (minimize)", ".window-control"],
      ["rail item (Generate)", ".rail-item"],
      ["primary Export", ".top-actions .primary"],
      ["ghost 16:9", ".top-actions .ghost"],
      ["timeline icon-button (zoom out)", ".tl-zoom-group .icon-button"],
      ["timeline tool-pill (Loop)", ".tl-toggle:not(.active)"],
      ["timeline play", ".tl-play"],
      ["snap select", ".tl-snap select"],
      ["BPM input", ".bpm-input"],
      ["timeline Timings button", ".timings-trigger"],
      ["transport play", ".transport .play-button"],
      ["transport icon", ".transport .icon-button"],
      ["inspector textarea", ".inspector textarea"],
      ["inspector select", ".inspector select"],
      ["inspector range", ".inspector input[type=range]"],
    ];
    const results = [];
    for (const [name, selector] of targets) {
      const el = document.querySelector(selector);
      if (!el) {
        results.push({ name, selector, missing: true });
        continue;
      }
      el.blur();
      const before = read(el);
      el.focus({ preventScroll: true });
      const focused = document.activeElement === el;
      const after = read(el);
      const focusVisible = el.matches(":focus-visible");
      const changed = Object.keys(before).filter((key) => before[key] !== after[key]);
      const outlineVisible =
        after.outlineStyle !== "none" && parseFloat(after.outlineWidth) >= 1;
      const indicator = outlineVisible
        ? "outline"
        : changed.includes("boxShadow")
          ? "box-shadow"
          : changed.includes("borderColor")
            ? "border-color"
            : changed.includes("backgroundColor")
              ? "background"
              : changed.includes("color")
                ? "color"
                : "none";
      results.push({ name, selector, focused, focusVisible, indicator, changed, after });
      el.blur();
    }
    return results;
  });

  const domAudit = await page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    };
    const textOf = (el) => (el?.innerText || el?.textContent || "").replace(/\s+/g, " ").trim();
    const accessibleName = (el) => {
      const aria = el.getAttribute("aria-label");
      if (aria && aria.trim()) return { name: aria.trim(), source: "aria-label" };
      const by = el.getAttribute("aria-labelledby");
      if (by) {
        const text = by
          .split(/\s+/)
          .map((id) => textOf(document.getElementById(id)))
          .filter(Boolean)
          .join(" ");
        if (text) return { name: text, source: "aria-labelledby" };
      }
      if (["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)) {
        if (el.id) {
          const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
          if (label) return { name: textOf(label), source: "label-for" };
        }
        const wrap = el.closest("label");
        if (wrap) return { name: textOf(wrap), source: "wrapping-label" };
        if (el.getAttribute("title")) return { name: el.getAttribute("title"), source: "title" };
        if (el.getAttribute("placeholder")) return { name: el.getAttribute("placeholder"), source: "placeholder" };
        return { name: "", source: "missing" };
      }
      const text = textOf(el);
      if (text) return { name: text, source: "text" };
      if (el.getAttribute("title")) return { name: el.getAttribute("title"), source: "title" };
      const img = el.querySelector("img[alt]");
      if (img?.alt) return { name: img.alt, source: "img-alt" };
      return { name: "", source: "missing" };
    };

    const unnamed = [];
    const numericOnly = [];
    const titleOnly = [];
    for (const el of document.querySelectorAll("button, input, select, textarea, [role=button]")) {
      if (!visible(el)) continue;
      if (el.tagName === "INPUT" && ["hidden", "file"].includes(el.type)) continue;
      const acc = accessibleName(el);
      const desc = {
        tag: el.tagName,
        type: el.getAttribute("type"),
        className: String(el.className || "").slice(0, 60),
        id: el.id || null,
      };
      if (!acc.name) unnamed.push({ ...desc, html: el.outerHTML.slice(0, 120) });
      else if (/^[\d\s/·.]+$/.test(acc.name)) numericOnly.push({ ...desc, name: acc.name });
      else if (acc.source === "title") titleOnly.push({ ...desc, name: acc.name });
    }

    const tiny = [];
    for (const el of document.querySelectorAll("button, input[type=checkbox], input[type=radio], [role=button]")) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 24 || r.height < 24) {
        const acc = accessibleName(el);
        tiny.push({
          tag: el.tagName,
          className: String(el.className || "").slice(0, 60),
          name: acc.name.slice(0, 36) || "(unnamed)",
          w: Math.round(r.width * 10) / 10,
          h: Math.round(r.height * 10) / 10,
        });
      }
    }
    const tinyGroups = {};
    for (const item of tiny) {
      const key = `${item.className || item.tag} ${item.w}x${item.h}`;
      if (!tinyGroups[key]) tinyGroups[key] = { ...item, count: 0 };
      tinyGroups[key].count += 1;
    }

    const buttons = [...document.querySelectorAll("button")].filter(visible);
    const iconOnly = buttons
      .filter((el) => !textOf(el) && !el.getAttribute("aria-label"))
      .map((el) => ({
        className: String(el.className).slice(0, 60),
        title: el.getAttribute("title"),
        html: el.outerHTML.slice(0, 100),
      }));

    const headings = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")].map((el) => ({
      level: Number(el.tagName[1]),
      text: textOf(el),
    }));

    const ariaMeta = [...document.querySelectorAll("[aria-haspopup], [aria-expanded]")].map((el) => ({
      tag: el.tagName,
      className: String(el.className || "").slice(0, 50),
      haspopup: el.getAttribute("aria-haspopup"),
      expanded: el.getAttribute("aria-expanded"),
      name: accessibleName(el).name,
    }));

    const imgsNoAlt = [...document.querySelectorAll("img:not([alt])")].length;
    const liveRegions = [...document.querySelectorAll("[aria-live], [role=status], [role=alert]")].map((el) => ({
      className: String(el.className || "").slice(0, 50),
      role: el.getAttribute("role"),
      live: el.getAttribute("aria-live"),
    }));

    const smallFonts = {};
    for (const el of document.querySelectorAll("body *")) {
      if (!visible(el)) continue;
      const ownText = [...el.childNodes]
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent.trim())
        .join("");
      if (!ownText) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 10) {
        const key = `${String(el.className).split(" ")[0] || el.tagName}@${size}px`;
        smallFonts[key] = (smallFonts[key] || 0) + 1;
      }
    }

    return {
      unnamed: unnamed.slice(0, 30),
      unnamedCount: unnamed.length,
      numericOnly,
      titleOnly: titleOnly.slice(0, 20),
      tinyGroups: Object.values(tinyGroups).sort((a, b) => b.count - a.count),
      tinyCount: tiny.length,
      iconOnly,
      headings,
      ariaMeta,
      imgsNoAlt,
      liveRegions,
      smallFonts,
      counts: {
        buttons: buttons.length,
        focusable: document.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ).length,
      },
    };
  });

  const englishScan = await page.evaluate(() => {
    const TECH = /^(BPM|fps|TAP|M\d+|DRAFT|VFR|SAFE|PREVIEW|Bar|Line|Cut|Copy|ms|s|kg|px|OK|L|R|C|ID|URL|JSON|CSV|API|Tauri|WebCodecs|FFmpeg|H\.264|VP9|4K|1080p|720p|30|60|16:9|4:4|4:3|1:1|9:16)$/i;
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    };
    const textMap = new Map();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (!parent || ["SCRIPT", "STYLE", "NOSCRIPT"].includes(parent.tagName)) continue;
      if (!visible(parent)) continue;
      const raw = (node.textContent || "").replace(/\s+/g, " ").trim();
      if (!raw || !/[A-Za-z]{2,}/.test(raw) || /[А-Яа-яЁё]/.test(raw)) continue;
      const stripped = raw
        .split(/[\s·/|,.:×÷+\-–—()]+/)
        .filter((token) => token && !TECH.test(token) && !/^\d+([.,]\d+)?%?$/.test(token))
        .join(" ");
      if (!/[A-Za-z]{2,}/.test(stripped)) continue;
      const key = `${String(parent.className || parent.tagName).split(" ")[0]} :: ${raw.slice(0, 60)}`;
      textMap.set(key, (textMap.get(key) || 0) + 1);
    }
    const attrs = [];
    const attrSet = new Set();
    for (const el of document.querySelectorAll("[title], [aria-label], [placeholder]")) {
      if (!visible(el)) continue;
      for (const attr of ["title", "aria-label", "placeholder"]) {
        const value = el.getAttribute(attr);
        if (!value) continue;
        if (!/[A-Za-z]{2,}/.test(value) || /[А-Яа-яЁё]/.test(value)) continue;
        const key = `${attr}="${value.slice(0, 70)}" <${String(el.className || el.tagName).split(" ")[0]}>`;
        if (!attrSet.has(key)) {
          attrSet.add(key);
          attrs.push(key);
        }
      }
    }
    return {
      texts: [...textMap.entries()].map(([key, count]) => ({ key, count })),
      attrs: attrs.slice(0, 80),
    };
  });

  results.a11y.tabSequence = tabSequence;
  results.a11y.tabMoved = tabSequence.some(
    (item) => item && item.tag !== "BODY" && item.tag !== "HTML",
  );
  results.a11y.shiftTabSequence = shiftTabSequence;
  results.a11y.focusProbes = focusProbes;
  results.a11y.dom = domAudit;
  results.a11y.english = englishScan;
  await context.close();
}

/* Dialog flow: focus trap, initial focus, Space, pluralization, hint */
{
  const { context, page } = await newAppContext(baselineSeed, { label: "timings-dialog" });
  await page.locator(".timings-trigger").click();
  await page.waitForSelector(".timing-dialog");
  await page.waitForTimeout(350);
  const dialogInfo = await page.evaluate(() => {
    const d = document.querySelector(".timing-dialog");
    const active = document.activeElement;
    const titleId = d.getAttribute("aria-labelledby");
    const descId = d.getAttribute("aria-describedby");
    return {
      role: d.getAttribute("role"),
      ariaModal: d.getAttribute("aria-modal"),
      labelledby: titleId ? document.getElementById(titleId)?.textContent : null,
      describedby: descId ? document.getElementById(descId)?.textContent?.slice(0, 60) : null,
      initialFocus: {
        tag: active?.tagName,
        className: String(active?.className || ""),
        label: active?.getAttribute?.("aria-label"),
        text: (active?.textContent || "").trim().slice(0, 30),
      },
      rect: (() => {
        const r = d.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
      })(),
    };
  });
  await shot(page, "audit-timings-dialog.png");

  await page.keyboard.press("Space");
  await page.waitForTimeout(350);
  const openAfterSpace = (await page.locator(".timing-dialog").count()) > 0;
  if (!openAfterSpace) {
    await page.locator(".timings-trigger").click();
    await page.waitForSelector(".timing-dialog");
    await page.waitForTimeout(250);
  }

  await page.locator(".timing-head").click({ position: { x: 24, y: 24 } });
  await page.waitForTimeout(100);
  const tabTrap = [];
  for (let index = 0; index < 14; index += 1) {
    await page.keyboard.press("Tab");
    tabTrap.push(await activeInfo(page));
  }
  const tabTrapAllInside = tabTrap.every((item) => item && item.inDialog);
  const tabTrapUnique = new Set(tabTrap.map((item) => `${item?.tag}:${item?.className}:${item?.label}`)).size;

  await page.locator('button[aria-label="Добавить строку"]').click();
  await page.waitForTimeout(200);
  const pluralization = await page.evaluate(() => ({
    editorHead: document.querySelector(".timing-editor-head .mono.muted")?.textContent ?? null,
    foot: document.querySelector(".timing-foot .mono.muted")?.textContent ?? null,
    lineCount: document.querySelectorAll(".timing-line").length,
    wordRows: document.querySelectorAll(".word-row:not(.word-row-head)").length,
  }));

  const wordInput = page.locator(".word-row:not(.word-row-head) input").first();
  await wordInput.focus();
  const rowsBefore = await page.locator(".word-row:not(.word-row-head)").count();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(200);
  const rowsAfter = await page.locator(".word-row:not(.word-row-head)").count();

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(250);
  const dialogAt1280 = await page.evaluate(() => {
    const d = document.querySelector(".timing-dialog");
    const r = d.getBoundingClientRect();
    const body = document.querySelector(".timing-body");
    return {
      rect: { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom },
      viewport: { w: innerWidth, h: innerHeight },
      fitsViewport: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth,
      bodyScrollH: body?.scrollHeight ?? null,
      bodyClientH: body?.clientHeight ?? null,
      editorScroll: (() => {
        const el = document.querySelector(".timing-editor");
        return el ? { scrollW: el.scrollWidth, clientW: el.clientWidth } : null;
      })(),
    };
  });
  await shot(page, "audit-timings-dialog-1280.png");

  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  const dialogAfterEscape = {
    open: (await page.locator(".timing-dialog").count()) > 0,
    focus: await activeInfo(page),
  };

  results.a11y.dialog = {
    dialogInfo,
    openAfterSpace,
    spaceClosesDialog: !openAfterSpace,
    tabTrapAllInside,
    tabTrapUnique,
    tabTrap,
    pluralization,
    enterAddsWord: rowsAfter > rowsBefore,
    rowsBefore,
    rowsAfter,
    dialogAt1280,
    dialogAfterEscape,
  };
  await context.close();
}

/* Code-level bug probes: Escape in BPM / offset inputs */
{
  const { context, page } = await newAppContext(baselineSeed, { label: "input-escape" });
  const bpmInput = page.locator(".bpm-input");
  await bpmInput.click();
  await bpmInput.fill("200");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(350);
  const afterBpmEscape = await page.evaluate(async () => {
    const state = await window.__TAURI_INTERNALS__.invoke("load_project_state");
    return {
      inputValue: document.querySelector(".bpm-input")?.value,
      stateBpm: state?.timeline?.settings?.bpm,
    };
  });

  await page.locator(".tempo-pill").click();
  await page.waitForSelector(".tl-tempo-menu");
  await page.waitForTimeout(200);
  const offsetInput = page.locator(".tl-tempo-input");
  await offsetInput.click();
  await offsetInput.fill("0.500");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(350);
  const afterOffsetEscape = await page.evaluate(async () => {
    const state = await window.__TAURI_INTERNALS__.invoke("load_project_state");
    return {
      tempoMenuStillOpen: !!document.querySelector(".tl-tempo-menu"),
      stateOffset: state?.timeline?.settings?.offset,
    };
  });

  await bpmInput.click();
  await bpmInput.fill("140");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(300);
  const afterBpmEnter = await page.evaluate(async () => {
    const state = await window.__TAURI_INTERNALS__.invoke("load_project_state");
    return {
      inputValue: document.querySelector(".bpm-input")?.value,
      stateBpm: state?.timeline?.settings?.bpm,
    };
  });
  results.bugs = {
    escapeInBpmInputCommitsValue: afterBpmEscape.stateBpm === 200,
    afterBpmEscape,
    escapeInOffsetInput: afterOffsetEscape,
    enterCommit: afterBpmEnter,
  };
  await context.close();
}

/* Navigation mismatch, inspector tabs, inert shell controls */
{
  const { context, page } = await newAppContext(baselineSeed, { label: "nav-inert" });
  const navResults = [];
  for (const label of ["Lyrics", "Text", "Effects", "Presets", "Settings", "Media", "Generate"]) {
    await page.locator(".rail-item", { hasText: new RegExp(`^${label}$`) }).click();
    await page.waitForTimeout(90);
    navResults.push(
      await page.evaluate((clicked) => ({
        clicked,
        activeRail: document.querySelector(".rail-item.active")?.innerText.trim(),
        shownHeading: [...document.querySelectorAll(".context-view:not(.is-hidden) h2")]
          .map((h) => h.textContent)
          .join(" | "),
        shownEyebrow: [...document.querySelectorAll(".context-view:not(.is-hidden) .eyebrow")]
          .map((h) => h.textContent)
          .join(" | "),
      }), label),
    );
  }
  await page.locator(".rail-item", { hasText: /^Settings$/ }).click();
  await page.waitForTimeout(150);
  await shot(page, "audit-nav-settings-mismatch.png");

  const inspectorTabs = [];
  for (const label of ["Effects", "Settings", "Text"]) {
    await page.locator(".inspector-tabs button", { hasText: label }).click();
    await page.waitForTimeout(80);
    inspectorTabs.push(
      await page.evaluate((clicked) => ({
        clicked,
        activeTab: document.querySelector(".inspector-tabs button.active")?.textContent,
        activeCount: document.querySelectorAll(".inspector-tabs button.active").length,
        textareaPresent: !!document.querySelector(".inspector textarea"),
      }), label),
    );
  }

  const inert = [];
  async function probeInert(name, selector) {
    const before = await page.evaluate(() => ({
      notice: document.querySelector(".app-notice")?.innerText ?? null,
      menus: document.querySelectorAll(".file-menu").length,
      dialogs: document.querySelectorAll('[role="dialog"]').length,
      heading: document.querySelector(".context-view:not(.is-hidden) h2")?.textContent ?? null,
      bodyLen: document.body.innerHTML.length,
      selected: [...document.querySelectorAll(".selected")].length,
    }));
    try {
      await page.locator(selector).first().click({ timeout: 1500 });
    } catch (error) {
      inert.push({ name, selector, error: String(error).slice(0, 80) });
      return;
    }
    await page.waitForTimeout(180);
    const after = await page.evaluate(() => ({
      notice: document.querySelector(".app-notice")?.innerText ?? null,
      menus: document.querySelectorAll(".file-menu").length,
      dialogs: document.querySelectorAll('[role="dialog"]').length,
      heading: document.querySelector(".context-view:not(.is-hidden) h2")?.textContent ?? null,
      bodyLen: document.body.innerHTML.length,
      selected: [...document.querySelectorAll(".selected")].length,
    }));
    inert.push({
      name,
      selector,
      changed: JSON.stringify(before) !== JSON.stringify(after),
      before,
      after,
    });
    await page.keyboard.press("Escape");
    await page.mouse.click(700, 60);
  }
  await probeInert("Export (topbar)", ".top-actions .primary");
  await probeInert("16:9 aspect (topbar)", ".top-actions .ghost");
  await probeInert("EDIT placeholder menu", ".app-menu-item:nth-of-type(2)");
  await probeInert("New seed button", 'button[aria-label="Новый seed"]');
  await probeInert("Generate draft", ".context-view:not(.is-hidden) .primary.wide");
  await probeInert("Inspector Apply to all lines", ".inspector .ghost.wide");
  await probeInert("Rail Lyrics", ".rail-item:nth-child(3)");

  const placeholderTitles = await page.evaluate(() =>
    [...document.querySelectorAll(".app-menu-item")].map((el) => el.getAttribute("title")),
  );

  results.a11y.nav = { navResults, inspectorTabs, inert, placeholderTitles };
  await context.close();
}

/* Context menus, marker menu, tempo menu, file menu roles */
{
  const { context, page } = await newAppContext(baselineSeed, { label: "menus" });
  const clipMenu = page.locator(".tl-clip.video").first();
  await clipMenu.click({ button: "right" });
  await page.waitForTimeout(250);
  const clipMenuInfo = await page.evaluate(() => {
    const menu = document.querySelector(".tl-context-menu");
    if (!menu) return null;
    const r = menu.getBoundingClientRect();
    return {
      items: [...menu.querySelectorAll(".tl-menu-item")].map((b) => ({
        text: b.textContent.trim(),
        disabled: b.disabled,
      })),
      role: menu.getAttribute("role"),
      ariaLabel: menu.getAttribute("aria-label"),
      itemRoles: [...menu.querySelectorAll("button")].map((b) => b.getAttribute("role")),
      rect: { x: r.x, y: r.y, w: r.width, h: r.height },
      focused: document.activeElement?.tagName + "." + (document.activeElement?.className || ""),
    };
  });
  await shot(page, "audit-context-menu-clip.png");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const clipMenuClosedByEscape = (await page.locator(".tl-context-menu").count()) === 0;

  const laneBox = await page.locator(".tl-lane.tl-audio").boundingBox();
  await page.mouse.click(laneBox.x + 460, laneBox.y + laneBox.height / 2, { button: "right" });
  await page.waitForTimeout(250);
  const laneMenuItems = await page.locator(".tl-context-menu .tl-menu-item").allInnerTexts();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);

  const markerButton = page.locator(".tl-marker-list-button");
  await markerButton.click();
  await page.waitForTimeout(250);
  const markerMenuInfo = await page.evaluate(() => {
    const menu = document.querySelector(".tl-marker-menu");
    if (!menu) return null;
    return {
      header: menu.querySelector(".tl-marker-menu-head")?.innerText.trim(),
      rows: [...menu.querySelectorAll(".tl-marker-jump")].map((b) => b.innerText.replace(/\s+/g, " ").trim()),
      role: menu.getAttribute("role"),
      buttonAria: document.querySelector(".tl-marker-list-button")?.getAttribute("aria-label"),
      buttonText: document.querySelector(".tl-marker-list-button")?.innerText.trim(),
      buttonExpanded: document.querySelector(".tl-marker-list-button")?.getAttribute("aria-expanded"),
    };
  });
  await shot(page, "audit-marker-menu.png");
  await markerButton.click();
  await page.waitForTimeout(150);

  await page.locator(".tempo-pill").click();
  await page.waitForTimeout(300);
  const tempoMenuInfo = await page.evaluate(() => {
    const menu = document.querySelector(".tl-tempo-menu");
    if (!menu) return null;
    const r = menu.getBoundingClientRect();
    const center = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return {
      role: menu.getAttribute("role"),
      ariaLabel: menu.getAttribute("aria-label"),
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      inViewport: r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      hitCenter: center ? `${center.tagName}.${String(center.className).split(" ")[0]}` : null,
      text: menu.innerText.replace(/\s+/g, " ").trim().slice(0, 240),
    };
  });
  await shot(page, "audit-tempo-menu.png");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);

  const fileButton = page.getByRole("button", { name: "FILE", exact: true });
  await fileButton.click();
  await page.waitForTimeout(250);
  const fileMenuInfo = await page.evaluate(() => {
    const menu = document.querySelector(".file-menu");
    if (!menu) return null;
    return {
      role: menu.getAttribute("role"),
      ariaLabel: menu.getAttribute("aria-label"),
      items: [...menu.querySelectorAll(".file-menu-item")].map((b) => b.textContent.trim()),
      captions: [...menu.querySelectorAll(".file-menu-caption")].map((b) => b.textContent.trim()),
      fileButtonHaspopup: document.querySelector(".app-menu-item")?.getAttribute("aria-haspopup"),
      fileButtonExpanded: document.querySelector(".app-menu-item")?.getAttribute("aria-expanded"),
      chipHaspopup: document.querySelector(".project-chip")?.getAttribute("aria-haspopup"),
    };
  });
  await shot(page, "audit-file-menu.png");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);

  await page.locator(".project-chip").click();
  await page.waitForTimeout(250);
  const projectMenuInfo = await page.evaluate(() => {
    const menu = document.querySelector(".project-menu");
    if (!menu) return null;
    return {
      role: menu.getAttribute("role"),
      items: [...menu.querySelectorAll(".file-menu-item")].map((b) => b.textContent.trim()),
      animation: getComputedStyle(menu).animationName + " " + getComputedStyle(menu).animationDuration,
    };
  });
  await page.keyboard.press("Escape");

  results.a11y.menus = {
    clipMenuInfo,
    clipMenuClosedByEscape,
    laneMenuItems,
    markerMenuInfo,
    tempoMenuInfo,
    fileMenuInfo,
    projectMenuInfo,
  };
  await context.close();
}

/* Empty states */
{
  const { context, page } = await newAppContext(emptyState(), {
    label: "empty",
    projects: [],
  });
  await page.locator(".rail-item", { hasText: /^Media$/ }).click();
  await page.waitForTimeout(250);
  const emptyInfo = await page.evaluate(() => ({
    mediaEmpty: document.querySelector(".media-empty")?.innerText.replace(/\s+/g, " ").trim(),
    timelineHint: document.querySelector(".tl-empty-hint")?.textContent?.trim(),
    clips: document.querySelectorAll(".tl-clip").length,
    poolSummary: document.querySelector(".media-summary")?.innerText.replace(/\s+/g, " ").trim(),
  }));
  await shot(page, "audit-empty-media.png");
  await page.getByRole("button", { name: "FILE", exact: true }).click();
  await page.waitForTimeout(250);
  const emptyFileMenu = await page.evaluate(() => ({
    text: document.querySelector(".file-menu")?.innerText.replace(/\s+/g, " ").trim(),
  }));
  await shot(page, "audit-empty-file-menu.png");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(120);
  await page.locator(".tl-marker-list-button").click();
  await page.waitForTimeout(200);
  const emptyMarkerMenu = await page.evaluate(() => ({
    text: document.querySelector(".tl-marker-menu")?.innerText.replace(/\s+/g, " ").trim(),
  }));
  await shot(page, "audit-empty-markers.png");
  results.a11y.empty = { emptyInfo, emptyFileMenu, emptyMarkerMenu };
  await context.close();
}

/* Reduced motion */
{
  const { context, page } = await newAppContext(baselineSeed, {
    label: "reduced-motion",
    reducedMotion: "reduce",
  });
  const motionInfo = await page.evaluate(() => {
    const style = (selector) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const s = getComputedStyle(el);
      return {
        animationName: s.animationName,
        animationDuration: s.animationDuration,
        transitionDuration: s.transitionDuration,
      };
    };
    return {
      clip: style(".tl-clip"),
      clipAnimations: document.querySelector(".tl-clip")?.getAnimations().length ?? null,
      runningAnimations: document.getAnimations().map((a) => ({
        name: a.animationName || a.transitionProperty || "anim",
        playState: a.playState,
      })),
      projectMenuRule: (() => {
        for (const sheet of document.styleSheets) {
          let rules;
          try {
            rules = sheet.cssRules;
          } catch {
            continue;
          }
          for (const rule of rules) {
            if (rule.selectorText === ".project-menu" && rule.style?.animation === "none") return true;
          }
        }
        return false;
      })(),
    };
  });
  await page.locator(".tl-clip.video").first().click({ button: "right" });
  await page.waitForTimeout(80);
  const contextMenuAnim = await page.evaluate(() => {
    const el = document.querySelector(".tl-context-menu");
    const s = el ? getComputedStyle(el) : null;
    return s ? { animationName: s.animationName, animationDuration: s.animationDuration } : null;
  });
  await page.keyboard.press("Escape");
  await page.locator(".project-chip").click();
  await page.waitForTimeout(80);
  const projectMenuAnim = await page.evaluate(() => {
    const el = document.querySelector(".project-menu");
    const s = el ? getComputedStyle(el) : null;
    return s ? { animationName: s.animationName, animationDuration: s.animationDuration } : null;
  });
  await page.keyboard.press("Escape");
  await page.locator(".tempo-pill").click();
  await page.waitForTimeout(80);
  const tempoMenuAnim = await page.evaluate(() => {
    const el = document.querySelector(".tl-tempo-menu");
    const s = el ? getComputedStyle(el) : null;
    return s ? { animationName: s.animationName, animationDuration: s.animationDuration } : null;
  });
  results.motion = { reduced: motionInfo, contextMenuAnim, projectMenuAnim, tempoMenuAnim };
  await context.close();
}

/* Five states on core controls */
{
  const { context, page } = await newAppContext(baselineSeed, { label: "states" });
  const props = ["backgroundColor", "backgroundImage", "borderColor", "color", "opacity"];
  const readStyle = (selector) =>
    page.locator(selector).first().evaluate((el, propList) => {
      const s = getComputedStyle(el);
      const out = {};
      for (const prop of propList) out[prop] = s[prop];
      return out;
    }, props);
  async function probeStates(name, selector) {
    const loc = page.locator(selector).first();
    const def = await readStyle(selector);
    await page.mouse.move(700, 40);
    await page.waitForTimeout(200);
    await loc.hover({ force: true });
    await page.waitForTimeout(220);
    const hover = await readStyle(selector);
    const box = await loc.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(220);
    const active = await readStyle(selector);
    await page.mouse.move(6, 320);
    await page.mouse.up();
    await page.waitForTimeout(80);
    await page.mouse.move(760, 52);
    await page.waitForTimeout(200);
    const disabled = await loc.evaluate((el) => {
      const clone = el.cloneNode(true);
      clone.disabled = true;
      clone.style.position = "fixed";
      clone.style.left = "-999px";
      clone.style.top = "0";
      el.parentElement?.appendChild(clone);
      const s = getComputedStyle(clone);
      const out = { opacity: s.opacity, cursor: s.cursor, backgroundColor: s.backgroundColor };
      clone.remove();
      return out;
    });
    const changed = (a, b) =>
      props.filter((prop) => a[prop] !== b[prop]);
    return {
      name,
      selector,
      default: { opacity: def.opacity, borderColor: def.borderColor, backgroundColor: def.backgroundColor },
      hoverChanges: changed(def, hover),
      activeChangesVsHover: changed(hover, active),
      activeChangesVsDefault: changed(def, active),
      disabled,
    };
  }
  const states = [];
  states.push(await probeStates("primary (Export)", ".top-actions .primary"));
  states.push(await probeStates("ghost (16:9)", ".top-actions .ghost"));
  states.push(await probeStates("tool-pill (Loop)", ".tl-toggle:not(.active)"));
  states.push(await probeStates("icon-button (zoom out)", ".tl-zoom-group .icon-button"));
  states.push(await probeStates("play button (timeline)", ".tl-play"));
  states.push(await probeStates("rail item (Lyrics)", ".rail-item:nth-child(3)"));
  states.push(await probeStates("app menu item (FILE)", ".app-menu-item"));
  await page.getByRole("button", { name: "FILE", exact: true }).click();
  await page.waitForTimeout(150);
  states.push(await probeStates("file menu item", ".file-menu-item"));
  await page.keyboard.press("Escape");
  results.states = states;
  results.motion.normalClip = await readStyle(".tl-clip");
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 3. Contrast (WCAG 2.x)                                              */
/* ------------------------------------------------------------------ */

{
  const hexToRgb = (hex) => {
    const value = hex.replace("#", "");
    const full = value.length === 3 ? value.split("").map((c) => c + c).join("") : value;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  };
  const parseColor = (value) => {
    if (Array.isArray(value)) return value;
    if (value.startsWith("#")) return hexToRgb(value);
    const match = value.match(/rgba?\(([^)]+)\)/);
    if (match) return match[1].split(",").map((part) => parseFloat(part.trim()));
    return [0, 0, 0];
  };
  const blend = (fg, bg, alpha = 1) => {
    const f = parseColor(fg);
    const b = parseColor(bg);
    const a = f.length > 3 ? f[3] : alpha;
    return [0, 1, 2].map((i) => f[i] * a + b[i] * (1 - a));
  };
  const luminance = (rgb) => {
    const [r, g, b] = rgb.map((channel) => {
      const c = channel / 255;
      return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (fg, bg, bgAlpha = 1) => {
    const bgRgb = parseColor(bg);
    const fgRgb = fg.length > 2 && typeof fg === "string" ? parseColor(fg) : fg;
    const fgFinal = blend(fgRgb, bgRgb, 1);
    const l1 = luminance(fgFinal);
    const l2 = luminance(bgRgb);
    return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
  };
  const tokens = {
    bg: "#111316",
    panel: "#181b1f",
    panelRaised: "#1f2328",
    panelSoft: "#0c0e10",
    border: "#31353c",
    text: "#eceef0",
    muted: "#a6abb3",
    accent: "#a3b86c",
    accentStrong: "#b7cb80",
    accentActive: "#a8be74",
    steel: "#c3c9d1",
    danger: "#d96a6a",
    warning: "#c9a45e",
    content: "#8e74ae",
    lane: "#141619",
    menu: "#1a1c20",
    preview: "#0d0f12",
    previewDeep: "#090a0c",
  };
  const pairs = [
    { name: "text on bg", fg: tokens.text, bg: tokens.bg },
    { name: "text on panel", fg: tokens.text, bg: tokens.panel },
    { name: "text on panel-raised", fg: tokens.text, bg: tokens.panelRaised },
    { name: "text on panel-soft", fg: tokens.text, bg: tokens.panelSoft },
    { name: "muted on bg", fg: tokens.muted, bg: tokens.bg },
    { name: "muted on panel", fg: tokens.muted, bg: tokens.panel },
    { name: "muted on panel-raised", fg: tokens.muted, bg: tokens.panelRaised },
    { name: "muted on panel-soft", fg: tokens.muted, bg: tokens.panelSoft },
    { name: "muted on lane (#141619)", fg: tokens.muted, bg: tokens.lane },
    { name: "muted on menu (#1a1c20)", fg: tokens.muted, bg: tokens.menu },
    { name: "accent on panel", fg: tokens.accent, bg: tokens.panel },
    { name: "accent on bg", fg: tokens.accent, bg: tokens.bg },
    { name: "accent on accent-soft over panel", fg: tokens.accent, bg: blend("rgba(163,184,108,0.1)", tokens.panel) },
    { name: "accent-strong on panel", fg: tokens.accentStrong, bg: tokens.panel },
    { name: "steel on panel", fg: tokens.steel, bg: tokens.panel },
    { name: "steel on bg", fg: tokens.steel, bg: tokens.bg },
    { name: "warning on bg", fg: tokens.warning, bg: tokens.bg },
    { name: "warning on panel", fg: tokens.warning, bg: tokens.panel },
    { name: "warning on warning-tint over panel", fg: tokens.warning, bg: blend("rgba(201,164,94,0.08)", tokens.panel) },
    { name: "danger on bg", fg: tokens.danger, bg: tokens.bg },
    { name: "danger on panel", fg: tokens.danger, bg: tokens.panel },
    { name: "danger on danger-tint over panel", fg: tokens.danger, bg: blend("rgba(217,106,106,0.08)", tokens.panel) },
    { name: "content on bg", fg: tokens.content, bg: tokens.bg },
    { name: "content on panel", fg: tokens.content, bg: tokens.panel },
    { name: "content on preview (#0d0f12) — lyric is large text (>=34px, needs 3:1)", fg: tokens.content, bg: tokens.preview, large: true },
    { name: "content on preview deep (#090a0c) — large text", fg: tokens.content, bg: tokens.previewDeep, large: true },
    { name: "primary label #0b0c0e on accent", fg: "#0b0c0e", bg: tokens.accent },
    { name: "primary label on accent-strong (hover)", fg: "#0b0c0e", bg: tokens.accentStrong },
    { name: "primary label on #a8be74 (active)", fg: "#0b0c0e", bg: tokens.accentActive },
    { name: "topbar menu #d6dae0 on #1c1f24", fg: "#d6dae0", bg: "#1c1f24" },
    { name: "topbar menu #d6dae0 on #141619", fg: "#d6dae0", bg: "#141619" },
    { name: "track-btn #7b7f88 on #121417", fg: "#7b7f88", bg: "#121417" },
    { name: "tool-pill.muted #5e6068 on #15171a", fg: "#5e6068", bg: "#15171a" },
    { name: "ruler bar #cbd0d7 on #17191d", fg: "#cbd0d7", bg: "#17191d" },
    { name: "ruler time muted @75% over #17191d", fg: blend("rgba(166,171,179,0.75)", "#17191d"), bg: "#17191d" },
    { name: "preview HUD rgba(238,240,242,.52) over #0d0f12", fg: blend("rgba(238,240,242,0.52)", "#0d0f12"), bg: "#0d0f12" },
    { name: "preview footer rgba(238,240,242,.46) over #0b0d0f", fg: blend("rgba(238,240,242,0.46)", "#0b0d0f"), bg: "#0b0d0f" },
    { name: "SAFE label rgba(255,255,255,.22) over #0d0f12", fg: blend("rgba(255,255,255,0.22)", "#0d0f12"), bg: "#0d0f12" },
    { name: "banned media row: text at 42% opacity over panel", fg: blend("rgba(236,238,240,0.42)", tokens.panel), bg: tokens.panel },
    { name: "banned media row: muted at 42% opacity over panel", fg: blend("rgba(166,171,179,0.42)", tokens.panel), bg: tokens.panel },
    { name: "hidden track label: controls at 50% over #1a1d21", fg: blend("rgba(166,171,179,0.5)", "#1a1d21"), bg: "#1a1d21" },
    { name: "media-badge VFR #d8b76a on badge tint", fg: "#d8b76a", bg: blend("rgba(216,183,106,0.06)", tokens.panel) },
    { name: "app-notice #e6d7b0 on #232018", fg: "#e6d7b0", bg: "#232018" },
    { name: "input focus border rgba(163,184,108,.5) over #0c0e10 vs border #31353c", fg: blend("rgba(163,184,108,0.5)", "#0c0e10"), bg: tokens.border, ui: true },
  ];
  const table = pairs.map((pair) => {
    const ratio = contrast(pair.fg, pair.bg);
    const threshold = pair.ui ? 3 : pair.large ? 3 : 4.5;
    return {
      name: pair.name,
      fg: typeof pair.fg === "string" ? pair.fg : `rgb(${pair.fg.map((v) => Math.round(v)).join(",")})`,
      bg: typeof pair.bg === "string" ? pair.bg : `rgb(${pair.bg.map((v) => Math.round(v)).join(",")})`,
      ratio,
      threshold,
      pass: ratio >= threshold,
      large: !!pair.large,
      ui: !!pair.ui,
    };
  });
  results.contrast = { tokens, table, failures: table.filter((row) => !row.pass) };
}

/* ------------------------------------------------------------------ */
/* 4. Static CSS / source hygiene                                      */
/* ------------------------------------------------------------------ */

{
  const css = await readFile(path.join(ROOT, "src", "styles", "app.css"), "utf8");
  const srcFiles = [
    "src/App.tsx",
    "src/features/media/MediaPanel.tsx",
    "src/features/timeline/Timeline.tsx",
    "src/features/timings/TimingsDialog.tsx",
    "src/features/generate/GeneratePanel.tsx",
    "src/features/spike/SpikePanel.tsx",
  ];
  const source = (await Promise.all(srcFiles.map((file) => readFile(path.join(ROOT, file), "utf8")))).join("\n");
  const classes = [...new Set([...css.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map((m) => m[1]))];
  const dynamicPrefixes = ["tl-track-", "tl-section-", "tl-lane", "tool-", "is-"];
  const genericStates = new Set([
    "active", "selected", "hidden", "locked", "muted", "danger", "close", "playing", "armed",
    "placeholder", "open", "error", "ok", "info", "good", "warn", "low", "on", "off", "dragging",
  ]);
  const unusedClasses = classes.filter(
    (cls) =>
      !genericStates.has(cls) &&
      !source.includes(cls) &&
      !dynamicPrefixes.some((prefix) => cls.startsWith(prefix)),
  );
  const hexOutsideRoot = css.replace(/:root\s*\{[^}]*\}/s, "");
  const hexCounts = {};
  for (const match of hexOutsideRoot.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
    const key = match[0].toLowerCase();
    hexCounts[key] = (hexCounts[key] || 0) + 1;
  }
  const radii = {};
  for (const match of css.matchAll(/border-radius:\s*([^;]+);/g)) {
    const key = match[1].trim();
    radii[key] = (radii[key] || 0) + 1;
  }
  const todoHits = source.match(/\b(TODO|FIXME|HACK|XXX)\b/g) ?? [];
  results.static = {
    cssBytes: css.length,
    cssLines: css.split("\n").length,
    unusedClassCount: unusedClasses.length,
    unusedClasses,
    rawHexDistinct: Object.keys(hexCounts).length,
    rawHexTop: Object.entries(hexCounts).sort((a, b) => b[1] - a[1]).slice(0, 20),
    radii,
    todoHits,
    warnings: { warningToken: "#c9a45e", warningVfr: "#d8b76a", bladeBlue: "#5b9dff" },
  };
}

/* ------------------------------------------------------------------ */
/* 5. CSP baseline in the production build                             */
/* ------------------------------------------------------------------ */

{
  const indexHtml = await readFile(path.join(DIST, "index.html"), "utf8");
  const inlineScripts = [...indexHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].filter(
    (m) => m[1].trim().length > 0,
  ).length;
  const inlineStyleTags = [...indexHtml.matchAll(/<style\b/g)].length;
  const distAssets = await stat(path.join(DIST, "assets"));
  const assetFiles = (await import("node:fs/promises")).readdir(path.join(DIST, "assets"));
  const assets = await assetFiles;
  const mapFiles = assets.filter((file) => file.endsWith(".map"));
  const { context, page } = await newAppContext(baselineSeed, { label: "csp" });
  const pageCsp = await page.evaluate(async () => {
    await document.fonts.ready;
    return {
      violations: window.__cspViolations ?? [],
      fontsStatus: document.fonts.status,
      fontFaces: document.fonts.size,
      fontsLoaded: [...document.fonts].filter((face) => face.status === "loaded").length,
      fontChecks: {
        plexSans: document.fonts.check('13px "IBM Plex Sans"'),
        plexMono: document.fonts.check('12px "IBM Plex Mono"'),
        unbounded: document.fonts.check('700 20px "Unbounded"'),
      },
      styleAttrElements: document.querySelectorAll("[style]").length,
      imgDataUris: [...document.querySelectorAll("img")].filter((img) => img.src.startsWith("data:")).length,
      brokenImgs: [...document.querySelectorAll("img")].filter((img) => img.complete && img.naturalWidth === 0).length,
      scripts: [...document.scripts].map((s) => ({ src: s.getAttribute("src"), inline: !s.src && !!s.textContent.trim() })),
      resources: performance.getEntriesByType("resource").map((r) => ({
        name: r.name.split("/").pop(),
        type: r.initiatorType,
        size: r.transferSize,
      })),
    };
  });
  results.csp = {
    policy: PROD_CSP,
    indexHtml: { inlineScripts, inlineStyleTags, bytes: indexHtml.length },
    sourcemapsShipped: mapFiles,
    distIndexExists: true,
    page: pageCsp,
  };
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 6. Performance sanity: baseline vs 200 clips                        */
/* ------------------------------------------------------------------ */

await (async () => {
  // helper injected as a function into page.evaluate below
  async function page_evaluate_sampler(page, duration, mode) {
    return page.evaluate(
      ({ duration, mode }) => {
        return new Promise((resolve) => {
          const frames = [];
          const longTasks = [];
          let observer = null;
          try {
            observer = new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) longTasks.push(Math.round(entry.duration));
            });
            observer.observe({ entryTypes: ["longtask"] });
          } catch {
            observer = null;
          }
          const start = performance.now();
          let last = start;
          const scroll = document.querySelector(".tl-scroll");
          let zoomEvents = 0;
          let lastZoom = 0;
          const finish = () => {
            observer?.disconnect();
            const sorted = [...frames].sort((a, b) => a - b);
            const total = frames.reduce((sum, v) => sum + v, 0);
            const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
            resolve({
              frames: frames.length,
              avgMs: frames.length ? Math.round((total / frames.length) * 100) / 100 : null,
              p50Ms: Math.round(pct(0.5) * 100) / 100,
              p95Ms: Math.round(pct(0.95) * 100) / 100,
              maxMs: sorted.length ? Math.round(sorted[sorted.length - 1] * 100) / 100 : null,
              framesOver25ms: frames.filter((v) => v > 25).length,
              framesOver33ms: frames.filter((v) => v > 33.4).length,
              framesOver50ms: frames.filter((v) => v > 50).length,
              longTasks,
              longTaskCount: longTasks.length,
              longTaskMaxMs: longTasks.length ? Math.max(...longTasks) : 0,
              approxFps: frames.length ? Math.round((frames.length / ((performance.now() - start) / 1000)) * 10) / 10 : null,
              finalZoom: document.querySelector(".tl-zoom-value")?.textContent,
              scrollLeft: scroll?.scrollLeft,
              scrollWidth: scroll?.scrollWidth,
            });
          };
          const tick = (now) => {
            frames.push(now - last);
            last = now;
            const elapsed = now - start;
            if (mode === "scroll" && scroll) {
              const max = Math.max(0, scroll.scrollWidth - scroll.clientWidth);
              const phase = (elapsed % (duration * 2)) / duration;
              const progress = phase <= 1 ? phase : 2 - phase;
              scroll.scrollLeft = Math.round(max * progress);
            } else if (mode === "zoom" && scroll) {
              if (elapsed - lastZoom > 140 && zoomEvents < 10) {
                lastZoom = elapsed;
                zoomEvents += 1;
                scroll.dispatchEvent(
                  new WheelEvent("wheel", {
                    deltaY: -100,
                    ctrlKey: true,
                    bubbles: true,
                    cancelable: true,
                  }),
                );
              }
            }
            if (elapsed < duration) requestAnimationFrame(tick);
            else finish();
          };
          requestAnimationFrame(tick);
        });
      },
      { duration, mode },
    );
  }

  async function snapshot(page) {
    return page.evaluate(() => ({
      domNodes: document.querySelectorAll("*").length,
      clips: document.querySelectorAll(".tl-clip").length,
      clipNodes: document.querySelector(".tl-clip")
        ? document.querySelector(".tl-clip").querySelectorAll("*").length + 1
        : 0,
      rulerMarks: document.querySelectorAll(".tl-ruler-mark").length,
      heapUsedMB: performance.memory
        ? Math.round((performance.memory.usedJSHeapSize / 1048576) * 10) / 10
        : null,
      heapTotalMB: performance.memory
        ? Math.round((performance.memory.totalJSHeapSize / 1048576) * 10) / 10
        : null,
      nav: (() => {
        const nav = performance.getEntriesByType("navigation")[0];
        return nav
          ? {
              domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd),
              loadMs: Math.round(nav.loadEventEnd),
            }
          : null;
      })(),
    }));
  }

  // baseline
  {
    const { context, page } = await newAppContext(baselineSeed, { label: "perf-baseline" });
    await page.waitForTimeout(300);
    const before = await snapshot(page);
    const scroll = await page_evaluate_sampler(page, 1600, "scroll");
    const zoom = await page_evaluate_sampler(page, 1600, "zoom");
    await page.locator(".tl-play").click();
    const playback = await page_evaluate_sampler(page, 2000, "playback");
    await page.locator(".tl-play").click();
    await page.waitForTimeout(150);
    const after = await snapshot(page);
    results.performance.baseline = { before, scroll, zoom, playback, after };
    await context.close();
  }

  // stress 200
  {
    const { context, page, log } = await newAppContext(stressState(200), {
      label: "perf-stress-200",
    });
    await page.waitForTimeout(400);
    const before = await snapshot(page);
    await shot(page, "audit-stress-200.png");
    const scroll = await page_evaluate_sampler(page, 1800, "scroll");
    const zoom = await page_evaluate_sampler(page, 1800, "zoom");
    await page.locator(".tl-play").click();
    const playback = await page_evaluate_sampler(page, 2000, "playback");
    await page.locator(".tl-play").click();
    await page.waitForTimeout(150);
    const after = await snapshot(page);
    const stressLayout = await measureLayout(page);
    results.performance.stress200 = {
      before,
      scroll,
      zoom,
      playback,
      after,
      stressLayout: {
        toolbarOverflow: stressLayout.timelineToolbar.horizontallyOverflowing,
        clips: stressLayout.visibleClips,
        domNodes: before.domNodes,
      },
      consoleErrors: log.consoleErrors.slice(0, 5),
    };
    await context.close();
  }
})();

/* ------------------------------------------------------------------ */
/* Output                                                              */
/* ------------------------------------------------------------------ */

await browser.close();
server.close();

function summarize() {
  const ll = (key) => {
    const v = results.layouts[key]?.generateView;
    if (!v) return null;
    return {
      viewport: v.viewport,
      toolbar: {
        clientW: v.timelineToolbar.clientW,
        scrollW: v.timelineToolbar.scrollW,
        overflow: v.timelineToolbar.horizontallyOverflowing,
        scrollH: v.timelineToolbar.scrollH,
        clientH: v.timelineToolbar.clientH,
      },
      statusVisible: v.timelineStatusVisible,
      statusHeight: v.timelineStatusHeight,
      snapSelect: v.snapSelect,
      letterbox: v.letterbox,
      previewHudOverlap: v.previewHudOverlap?.overlaps ?? null,
      smallTextGroups: v.smallTextGroups,
      smallTextElements: v.smallTextElements,
      emptyBelowLanes: v.emptyBelowLanes,
      inspectorScrolls: v.scrollers[".inspector-body"]?.scrollableY,
      mediaListScrolls: results.layouts[key]?.mediaView.scrollers[".media-list"]?.scrollableY,
      htmlOverflow: v.htmlOverflow,
    };
  };
  return {
    layouts: Object.fromEntries(Object.keys(results.layouts).map((key) => [key, ll(key)])),
    a11y: {
      tabMoved: results.a11y.tabMoved,
      tabSequence: results.a11y.tabSequence?.map((item) => `${item?.tag}.${item?.className}`),
      focusProbes: results.a11y.focusProbes?.map((p) => `${p.name}: ${p.indicator}${p.focusVisible ? "" : " (not :focus-visible)"}`),
      unnamedCount: results.a11y.dom?.unnamedCount,
      unnamed: results.a11y.dom?.unnamed?.slice(0, 10),
      numericOnly: results.a11y.dom?.numericOnly,
      tinyCount: results.a11y.dom?.tinyCount,
      tinyGroups: results.a11y.dom?.tinyGroups?.slice(0, 12),
      iconOnly: results.a11y.dom?.iconOnly,
      headings: results.a11y.dom?.headings,
      englishTexts: results.a11y.english?.texts?.map((t) => t.key).slice(0, 80),
      englishAttrs: results.a11y.english?.attrs?.slice(0, 40),
      dialog: results.a11y.dialog
        ? {
            dialogInfo: results.a11y.dialog.dialogInfo,
            spaceClosesDialog: results.a11y.dialog.spaceClosesDialog,
            tabTrapAllInside: results.a11y.dialog.tabTrapAllInside,
            tabTrapUnique: results.a11y.dialog.tabTrapUnique,
            pluralization: results.a11y.dialog.pluralization,
            enterAddsWord: results.a11y.dialog.enterAddsWord,
            dialogAt1280: results.a11y.dialog.dialogAt1280,
            dialogAfterEscape: results.a11y.dialog.dialogAfterEscape,
          }
        : null,
      nav: results.a11y.nav
        ? {
            navResults: results.a11y.nav.navResults,
            inspectorTabs: results.a11y.nav.inspectorTabs,
            inert: results.a11y.nav.inert?.map((i) => ({ name: i.name, changed: i.changed, error: i.error })),
            placeholderTitles: results.a11y.nav.placeholderTitles,
          }
        : null,
      menus: results.a11y.menus,
      empty: results.a11y.empty,
    },
    bugs: results.bugs,
    contrastFailures: results.contrast.failures,
    states: results.states?.map((s) => ({
      name: s.name,
      hover: s.hoverChanges,
      activeVsHover: s.activeChangesVsHover,
      activeVsDefault: s.activeChangesVsDefault,
      disabled: s.disabled,
    })),
    motion: results.motion,
    static: {
      cssBytes: results.static.cssBytes,
      unusedClassCount: results.static.unusedClassCount,
      unusedClasses: results.static.unusedClasses,
      rawHexDistinct: results.static.rawHexDistinct,
      radii: results.static.radii,
      todoHits: results.static.todoHits,
    },
    csp: {
      inlineScripts: results.csp.indexHtml.inlineScripts,
      inlineStyleTags: results.csp.indexHtml.inlineStyleTags,
      violations: results.csp.page?.violations,
      fonts: results.csp.page?.fontChecks,
      fontsLoaded: results.csp.page?.fontsLoaded,
      fontFaces: results.csp.page?.fontFaces,
      brokenImgs: results.csp.page?.brokenImgs,
      sourcemaps: results.csp.sourcemapsShipped,
    },
    performance: {
      baseline: results.performance.baseline && {
        before: results.performance.baseline.before,
        scroll: results.performance.baseline.scroll,
        zoom: results.performance.baseline.zoom,
        playback: results.performance.baseline.playback,
        after: results.performance.baseline.after,
      },
      stress200: results.performance.stress200 && {
        before: results.performance.stress200.before,
        scroll: results.performance.stress200.scroll,
        zoom: results.performance.stress200.zoom,
        playback: results.performance.stress200.playback,
        after: results.performance.stress200.after,
        consoleErrors: results.performance.stress200.consoleErrors,
      },
    },
    consoleProblems: results.console
      .filter((entry) => entry.consoleErrors.length || entry.pageErrors.length)
      .map((entry) => ({
        label: entry.label,
        consoleErrors: entry.consoleErrors.slice(0, 5),
        pageErrors: entry.pageErrors.slice(0, 5),
      })),
    screenshots: results.screenshots,
  };
}

const summary = summarize();
await writeFile(
  path.join(QA_DIR, "audit-ui-results.json"),
  JSON.stringify(results, null, 2),
);
console.log(JSON.stringify(summary, null, 2));
