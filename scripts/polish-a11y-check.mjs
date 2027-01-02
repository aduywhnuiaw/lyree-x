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
/* 7. Interaction states (hover / active / disabled)                   */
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
      consoleProblems: summary.consoleProblems,
    },
    null,
    2,
  ),
);
