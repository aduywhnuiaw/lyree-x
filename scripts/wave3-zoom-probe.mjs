/**
 * Quick zoom-performance probe for the 200-clip stress fixture.
 *
 * Usage:
 *   npm.cmd run build
 *   node scripts/wave3-zoom-probe.mjs
 *
 * Serves dist/ with the production CSP, mocks Tauri IPC with 200 timeline
 * clips and measures frame cadence during 10 Ctrl+wheel zoom steps. Headless
 * Edge runs with software rendering, so numbers are relative sanity data.
 */
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const PORT = Number(process.env.WAVE3_ZOOM_PORT || 4291);
const EDGE =
  process.env.AUDIT_BROWSER ||
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

if (!existsSync(path.join(DIST, "index.html"))) {
  console.error("dist/index.html not found — run `npm.cmd run build` first.");
  process.exit(1);
}

const tauriConf = JSON.parse(
  await readFile(path.join(ROOT, "src-tauri", "tauri.conf.json"), "utf8"),
);
const PROD_CSP = tauriConf.app.security.csp;
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".png": "image/png",
  ".svg": "image/svg+xml",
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
    if (!info || !info.isFile()) file = path.join(DIST, "index.html");
    const body = await readFile(file);
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
      "Content-Security-Policy": PROD_CSP,
      "Cache-Control": "no-store",
    });
    res.end(body);
  } catch {
    res.writeHead(500);
    res.end("Internal server error");
  }
});
await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));
const BASE = `http://127.0.0.1:${PORT}/`;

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

function stressState(count = 200) {
  const tracks = [
    { id: "text", name: "Text", kind: "text", muted: false, solo: false, locked: false, hidden: false },
    { id: "video", name: "Video", kind: "video", muted: false, solo: false, locked: false, hidden: false },
    { id: "audio", name: "Audio", kind: "audio", muted: false, solo: false, locked: false, hidden: false },
    { id: "sfx", name: "SFX", kind: "audio", role: "sfx", muted: false, solo: false, locked: false, hidden: false },
  ];
  const clips = [];
  for (let index = 0; index < count; index += 1) {
    const track = tracks[index % tracks.length];
    const row = Math.floor(index / tracks.length);
    const kind = track.kind === "audio" ? "audio" : track.kind === "text" ? "text" : "video";
    clips.push({
      id: `stress-${index}`,
      trackId: track.id,
      kind,
      name: `Clip ${index}`,
      start: row * 1.6,
      duration: 1.5,
      offset: 0,
      ...(kind === "audio" ? { waveform: makeWaveform(64, index + 1) } : {}),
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
      markers: [],
      settings: { bpm: 128, beatsPerBar: 4, offset: 0, fps: 30, snap: "1/4", zoom: 48, loop: false, follow: true, metronome: false },
      clips,
    },
  };
}

function tauriMock({ seed }) {
  const memory = JSON.parse(seed);
  let callbackId = 1;
  const svg = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#222"/></svg>',
  )}`;
  const command = (cmd, args = {}) => {
    switch (cmd) {
      case "load_project_state":
        return JSON.parse(JSON.stringify(memory));
      case "save_project_state":
      case "save_project_to":
        return args.path ?? null;
      case "projects_directory":
        return "C:\\Users\\Kirill\\AppData\\Local\\Lyree X\\projects";
      case "list_projects":
      case "missing_media":
      case "import_media":
        return [];
      default:
        if (String(cmd).startsWith("plugin:")) return cmd === "plugin:event|listen" ? 1 : null;
        return null;
    }
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    invoke: async (cmd, args) => command(cmd, args),
    transformCallback: () => callbackId++,
    unregisterCallback: () => undefined,
    convertFileSrc: () => svg,
  };
}

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  locale: "ru-RU",
});
await context.addInitScript(tauriMock, { seed: JSON.stringify(stressState(200)) });
const page = await context.newPage();
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForSelector(".app-shell");
await page.waitForTimeout(500);

const result = await page.evaluate(async () => {
  const scroll = document.querySelector(".tl-scroll");
  const frames = [];
  let last = performance.now();
  let running = true;
  const tick = (now) => {
    if (!running) return;
    frames.push(now - last);
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  await new Promise((resolve) => setTimeout(resolve, 300));
  frames.length = 0;
  last = performance.now();
  const rect = scroll.getBoundingClientRect();
  for (let index = 0; index < 10; index += 1) {
    scroll.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: index < 6 ? -100 : 100,
        ctrlKey: true,
        clientX: rect.left + 300,
        clientY: rect.top + 80,
        bubbles: true,
        cancelable: true,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
  await new Promise((resolve) => setTimeout(resolve, 120));
  running = false;
  const sorted = [...frames].sort((a, b) => a - b);
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
  return {
    clips: document.querySelectorAll(".tl-clip").length,
    zoomLabel: document.querySelector(".tl-zoom-value")?.textContent ?? null,
    frames: frames.length,
    avgMs: Number((frames.reduce((sum, value) => sum + value, 0) / Math.max(1, frames.length)).toFixed(2)),
    p95Ms: Number(pct(0.95).toFixed(2)),
    maxMs: Number(Math.max(...frames).toFixed(2)),
    framesOver16_7: frames.filter((value) => value > 16.7).length,
    framesOver25: frames.filter((value) => value > 25).length,
  };
});

console.log(JSON.stringify(result, null, 2));
await browser.close();
server.close();
