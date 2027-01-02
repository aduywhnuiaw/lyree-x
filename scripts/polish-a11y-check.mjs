/**
 * Targeted Playwright checks for the polish/accessibility fixes.
 *
 * Usage:
 *   npm.cmd run build
 *   node scripts/polish-a11y-check.mjs
 *
 * Serves dist/ with the production CSP and mocked Tauri IPC (deterministic
 * fixtures, no user files touched). Writes docs/qa/polish-a11y-results.json.
 */
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readFile, writeFile, mkdir, stat, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const QA_DIR = path.join(ROOT, "docs", "qa");
const PORT = Number(process.env.POLISH_AUDIT_PORT || 4199);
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
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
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

/* ------------------------------------------------------------------ */
/* Fixtures                                                           */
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
    energy: Array.from({ length: 60 }, (_, i) => ({
      time: i / 2,
      rms: 0.4,
      low: 0.3,
      mid: 0.3,
      high: 0.2,
      spectral_flux: 0.2,
    })),
    sections: [
      { start: 0, end: 4, label: "intro", energy: 0.3 },
      { start: 4, end: 11, label: "verse", energy: 0.5 },
      { start: 11, end: 19, label: "chorus", energy: 0.86 },
      { start: 19, end: 22, label: "break", energy: 0.38 },
      { start: 22, end: 30, label: "outro", energy: 0.46 },
    ],
  };
}

const analysisRaw = buildAnalysisRaw();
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
    filmstrip: ["C:\\Media\\intro_f1.jpg"],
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
    scenes: [3.2],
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

function baselineState() {
  return {
    version: 1,
    media,
    favorites: ["m-vid-2"],
    banned: ["m-banned"],
    timings: null,
    timeline: {
      version: 1,
      tracks: [
        { id: "text", name: "Text", kind: "text", muted: false, solo: false, locked: false, hidden: false },
        { id: "video", name: "Video", kind: "video", muted: false, solo: false, locked: false, hidden: false },
        { id: "audio", name: "Audio", kind: "audio", muted: false, solo: false, locked: false, hidden: false },
      ],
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
          waveform: makeWaveform(160, 3),
        },
      ],
      analysis: {
        bpm: 127.96,
        confidence: 0.94,
        offset: 0.14,
        beatsPerBar: 4,
        duration: 30,
        beats: analysisRaw.beats,
        downbeats: analysisRaw.downbeats,
        onsets: analysisRaw.onsets,
        energy: analysisRaw.energy,
        sections: analysisRaw.sections,
      },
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
      tracks: [
        { id: "text", name: "Text", kind: "text", muted: false, solo: false, locked: false, hidden: false },
        { id: "video", name: "Video", kind: "video", muted: false, solo: false, locked: false, hidden: false },
        { id: "audio", name: "Audio", kind: "audio", muted: false, solo: false, locked: false, hidden: false },
      ],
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

function tauriMock({ seed, analysisSeed }) {
  const KEY = "__lyree_polish_state__";
  let memory = JSON.parse(seed);
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) memory = JSON.parse(raw);
    else localStorage.setItem(KEY, seed);
  } catch {
    /* ignore */
  }
  const persist = (next) => {
    memory = next;
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };
  const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
  let callbackId = 1;
  const callbacks = new Map();
  const svgFor = (filePath) => {
    let hash = 0;
    const text = String(filePath || "media");
    for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
    const hue = hash % 360;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 24% 26%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 18% 11%)"/></linearGradient></defs><rect width="160" height="90" fill="url(#g)"/></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  };
  const command = (cmd, args = {}) => {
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
        return [
          {
            name: "Night Drive (final cut).lyrx",
            path: "C:\\Users\\Kirill\\AppData\\Local\\Lyree X\\projects\\Night Drive (final cut).lyrx",
            modified: 1798732800,
          },
          {
            name: "Recovered project.lyrx",
            path: "C:\\Users\\Kirill\\AppData\\Local\\Lyree X\\projects\\Recovered project.lyrx",
            modified: 1798646400,
          },
          {
            name: "Очень длинное название проекта для проверки затухания имени и ResizeObserver 2027.lyrx",
            path: "C:\\Users\\Kirill\\AppData\\Local\\Lyree X\\projects\\Очень длинное название проекта для проверки затухания имени и ResizeObserver 2027.lyrx",
            modified: 1798560000,
          },
        ];
      case "missing_media":
        return [];
      case "analyze_audio":
        return clone(analysisSeed);
      case "import_media":
        return [];
      case "detect_scenes":
        return [1.2, 4.8];
      default:
        if (String(cmd).startsWith("plugin:")) return cmd === "plugin:event|listen" ? 1 : null;
        return null;
    }
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    invoke: async (cmd, args) => command(cmd, args),
    transformCallback: (cb, once) => {
      const id = callbackId++;
      callbacks.set(id, { cb, once });
      return id;
    },
    unregisterCallback: (id) => callbacks.delete(id),
    convertFileSrc: svgFor,
  };
}

/* ------------------------------------------------------------------ */
/* Browser helpers                                                     */
/* ------------------------------------------------------------------ */

const browser = await chromium.launch({ executablePath: EDGE, headless: true });

const results = {
  startedAt: new Date().toISOString(),
  checks: {},
  consoleProblems: [],
  sourcemaps: [],
};

const distAssets = await readdir(path.join(DIST, "assets"));
results.sourcemaps = distAssets.filter((name) => name.endsWith(".map"));

async function openApp(state, options = {}) {
  const context = await browser.newContext({
    viewport: options.viewport ?? { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: "ru-RU",
    reducedMotion: options.reducedMotion ?? "no-preference",
  });
  await context.addInitScript(tauriMock, {
    seed: JSON.stringify(state),
    analysisSeed: JSON.stringify(analysisRaw),
  });
  const page = await context.newPage();
  const problems = { label: options.label ?? "app", consoleErrors: [], pageErrors: [], csp: [] };
  page.on("console", (message) => {
    if (message.type() === "error") problems.consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => problems.pageErrors.push(String(error)));
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__cspViolations.push({ directive: event.violatedDirective, blocker: event.blockedURI });
    });
  });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.waitForSelector(".app-shell");
  await page.waitForTimeout(450);
  problems.csp = await page.evaluate(() => window.__cspViolations ?? []);
  if (options.label) results.consoleProblems.push(problems);
  return { context, page, problems };
}

async function activeInfo(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    return {
      tag: el.tagName,
      className: String(el.className || "").slice(0, 70),
      label: (el.getAttribute?.("aria-label") || el.innerText || el.textContent || "")
        .trim()
        .slice(0, 48),
      inDialog: !!el.closest?.('[role="dialog"]'),
      inMenu: !!el.closest?.('[role="menu"]'),
    };
  });
}

async function readState(page) {
  return page.evaluate(() => window.__TAURI_INTERNALS__.invoke("load_project_state"));
}

const baselineSeed = baselineState();
const emptySeed = emptyState();

/* ------------------------------------------------------------------ */
/* 1. Global Tab navigation + menus + dialog focus trap                */
/* ------------------------------------------------------------------ */
{
  const { context, page } = await openApp(baselineSeed, { label: "tab-navigation" });
  const initial = await activeInfo(page);
  const tabSequence = [];
  for (let index = 0; index < 14; index += 1) {
    await page.keyboard.press("Tab");
    tabSequence.push(await activeInfo(page));
  }
  const shiftTabSequence = [];
  for (let index = 0; index < 4; index += 1) {
    await page.keyboard.press("Shift+Tab");
    shiftTabSequence.push(await activeInfo(page));
  }
  const tabMoved = tabSequence.every((item) => item && item.tag !== "BODY" && item.tag !== "HTML");
  const uniqueTabStops = new Set(tabSequence.map((item) => `${item?.tag}:${item?.className}:${item?.label}`)).size;
  const shiftMoved = shiftTabSequence.every((item) => item && item.tag !== "BODY" && item.tag !== "HTML");

  // File menu: focus enters, arrow keys move, Escape restores trigger focus.
  await page.locator(".app-menu-item").first().click();
  await page.waitForTimeout(120);
  const menuOpen = await page.evaluate(() => {
    const menu = document.querySelector(".file-menu");
    return {
      role: menu?.getAttribute("role") ?? null,
      itemsRole: [...(menu?.querySelectorAll(".file-menu-item") ?? [])].map((el) => el.getAttribute("role")),
      triggerHaspopup: document.querySelector(".app-menu-item")?.getAttribute("aria-haspopup"),
      focusInMenu: !!document.activeElement?.closest(".file-menu"),
      focusedText: (document.activeElement?.textContent || "").trim().slice(0, 30),
    };
  });
  await page.keyboard.press("ArrowDown");
  const afterArrow = await activeInfo(page);
  await page.keyboard.press("Tab");
  const afterMenuTab = await activeInfo(page);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  const afterMenuEscape = await activeInfo(page);
  const menuClosed = (await page.locator(".file-menu").count()) === 0;

  // Radix LyricsImportDialog: focus trap + Escape restore + Space inside textarea.
  if (await page.locator(".lyr-panel").evaluate((el) => el.classList.contains("is-hidden"))) {
    await page.locator(".timings-trigger").click();
    await page.waitForTimeout(180);
  }
  await page.locator('.lyr-head-actions .lyr-btn[title^="Импорт"]').first().click();
  await page.waitForSelector(".lyr-import-dialog");
  await page.waitForTimeout(200);
  const dialogRole = await page.evaluate(() => {
    const dialog = document.querySelector(".lyr-import-dialog");
    return {
      role: dialog?.getAttribute("role") ?? null,
      labelledby: dialog?.getAttribute("aria-labelledby") ? document.getElementById(dialog.getAttribute("aria-labelledby"))?.textContent : null,
    };
  });
  const dialogTabStops = [];
  for (let index = 0; index < 12; index += 1) {
    await page.keyboard.press("Tab");
    dialogTabStops.push(await activeInfo(page));
  }
  const dialogTrap = dialogTabStops.every((item) => item?.inDialog);
  const textarea = page.locator(".lyr-import-dialog textarea");
  await textarea.focus();
  await page.keyboard.type("привет мир");
  const textareaValue = await textarea.inputValue();
  const dialogStillOpenAfterTyping = (await page.locator(".lyr-import-dialog").count()) > 0;
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const dialogClosed = (await page.locator(".lyr-import-dialog").count()) === 0;
  const dialogAfterCloseFocus = await activeInfo(page);

  // Radix WhisperDialog: focus trap + Escape restore to the header trigger.
  await page.locator(".lyr-head-actions .whisper-lyr-trigger").first().click();
  await page.waitForSelector(".whisper-dialog");
  await page.waitForTimeout(300);
  const whisperDialogInfo = await page.evaluate(() => {
    const dialog = document.querySelector(".whisper-dialog");
    return {
      role: dialog?.getAttribute("role") ?? null,
      labelledby: dialog?.getAttribute("aria-labelledby")
        ? document.getElementById(dialog.getAttribute("aria-labelledby"))?.textContent
        : null,
    };
  });
  const whisperTabStops = [];
  for (let index = 0; index < 10; index += 1) {
    await page.keyboard.press("Tab");
    whisperTabStops.push(await activeInfo(page));
  }
  const whisperTrap = whisperTabStops.every((item) => item?.inDialog);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  const whisperClosed = (await page.locator(".whisper-dialog").count()) === 0;
  const whisperAfterCloseFocus = await activeInfo(page);

  // Radix ExportDialog (topbar and File menu paths): focus trap + Escape restore.
  const exportButton = page.locator(".top-actions .primary");
  await exportButton.click();
  await page.waitForSelector(".export-dialog");
  await page.waitForTimeout(300);
  const exportDialogInfo = await page.evaluate(() => {
    const dialog = document.querySelector(".export-dialog");
    return {
      role: dialog?.getAttribute("role") ?? null,
      labelledby: dialog?.getAttribute("aria-labelledby")
        ? document.getElementById(dialog.getAttribute("aria-labelledby"))?.textContent
        : null,
    };
  });
  const exportTabStops = [];
  for (let index = 0; index < 12; index += 1) {
    await page.keyboard.press("Tab");
    exportTabStops.push(await activeInfo(page));
  }
  const exportTrap = exportTabStops.every((item) => item?.inDialog);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  const exportClosed = (await page.locator(".export-dialog").count()) === 0;
  const exportAfterCloseFocus = await activeInfo(page);
  // Open from File menu item and close: focus falls back to the topbar Export button.
  await page.locator(".app-menu-item").first().click();
  await page.waitForTimeout(100);
  await page.locator(".file-menu-item", { hasText: "Экспорт…" }).click();
  await page.waitForSelector(".export-dialog");
  await page.waitForTimeout(200);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(220);
  const exportMenuCloseFocus = await activeInfo(page);
  results.checks.exportDialog = {
    ...exportDialogInfo,
    tabTrapAllInside: exportTrap,
    uniqueStops: new Set(exportTabStops.map((i) => `${i?.tag}:${i?.label}`)).size,
    closedByEscape: exportClosed,
    focusAfterClose: exportAfterCloseFocus,
    focusAfterMenuClose: exportMenuCloseFocus,
  };

  results.checks.tabNavigation = {
    initial,
    tabSequence: tabSequence.map((item) => `${item?.tag}.${item?.className}`),
    shiftTabSequence: shiftTabSequence.map((item) => `${item?.tag}.${item?.className}`),
    tabMoved,
    shiftMoved,
    uniqueTabStops,
    fileMenu: {
      ...menuOpen,
      afterArrow: afterArrow?.label,
      afterTab: `${afterMenuTab?.tag}.${afterMenuTab?.className}`,
      afterEscapeFocus: afterMenuEscape?.label,
      closedByEscape: menuClosed,
    },
    importDialog: {
      ...dialogRole,
      tabTrapAllInside: dialogTrap,
      uniqueStops: new Set(dialogTabStops.map((i) => `${i?.tag}:${i?.label}`)).size,
      textareaValue,
      dialogStillOpenAfterTyping,
      closedByEscape: dialogClosed,
      focusAfterClose: dialogAfterCloseFocus,
    },
    whisperDialog: {
      ...whisperDialogInfo,
      tabTrapAllInside: whisperTrap,
      uniqueStops: new Set(whisperTabStops.map((i) => `${i?.tag}:${i?.label}`)).size,
      closedByEscape: whisperClosed,
      focusAfterClose: whisperAfterCloseFocus,
    },
  };
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 2. Focus-visible indicators                                         */
/* ------------------------------------------------------------------ */
{
  const { context, page } = await openApp(baselineSeed, { label: "focus-rings" });
  // Keyboard modality first so :focus-visible applies to programmatic focus.
  await page.keyboard.press("Shift");
  const probes = await page.evaluate(() => {
    const read = (el) => {
      const s = getComputedStyle(el);
      return {
        outlineStyle: s.outlineStyle,
        outlineWidth: s.outlineWidth,
        outlineColor: s.outlineColor,
        boxShadow: s.boxShadow,
        borderColor: s.borderColor,
        backgroundColor: s.backgroundColor,
      };
    };
    const targets = [
      ["Файл (topbar)", ".app-menu-item"],
      ["Проект (chip)", ".project-chip"],
      ["Окно: свернуть", ".window-control"],
      ["Rail: Генерация", ".rail-item"],
      ["Snap select", ".tl-snap select"],
      ["BPM input", ".bpm-input"],
      ["Timeline tool-pill", ".tool-pill.tl-toggle"],
      ["Timeline icon-button", ".tl-zoom-group .icon-button"],
      ["Timeline play", ".tl-play"],
      ["Inspector textarea", ".inspector textarea"],
      ["Inspector select", ".inspector select"],
      ["Latest lyrics/import button", ".lyr-btn"],
      ["Search icon button", ".seed-actions .icon-button"],
    ];
    return targets.map(([name, selector]) => {
      const el = document.querySelector(selector);
      if (!el) return { name, selector, missing: true };
      el.blur();
      const before = read(el);
      el.focus({ preventScroll: true });
      const after = read(el);
      const focusVisible = el.matches(":focus-visible");
      const outlineVisible =
        after.outlineStyle !== "none" && parseFloat(after.outlineWidth) >= 1;
      const boxShadowChanged = before.boxShadow !== after.boxShadow && after.boxShadow !== "none";
      const borderChanged = before.borderColor !== after.borderColor;
      const indicator = outlineVisible
        ? "outline"
        : boxShadowChanged
          ? "box-shadow"
          : borderChanged
            ? "border-color"
            : "none";
      const result = {
        name,
        selector,
        focused: document.activeElement === el,
        focusVisible,
        indicator,
        outlineColor: after.outlineColor,
        boxShadow: after.boxShadow,
        borderColor: after.borderColor,
      };
      el.blur();
      return result;
    });
  });
  // BPM pill focus-within (wait past the 140ms border transition).
  await page.locator(".bpm-input").focus();
  await page.waitForTimeout(220);
  const bpmPillFocus = await page.evaluate(() => {
    const pill = document.querySelector(".bpm-pill");
    const s = getComputedStyle(pill);
    return { borderColor: s.borderColor, boxShadow: s.boxShadow };
  });
  // Mouse click on a control must not leave a keyboard focus ring.
  await page.locator(".rail-item").first().click();
  const mouseClickFocusMatches = await page.evaluate(() => {
    const el = document.querySelector(".rail-item.active");
    return {
      focused: document.activeElement === el,
      focusVisible: el?.matches(":focus-visible") ?? false,
    };
  });
  results.checks.focusRings = {
    pointerFocus: mouseClickFocusMatches,
    probes,
    bpmPillFocus,
    allHaveIndicator: probes.every((p) => !p.missing && p.indicator !== "none"),
  };
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 3. Escape restores values in BPM / offset / seed / inspector text   */
/* ------------------------------------------------------------------ */
{
  const { context, page } = await openApp(baselineSeed, { label: "escape-cancel" });
  const bpmInput = page.locator(".bpm-input");
  await bpmInput.click();
  await bpmInput.fill("200");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  const afterBpmEscape = {
    inputValue: await bpmInput.inputValue(),
    stateBpm: (await readState(page))?.timeline?.settings?.bpm,
  };
  await bpmInput.click();
  await bpmInput.fill("140");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
  const afterBpmEnter = {
    inputValue: await bpmInput.inputValue(),
    stateBpm: (await readState(page))?.timeline?.settings?.bpm,
  };

  await page.locator(".tempo-pill").click();
  await page.waitForSelector(".tl-tempo-menu");
  await page.waitForTimeout(160);
  const tempoFocus = await activeInfo(page);
  const offsetInput = page.locator(".tl-tempo-input");
  await offsetInput.click();
  await offsetInput.fill("0.500");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const afterOffsetEscape = {
    inputValue: await offsetInput.inputValue(),
    stateOffset: (await readState(page))?.timeline?.settings?.offset,
    menuStillOpen: (await page.locator(".tl-tempo-menu").count()) > 0,
    focusAfterEscape: await activeInfo(page),
  };
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  const afterTempoClose = {
    menuOpen: (await page.locator(".tl-tempo-menu").count()) > 0,
    focus: await activeInfo(page),
  };

  const seedInput = page.locator(".seed-input");
  await seedInput.click();
  await seedInput.fill("999");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(180);
  const afterSeedEscape = { inputValue: await seedInput.inputValue() };

  const inspectorTextarea = page.locator(".inspector textarea");
  const beforeText = await inspectorTextarea.inputValue();
  await inspectorTextarea.click();
  await inspectorTextarea.fill("Изменённый текст");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(180);
  const afterTextareaEscape = {
    before: beforeText,
    inputValue: await inspectorTextarea.inputValue(),
  };

  // Clip inspector numeric field also cancels on Escape.
  await page.locator(".tl-clip.video").first().click({ button: "right" });
  await page.waitForTimeout(140);
  await page.locator(".tl-context-menu .tl-menu-item", { hasText: "Свойства клипа" }).click();
  await page.waitForSelector(".tl-inspector");
  const clipField = page.locator('.tl-inspector input[aria-label="X"]');
  const clipFieldBefore = await clipField.inputValue();
  await clipField.click();
  await clipField.fill("0.5");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(180);
  const clipFieldAfterEscape = await clipField.inputValue();
  await page.locator('.tl-inspector button[aria-label="Закрыть инспектор"]').click();

  results.checks.escapeCancel = {
    bpm: { afterBpmEscape, afterBpmEnter },
    offset: { afterOffsetEscape, afterTempoClose, tempoInitialFocus: tempoFocus },
    seed: afterSeedEscape,
    inspectorTextarea: afterTextareaEscape,
    clipInspectorNumber: { before: clipFieldBefore, afterEscape: clipFieldAfterEscape },
  };
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 4. Space in LyricsPanel + typing guard                             */
/* ------------------------------------------------------------------ */
{
  const { context, page } = await openApp(baselineSeed, { label: "space-and-typing" });
  // The Lyrics panel starts hidden; open it from the Timeline "Тайминги" button.
  if (await page.locator(".lyr-panel").evaluate((el) => el.classList.contains("is-hidden"))) {
    await page.locator(".timings-trigger").click();
    await page.waitForTimeout(180);
  }
  // Baseline has no lyric lines; click the "Добавить строку" button via focus + Space.
  const addButton = page.locator(".lyr-empty-actions .primary");
  await addButton.focus();
  const playLabelBefore = await page.locator(".tl-play").getAttribute("aria-label");
  const linesBefore = await page.evaluate(() => document.querySelectorAll(".lyr-empty").length);
  await page.keyboard.press("Space");
  await page.waitForTimeout(200);
  const playLabelAfter = await page.locator(".tl-play").getAttribute("aria-label");
  const linesAfter = await page.evaluate(() => document.querySelectorAll(".lyr-empty").length);
  const bodyFocus = await activeInfo(page);
  // Stop playback again.
  await page.keyboard.press("Space");
  await page.waitForTimeout(150);

  // Create a line with click, then type single-letter hotkeys inside quick word input.
  await page.locator(".lyr-empty-actions .primary").click();
  await page.waitForTimeout(200);
  const quickWord = page.locator(".lyr-quick-word");
  await quickWord.click();
  const clipsBefore = await page.evaluate(() => document.querySelectorAll(".tl-clip").length);
  const markersBefore = await page.evaluate(() => document.querySelectorAll(".tl-marker").length);
  await page.keyboard.type("с л о");
  const quickWordValue = await quickWord.inputValue();
  const clipsAfter = await page.evaluate(() => document.querySelectorAll(".tl-clip").length);
  const markersAfter = await page.evaluate(() => document.querySelectorAll(".tl-marker").length);
  const heldKeyStillActive = await page.evaluate(() => document.activeElement?.classList.contains("lyr-quick-word"));

  results.checks.spaceAndTyping = {
    spaceOnLyricsButton: {
      playLabelBefore,
      playLabelAfter,
      linesBefore,
      linesAfter,
      buttonActivated: linesAfter !== linesBefore,
      activeElement: `${bodyFocus?.tag}.${bodyFocus?.className}`,
    },
    typingInQuickWord: {
      value: quickWordValue,
      clipsBefore,
      clipsAfter,
      markersBefore,
      markersAfter,
      focusStayedInInput: heldKeyStillActive,
    },
  };
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 5. Rail switching + inspector tabs                                  */
/* ------------------------------------------------------------------ */
{
  const { context, page } = await openApp(baselineSeed, { label: "rail-and-tabs" });
  const expected = {
    generate: "Генерация",
    media: "Медиа",
    lyrics: "Тайминги",
    text: "Текст",
    effects: "Эффекты",
    presets: "Пресеты",
    settings: "Настройки",
  };
  const navResults = [];
  for (const [id, heading] of Object.entries(expected)) {
    await page.locator(`.rail-item[data-nav="${id}"]`).click();
    await page.waitForTimeout(160);
    const info = await page.evaluate(() => {
      const activeRail = document.querySelector(".rail-item.active");
      const visibleViews = [...document.querySelectorAll(".context-view")].filter(
        (el) => getComputedStyle(el).display !== "none",
      );
      const visible = visibleViews[0];
      return {
        activeNav: activeRail?.getAttribute("data-nav") ?? null,
        ariaCurrent: activeRail?.getAttribute("aria-current") ?? null,
        visibleViewCount: visibleViews.length,
        heading: visible?.querySelector("h2")?.textContent?.trim() ?? null,
        eyebrow: visible?.querySelector(".eyebrow")?.textContent?.trim() ?? null,
        hasPlaceholder: !!visible?.querySelector(".cx-placeholder"),
        hasControls: visible?.querySelectorAll("button, input, select").length ?? 0,
        lyricsPanelOpen: !document.querySelector(".lyr-panel")?.classList.contains("is-hidden"),
      };
    });
    navResults.push({
      id,
      expectedHeading: heading,
      ...info,
      headingMatches: info.heading === heading,
      activeMatches: info.activeNav === id && info.ariaCurrent === "page",
    });
  }
  const inspectorTabs = [];
  for (const id of ["effects", "settings", "text"]) {
    await page.locator(`.inspector-tabs button[data-tab="${id}"]`).click();
    await page.waitForTimeout(100);
    inspectorTabs.push({
      clicked: id,
      ...(await page.evaluate(() => ({
        activeTab: document.querySelector(".inspector-tabs button.active")?.getAttribute("data-tab") ?? null,
        selected: document
          .querySelector('.inspector-tabs button[aria-selected="true"]')
          ?.getAttribute("data-tab") ?? null,
        textareaPresent: !!document.querySelector(".inspector-pane textarea"),
        placeholderPresent: !!document.querySelector(".inspector-pane .inspector-placeholder"),
        panelLabelledby: document.querySelector(".inspector-pane")?.getAttribute("aria-labelledby") ?? null,
      }))),
    });
  }
  results.checks.railAndTabs = { navResults, inspectorTabs };
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 5b. Lyrics panel starts hidden and toggles from the Timeline button */
/* ------------------------------------------------------------------ */
{
  const { context, page } = await openApp(baselineSeed, { label: "lyrics-toggle" });
  const read = () =>
    page.evaluate(() => {
      const panel = document.querySelector(".lyr-panel");
      const trigger = document.querySelector(".timings-trigger");
      const preview = document.querySelector(".preview-card");
      return {
        exists: !!panel,
        hidden: panel ? panel.classList.contains("is-hidden") : null,
        display: panel ? getComputedStyle(panel).display : null,
        expanded: trigger?.getAttribute("aria-expanded") ?? null,
        active: trigger?.classList.contains("active") ?? null,
        previewHeight: Math.round(preview?.getBoundingClientRect().height ?? 0),
      };
    });
  const initial = await read();
  await page.locator(".timings-trigger").click();
  await page.waitForTimeout(180);
  const opened = await read();
  await page.locator(".timings-trigger").click();
  await page.waitForTimeout(180);
  const closed = await read();
  await page.locator(".timings-trigger").click();
  await page.waitForTimeout(180);
  const reopened = await read();
  await page.locator(".lyr-collapse").click();
  await page.waitForTimeout(180);
  const collapsedByChevron = await read();
  results.checks.lyricsToggle = {
    initial,
    opened,
    closed,
    reopened,
    collapsedByChevron,
    ok:
      initial.exists === true &&
      initial.hidden === true &&
      initial.display === "none" &&
      initial.expanded === "false" &&
      opened.hidden === false &&
      opened.expanded === "true" &&
      opened.display !== "none" &&
      opened.previewHeight < initial.previewHeight &&
      closed.hidden === true &&
      closed.expanded === "false" &&
      reopened.hidden === false &&
      collapsedByChevron.hidden === true,
  };
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 6. Layout / pluralization / contrast / hit targets / menus          */
/* ------------------------------------------------------------------ */
{
  const layout = {};
  for (const [name, viewport] of [
    ["1440x900", { width: 1440, height: 900 }],
    ["1440x800", { width: 1440, height: 800 }],
    ["1280x800", { width: 1280, height: 800 }],
  ]) {
    const { context, page } = await openApp(baselineSeed, { label: `layout-${name}`, viewport });
    layout[name] = await page.evaluate(() => {
      const round = (n) => Math.round(n * 10) / 10;
      const rect = (selector) => {
        const el = document.querySelector(selector);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: round(r.x), y: round(r.y), w: round(r.width), h: round(r.height), right: round(r.right), bottom: round(r.bottom) };
      };
      const toolbar = document.querySelector(".tl-toolbar");
      const toolbarRect = toolbar.getBoundingClientRect();
      const status = document.querySelector(".timeline-status");
      const statusRect = status.getBoundingClientRect();
      const snap = document.querySelector(".tl-snap select");
      const snapRect = snap.getBoundingClientRect();
      const hud = document.querySelector(".preview-hud");
      const safe = document.querySelector(".safe-zone");
      const stage = document.querySelector(".preview-stage");
      const hudSpans = [...hud.children].map((el) => el.getBoundingClientRect());
      const safeRect = safe.getBoundingClientRect();
      const before = getComputedStyle(safe, "::before");
      const labelVisible = before.content !== "none" && before.content !== '""';
      const fontSize = parseFloat(before.fontSize) || 8;
      const label = {
        left: safeRect.left + safeRect.width / 2 - 14,
        right: safeRect.left + safeRect.width / 2 + 14,
        top: safeRect.top + 2,
        bottom: safeRect.top + 2 + fontSize + 2,
      };
      const overlap = labelVisible && hudSpans.some(
        (r) => r.left < label.right && r.right > label.left && r.top < label.bottom && r.bottom > label.top,
      );
      const toolbarChildren = [...toolbar.children].map((child) => {
        const r = child.getBoundingClientRect();
        return {
          className: child.className,
          left: round(r.left),
          right: round(r.right),
          top: round(r.top),
          bottom: round(r.bottom),
          inside: r.left >= toolbarRect.left - 0.5 && r.right <= toolbarRect.right + 0.5 && r.top >= toolbarRect.top - 0.5 && r.bottom <= toolbarRect.bottom + 0.5,
        };
      });
      const trackBtn = document.querySelector(".track-btn")?.getBoundingClientRect();
      const markerList = document.querySelector(".tl-marker-list-button");
      return {
        viewport: { w: innerWidth, h: innerHeight },
        htmlOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        toolbar: {
          clientW: toolbar.clientWidth,
          scrollW: toolbar.scrollWidth,
          clientH: toolbar.clientHeight,
          h: round(toolbarRect.height),
          overflowsX: toolbar.scrollWidth > toolbar.clientWidth + 1,
          childrenInside: toolbarChildren.every((child) => child.inside),
          children: toolbarChildren,
        },
        status: {
          visible: statusRect.right <= toolbarRect.right + 0.5 && statusRect.left >= toolbarRect.left - 0.5 && statusRect.bottom <= toolbarRect.bottom + 0.5,
          height: round(statusRect.height),
          width: round(statusRect.width),
          text: status.innerText.replace(/\s+/g, " ").trim(),
        },
        snapSelect: { value: snap.value, width: round(snapRect.width), textVisible: snapRect.width >= 55 },
        preview: {
          stageHeight: round(stage.getBoundingClientRect().height),
          frame: rect(".preview-frame"),
          hudVisible: hudSpans.length,
          safeLabelVisible: labelVisible,
          hudOverlapSafe: overlap,
        },
        trackButton: trackBtn ? { w: round(trackBtn.width), h: round(trackBtn.height) } : null,
        markerListButton: markerList ? { h: round(markerList.getBoundingClientRect().height), ariaLabel: markerList.getAttribute("aria-label") } : null,
      };
    });
    await page.screenshot({ path: path.join(QA_DIR, `polish-a11y-${name}.png`) });
    await context.close();
  }
  results.checks.layout = layout;

  // Plural / contrast / targets / menus in baseline + empty states.
  {
    const { context, page } = await openApp(baselineSeed, { label: "strings-contrast-menus" });
    const textInfo = await page.evaluate(() => {
      const text = document.body.innerText;
      const bad = [];
      for (const pattern of [
        /\b1\s+(?:words|assets|cuts|сцен|секций|шотов|сидов)\b/gi,
        /\b0\s+(?:assets|cuts|сцен|секций)\b/gi,
        /\b\d+\s+секций\b/gi,
      ]) {
        for (const match of text.matchAll(pattern)) {
          // "5 секций", "0 секций" etc are valid; flag only grammatically wrong forms.
          const value = match[0];
          const m = value.match(/^(\d+)/);
          const n = m ? Number(m[1]) : 0;
          const mod10 = n % 10;
          const mod100 = n % 100;
          const shouldBeMany = !(mod10 === 1 && mod100 !== 11) && !(mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14));
          if (shouldBeMany || /words|assets|cuts|сцен|шотов|сидов/i.test(value)) bad.push(value);
        }
      }
      return {
        mediaSummary: document.querySelector(".media-summary")?.innerText.replace(/\s+/g, " ").trim() ?? null,
        sceneBadge: document.querySelector(".media-badge.scene")?.innerText.replace(/\s+/g, " ").trim() ?? null,
        generateContext: document.querySelector(".pulse-context-note")?.innerText.replace(/\s+/g, " ").trim() ?? null,
        badStrings: [...new Set(bad)],
      };
    });
    const contrast = await page.evaluate(() => {
      const parse = (value) => {
        const m = value.match(/rgba?\(([^)]+)\)/);
        if (!m) return null;
        const parts = m[1].split(",").map((v) => parseFloat(v.trim()));
        return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
      };
      const blend = (fg, bg) => ({
        r: fg.r * fg.a + bg.r * (1 - fg.a),
        g: fg.g * fg.a + bg.g * (1 - fg.a),
        b: fg.b * fg.a + bg.b * (1 - fg.a),
        a: 1,
      });
      const lum = (c) => {
        const f = (v) => {
          const s = v / 255;
          return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
      };
      const ratio = (a, b) => {
        const l1 = lum(a);
        const l2 = lum(b);
        return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
      };
      const footer = getComputedStyle(document.querySelector(".preview-footer"));
      const footerBg = { r: 11, g: 13, b: 15, a: 1 };
      const footerColor = parse(footer.color);
      const footerRatio = ratio(blend(footerColor, footerBg), footerBg);
      const banned = document.querySelector(".media-item.banned");
      const bannedStyle = banned ? getComputedStyle(banned) : null;
      const bannedName = banned ? getComputedStyle(banned.querySelector(".media-name")) : null;
      const panelBg = { r: 24, g: 27, b: 31, a: 1 };
      const bannedNameRatio = bannedName ? ratio(blend(parse(bannedName.color), panelBg), panelBg) : null;
      return {
        previewFooter: {
          color: footer.color,
          alpha: footerColor?.a ?? null,
          contrast: footerRatio,
          pass: footerRatio >= 4.5,
        },
        bannedRow: {
          opacity: bannedStyle?.opacity ?? null,
          thumbOpacity: banned ? getComputedStyle(banned.querySelector(".media-thumb")).opacity : null,
          nameColor: bannedName?.color ?? null,
          nameContrast: bannedNameRatio,
          pass: bannedStyle?.opacity === "1" && bannedNameRatio >= 4.5,
        },
      };
    });
    // Hidden track contrast: toggle visibility, wait for React, read styles.
    await page.locator('button[aria-label^="Видимость"]').first().click();
    await page.waitForTimeout(160);
    const hiddenTrack = await page.evaluate(() => {
      const label = document.querySelector(".tl-track-label.hidden");
      if (!label) return { found: false };
      const name = label.querySelector(".tl-track-name");
      return {
        found: true,
        labelOpacity: getComputedStyle(label).opacity,
        nameColor: getComputedStyle(name).color,
        pass: getComputedStyle(label).opacity === "1",
      };
    });
    await page.locator('button[aria-label^="Видимость"]').first().click();
    await page.waitForTimeout(120);
    contrast.hiddenTrack = hiddenTrack;
    // Targets: switch to Media to size the media action, then back to check timeline.
    await page.locator('.rail-item[data-nav="media"]').click();
    await page.waitForTimeout(160);
    const mediaSummary = await page.evaluate(
      () => document.querySelector(".media-summary .mono")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
    );
    const targets = await page.evaluate(() => {
      const r = (el) => {
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { w: Math.round(b.width), h: Math.round(b.height) };
      };
      return {
        trackButtons: [...document.querySelectorAll(".track-btn")].map(r),
        markerListButton: r(document.querySelector(".tl-marker-list-button")),
        mediaFavoriteButton: r(document.querySelector(".media-favorite, .media-actions .icon-button")),
        markerButton: r(document.querySelector(".tl-marker")),
      };
    });
    textInfo.mediaSummary = mediaSummary;
    // Marker list button / menu semantics.
    await page.locator('.rail-item[data-nav="generate"]').click();
    await page.waitForTimeout(120);
    const markerAria = await page.locator(".tl-marker-list-button").getAttribute("aria-label");
    await page.locator(".tl-marker-list-button").click();
    await page.waitForTimeout(160);
    const markerMenu = await page.evaluate(() => {
      const menu = document.querySelector(".tl-marker-menu");
      return {
        role: menu?.getAttribute("role") ?? null,
        label: menu?.getAttribute("aria-label") ?? null,
        itemRoles: [...(menu?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("role")),
      };
    });
    await page.locator(".tl-marker-list-button").click();
    await page.waitForTimeout(100);
    const menus = {
      markerButtonAria: markerAria,
      markerMenuRole: markerMenu.role,
      markerMenuLabel: markerMenu.label,
      markerItemRoles: markerMenu.itemRoles,
    };
    // Context menu roles (right-click on a clip)
    await page.locator(".tl-clip.video").first().click({ button: "right" });
    await page.waitForTimeout(160);
    const contextMenuInfo = await page.evaluate(() => {
      const menu = document.querySelector(".tl-context-menu");
      return {
        role: menu?.getAttribute("role") ?? null,
        label: menu?.getAttribute("aria-label") ?? null,
        itemRoles: [...(menu?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("role")),
        itemCount: menu?.querySelectorAll("button").length ?? 0,
      };
    });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    // Media context menu
    await page.locator('.rail-item[data-nav="media"]').click();
    await page.waitForTimeout(160);
    await page.locator(".media-item").first().click({ button: "right" });
    await page.waitForTimeout(160);
    const mediaMenuInfo = await page.evaluate(() => {
      const menu = document.querySelector(".tl-context-menu");
      return {
        role: menu?.getAttribute("role") ?? null,
        label: menu?.getAttribute("aria-label") ?? null,
        itemRoles: [...(menu?.querySelectorAll("button") ?? [])].map((b) => b.getAttribute("role")),
      };
    });
    await page.keyboard.press("Escape");

    results.checks.stringsContrastMenus = {
      textInfo,
      contrast,
      targets,
      menus,
      contextMenuInfo,
      mediaMenuInfo,
    };
    await context.close();
  }

  // Empty state pluralization + placeholders
  {
    const { context, page } = await openApp(emptySeed, { label: "empty-state" });
    await page.locator('.rail-item[data-nav="media"]').click();
    await page.waitForTimeout(140);
    const emptyInfo = await page.evaluate(() => ({
      mediaSummary: document.querySelector(".media-summary")?.innerText.replace(/\s+/g, " ").trim(),
      mediaEmpty: document.querySelector(".media-empty")?.innerText.replace(/\s+/g, " ").trim(),
      inspectorSettingsTab: document.querySelector('.inspector-tabs button[data-tab="settings"]')?.textContent,
    }));
    await page.locator('.rail-item[data-nav="lyrics"]').click();
    await page.waitForTimeout(140);
    const lyricsPanelBefore = await page.evaluate(() => ({
      cxStats: document.querySelector(".cx-panel .cx-stats")?.innerText.replace(/\s+/g, " ").trim(),
      panelOpen: !document.querySelector(".lyr-panel")?.classList.contains("is-hidden"),
    }));
    await page.locator(".lyr-empty-actions .primary").click();
    await page.waitForTimeout(160);
    const lyricsPanelAfter = await page.evaluate(() => ({
      cxStats: document.querySelector(".cx-panel .cx-stats")?.innerText.replace(/\s+/g, " ").trim(),
      bodyText: document.body.innerText,
      bad: /\b1\s+(?:words|assets|cuts|сцен|секций|шотов|сидов)\b/i.test(document.body.innerText),
    }));
    results.checks.emptyState = {
      emptyInfo,
      lyricsPanelBefore,
      lyricsPanelAfter: { cxStats: lyricsPanelAfter.cxStats, badPlural: lyricsPanelAfter.bad },
    };
    await context.close();
  }
}

/* ------------------------------------------------------------------ */
/* 7. Wave 2 audit: menus roving focus, localization, typography,     */
/*    FadingName ResizeObserver and live regions                       */
/* ------------------------------------------------------------------ */
{
  const wave2 = {
    menus: {},
    shortcuts: {},
    localization: {},
    typography: {},
    fadingName: {},
    liveRegions: {},
  };

  // 7a. Timeline / file / project / media menu roving focus + focus return.
  {
    const { context, page } = await openApp(baselineSeed, { label: "wave2-menus" });
    const readFocus = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        if (!el) return null;
        const menu = el.closest?.('[role="menu"]');
        return {
          tag: el.tagName,
          className: String(el.className || "").slice(0, 70),
          text: (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60),
          label: (el.getAttribute?.("aria-label") || el.innerText || el.textContent || "")
            .trim()
            .replace(/\s+/g, " ")
            .slice(0, 60),
          inMenu: !!menu,
          menuLabel: menu?.getAttribute("aria-label") ?? null,
          disabled: el instanceof HTMLButtonElement ? el.disabled : null,
        };
      });

    // File menu Home/End + Escape.
    await page.locator(".app-menu-item").first().click();
    await page.waitForTimeout(120);
    const fileFirst = await readFocus();
    await page.keyboard.press("End");
    const fileEnd = await readFocus();
    await page.keyboard.press("Home");
    const fileHome = await readFocus();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    const fileClosed = (await page.locator(".file-menu").count()) === 0;
    const fileAfterEscape = await readFocus();

    // Project menu roving + focus return.
    await page.locator(".project-chip").click();
    await page.waitForTimeout(120);
    const projectFirst = await readFocus();
    await page.keyboard.press("ArrowDown");
    const projectSecond = await readFocus();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    const projectClosed = (await page.locator(".project-menu").count()) === 0;
    const projectAfterEscape = await readFocus();

    // Edit menu: first enabled focus, disabled skipped, Home/End, Escape return.
    await page.locator(".tl-edit-group .tool-pill").click();
    await page.waitForTimeout(140);
    const editOpen = await page.evaluate(() => ({
      open: !!document.querySelector(".tl-edit-menu"),
      role: document.querySelector(".tl-edit-menu")?.getAttribute("role") ?? null,
      disabledCount: [...document.querySelectorAll(".tl-edit-menu .tl-menu-item")].filter(
        (b) => b.disabled,
      ).length,
    }));
    const editFirst = await readFocus();
    await page.keyboard.press("ArrowDown");
    const editSkipDisabled = await readFocus();
    await page.keyboard.press("ArrowUp");
    const editBack = await readFocus();
    await page.keyboard.press("End");
    const editEnd = await readFocus();
    await page.keyboard.press("Home");
    const editHome = await readFocus();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    const editClosed = (await page.locator(".tl-edit-menu").count()) === 0;
    const editAfterEscape = await readFocus();

    // Edit menu Enter activates and returns focus to its trigger.
    await page.locator(".tl-edit-group .tool-pill").click();
    await page.waitForTimeout(120);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(160);
    const editEnter = {
      menuClosed: (await page.locator(".tl-edit-menu").count()) === 0,
      inspectorOpen: (await page.locator(".tl-inspector").count()) > 0,
      focus: await readFocus(),
    };
    if (editEnter.inspectorOpen) {
      await page.locator('.tl-inspector button[aria-label="Закрыть инспектор"]').click();
      await page.waitForTimeout(100);
    }

    // Marker list: focus first item, Home/End, Space activates, Escape returns.
    await page.locator(".tl-marker-list-button").click();
    await page.waitForTimeout(140);
    const markerOpen = await readFocus();
    await page.keyboard.press("End");
    const markerEnd = await readFocus();
    await page.keyboard.press("Home");
    const markerHome = await readFocus();
    await page.keyboard.press("ArrowDown");
    const markerFirstRow = await readFocus();
    await page.keyboard.press("Space");
    await page.waitForTimeout(140);
    const markerSpace = {
      closed: (await page.locator(".tl-marker-menu").count()) === 0,
      focus: await readFocus(),
      playhead: await page.locator(".tl-time").innerText(),
    };
    await page.locator(".tl-marker-list-button").click();
    await page.waitForTimeout(120);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    const markerEscape = {
      closed: (await page.locator(".tl-marker-menu").count()) === 0,
      focus: await readFocus(),
    };

    // Clip context menu: focus first enabled item, skip disabled, Escape returns.
    await page.locator(".tl-clip.video").first().click({ button: "right" });
    await page.waitForTimeout(160);
    const clipOpen = await readFocus();
    const clipWalk = [];
    for (let i = 0; i < 12; i += 1) {
      await page.keyboard.press("ArrowDown");
      clipWalk.push(await readFocus());
    }
    const clipDisabledFocused = clipWalk.some((item) => item?.disabled === true);
    await page.keyboard.press("Home");
    const clipHome = await readFocus();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    const clipEscape = {
      closed: (await page.locator(".tl-context-menu").count()) === 0,
      focus: await readFocus(),
    };

    // Lane context menu: first item is disabled ("Вставить сюда") → skipped; Escape.
    await page
      .locator('.tl-lane[data-track-id="video"]')
      .click({ button: "right", position: { x: 520, y: 20 } });
    await page.waitForTimeout(160);
    const laneOpen = await readFocus();
    const laneInfo = await page.evaluate(() => {
      const menu = document.querySelector(".tl-context-menu");
      return {
        label: menu?.getAttribute("aria-label") ?? null,
        items: [...(menu?.querySelectorAll(".tl-menu-item") ?? [])].map((b) => ({
          text: (b.textContent || "").trim(),
          disabled: b.disabled,
        })),
      };
    });
    await page.keyboard.press("ArrowDown");
    const laneSecond = await readFocus();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    const laneEscape = {
      closed: (await page.locator(".tl-context-menu").count()) === 0,
      focus: await readFocus(),
    };

    // Marker context menu: Escape returns focus to the marker button.
    await page.locator(".tl-marker").first().click({ button: "right" });
    await page.waitForTimeout(160);
    const markerCtxOpen = await readFocus();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    const markerCtxEscape = {
      closed: (await page.locator(".tl-context-menu").count()) === 0,
      focus: await readFocus(),
    };

    // Media context menu roving + Escape.
    await page.locator('.rail-item[data-nav="media"]').click();
    await page.waitForTimeout(160);
    await page.locator(".media-item").first().click({ button: "right" });
    await page.waitForTimeout(160);
    const mediaOpen = await readFocus();
    await page.keyboard.press("ArrowDown");
    const mediaSecond = await readFocus();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(100);
    const mediaEscape = {
      closed: (await page.locator(".tl-context-menu").count()) === 0,
      focus: await readFocus(),
    };

    wave2.menus = {
      file: { first: fileFirst, end: fileEnd, home: fileHome, closed: fileClosed, afterEscape: fileAfterEscape },
      project: { first: projectFirst, second: projectSecond, closed: projectClosed, afterEscape: projectAfterEscape },
      edit: {
        ...editOpen,
        first: editFirst,
        skipDisabled: editSkipDisabled,
        back: editBack,
        end: editEnd,
        home: editHome,
        closed: editClosed,
        afterEscape: editAfterEscape,
        enter: editEnter,
      },
      markerList: {
        open: markerOpen,
        end: markerEnd,
        home: markerHome,
        firstRow: markerFirstRow,
        space: markerSpace,
        escape: markerEscape,
      },
      clipContext: {
        open: clipOpen,
        walk: clipWalk.map((item) => item?.label),
        disabledFocused: clipDisabledFocused,
        home: clipHome,
        escape: clipEscape,
      },
      laneContext: {
        open: laneOpen,
        info: laneInfo,
        second: laneSecond,
        escape: laneEscape,
      },
      markerContext: { open: markerCtxOpen, escape: markerCtxEscape },
      mediaContext: {
        open: mediaOpen,
        second: mediaSecond,
        escape: mediaEscape,
      },
    };

    // Shortcuts dialog: Enter from edit menu, focus trap, Escape restores trigger.
    await page.locator('.rail-item[data-nav="generate"]').click();
    await page.waitForTimeout(120);
    await page.locator(".tl-edit-group .tool-pill").click();
    await page.waitForTimeout(120);
    await page.keyboard.press("End");
    const shortcutsItem = await readFocus();
    await page.keyboard.press("Enter");
    await page.waitForSelector(".tl-shortcuts");
    await page.waitForTimeout(140);
    const shortcutsOpen = await page.evaluate(() => {
      const dialog = document.querySelector(".tl-shortcuts");
      const active = document.activeElement;
      return {
        role: dialog?.getAttribute("role") ?? null,
        ariaModal: dialog?.getAttribute("aria-modal") ?? null,
        activeInside: !!active?.closest(".tl-shortcuts"),
        activeLabel: (active?.getAttribute?.("aria-label") || active?.innerText || "").trim(),
      };
    });
    const shortcutsTabStops = [];
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Tab");
      shortcutsTabStops.push(
        await page.evaluate(() => !!document.activeElement?.closest(".tl-shortcuts")),
      );
    }
    for (let i = 0; i < 2; i += 1) {
      await page.keyboard.press("Shift+Tab");
      shortcutsTabStops.push(
        await page.evaluate(() => !!document.activeElement?.closest(".tl-shortcuts")),
      );
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(140);
    const shortcutsEscape = {
      closed: (await page.locator(".tl-shortcuts").count()) === 0,
      focus: await readFocus(),
    };
    wave2.shortcuts = {
      item: shortcutsItem,
      open: shortcutsOpen,
      tabTrapAllInside: shortcutsTabStops.every(Boolean),
      tabStops: shortcutsTabStops.length,
      escape: shortcutsEscape,
    };
    await context.close();
  }

  // 7b. Localization + ClipInspector / Whisper / LyricsPanel / Export strings.
  {
    const localSeed = JSON.parse(JSON.stringify(baselineSeed));
    localSeed.timeline.clips.push({
      id: "clip-vid-2",
      trackId: "video",
      kind: "video",
      name: "chorus_wide_shot.mp4",
      start: 8.5,
      duration: 4,
      offset: 0,
      mediaId: "m-vid-2",
      path: "C:\\Media\\chorus_wide_shot.mp4",
      sourceDuration: 12.5,
    });
    const { context, page } = await openApp(localSeed, { label: "wave2-localization" });
    const scanEnglish = () =>
      page.evaluate(() => {
        const TECH =
          /^(BPM|fps|TAP|VHS|SFX|Pulse|Lyree|X|OK|LRC|SRT|JSON|CSV|IN|OUT|M\d+|OFL(?:-\d+)?|ProRes|MOV|WebCodecs|FFmpeg|NVENC|H\.264|H\.265|HEVC|AAC|ffprobe|Stage|HD|UHD|FHD|L|R|C|M|S|ID|URL|API|Tauri|CSS|GPU|CPU|MIDI|MP3|WAV|AI|UI|UX)$/i;
        const DATA_SELECTOR =
          ".tl-clip-label, .tl-clip-text, .tl-insp-name, .tl-insp-value, .media-name, .lyr-line-text, .file-menu-project-name, .pulse-lock-name, .tx-hex, .tx-font-info, .tx-value, .whisper-hint, .whisper-models-dir";
        const visible = (el) => {
          const r = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return (
            r.width > 0 &&
            r.height > 0 &&
            style.visibility !== "hidden" &&
            style.display !== "none"
          );
        };
        const texts = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const node = walker.currentNode;
          const parent = node.parentElement;
          if (!parent || ["SCRIPT", "STYLE", "NOSCRIPT"].includes(parent.tagName)) continue;
          if (parent.closest(DATA_SELECTOR)) continue;
          if (!visible(parent)) continue;
          const raw = (node.textContent || "").replace(/\s+/g, " ").trim();
          if (!raw || !/[A-Za-z]{2,}/.test(raw) || /[А-Яа-яЁё]/.test(raw)) continue;
          const stripped = raw
            .split(/[\s·/|,.:×÷+\-–—()]+/)
            .filter((token) => token && !TECH.test(token) && !/^\d+([.,]\d+)?%?$/.test(token))
            .join(" ");
          if (!/[A-Za-z]{2,}/.test(stripped)) continue;
          texts.push(`${String(parent.className || parent.tagName).split(" ")[0] || parent.tagName} :: ${raw.slice(0, 70)}`);
        }
        const attrs = [];
        for (const el of document.querySelectorAll("[title], [aria-label], [placeholder]")) {
          if (!visible(el)) continue;
          if (el.closest(DATA_SELECTOR)) continue;
          for (const attr of ["title", "aria-label", "placeholder"]) {
            const value = el.getAttribute(attr);
            if (!value) continue;
            if (!/[A-Za-z]{2,}/.test(value) || /[А-Яа-яЁё]/.test(value)) continue;
            const stripped = value
              .split(/[\s·/|,.:×÷+\-–—()]+/)
              .filter((token) => token && !TECH.test(token) && !/^\d+([.,]\d+)?%?$/.test(token))
              .join(" ");
            if (!/[A-Za-z]{2,}/.test(stripped)) continue;
            attrs.push(`${attr}="${value.slice(0, 80)}" <${String(el.className || el.tagName).split(" ")[0]}>`);
          }
        }
        return { texts: [...new Set(texts)], attrs: [...new Set(attrs)] };
      });

    const presetLabels = await page.evaluate(() =>
      [...document.querySelectorAll(".preset-row strong")].map((el) => el.textContent?.trim() ?? ""),
    );
    const generateEyebrow = await page.evaluate(
      () => document.querySelector(".generate-panel .eyebrow")?.textContent?.trim() ?? null,
    );
    const defaultEnglish = await scanEnglish();

    // Rail context panel eyebrows translated.
    const eyebrows = {};
    for (const id of ["lyrics", "text", "effects", "presets"]) {
      await page.locator(`.rail-item[data-nav="${id}"]`).click();
      await page.waitForTimeout(100);
      eyebrows[id] = await page.evaluate(
        () => document.querySelector(".context-view:not(.is-hidden) .eyebrow")?.textContent?.trim() ?? null,
      );
    }
    await page.locator('.rail-item[data-nav="settings"]').click();
    await page.waitForTimeout(100);
    const settingsBadge = await page.evaluate(
      () => document.querySelector(".settings-version .badge")?.textContent?.trim() ?? null,
    );
    await page.locator('.rail-item[data-nav="generate"]').click();
    await page.waitForTimeout(120);

    // Lyrics panel starts hidden on current main; open it from the Timeline pill.
    if (await page.locator(".lyr-panel").evaluate((el) => el.classList.contains("is-hidden"))) {
      await page.locator(".timings-trigger").click();
      await page.waitForTimeout(180);
    }

    // Whisper trigger/title/eyebrow translated.
    const whisperTriggerText = await page
      .locator(".lyr-head-actions .whisper-lyr-trigger")
      .innerText();
    await page.locator(".lyr-head-actions .whisper-lyr-trigger").click();
    await page.waitForSelector(".whisper-dialog");
    await page.waitForTimeout(220);
    const whisperTexts = await page.evaluate(() => ({
      title: document.querySelector(".whisper-dialog h2")?.textContent?.trim() ?? null,
      reviewEyebrow: document.querySelector(".whisper-review .eyebrow")?.textContent?.trim() ?? null,
      actionText: document.querySelector(".whisper-actions .primary")?.textContent?.trim() ?? null,
      emptyText: document.querySelector(".whisper-empty p")?.textContent?.trim() ?? null,
    }));
    const whisperEnglish = await scanEnglish();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(180);
    const whisperFocusAfter = await activeInfo(page);

    // Lyrics panel eyebrow, add-line placeholders and live status.
    const lyricsEyebrow = await page.evaluate(
      () => document.querySelector(".lyr-title-wrap .eyebrow")?.textContent?.trim() ?? null,
    );
    await page.locator(".lyr-empty-actions .primary").click();
    await page.waitForTimeout(160);
    const lyricPlaceholders = await page.evaluate(() => ({
      word: document.querySelector(".lyr-quick-word")?.getAttribute("placeholder") ?? null,
      start: document.querySelector(".lyr-quick input[aria-label='Начало нового слова']")?.getAttribute("placeholder") ?? null,
      end: document.querySelector(".lyr-quick input[aria-label='Конец нового слова']")?.getAttribute("placeholder") ?? null,
    }));
    await page.locator(".lyr-head-actions .lyr-btn", { hasText: "Клипы" }).click();
    await page.waitForTimeout(140);
    const lyricsStatusLive = await page.evaluate(() => {
      const el = document.querySelector(".lyr-status");
      return el
        ? {
            text: el.textContent?.trim() ?? null,
            role: el.getAttribute("role"),
            live: el.getAttribute("aria-live"),
          }
        : null;
    });

    // Clip inspector labels + translated blend/transition options.
    await page.locator(".tl-clip.video").first().click({ button: "right" });
    await page.waitForTimeout(140);
    await page.locator(".tl-context-menu .tl-menu-item", { hasText: "Свойства клипа" }).click();
    await page.waitForSelector(".tl-inspector");
    await page.waitForTimeout(120);
    const clipInspector = await page.evaluate(() => {
      const root = document.querySelector(".tl-inspector");
      const selects = [...(root?.querySelectorAll("select") ?? [])];
      return {
        eyebrow: root?.querySelector(".tl-insp-eyebrow")?.textContent?.trim().replace(/\s+/g, " ") ?? null,
        headings: [...(root?.querySelectorAll(".tl-insp-section-head > span:first-child") ?? [])].map(
          (el) => el.textContent?.trim() ?? "",
        ),
        blendOptions: [...(selects[0]?.querySelectorAll("option") ?? [])].map((o) => o.textContent?.trim() ?? ""),
        transitionOptions: [...(selects[1]?.querySelectorAll("option") ?? [])].map((o) => o.textContent?.trim() ?? ""),
        labels: [...(root?.querySelectorAll(".tl-insp-range-head > span:first-child") ?? [])].map(
          (el) => el.textContent?.trim() ?? "",
        ),
      };
    });
    const clipEnglish = await scanEnglish();
    await page.locator('.tl-inspector button[aria-label="Закрыть инспектор"]').click();
    await page.waitForTimeout(100);

    // Export dialog eyebrow.
    await page.locator(".top-actions .primary").click();
    await page.waitForSelector(".export-dialog");
    await page.waitForTimeout(180);
    const exportEyebrow = await page.evaluate(
      () => document.querySelector(".export-dialog .eyebrow")?.textContent?.trim() ?? null,
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(160);

    wave2.localization = {
      presetLabels,
      generateEyebrow,
      defaultEnglish,
      eyebrows,
      settingsBadge,
      whisper: {
        triggerText: whisperTriggerText.trim().replace(/\s+/g, " "),
        ...whisperTexts,
        english: whisperEnglish,
        focusAfterClose: whisperFocusAfter,
      },
      lyrics: { eyebrow: lyricsEyebrow, placeholders: lyricPlaceholders, statusLive: lyricsStatusLive },
      clipInspector,
      clipEnglish,
      exportEyebrow,
    };
    wave2.liveRegions = {
      lyricsStatus: lyricsStatusLive,
      mediaImportProgress: "role=status aria-live=polite (static)",
      whisperNote: "role=status aria-live=polite (static)",
    };
    await context.close();
  }

  // 7c. Typography floor + layout overflow after font size raises.
  {
    const { context, page } = await openApp(baselineSeed, { label: "wave2-typography" });
    // The Lyrics panel is hidden by default; open it so header fit is measured.
    if (await page.locator(".lyr-panel").evaluate((el) => el.classList.contains("is-hidden"))) {
      await page.locator(".timings-trigger").click();
      await page.waitForTimeout(180);
    }
    wave2.typography = await page.evaluate(() => {
      const font = (selector) => {
        const el = document.querySelector(selector);
        return el ? parseFloat(getComputedStyle(el).fontSize) : null;
      };
      const selectors = {
        rulerBar: ".tl-ruler-bar",
        rulerTime: ".tl-ruler-time",
        trackButton: ".track-btn",
        trackCount: ".tl-track-count",
        clipLabel: ".tl-clip-label",
        markerLabel: ".tl-marker-label",
        sectionChip: ".tl-section-chip",
        mediaBadge: ".media-badge",
        mediaMeta: ".media-meta",
      };
      const fontSizes = Object.fromEntries(
        Object.entries(selectors).map(([key, selector]) => [key, font(selector)]),
      );
      const visible = (el) => {
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return (
          r.width > 0 &&
          r.height > 0 &&
          style.visibility !== "hidden" &&
          style.display !== "none"
        );
      };
      const small = new Map();
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        const value = (node.textContent || "").trim();
        if (!value) continue;
        const el = node.parentElement;
        if (!el || !visible(el)) continue;
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < 10) {
          const key = `${String(el.className).split(" ")[0] || el.tagName}@${size}px`;
          small.set(key, (small.get(key) || 0) + 1);
        }
      }
      const smallText = [...small.entries()]
        .map(([key, count]) => ({ key, count }))
        .sort((a, b) => b.count - a.count);
      const trackLabels = [...document.querySelectorAll(".tl-track-label")].map((label) => {
        const rect = label.getBoundingClientRect();
        const controls = label.querySelector(".tl-track-controls")?.getBoundingClientRect();
        return {
          name: label.querySelector(".tl-track-name")?.textContent?.trim() ?? "",
          controlsInside: controls ? controls.right <= rect.right + 0.5 : false,
          labelHeight: Math.round(rect.height * 10) / 10,
        };
      });
      const lyricsHead = document.querySelector(".lyr-head");
      const rulerMark = document.querySelector(".tl-ruler-mark");
      const rulerMarkText = rulerMark?.querySelector(".tl-ruler-time");
      return {
        fontSizes,
        smallTextGroups: smallText.length,
        smallTextElements: smallText.reduce((sum, item) => sum + item.count, 0),
        smallTextTop: smallText.slice(0, 12),
        trackLabels,
        lyricsHeadOverflow: lyricsHead
          ? lyricsHead.scrollWidth - lyricsHead.clientWidth
          : null,
        rulerTimeWidth: rulerMarkText
          ? Math.round(rulerMarkText.getBoundingClientRect().width * 10) / 10
          : null,
      };
    });
    // Re-check layout at 1280 too.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(180);
    wave2.typography.layout1280 = await page.evaluate(() => {
      const toolbar = document.querySelector(".tl-toolbar");
      const lyricsHead = document.querySelector(".lyr-head");
      return {
        htmlOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        toolbarOverflowsX: toolbar ? toolbar.scrollWidth > toolbar.clientWidth + 1 : null,
        toolbarHeight: toolbar ? Math.round(toolbar.getBoundingClientRect().height) : null,
        lyricsHeadOverflow: lyricsHead ? lyricsHead.scrollWidth - lyricsHead.clientWidth : null,
      };
    });
    await context.close();
  }

  // 7d. FadingName: title change + ResizeObserver recalculation.
  {
    const { context, page } = await openApp(baselineSeed, { label: "wave2-fading-name" });
    await page.locator(".app-menu-item").first().click();
    await page.waitForTimeout(180);
    const longName = "Очень длинное название проекта для проверки затухания имени и ResizeObserver 2027";
    const menuItem = page.locator(".file-menu-item", { hasText: "Очень длинное название" });
    const initial = await menuItem
      .locator(".file-menu-project-name")
      .evaluate((el) => ({
        faded: el.classList.contains("is-faded"),
        overflow: el.scrollWidth > el.clientWidth + 1,
      }));
    await menuItem.click();
    await page.waitForTimeout(260);
    const chip = await page.evaluate((expected) => {
      const el = document.querySelector(".project-name");
      const chipEl = document.querySelector(".project-chip");
      return {
        text: el?.textContent ?? null,
        title: el?.getAttribute("title") ?? null,
        expected,
        faded: el?.classList.contains("is-faded") ?? false,
        overflow: el ? el.scrollWidth > el.clientWidth + 1 : false,
        ariaLabel: chipEl?.getAttribute("aria-label") ?? null,
      };
    }, longName);
    await page.evaluate(() => {
      const chipEl = document.querySelector(".project-chip");
      if (chipEl instanceof HTMLElement) {
        chipEl.dataset.originalStyle = chipEl.getAttribute("style") ?? "";
        chipEl.style.flexBasis = "900px";
        chipEl.style.width = "900px";
      }
    });
    await page.waitForTimeout(260);
    const afterResize = await page.evaluate(() => {
      const el = document.querySelector(".project-name");
      return {
        faded: el?.classList.contains("is-faded") ?? false,
        overflow: el ? el.scrollWidth > el.clientWidth + 1 : false,
        clientWidth: el ? Math.round(el.clientWidth) : null,
      };
    });
    wave2.fadingName = { initial, chip, afterResize };
    await context.close();
  }

  const loc = wave2.localization;
  const typo = wave2.typography;
  const fading = wave2.fadingName;
  const englishEmpty = (scan) => scan.texts.length === 0 && scan.attrs.length === 0;
  wave2.pass = {
    fileMenu:
      !!wave2.menus.file.first?.inMenu &&
      !!wave2.menus.file.end?.inMenu &&
      !!wave2.menus.file.home?.inMenu &&
      wave2.menus.file.closed &&
      !!wave2.menus.file.afterEscape?.className.includes("app-menu-item"),
    projectMenu:
      !!wave2.menus.project.first?.inMenu &&
      !!wave2.menus.project.second?.inMenu &&
      wave2.menus.project.closed &&
      !!wave2.menus.project.afterEscape?.className.includes("project-chip"),
    editMenu:
      wave2.menus.edit.open &&
      wave2.menus.edit.role === "menu" &&
      !!wave2.menus.edit.first?.inMenu &&
      !!wave2.menus.edit.skipDisabled?.inMenu &&
      wave2.menus.edit.closed &&
      !!wave2.menus.edit.afterEscape?.className.includes("tool-pill") &&
      wave2.menus.edit.enter.menuClosed &&
      wave2.menus.edit.enter.inspectorOpen &&
      !!wave2.menus.edit.enter.focus?.className.includes("tool-pill"),
    markerList:
      !!wave2.menus.markerList.open?.inMenu &&
      !!wave2.menus.markerList.end?.className.includes("tl-marker-remove") &&
      !!wave2.menus.markerList.home?.inMenu &&
      wave2.menus.markerList.space.closed &&
      !!wave2.menus.markerList.space.focus?.className.includes("tl-marker-list-button") &&
      wave2.menus.markerList.escape.closed,
    clipContext:
      !!wave2.menus.clipContext.open?.inMenu &&
      !wave2.menus.clipContext.disabledFocused &&
      wave2.menus.clipContext.escape.closed &&
      wave2.menus.clipContext.escape.focus?.tag !== "BODY",
    laneContext:
      !!wave2.menus.laneContext.open?.inMenu &&
      wave2.menus.laneContext.open?.text === "Добавить маркер сюда" &&
      wave2.menus.laneContext.escape.closed &&
      wave2.menus.laneContext.escape.focus?.tag !== "BODY",
    markerContext:
      !!wave2.menus.markerContext.open?.inMenu &&
      wave2.menus.markerContext.escape.closed &&
      !!wave2.menus.markerContext.escape.focus?.className.includes("tl-marker"),
    mediaContext:
      !!wave2.menus.mediaContext.open?.inMenu &&
      wave2.menus.mediaContext.escape.closed &&
      wave2.menus.mediaContext.escape.focus?.tag !== "BODY",
    shortcutsDialog:
      wave2.shortcuts.open.role === "dialog" &&
      wave2.shortcuts.open.ariaModal === "true" &&
      wave2.shortcuts.open.activeInside &&
      wave2.shortcuts.tabTrapAllInside &&
      wave2.shortcuts.escape.closed &&
      !!wave2.shortcuts.escape.focus?.className.includes("tool-pill"),
    englishScan:
      englishEmpty(loc.defaultEnglish) &&
      englishEmpty(loc.whisper.english) &&
      englishEmpty(loc.clipEnglish),
    translatedStrings:
      JSON.stringify(loc.presetLabels) === JSON.stringify(["Спокойно", "Баланс", "Энергия"]) &&
      loc.whisper.triggerText === "Извлечь тайминги" &&
      loc.whisper.title === "Извлечь тайминги" &&
      loc.whisper.reviewEyebrow === "Проверка" &&
      loc.lyrics.eyebrow === "Лирика" &&
      loc.lyrics.placeholders.word === "слово" &&
      loc.lyrics.placeholders.start === "начало" &&
      loc.lyrics.placeholders.end === "конец" &&
      loc.settingsBadge === "Стабильная" &&
      loc.exportEyebrow === "Экспорт" &&
      loc.clipInspector.eyebrow === "Клип · Видео" &&
      loc.clipInspector.headings.includes("Трансформация") &&
      loc.clipInspector.blendOptions.includes("Обычный") &&
      loc.clipInspector.transitionOptions.includes("Кроссфейд") &&
      loc.clipInspector.transitionOptions.includes("Резкая панорама"),
    typographyFloor:
      typo.fontSizes.rulerBar >= 10 &&
      typo.fontSizes.rulerTime >= 9 &&
      typo.fontSizes.trackButton >= 10 &&
      typo.fontSizes.trackCount >= 10 &&
      typo.fontSizes.clipLabel >= 10 &&
      typo.fontSizes.markerLabel >= 10 &&
      typo.fontSizes.sectionChip >= 10 &&
      typo.fontSizes.mediaBadge >= 10 &&
      typo.fontSizes.mediaMeta >= 10 &&
      typo.trackLabels.every((label) => label.controlsInside) &&
      typo.lyricsHeadOverflow <= 0 &&
      typo.layout1280.htmlOverflow === 0 &&
      typo.layout1280.toolbarOverflowsX === false &&
      typo.layout1280.lyricsHeadOverflow <= 0,
    fadingName:
      fading.initial.faded &&
      fading.chip.text === fading.chip.expected &&
      fading.chip.faded &&
      !fading.afterResize.faded,
    liveRegions:
      loc.lyrics.statusLive?.role === "status" && loc.lyrics.statusLive?.live === "polite",
  };
  results.checks.wave2 = wave2;
}

/* ------------------------------------------------------------------ */
/* 8. Interaction states (hover / active / disabled)                   */
/* ------------------------------------------------------------------ */
{
  const { context, page } = await openApp(baselineSeed, { label: "interaction-states" });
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
    await page.mouse.move(700, 40);
    await page.waitForTimeout(120);
    const def = await readStyle(selector);
    await loc.hover({ force: true });
    await page.waitForTimeout(140);
    const hover = await readStyle(selector);
    const box = await loc.boundingBox();
    if (!box) return { name, selector, missing: true };
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(140);
    const active = await readStyle(selector);
    await page.mouse.move(4, 320);
    await page.mouse.up();
    await page.waitForTimeout(80);
    await page.mouse.move(760, 52);
    await page.waitForTimeout(120);
    const disabled = await loc.evaluate((el) => {
      const clone = el.cloneNode(true);
      clone.disabled = true;
      clone.style.position = "fixed";
      clone.style.left = "-999px";
      clone.style.top = "0";
      el.parentElement?.appendChild(clone);
      const s = getComputedStyle(clone);
      const out = { opacity: s.opacity, cursor: s.cursor };
      clone.remove();
      return out;
    });
    const changed = (a, b) => props.filter((prop) => a[prop] !== b[prop]);
    return {
      name,
      selector,
      default: def,
      hoverChanges: changed(def, hover),
      activeChangesVsHover: changed(hover, active),
      disabled,
    };
  }
  const states = [];
  states.push(await probeStates("ghost (16:9)", ".top-actions .ghost"));
  states.push(await probeStates("tool-pill (Loop)", ".tl-toggle:not(.active)"));
  states.push(await probeStates("icon-button (zoom out)", ".tl-zoom-group .icon-button"));
  states.push(await probeStates("play button (timeline)", ".tl-play"));
  states.push(await probeStates("rail item (Тайминги)", '.rail-item[data-nav="lyrics"]'));
  states.push(await probeStates("app menu item (Файл)", ".app-menu-item"));
  // file menu item
  await page.locator(".app-menu-item").first().click();
  await page.waitForTimeout(140);
  states.push(await probeStates("file menu item", ".file-menu-item"));
  await page.keyboard.press("Escape");
  results.checks.interactionStates = states;
  await context.close();
}

/* ------------------------------------------------------------------ */
/* 9. Wave 3 UX polish: media keyboard rows, menus close on Tab,       */
/*    timeline lane alignment, real preview HUD/transport, zoom        */
/* ------------------------------------------------------------------ */
{
  const tcToSeconds = (value) => {
    const match = /^(\d+):(\d+)\.(\d+)$/.exec(String(value ?? "").trim());
    return match
      ? Number(match[1]) * 60 + Number(match[2]) + Number(match[3]) / 1000
      : Number.NaN;
  };
  const wave3 = { mediaKeyboard: {}, menusTab: {}, timelineLayout: {}, previewTransport: {}, zoom: {} };

  // 9a. Media library rows: focusable, Enter=add, Space=select, ContextMenu/Shift+F10=menu.
  {
    const { context, page } = await openApp(baselineSeed, { label: "wave3-media-keys" });
    await page.locator('.rail-item[data-nav="media"]').click();
    await page.waitForTimeout(180);
    const firstRow = page.locator(".media-item").first();
    const rowAttrs = await firstRow.evaluate((el) => ({
      tag: el.tagName,
      role: el.getAttribute("role"),
      tabIndex: el.tabIndex,
      ariaLabel: el.getAttribute("aria-label"),
      listRole: el.closest(".media-list")?.getAttribute("role") ?? null,
      hasTitleHint: (el.getAttribute("title") || "").includes("Shift+F10"),
    }));
    await page.keyboard.press("Shift");
    await firstRow.focus();
    const focusRing = await firstRow.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        focusVisible: el.matches(":focus-visible"),
        outlineStyle: s.outlineStyle,
        outlineWidth: s.outlineWidth,
        outlineColor: s.outlineColor,
      };
    });
    const clipsBefore = await page.locator(".tl-clip").count();
    const playBefore = await page.locator(".tl-play").getAttribute("aria-label");
    await page.keyboard.press("Space");
    await page.waitForTimeout(140);
    const afterSpace = await page.evaluate(() => {
      const row = document.querySelector(".media-item");
      return {
        selected: row?.classList.contains("selected") ?? false,
        ariaCurrent: row?.getAttribute("aria-current") ?? null,
        activeIsRow: document.activeElement === row,
        playLabel: document.querySelector(".tl-play")?.getAttribute("aria-label") ?? null,
      };
    });
    await page.keyboard.press("Enter");
    await page.waitForTimeout(240);
    const afterEnter = {
      clips: await page.locator(".tl-clip").count(),
      activeIsRow: await firstRow.evaluate((el) => document.activeElement === el),
    };
    // Shift+F10 opens the existing row context menu at the row and focuses its first item.
    await page.keyboard.press("Shift+F10");
    await page.waitForTimeout(160);
    const menuOpen = await page.evaluate(() => {
      const menu = document.querySelector(".tl-context-menu");
      const active = document.activeElement;
      return {
        open: !!menu,
        role: menu?.getAttribute("role") ?? null,
        focusedInMenu: !!active?.closest('[role="menu"]'),
        focusedText: (active?.textContent || "").trim().slice(0, 40),
      };
    });
    await page.keyboard.press("ArrowDown");
    const menuSecond = await page.evaluate(() =>
      (document.activeElement?.textContent || "").trim().slice(0, 40),
    );
    await page.keyboard.press("Tab");
    await page.waitForTimeout(120);
    const afterMenuTab = await activeInfo(page);
    const menuClosedByTab = (await page.locator(".tl-context-menu").count()) === 0;
    // ContextMenu key also opens the row menu; Escape restores focus to the row.
    await firstRow.focus();
    let ctxOpen = false;
    try {
      await page.keyboard.press("ContextMenu");
      await page.waitForTimeout(160);
      ctxOpen = (await page.locator(".tl-context-menu").count()) > 0;
    } catch {
      ctxOpen = false;
    }
    if (!ctxOpen) {
      await firstRow.evaluate((el) =>
        el.dispatchEvent(
          new KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true, cancelable: true }),
        ),
      );
      await page.waitForTimeout(160);
      ctxOpen = (await page.locator(".tl-context-menu").count()) > 0;
    }
    await page.keyboard.press("Escape");
    await page.waitForTimeout(120);
    const afterMenuEscape = await activeInfo(page);
    // Tab order: row -> its favorite button -> next row.
    await firstRow.focus();
    await page.keyboard.press("Tab");
    const tab1 = await activeInfo(page);
    await page.keyboard.press("Tab");
    const tab2 = await activeInfo(page);
    wave3.mediaKeyboard = {
      rowAttrs,
      focusRing,
      clipsBefore,
      playBefore,
      afterSpace,
      afterEnter,
      menuOpen,
      menuSecond,
      menuClosedByTab,
      afterMenuTab,
      ctxOpen,
      afterMenuEscape,
      tab1,
      tab2,
    };
    await context.close();
  }

  // 9b. File/Project/Edit/context/marker/media menus close on Tab (no focus trap).
  {
    const { context, page } = await openApp(baselineSeed, { label: "wave3-menu-tab" });
    const readFocus = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        if (!el) return null;
        const menu = el.closest?.('[role="menu"]');
        return {
          tag: el.tagName,
          className: String(el.className || "").slice(0, 70),
          label: (el.getAttribute?.("aria-label") || el.innerText || el.textContent || "")
            .trim()
            .replace(/\s+/g, " ")
            .slice(0, 60),
          inMenu: !!menu,
          inDialog: !!el.closest?.('[role="dialog"]'),
        };
      });
    const probeMenuTab = async (name, open, selector) => {
      await open();
      await page.waitForTimeout(150);
      const openedFocus = await readFocus();
      await page.keyboard.press("Tab");
      await page.waitForTimeout(120);
      wave3.menusTab[name] = {
        openedFocus,
        closed: (await page.locator(selector).count()) === 0,
        focus: await readFocus(),
      };
    };
    await probeMenuTab("file", () => page.locator(".app-menu-item").first().click(), ".file-menu");
    await probeMenuTab("project", () => page.locator(".project-chip").click(), ".project-menu");
    await probeMenuTab(
      "edit",
      () => page.locator(".tl-edit-group .tool-pill").click(),
      ".tl-edit-menu",
    );
    await probeMenuTab(
      "markerList",
      () => page.locator(".tl-marker-list-button").click(),
      ".tl-marker-menu",
    );
    await probeMenuTab(
      "clipContext",
      async () => {
        await page.locator(".tl-timeline").focus();
        await page.locator(".tl-clip.video").first().click({ button: "right" });
      },
      ".tl-context-menu",
    );
    await probeMenuTab(
      "laneContext",
      async () => {
        await page.locator(".tl-timeline").focus();
        await page
          .locator('.tl-lane[data-track-id="video"]')
          .click({ button: "right", position: { x: 520, y: 20 } });
      },
      ".tl-context-menu",
    );
    await probeMenuTab(
      "markerContext",
      () => page.locator(".tl-marker").first().click({ button: "right" }),
      ".tl-context-menu",
    );
    await page.locator('.rail-item[data-nav="media"]').click();
    await page.waitForTimeout(180);
    await probeMenuTab(
      "mediaContext",
      () => page.locator(".media-item").first().click({ button: "right" }),
      ".tl-context-menu",
    );
    await context.close();
  }

  // 9c. Timeline label/lane alignment + no dead strip with and without Pulse at 3 viewports.
  {
    const pulseSeed = JSON.parse(JSON.stringify(baselineSeed));
    pulseSeed.timeline.pulse = {
      preset: "balanced",
      intensity: 0.58,
      timeBase: "timeline",
      points: Array.from({ length: 120 }, (_, index) => ({
        time: index * 0.25,
        value: 0.4 + 0.35 * Math.sin(index * 0.5),
      })),
    };
    for (const [name, viewport] of [
      ["1440x900", { width: 1440, height: 900 }],
      ["1440x800", { width: 1440, height: 800 }],
      ["1280x800", { width: 1280, height: 800 }],
    ]) {
      for (const pulse of [false, true]) {
        const { context, page } = await openApp(pulse ? pulseSeed : baselineSeed, {
          label: `wave3-timeline-${name}${pulse ? "-pulse" : ""}`,
          viewport,
        });
        const data = await page.evaluate(() => {
          const round = (n) => Math.round(n * 10) / 10;
          const top = (el) => round(el.getBoundingClientRect().top);
          const body = document.querySelector(".tl-body");
          const labels = document.querySelector(".tl-labels");
          const labelSpacer = document.querySelector(".tl-label-spacer");
          const ruler = document.querySelector(".tl-ruler");
          const pulseLabel = document.querySelector(".tl-pulse-label");
          const pulseRow = document.querySelector(".tl-pulse-row");
          const fxLabel = document.querySelector(".tl-fx-label");
          const fxLane = document.querySelector(".tl-fx-lane");
          const trackLabels = [...document.querySelectorAll(".tl-track-label")];
          const trackLanes = [...document.querySelectorAll(".tl-lane[data-track-id]")];
          const pairs = [["ruler", round(top(labelSpacer) - top(ruler))]];
          if (pulseLabel && pulseRow) {
            pairs.push(["pulse", round(top(pulseLabel) - top(pulseRow))]);
          }
          if (fxLabel && fxLane) {
            pairs.push(["fx", round(top(fxLabel) - top(fxLane))]);
          }
          trackLabels.forEach((label, index) => {
            const lane = trackLanes[index];
            if (lane) {
              pairs.push([
                `track-${lane.dataset.trackId ?? index}`,
                round(top(label) - top(lane)),
              ]);
            }
          });
          const bodyRect = body.getBoundingClientRect();
          const labelsRect = labels.getBoundingClientRect();
          const scrollRect = document.querySelector(".tl-scroll").getBoundingClientRect();
          return {
            viewport: { w: innerWidth, h: innerHeight },
            timelineHeight: round(document.querySelector(".timeline").getBoundingClientRect().height),
            bodyClientH: body.clientHeight,
            bodyScrollH: body.scrollHeight,
            bodyScrollable: body.scrollHeight > body.clientHeight + 1,
            labelsHeight: round(labelsRect.height),
            labelsBottom: round(labelsRect.bottom),
            bodyBottom: round(bodyRect.bottom),
            scrollBottom: round(scrollRect.bottom),
            emptyBelowLanes:
              labelsRect.bottom <= bodyRect.bottom + 0.5
                ? round(bodyRect.bottom - labelsRect.bottom)
                : 0,
            pairs,
            maxAlignDelta: Math.max(...pairs.map((pair) => Math.abs(pair[1]))),
            pulseVisible: !!pulseRow,
            fxVisible: !!fxLane,
            htmlOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          };
        });
        wave3.timelineLayout[`${name}${pulse ? "-pulse" : ""}`] = data;
        await context.close();
      }
    }
  }

  // 9d. Preview HUD/transport reflect the real timeline (BPM, playhead, duration, playback).
  {
    const { context, page } = await openApp(baselineSeed, { label: "wave3-preview-transport" });
    const readTransport = () =>
      page.evaluate(() => {
        const fill = document.querySelector(".scrub-fill")?.getBoundingClientRect();
        const track = document.querySelector(".scrub-track")?.getBoundingClientRect();
        const thumb = document.querySelector(".scrub-thumb")?.getBoundingClientRect();
        const slider = document.querySelector(".scrub-slider");
        return {
          hudBpm: document.querySelector('[data-testid="preview-hud-bpm"]')?.textContent?.trim() ?? null,
          hudText: document.querySelector(".preview-hud")?.innerText.replace(/\s+/g, " ").trim() ?? null,
          timecode: document.querySelector('[data-testid="transport-timecode"]')?.textContent?.trim() ?? null,
          duration: document.querySelector('[data-testid="transport-duration"]')?.textContent?.trim() ?? null,
          timelineTime: document.querySelector(".tl-time")?.textContent?.trim() ?? null,
          fillFraction:
            fill && track && track.width > 0 ? Math.round((fill.width / track.width) * 1000) / 1000 : null,
          thumbCenter:
            thumb && track && track.width > 0
              ? Math.round(((thumb.left + thumb.width / 2 - track.left) / track.width) * 1000) / 1000
              : null,
          slider: slider
            ? {
                role: slider.getAttribute("role"),
                tabIndex: slider.tabIndex,
                min: slider.getAttribute("aria-valuemin"),
                max: slider.getAttribute("aria-valuemax"),
                now: slider.getAttribute("aria-valuenow"),
                text: slider.getAttribute("aria-valuetext"),
                label: slider.getAttribute("aria-label"),
              }
            : null,
          playLabel: document.querySelector(".transport .play-button")?.getAttribute("aria-label") ?? null,
          playPressed: document.querySelector(".transport .play-button")?.getAttribute("aria-pressed") ?? null,
          timelinePlayLabel: document.querySelector(".tl-play")?.getAttribute("aria-label") ?? null,
        };
      });
    const initial = await readTransport();
    const bpmInput = page.locator(".bpm-input");
    await bpmInput.click();
    await bpmInput.fill("140");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    const afterBpm = await readTransport();
    await page.locator(".tl-marker").first().click();
    await page.waitForTimeout(200);
    const afterSeek = await readTransport();
    await page.locator(".scrub-slider").focus();
    await page.keyboard.press("End");
    await page.waitForTimeout(160);
    const afterEnd = await readTransport();
    await page.keyboard.press("Home");
    await page.waitForTimeout(160);
    const afterHome = await readTransport();
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(160);
    const afterFrame = await readTransport();
    const sliderBox = await page.locator(".scrub-slider").boundingBox();
    await page.mouse.click(sliderBox.x + sliderBox.width / 2, sliderBox.y + sliderBox.height / 2);
    await page.waitForTimeout(180);
    const afterScrubClick = await readTransport();
    await page.locator(".transport .play-button").click();
    await page.waitForTimeout(280);
    const playing = await readTransport();
    await page.locator(".transport .play-button").click();
    await page.waitForTimeout(160);
    const paused = await readTransport();
    await page.locator('.transport-left button[aria-label="В начало"]').click();
    await page.waitForTimeout(160);
    const afterStart = await readTransport();
    await page.locator('.transport-left button[aria-label="В конец"]').click();
    await page.waitForTimeout(160);
    const afterEndButton = await readTransport();
    wave3.previewTransport = {
      initial,
      afterBpm,
      afterSeek,
      afterEnd,
      afterHome,
      afterFrame,
      afterScrubClick,
      playing,
      paused,
      afterStart,
      afterEndButton,
      scrubClickSeconds: tcToSeconds(afterScrubClick.timecode),
    };
    await context.close();
  }

  // 9e. Zoom updates clip geometry and adds/removes the `.zooming` transition guard.
  {
    const { context, page } = await openApp(baselineSeed, { label: "wave3-zoom" });
    const readClip = () =>
      page.evaluate(() => {
        const clip = document.querySelector(".tl-clip.text");
        const rect = clip.getBoundingClientRect();
        return {
          zoomLabel: document.querySelector(".tl-zoom-value")?.textContent?.trim() ?? null,
          start: Number(clip.dataset.start),
          duration: Number(clip.dataset.duration),
          left: Math.round(rect.left * 10) / 10,
          width: Math.round(rect.width * 10) / 10,
          laneLeft: Math.round(clip.closest(".tl-lane").getBoundingClientRect().left * 10) / 10,
        };
      });
    const before = await readClip();
    await page.locator('.tl-zoom-group .icon-button[aria-label="Увеличить"]').click();
    await page.waitForTimeout(60);
    const zoomingClassDuring = await page
      .locator(".timeline")
      .evaluate((el) => el.classList.contains("zooming"));
    const after = await readClip();
    await page.waitForTimeout(300);
    const zoomingClassAfter = await page
      .locator(".timeline")
      .evaluate((el) => el.classList.contains("zooming"));
    // Selecting a clip after zoom re-renders it through React with the current zoom.
    await page.locator(".tl-clip.text").click();
    await page.waitForTimeout(120);
    const afterSelect = await readClip();
    wave3.zoom = { before, after, afterSelect, zoomingClassDuring, zoomingClassAfter };
    await context.close();
  }

  const m = wave3.mediaKeyboard;
  const menuEntries = Object.entries(wave3.menusTab);
  const layoutChecks = {};
  for (const [key, value] of Object.entries(wave3.timelineLayout)) {
    const pulseExpected = key.endsWith("-pulse");
    layoutChecks[key] =
      value.htmlOverflow === 0 &&
      value.maxAlignDelta <= 0.5 &&
      value.pulseVisible === pulseExpected &&
      value.fxVisible === true &&
      (key.startsWith("1440x900")
        ? value.bodyScrollable === false && value.emptyBelowLanes <= 1
        : value.bodyScrollable === true);
  }
  const transport = wave3.previewTransport;
  const zoom = wave3.zoom;
  const expectedZoom = Number(zoom.before.zoomLabel) * 1.2;
  wave3.pass = {
    mediaRowsKeyboard:
      m.rowAttrs.role === "listitem" &&
      m.rowAttrs.tabIndex === 0 &&
      m.rowAttrs.listRole === "list" &&
      m.rowAttrs.hasTitleHint &&
      /pytest|mp4|shot|intro/i.test(m.rowAttrs.ariaLabel || "") &&
      m.focusRing.focusVisible &&
      m.focusRing.outlineStyle === "solid" &&
      m.focusRing.outlineWidth === "2px" &&
      m.afterSpace.selected &&
      m.afterSpace.ariaCurrent === "true" &&
      m.afterSpace.activeIsRow &&
      m.afterSpace.playLabel === m.playBefore &&
      m.afterEnter.clips === m.clipsBefore + 1 &&
      m.afterEnter.activeIsRow &&
      m.menuOpen.open &&
      m.menuOpen.role === "menu" &&
      m.menuOpen.focusedInMenu &&
      m.menuSecond.length > 0 &&
      m.menuClosedByTab &&
      m.afterMenuTab?.tag !== "BODY" &&
      !m.afterMenuTab?.inMenu &&
      m.ctxOpen &&
      m.afterMenuEscape?.className.includes("media-item") &&
      m.tab1?.tag === "BUTTON" &&
      m.tab2?.className.includes("media-item"),
    menusCloseOnTab:
      menuEntries.length === 8 &&
      menuEntries.every(
        ([, entry]) =>
          entry.openedFocus?.inMenu === true &&
          entry.closed === true &&
          entry.focus?.tag !== "BODY" &&
          entry.focus?.inMenu === false,
      ),
    timelineLayout: Object.values(layoutChecks).every(Boolean),
    previewTransport:
      transport.initial.hudBpm === "127.96 BPM" &&
      transport.initial.duration === "00:30.000" &&
      transport.initial.timecode === "00:00.000" &&
      transport.initial.fillFraction === 0 &&
      transport.initial.slider?.role === "slider" &&
      transport.initial.slider?.tabIndex === 0 &&
      transport.initial.slider?.max === "30" &&
      transport.initial.slider?.now === "0" &&
      transport.initial.playLabel === "Играть" &&
      transport.initial.timelinePlayLabel === "Играть" &&
      transport.afterBpm.hudBpm === "140 BPM" &&
      transport.afterSeek.timecode === "00:08.000" &&
      transport.afterSeek.duration === "00:30.000" &&
      transport.afterSeek.timelineTime === "00:08.000" &&
      transport.afterSeek.slider?.now === "8" &&
      transport.afterSeek.slider?.text === "00:08.000" &&
      Math.abs((transport.afterSeek.fillFraction ?? 0) - 8 / 30) <= 0.01 &&
      Math.abs((transport.afterSeek.thumbCenter ?? 0) - 8 / 30) <= 0.01 &&
      transport.afterEnd.timecode === "00:30.000" &&
      transport.afterEnd.fillFraction === 1 &&
      transport.afterHome.timecode === "00:00.000" &&
      transport.afterFrame.timecode === "00:00.033" &&
      transport.afterFrame.slider?.text === "00:00.033" &&
      Math.abs(transport.scrubClickSeconds - 15) <= 0.25 &&
      transport.playing.playLabel === "Пауза" &&
      transport.playing.playPressed === "true" &&
      transport.playing.timelinePlayLabel === "Пауза" &&
      tcToSeconds(transport.playing.timecode) > tcToSeconds(transport.afterScrubClick.timecode) + 0.05 &&
      transport.paused.playLabel === "Играть" &&
      transport.paused.playPressed === "false" &&
      transport.paused.timelinePlayLabel === "Играть" &&
      transport.afterStart.timecode === "00:00.000" &&
      transport.afterEndButton.timecode === "00:30.000" &&
      transport.afterEndButton.timelineTime === "00:30.000",
    zoomGeometry:
      zoom.before.zoomLabel === "48" &&
      zoom.after.zoomLabel === "58" &&
      zoom.zoomingClassDuring === true &&
      zoom.zoomingClassAfter === false &&
      Math.abs(zoom.after.width - zoom.after.duration * expectedZoom) <= 0.6 &&
      Math.abs(zoom.after.left - zoom.after.laneLeft - zoom.after.start * expectedZoom) <= 0.6 &&
      Math.abs(zoom.afterSelect.width - zoom.afterSelect.duration * expectedZoom) <= 0.6,
  };
  wave3.layoutChecks = layoutChecks;
  results.checks.wave3 = wave3;
}

/* ------------------------------------------------------------------ */
/* Output                                                              */
/* ------------------------------------------------------------------ */

await browser.close();
server.close();

const summary = {
  startedAt: results.startedAt,
  sourcemaps: results.sourcemaps,
  checks: results.checks,
  consoleProblems: results.consoleProblems.filter(
    (p) => p.consoleErrors.length || p.pageErrors.length || p.csp.length,
  ),
};
await writeFile(
  path.join(QA_DIR, "polish-a11y-results.json"),
  JSON.stringify(results, null, 2),
);

// Compact stdout report
const c = results.checks;
console.log(
  JSON.stringify(
    {
      sourcemaps: results.sourcemaps,
      tabMoved: c.tabNavigation?.tabMoved,
      uniqueTabStops: c.tabNavigation?.uniqueTabStops,
      tabSequence: c.tabNavigation?.tabSequence,
      fileMenu: c.tabNavigation?.fileMenu,
      importDialog: c.tabNavigation?.importDialog,
      whisperDialog: c.tabNavigation?.whisperDialog,
      exportDialog: c.exportDialog,
      focusRings: {
        allHaveIndicator: c.focusRings?.allHaveIndicator,
        pointerFocus: c.focusRings?.pointerFocus,
        probes: c.focusRings?.probes.map((p) => `${p.name}:${p.indicator}${p.focusVisible ? "" : "(no-focus-visible)"}`),
        bpmPillFocus: c.focusRings?.bpmPillFocus,
      },
      escapeCancel: c.escapeCancel,
      spaceAndTyping: c.spaceAndTyping,
      railAndTabs: {
        navResults: c.railAndTabs?.navResults.map((r) => ({
          id: r.id,
          heading: r.heading,
          matches: r.headingMatches && r.activeMatches,
          placeholder: r.hasPlaceholder,
          controls: r.hasControls,
        })),
        inspectorTabs: c.railAndTabs?.inspectorTabs,
      },
      layout: Object.fromEntries(
        Object.entries(c.layout ?? {}).map(([key, v]) => [
          key,
          {
            toolbar: { clientW: v.toolbar.clientW, scrollW: v.toolbar.scrollW, h: v.toolbar.h, overflowsX: v.toolbar.overflowsX, childrenInside: v.toolbar.childrenInside },
            status: v.status,
            snapSelect: v.snapSelect,
            preview: v.preview,
            trackButton: v.trackButton,
            markerListButton: v.markerListButton,
          },
        ]),
      ),
      stringsContrastMenus: c.stringsContrastMenus,
      lyricsToggle: c.lyricsToggle,
      emptyState: c.emptyState,
      interactionStates: c.interactionStates?.map((s) => ({
        name: s.name,
        hoverChanges: s.hoverChanges,
        activeChangesVsHover: s.activeChangesVsHover,
        disabled: s.disabled,
      })),
      wave2: {
        pass: c.wave2?.pass,
        localization: {
          presetLabels: c.wave2?.localization?.presetLabels,
          english: {
            default: c.wave2?.localization?.defaultEnglish,
            whisper: c.wave2?.localization?.whisper?.english,
            clip: c.wave2?.localization?.clipEnglish,
          },
        },
        typography: {
          fontSizes: c.wave2?.typography?.fontSizes,
          smallTextGroups: c.wave2?.typography?.smallTextGroups,
          smallTextElements: c.wave2?.typography?.smallTextElements,
          lyricsHeadOverflow: c.wave2?.typography?.lyricsHeadOverflow,
          layout1280: c.wave2?.typography?.layout1280,
        },
        fadingName: c.wave2?.fadingName,
        shortcuts: c.wave2?.shortcuts,
      },
      wave3: {
        pass: c.wave3?.pass,
        layoutChecks: c.wave3?.layoutChecks,
        timelineLayout: Object.fromEntries(
          Object.entries(c.wave3?.timelineLayout ?? {}).map(([key, v]) => [
            key,
            {
              timelineHeight: v.timelineHeight,
              bodyClientH: v.bodyClientH,
              bodyScrollH: v.bodyScrollH,
              labelsHeight: v.labelsHeight,
              labelsBottom: v.labelsBottom,
              bodyBottom: v.bodyBottom,
              emptyBelowLanes: v.emptyBelowLanes,
              maxAlignDelta: v.maxAlignDelta,
              pairs: v.pairs,
              pulseVisible: v.pulseVisible,
              fxVisible: v.fxVisible,
            },
          ]),
        ),
        mediaKeyboard: {
          rowAttrs: c.wave3?.mediaKeyboard?.rowAttrs,
          focusRing: c.wave3?.mediaKeyboard?.focusRing,
          afterSpace: c.wave3?.mediaKeyboard?.afterSpace,
          afterEnter: c.wave3?.mediaKeyboard?.afterEnter,
          afterMenuTab: c.wave3?.mediaKeyboard?.afterMenuTab,
          afterMenuEscape: c.wave3?.mediaKeyboard?.afterMenuEscape,
        },
        menusTab: Object.fromEntries(
          Object.entries(c.wave3?.menusTab ?? {}).map(([key, v]) => [
            key,
            { closed: v.closed, focusTag: v.focus?.tag, focusClass: v.focus?.className, inMenu: v.focus?.inMenu },
          ]),
        ),
        previewTransport: {
          initial: c.wave3?.previewTransport?.initial,
          afterBpm: c.wave3?.previewTransport?.afterBpm?.hudBpm,
          afterSeek: c.wave3?.previewTransport?.afterSeek,
          afterEnd: c.wave3?.previewTransport?.afterEnd?.timecode,
          afterFrame: c.wave3?.previewTransport?.afterFrame?.timecode,
          afterScrubClick: c.wave3?.previewTransport?.afterScrubClick?.timecode,
          playing: {
            playLabel: c.wave3?.previewTransport?.playing?.playLabel,
            timelinePlayLabel: c.wave3?.previewTransport?.playing?.timelinePlayLabel,
            timecode: c.wave3?.previewTransport?.playing?.timecode,
          },
          afterStart: c.wave3?.previewTransport?.afterStart?.timecode,
          afterEndButton: c.wave3?.previewTransport?.afterEndButton?.timecode,
        },
        zoom: c.wave3?.zoom,
      },
      consoleProblems: summary.consoleProblems,
    },
    null,
    2,
  ),
);
