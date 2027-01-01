/**
 * Stage 4 QA — audio analysis & beat grid, real Tauri UI over Playwright CDP.
 *
 * Preconditions:
 *   - App running in dev mode with WebView2 remote debugging on 127.0.0.1:9222
 *     (WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222; scripts\tauri.cmd dev).
 *   - QA tracks in C:\Users\Kirill\AppData\Local\Temp\opencode\stage4-qa\tracks
 *     (override with LYREE_QA_TRACKS).
 *
 * The current project state is saved in memory + a baseline .lyrx, replaced with a
 * synthetic single-audio-clip project for the QA run, and restored at the end.
 */
import { chromium } from "playwright-core";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";

const TRACKS_DIR =
  process.env.LYREE_QA_TRACKS ??
  "C:\\Users\\Kirill\\AppData\\Local\\Temp\\opencode\\stage4-qa\\tracks";
const PRIMARY_TRACK = "electronic-128.wav";
const SECONDARY_TRACK = "slow-90.wav";
const SHOT_MENU = path.resolve("docs/qa/stage-4-analysis-menu.png");
const SHOT_MAIN = path.resolve("docs/qa/stage-4-analysis.png");
const SHOT_CLIPPED = path.resolve("docs/qa/stage-4-tempo-menu-after-scroll.png");
const INITIAL_BPM = 120;
const QA_ZOOM = 36;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const near = (a, b, tol) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol;
const round = (value, digits = 3) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const pluralRu = (count, one, few, many) => {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
};
const sectionsLabel = (count) => `${count} ${pluralRu(count, "секция", "секции", "секций")}`;

const checks = [];
function check(name, pass, detail) {
  checks.push({ name, pass: !!pass, detail });
  if (!pass) {
    process.stderr.write(`[FAIL] ${name}: ${JSON.stringify(detail)}\n`);
  }
}

// Independent mirror of gridStart() from src/features/timeline/types.ts for
// checking the rendered background-position.
function expectedGridPx(settings) {
  const beat = 60 / Math.max(1, settings.bpm);
  const offset = Number.isFinite(settings.offset) ? settings.offset : 0;
  const steps = Math.ceil(-offset / beat);
  const start = offset + steps * beat;
  return start * settings.zoom;
}
function parseFirstPx(value) {
  const match = /(-?\d+(?:\.\d+)?)px/.exec(value ?? "");
  return match ? Number(match[1]) : NaN;
}

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const pages = browser.contexts().flatMap((context) => context.pages());
const page = pages.find((candidate) => candidate.url().includes("localhost:1420")) ?? pages[0];
if (!page) {
  throw new Error("WebView2 page not found on CDP 9222");
}

const errors = [];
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

const result = {
  startedAt: new Date().toISOString(),
  tracksDir: TRACKS_DIR,
  screenshots: { menu: SHOT_MENU, main: SHOT_MAIN, clippedEvidence: SHOT_CLIPPED },
  checks,
  observed: {},
  errors,
};

let baseline = null;
let fatal = null;

async function uiSnapshot() {
  return page.evaluate(() => {
    const q = (selector) => document.querySelector(selector);
    const qa = (selector) => Array.from(document.querySelectorAll(selector));
    const bpmInput = q('input[aria-label="BPM"]');
    const lane = q(".tl-lane.tl-audio");
    const dot = q(".tempo-pill .tl-confidence-dot");
    const badge = q(".tl-tempo-head .tl-confidence");
    const menu = q(".tl-tempo-menu");
    const norm = (text) => (text ? text.replace(/\s+/g, " ").trim() : null);
    return {
      bpmInput: bpmInput ? bpmInput.value : null,
      status: norm(q(".timeline-status")?.innerText),
      laneBackgroundPosition: lane ? lane.style.backgroundPosition : null,
      laneBackgroundSize: lane ? lane.style.backgroundSize : null,
      audioClips: qa(".tl-clip.audio").length,
      allClips: qa(".tl-clip").length,
      sections: qa(".tl-section-band").length,
      sectionChips: qa(".tl-section-chip").map((element) => element.textContent),
      sectionTitles: qa(".tl-section-band").map((element) => element.getAttribute("title")),
      sectionClasses: qa(".tl-section-band").map((element) => element.className),
      energyLines: qa(".tl-energy-curve path.tl-energy-line").length,
      energyLineLength: q(".tl-energy-curve path.tl-energy-line")?.getAttribute("d")?.length ?? 0,
      energyAreas: qa(".tl-energy-curve path.tl-energy-area").length,
      confidenceDot: dot
        ? {
            className: dot.className,
            title: dot.getAttribute("title"),
            color: getComputedStyle(dot).backgroundColor,
          }
        : null,
      tempoPillClass: q(".tempo-pill")?.className ?? null,
      tempoPillExpanded: q(".tempo-pill")?.getAttribute("aria-expanded") ?? null,
      menuOpen: !!menu,
      menu: menu
        ? {
            text: norm(menu.innerText),
            confidenceText: badge ? badge.textContent : null,
            confidenceClass: badge ? badge.className : null,
            confidenceColor: badge ? getComputedStyle(badge).color : null,
            warn: q(".tl-tempo-warn")?.textContent ?? null,
            error: q(".tl-tempo-error")?.textContent ?? null,
            offsetInput: q(".tl-tempo-input")?.value ?? null,
            tapText: norm(q(".tl-tempo-tap")?.innerText),
            beatsPerBar: q(".tl-tempo-select")?.value ?? null,
            metronomeOn: q(".tl-tempo-toggle")?.classList.contains("on") ?? false,
            metronomeText: norm(q(".tl-tempo-toggle")?.innerText),
            sectionsText: q(".tl-tempo-foot .muted")?.textContent ?? null,
            resetVisible: !!q(".tl-tempo-reset"),
          }
        : null,
      analyzeText: norm(q(".analyze-pill")?.innerText),
      analyzeDisabled: q(".analyze-pill")?.disabled ?? null,
      analyzeTitle: q(".analyze-pill")?.getAttribute("title") ?? null,
      undoDisabled: q('button[aria-label="Отменить"]')?.disabled ?? null,
      redoDisabled: q('button[aria-label="Повторить"]')?.disabled ?? null,
      rulerMarks: qa(".tl-ruler-mark").length,
      firstRulerMarkLeft: q(".tl-ruler-mark")?.style.left ?? null,
      firstRulerMarkBar: q(".tl-ruler-mark .tl-ruler-bar")?.textContent ?? null,
      scrollLeft: q(".tl-scroll")?.scrollLeft ?? null,
      clipLeft: q(".tl-clip.audio")?.style.left ?? null,
      clipWidth: q(".tl-clip.audio")?.style.width ?? null,
      viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
    };
  });
}

async function readState() {
  return page.evaluate(() => window.__TAURI_INTERNALS__.invoke("load_project_state"));
}

function summarizeTimeline(state) {
  const timeline = state?.timeline ?? null;
  if (!timeline) {
    return null;
  }
  const analysis = timeline.analysis ?? null;
  return {
    clips: (timeline.clips ?? []).map((clip) => ({
      id: clip.id,
      kind: clip.kind,
      trackId: clip.trackId,
      name: clip.name,
      start: clip.start,
      duration: clip.duration,
      offset: clip.offset,
      mediaId: clip.mediaId,
      hasPath: !!clip.path,
    })),
    settings: timeline.settings ?? null,
    analysisClipId: timeline.analysisClipId ?? null,
    hasAnalysis: !!analysis,
    analysis: analysis
      ? {
          bpm: analysis.bpm,
          confidence: analysis.confidence,
          offset: analysis.offset,
          beatsPerBar: analysis.beatsPerBar,
          duration: analysis.duration,
          beats: analysis.beats?.length ?? 0,
          downbeats: analysis.downbeats?.length ?? 0,
          onsets: analysis.onsets?.length ?? 0,
          energy: analysis.energy?.length ?? 0,
          sections: (analysis.sections ?? []).map((section) => ({
            start: section.start,
            end: section.end,
            label: section.label,
            energy: section.energy,
          })),
        }
      : null,
  };
}

async function reloadAndWaitForClip(clipId) {
  await page.reload({ timeout: 20000 }).catch(() => {});
  await page
    .locator(`.tl-clip.audio[data-clip-id="${clipId}"]`)
    .waitFor({ state: "visible", timeout: 20000 });
  await sleep(900);
}

async function closeTempoMenu() {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if ((await page.locator(".tl-tempo-menu").count()) === 0) {
      return;
    }
    await page.keyboard.press("Escape");
    await sleep(200);
  }
  if ((await page.locator(".tl-tempo-menu").count()) > 0) {
    await page.locator(".tl-time").click({ force: true });
    await sleep(200);
  }
}

async function openTempoMenu() {
  if ((await page.locator(".tl-tempo-menu").count()) === 0) {
    await page.locator(".tempo-pill").click();
  }
  await page.locator(".tl-tempo-menu").waitFor({ state: "visible", timeout: 5000 });
  await sleep(200);
}

async function resetToolbarScroll() {
  await page.evaluate(() => {
    const bar = document.querySelector(".tl-toolbar");
    if (bar) {
      bar.scrollTop = 0;
      bar.scrollLeft = 0;
    }
  });
  await sleep(120);
}

/**
 * Measures whether the tempo dropdown is actually visible to a user or clipped
 * by its scrollable toolbar ancestor. Playwright can still click controls
 * inside a clipped scroll container because it auto-scrolls them into view.
 */
async function tempoMenuMetrics() {
  return page.evaluate(() => {
    const menu = document.querySelector(".tl-tempo-menu");
    if (!menu) {
      return null;
    }
    const bar = document.querySelector(".tl-toolbar");
    const timeline = document.querySelector(".tl-timeline");
    const mr = menu.getBoundingClientRect();
    const br = bar.getBoundingClientRect();
    const tr = timeline.getBoundingClientRect();
    const barStyle = getComputedStyle(bar);
    const timelineStyle = getComputedStyle(timeline);
    const overlapHeight = (inner, outer) =>
      Math.max(0, Math.min(inner.bottom, outer.bottom) - Math.max(inner.top, outer.top));
    const centerX = mr.left + mr.width / 2;
    const centerY = mr.top + mr.height / 2;
    const hit = document.elementFromPoint(centerX, centerY);
    return {
      menuRect: { top: mr.top, bottom: mr.bottom, left: mr.left, right: mr.right, width: mr.width, height: mr.height },
      toolbarRect: { top: br.top, bottom: br.bottom, left: br.left, right: br.right, height: br.height },
      timelineRect: { top: tr.top, bottom: tr.bottom, left: tr.left, right: tr.right },
      toolbarOverflowX: barStyle.overflowX,
      toolbarOverflowY: barStyle.overflowY,
      timelineOverflow: timelineStyle.overflow,
      toolbarScrollTop: bar.scrollTop,
      toolbarScrollHeight: bar.scrollHeight,
      toolbarClientHeight: bar.clientHeight,
      visibleMenuHeightInToolbarPx: overlapHeight(mr, br),
      visibleMenuHeightInTimelinePx: overlapHeight(mr, tr),
      menuBottomBeyondViewportPx: Math.max(0, mr.bottom - window.innerHeight),
      menuTopBeyondViewportPx: Math.max(0, -mr.top),
      menuLeftBeyondViewportPx: Math.max(0, -mr.left),
      menuRightBeyondViewportPx: Math.max(0, mr.right - window.innerWidth),
      menuInsideToolbar: menu.closest(".tl-toolbar") !== null,
      menuPosition: getComputedStyle(menu).position,
      hitTestAtMenuCenter: hit ? `${hit.tagName}.${hit.className}` : null,
      menuHitAtCenter: hit ? menu.contains(hit) : false,
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });
}

/**
 * Clicks «Анализ» and waits for the backend to finish. On success the tempo menu
 * opens automatically (see runAnalysis in Timeline.tsx).
 */
async function analyzeViaUi(expectedClipId) {
  await closeTempoMenu();
  const before = await uiSnapshot();
  const started = Date.now();
  await page.locator(".analyze-pill").click();
  let busySeen = false;
  let done = false;
  let errorSeen = null;
  let errorTitle = null;
  while (Date.now() - started < 90000) {
    const probe = await page.evaluate(() => {
      const button = document.querySelector(".analyze-pill");
      const menu = document.querySelector(".tl-tempo-menu");
      return {
        text: button && "innerText" in button ? button.innerText.trim() : "",
        disabled: button && "disabled" in button ? button.disabled : false,
        menu: !!menu,
        menuClipId: document.querySelector(".tl-clip.audio")?.getAttribute("data-clip-id") ?? null,
        title: button ? button.getAttribute("title") : null,
      };
    });
    if (probe.text.includes("…") || probe.disabled) {
      busySeen = true;
    }
    if (probe.menu) {
      done = true;
      break;
    }
    if (probe.title && probe.title !== "Анализ BPM, сетки, секций и энергии") {
      errorTitle = probe.title;
      if (probe.text === "Анализ") {
        errorSeen = probe.title;
        break;
      }
    }
    await sleep(100);
  }
  const elapsedMs = Date.now() - started;
  await sleep(350);
  const after = await uiSnapshot();
  if (!done) {
    throw new Error(
      `Analysis did not open the tempo menu in ${elapsedMs} ms (error=${errorSeen ?? errorTitle ?? after.analyzeTitle}, beforeBpm=${before.bpmInput}, clip=${expectedClipId})`,
    );
  }
  return { elapsedMs, busySeen, errorSeen: errorSeen ?? after.menu?.error ?? null, before, after };
}

async function setupTrack(trackName, clipId) {
  const trackPath = path.join(TRACKS_DIR, trackName);
  const setup = await page.evaluate(
    async ({ trackPath: filePath, clipId: id, bpm, zoom }) => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const imported = await invoke("import_media", { paths: [filePath] });
      const item = (imported ?? []).find((entry) => entry.kind === "audio") ?? (imported ?? [])[0];
      if (!item) {
        throw new Error(`import_media returned no item for ${filePath}`);
      }
      const state = (await invoke("load_project_state")) ?? { version: 1, media: [], timeline: null };
      const media = [...(state.media ?? []).filter((entry) => entry.id !== item.id), item];
      const duration = item.duration && item.duration > 0 ? item.duration : 30;
      const timeline = {
        version: 1,
        tracks: [
          { id: "text", name: "Text", kind: "text", muted: false, solo: false, locked: false, hidden: false },
          { id: "video", name: "Video", kind: "video", muted: false, solo: false, locked: false, hidden: false },
          { id: "audio", name: "Audio", kind: "audio", muted: false, solo: false, locked: false, hidden: false },
        ],
        clips: [
          {
            id,
            trackId: "audio",
            kind: "audio",
            name: item.name,
            start: 0,
            duration,
            offset: 0,
            mediaId: item.id,
            path: item.path,
            sourceDuration: duration,
            thumbnail: item.thumbnail ?? null,
            waveform: item.waveform ?? [],
          },
        ],
        markers: [],
        settings: {
          bpm,
          beatsPerBar: 4,
          offset: 0,
          fps: 30,
          snap: "1/4",
          zoom,
          loop: false,
          follow: true,
          metronome: false,
        },
      };
      await invoke("save_project_state", {
        state: { ...state, version: 1, media, timeline },
      });
      return {
        item: {
          id: item.id,
          name: item.name,
          kind: item.kind,
          path: item.path,
          duration: item.duration,
          waveformLength: item.waveform?.length ?? 0,
        },
        clipId: id,
        initialSettings: timeline.settings,
        mediaPoolSize: media.length,
      };
    },
    { trackPath, clipId, bpm: INITIAL_BPM, zoom: QA_ZOOM },
  );
  await reloadAndWaitForClip(clipId);
  return setup;
}

try {
  await mkdir(path.dirname(SHOT_MENU), { recursive: true });

  // ---------------------------------------------------------------- baseline
  phase = "baseline";
  baseline = await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const state = await invoke("load_project_state");
    const directory = await invoke("projects_directory");
    const file = `${directory}\\Stage 4 QA Baseline.lyrx`;
    await invoke("save_project_to", {
      path: file,
      state: state ?? { version: 1, media: [], timeline: null },
    });
    return { file, state, directory };
  });
  result.observed.baseline = {
    file: baseline.file,
    media: baseline.state?.media?.length ?? 0,
    clips: baseline.state?.timeline?.clips?.length ?? 0,
    hasAnalysis: !!baseline.state?.timeline?.analysis,
  };

  // ---------------------------------------------------------- 1. setup + UI
  phase = "setup";
  const primaryClipId = "audio-qa-electronic-128";
  const setup = await setupTrack(PRIMARY_TRACK, primaryClipId);
  result.observed.setup = setup;
  const initialUi = await uiSnapshot();
  result.observed.initialUi = initialUi;
  check("import_media returns electronic-128.wav audio item", setup.item.kind === "audio" && setup.item.name === PRIMARY_TRACK, setup.item);
  check(
    "audio clip rendered on Audio lane after reload",
    initialUi.audioClips === 1 && initialUi.allClips === 1 && (initialUi.laneBackgroundPosition ?? "").length > 0,
    { audioClips: initialUi.audioClips, allClips: initialUi.allClips, bpmInput: initialUi.bpmInput, menuOpen: initialUi.menuOpen },
  );
  check(
    "clean starting point before analysis (BPM 120, no overlay, menu closed)",
    initialUi.bpmInput === String(INITIAL_BPM) &&
      initialUi.sections === 0 &&
      initialUi.energyLines === 0 &&
      initialUi.confidenceDot === null &&
      !initialUi.menuOpen,
    { bpmInput: initialUi.bpmInput, sections: initialUi.sections, energyLines: initialUi.energyLines, dot: initialUi.confidenceDot, menuOpen: initialUi.menuOpen },
  );

  // ---------------------------------------------- 2. Analyze electronic-128
  phase = "analyze-primary";
  const primaryRun = await analyzeViaUi(primaryClipId);
  await sleep(250);
  const primaryState = await readState();
  const primaryTimeline = summarizeTimeline(primaryState);
  const primaryUi = await uiSnapshot();
  result.observed.primaryAnalysis = {
    ...primaryRun,
    ui: primaryUi,
    timeline: primaryTimeline,
  };

  const pa = primaryTimeline?.analysis;
  check("analysis finished and tempo menu opened automatically", primaryUi.menuOpen && !!pa, { menuOpen: primaryUi.menuOpen, elapsedMs: primaryRun.elapsedMs, busySeen: primaryRun.busySeen });
  check(
    "analysis persisted in project state (analysis + analysisClipId)",
    pa && primaryTimeline.analysisClipId === primaryClipId && primaryTimeline.clips[0]?.id === primaryClipId,
    { analysisClipId: primaryTimeline?.analysisClipId, clipIds: primaryTimeline?.clips?.map((clip) => clip.id) },
  );
  check(
    `BPM within ±1 of 128 (${PRIMARY_TRACK})`,
    pa && near(pa.bpm, 128, 1),
    { detected: pa?.bpm, confidence: pa?.confidence, offset: pa?.offset, beats: pa?.beats, downbeats: pa?.downbeats, onsets: pa?.onsets },
  );
  const bpmInputNumber = Number(primaryUi.bpmInput);
  check(
    "BPM input updates to analyzed tempo",
    near(bpmInputNumber, pa?.bpm ?? NaN, 0.011) && near(Number(primaryTimeline?.settings?.bpm), pa?.bpm ?? NaN, 0.011),
    { bpmInput: primaryUi.bpmInput, settingsBpm: primaryTimeline?.settings?.bpm, analysisBpm: pa?.bpm },
  );
  check(
    "offset field populated with analyzed offset",
    primaryUi.menu?.offsetInput === (pa?.offset ?? 0).toFixed(3) &&
      near(primaryTimeline?.settings?.offset, pa?.offset ?? NaN, 0.0011) &&
      primaryUi.menu?.offsetInput !== "0.000",
    { offsetInput: primaryUi.menu?.offsetInput, settingsOffset: primaryTimeline?.settings?.offset, analysisOffset: pa?.offset },
  );
  const tone = (primaryUi.menu?.confidenceClass ?? "").split(/\s+/).find((name) => ["good", "warn", "low"].includes(name)) ?? null;
  const pct = `${Math.round((pa?.confidence ?? 0) * 100)}%`;
  check(
    "confidence indicator is good/green for electronic-128",
    tone === "good" &&
      (pa?.confidence ?? 0) >= 0.65 &&
      primaryUi.menu?.confidenceText === pct &&
      (primaryUi.confidenceDot?.className ?? "").includes("good") &&
      (primaryUi.confidenceDot?.title ?? "").includes(pct),
    {
      confidence: pa?.confidence,
      tone,
      badgeText: primaryUi.menu?.confidenceText,
      badgeClass: primaryUi.menu?.confidenceClass,
      badgeColor: primaryUi.menu?.confidenceColor,
      dotClass: primaryUi.confidenceDot?.className,
      dotColor: primaryUi.confidenceDot?.color,
      dotTitle: primaryUi.confidenceDot?.title,
    },
  );
  check(
    "section bands render on the audio lane (one per analyzed section)",
    primaryUi.sections >= 1 && primaryUi.sections === (pa?.sections?.length ?? -1),
    { sectionsDom: primaryUi.sections, sectionsState: pa?.sections?.length, chips: primaryUi.sectionChips, classes: primaryUi.sectionClasses },
  );
  check(
    "energy curve renders on the audio lane",
    primaryUi.energyLines === 1 && primaryUi.energyAreas === 1 && primaryUi.energyLineLength > 100,
    { lines: primaryUi.energyLines, areas: primaryUi.energyAreas, pathLength: primaryUi.energyLineLength, energyFrames: pa?.energy },
  );
  check(
    "sections count shown in tempo menu footer",
    primaryUi.menu?.sectionsText === sectionsLabel(pa?.sections?.length ?? 0),
    { footer: primaryUi.menu?.sectionsText },
  );
  check("no analysis error shown", !primaryUi.menu?.error && !primaryRun.errorSeen, { error: primaryUi.menu?.error ?? primaryRun.errorSeen });

  // ------------------------------------------------------ 5a. menu screenshot
  phase = "screenshot-menu";
  await resetToolbarScroll();
  const menuClipping = await tempoMenuMetrics();
  result.observed.primaryAnalysis.menuClipping = menuClipping;
  check(
    "tempo menu is visually usable when open (fully inside viewport, not clipped by toolbar)",
    !!menuClipping &&
      menuClipping.menuInsideToolbar === false &&
      menuClipping.menuRect.height > 100 &&
      menuClipping.menuHitAtCenter === true &&
      menuClipping.menuTopBeyondViewportPx === 0 &&
      menuClipping.menuBottomBeyondViewportPx === 0 &&
      menuClipping.menuLeftBeyondViewportPx === 0 &&
      menuClipping.menuRightBeyondViewportPx === 0,
    menuClipping,
  );
  await page.mouse.move(720, 120);
  await sleep(250);
  await page.screenshot({ path: SHOT_MENU });
  // Evidence of the clipping: scroll the toolbar (as Playwright does internally
  // to reach a control) so the menu top enters the 40 px toolbar strip.
  await page.evaluate(() => {
    const menu = document.querySelector(".tl-tempo-menu");
    const bar = document.querySelector(".tl-toolbar");
    if (!menu || !bar) {
      return;
    }
    const mr = menu.getBoundingClientRect();
    const br = bar.getBoundingClientRect();
    bar.scrollTop = Math.max(0, bar.scrollTop + (mr.top - br.top));
  });
  await sleep(200);
  await page.screenshot({ path: SHOT_CLIPPED });
  await resetToolbarScroll();
  result.observed.screenshots = { ...result.observed.screenshots, menuCaptured: true, clippedEvidenceCaptured: true };

  // ----------------------------------------------------- 3. tempo controls
  phase = "tempo-controls";
  const tempo = {};

  // Tap tempo: 3 taps ~500 ms apart -> ~120 BPM.
  await openTempoMenu();
  const preTapUi = await uiSnapshot();
  const preTapState = await readState();
  const clickTimes = [];
  const tapSnapshots = [];
  for (let index = 0; index < 3; index += 1) {
    clickTimes.push(Date.now());
    await page.locator(".tl-tempo-tap").click();
    await sleep(180);
    tapSnapshots.push((await uiSnapshot()).bpmInput);
    if (index < 2) {
      await sleep(320);
    }
  }
  await sleep(250);
  const postTapUi = await uiSnapshot();
  const postTapState = await readState();
  const intervals = [clickTimes[1] - clickTimes[0], clickTimes[2] - clickTimes[1]];
  const medianInterval = [...intervals].sort((a, b) => a - b)[1];
  const expectedTapBpm = 60000 / medianInterval;
  tempo.tap = {
    bpmBefore: preTapUi.bpmInput,
    stateBpmBefore: preTapState?.timeline?.settings?.bpm,
    clickIntervalsMs: intervals,
    expectedTapBpm: round(expectedTapBpm, 2),
    bpmAfterEachClick: tapSnapshots,
    bpmAfter: postTapUi.bpmInput,
    stateBpmAfter: postTapState?.timeline?.settings?.bpm,
    tapButtonText: postTapUi.menu?.tapText,
    menuOpen: postTapUi.menuOpen,
  };
  check(
    "tap tempo: 2+ clicks change BPM toward the tap rate",
    near(Number(postTapUi.bpmInput), expectedTapBpm, 8) &&
      near(Number(postTapState?.timeline?.settings?.bpm), Number(postTapUi.bpmInput), 0.011) &&
      Math.abs(Number(postTapUi.bpmInput) - Number(preTapUi.bpmInput)) > 0.5 &&
      (postTapUi.menu?.tapText ?? "").includes("3"),
    tempo.tap,
  );

  // ÷2
  const beforeHalfUi = await uiSnapshot();
  await page.locator('.tl-tempo-step[title="Половинный темп"]').click();
  await sleep(300);
  const afterHalfUi = await uiSnapshot();
  const afterHalfState = await readState();
  const expectedHalf = round(Number(beforeHalfUi.bpmInput) / 2, 2);
  tempo.half = {
    before: beforeHalfUi.bpmInput,
    expected: expectedHalf,
    after: afterHalfUi.bpmInput,
    stateBpm: afterHalfState?.timeline?.settings?.bpm,
  };
  check(
    "÷2 halves BPM (input + state)",
    near(Number(afterHalfUi.bpmInput), expectedHalf, 0.011) &&
      near(Number(afterHalfState?.timeline?.settings?.bpm), expectedHalf, 0.011),
    tempo.half,
  );

  // ×2
  const beforeDoubleUi = await uiSnapshot();
  await page.locator('.tl-tempo-step[title="Двойной темп"]').click();
  await sleep(300);
  const afterDoubleUi = await uiSnapshot();
  const afterDoubleState = await readState();
  const expectedDouble = round(Number(beforeDoubleUi.bpmInput) * 2, 2);
  tempo.double = {
    before: beforeDoubleUi.bpmInput,
    expected: expectedDouble,
    after: afterDoubleUi.bpmInput,
    stateBpm: afterDoubleState?.timeline?.settings?.bpm,
  };
  check(
    "×2 doubles BPM (input + state)",
    near(Number(afterDoubleUi.bpmInput), expectedDouble, 0.011) &&
      near(Number(afterDoubleState?.timeline?.settings?.bpm), expectedDouble, 0.011),
    tempo.double,
  );

  // Offset edit -> 0.250
  await openTempoMenu();
  const offsetInput = page.locator(".tl-tempo-input");
  await offsetInput.click();
  await offsetInput.fill("0.250");
  await offsetInput.press("Enter");
  await sleep(400);
  const offsetUi = await uiSnapshot();
  const offsetState = await readState();
  const offsetTimeline = summarizeTimeline(offsetState);
  const offsetExpectedGridPx = expectedGridPx(offsetTimeline?.settings ?? { bpm: 120, offset: 0.25, zoom: QA_ZOOM });
  const offsetActualGridPx = parseFirstPx(offsetUi.laneBackgroundPosition);
  tempo.offset = {
    input: offsetUi.menu?.offsetInput,
    stateOffset: offsetTimeline?.settings?.offset,
    laneBackgroundPosition: offsetUi.laneBackgroundPosition,
    laneBackgroundSize: offsetUi.laneBackgroundSize,
    expectedGridPx: round(offsetExpectedGridPx),
    actualGridPx: offsetActualGridPx,
    firstRulerMarkLeft: offsetUi.firstRulerMarkLeft,
    firstRulerMarkBar: offsetUi.firstRulerMarkBar,
  };
  check(
    "editing offset to 0.250 updates state and grid background-position",
    offsetUi.menu?.offsetInput === "0.250" &&
      offsetTimeline?.settings?.offset === 0.25 &&
      near(offsetActualGridPx, offsetExpectedGridPx, 0.05) &&
      offsetActualGridPx > 0,
    tempo.offset,
  );

  // Time signature 4/4 -> 3/4
  await page.locator(".tl-tempo-select").selectOption("3");
  await sleep(400);
  const sigUi = await uiSnapshot();
  const sigState = await readState();
  tempo.timeSignature = {
    select: sigUi.menu?.beatsPerBar,
    status: sigUi.status,
    stateBeatsPerBar: sigState?.timeline?.settings?.beatsPerBar,
    rulerMarks: sigUi.rulerMarks,
  };
  check(
    "time signature 4/4 → 3/4 updates state and status",
    sigUi.menu?.beatsPerBar === "3" &&
      sigState?.timeline?.settings?.beatsPerBar === 3 &&
      (sigUi.status ?? "").includes("3/4"),
    tempo.timeSignature,
  );

  // Metronome toggle on
  await page.locator(".tl-tempo-toggle").click();
  await sleep(400);
  const metroUi = await uiSnapshot();
  const metroState = await readState();
  tempo.metronome = {
    on: metroUi.menu?.metronomeOn,
    text: metroUi.menu?.metronomeText,
    stateMetronome: metroState?.timeline?.settings?.metronome,
  };
  check(
    "metronome toggle sets state.metronome = true and shows вкл",
    metroUi.menu?.metronomeOn === true &&
      metroState?.timeline?.settings?.metronome === true &&
      (metroUi.menu?.metronomeText ?? "").includes("вкл"),
    tempo.metronome,
  );

  // Reset offset button
  await page.locator(".tl-tempo-reset").click();
  await sleep(400);
  const resetUi = await uiSnapshot();
  const resetState = await readState();
  const resetTimeline = summarizeTimeline(resetState);
  const resetGridPx = parseFirstPx(resetUi.laneBackgroundPosition);
  tempo.resetOffset = {
    input: resetUi.menu?.offsetInput,
    stateOffset: resetTimeline?.settings?.offset,
    laneBackgroundPosition: resetUi.laneBackgroundPosition,
    actualGridPx: resetGridPx,
  };
  check(
    "reset offset button sets offset back to 0 (input, state, grid)",
    resetUi.menu?.offsetInput === "0.000" &&
      resetTimeline?.settings?.offset === 0 &&
      near(resetGridPx, 0, 0.01),
    tempo.resetOffset,
  );

  // Put offset back to 0.250 for undo/redo + persistence checks.
  await offsetInput.click();
  await offsetInput.fill("0.250");
  await offsetInput.press("Enter");
  await sleep(400);
  const preUndoState = await readState();
  const preUndoUi = await uiSnapshot();
  const preUndoTimeline = summarizeTimeline(preUndoState);
  tempo.offsetReapplied = {
    input: preUndoUi.menu?.offsetInput,
    stateOffset: preUndoTimeline?.settings?.offset,
    bgPosition: preUndoUi.laneBackgroundPosition,
  };
  check(
    "offset re-applied to 0.250 before undo/redo",
    preUndoUi.menu?.offsetInput === "0.250" && preUndoTimeline?.settings?.offset === 0.25,
    tempo.offsetReapplied,
  );
  result.observed.tempo = tempo;

  // -------------------------------------------------------- 4. undo / redo
  phase = "undo-redo";
  const undoClick = await page.evaluate(async () => {
    const button = document.querySelector('button[aria-label="Отменить"]');
    return { disabled: button.disabled, title: button.getAttribute("aria-label") };
  });
  await page.locator('button[aria-label="Отменить"]').click();
  await sleep(500);
  const afterUndoUi = await uiSnapshot();
  const afterUndoState = await readState();
  const afterUndoTimeline = summarizeTimeline(afterUndoState);
  const redoReady = await page.evaluate(() => ({
    undoDisabled: document.querySelector('button[aria-label="Отменить"]')?.disabled,
    redoDisabled: document.querySelector('button[aria-label="Повторить"]')?.disabled,
  }));
  const undo = {
    preUndo: {
      bpmInput: preUndoUi.bpmInput,
      sections: preUndoUi.sections,
      energyLines: preUndoUi.energyLines,
      dot: preUndoUi.confidenceDot?.className ?? null,
      settings: preUndoTimeline?.settings,
      hasAnalysis: preUndoTimeline?.hasAnalysis,
      analysisClipId: preUndoTimeline?.analysisClipId,
    },
    afterUndo: {
      bpmInput: afterUndoUi.bpmInput,
      sections: afterUndoUi.sections,
      energyLines: afterUndoUi.energyLines,
      dot: afterUndoUi.confidenceDot?.className ?? null,
      status: afterUndoUi.status,
      undoDisabled: redoReady.undoDisabled,
      redoDisabled: redoReady.redoDisabled,
      settings: afterUndoTimeline?.settings,
      hasAnalysis: afterUndoTimeline?.hasAnalysis,
      analysisClipId: afterUndoTimeline?.analysisClipId ?? null,
    },
  };
  await page.locator('button[aria-label="Повторить"]').click();
  await sleep(500);
  const afterRedoUi = await uiSnapshot();
  const afterRedoState = await readState();
  const afterRedoTimeline = summarizeTimeline(afterRedoState);
  const undoAfterRedo = await page.evaluate(() => ({
    undoDisabled: document.querySelector('button[aria-label="Отменить"]')?.disabled,
    redoDisabled: document.querySelector('button[aria-label="Повторить"]')?.disabled,
  }));
  undo.afterRedo = {
    bpmInput: afterRedoUi.bpmInput,
    sections: afterRedoUi.sections,
    energyLines: afterRedoUi.energyLines,
    dot: afterRedoUi.confidenceDot?.className ?? null,
    status: afterRedoUi.status,
    undoDisabled: undoAfterRedo.undoDisabled,
    redoDisabled: undoAfterRedo.redoDisabled,
    settings: afterRedoTimeline?.settings,
    hasAnalysis: afterRedoTimeline?.hasAnalysis,
    analysisClipId: afterRedoTimeline?.analysisClipId ?? null,
  };
  result.observed.undoRedo = undo;
  check(
    "undo button enabled after Analyze; undo reverts analysis and settings",
    undoClick.disabled === false &&
      undo.afterUndo.hasAnalysis === false &&
      undo.afterUndo.analysisClipId === null &&
      undo.afterUndo.sections === 0 &&
      undo.afterUndo.energyLines === 0 &&
      undo.afterUndo.dot === null &&
      undo.afterUndo.bpmInput === String(INITIAL_BPM) &&
      undo.afterUndo.settings?.offset === 0 &&
      undo.afterUndo.settings?.beatsPerBar === 4 &&
      undo.afterUndo.settings?.metronome === false &&
      undo.afterUndo.redoDisabled === false,
    undo.afterUndo,
  );
  check(
    "redo restores analysis, overlay and tempo settings",
    undo.afterRedo.hasAnalysis === true &&
      undo.afterRedo.analysisClipId === primaryClipId &&
      undo.afterRedo.sections === undo.preUndo.sections &&
      undo.afterRedo.energyLines === 1 &&
      (undo.afterRedo.dot ?? "").includes("good") &&
      undo.afterRedo.bpmInput === undo.preUndo.bpmInput &&
      undo.afterRedo.settings?.offset === 0.25 &&
      undo.afterRedo.settings?.beatsPerBar === 3 &&
      undo.afterRedo.settings?.metronome === true &&
      undo.afterRedo.redoDisabled === true &&
      undo.afterRedo.undoDisabled === false,
    undo.afterRedo,
  );

  // Re-open tempo menu to verify the restored controls, then close for the main shot.
  await openTempoMenu();
  const afterRedoMenuUi = await uiSnapshot();
  result.observed.afterRedoMenu = afterRedoMenuUi.menu;
  check(
    "tempo menu reflects restored values after redo",
    afterRedoMenuUi.menu?.offsetInput === "0.250" &&
      afterRedoMenuUi.menu?.beatsPerBar === "3" &&
      afterRedoMenuUi.menu?.metronomeOn === true &&
      afterRedoMenuUi.menu?.confidenceText === pct,
    afterRedoMenuUi.menu,
  );

  // ------------------------------------------------------ 5b. main screenshot
  phase = "screenshot-main";
  await closeTempoMenu();
  await resetToolbarScroll();
  const menuClosedForShot = (await page.locator(".tl-tempo-menu").count()) === 0;
  await page.mouse.move(720, 120);
  await sleep(300);
  await page.screenshot({ path: SHOT_MAIN });
  result.observed.screenshots = { ...result.observed.screenshots, mainCaptured: true, menuClosedForShot };
  check("tempo menu closed before main screenshot", menuClosedForShot, { menuClosedForShot });

  // --------------------------------------------------- 7. save / load reload
  phase = "save-load";
  const savedState = await readState();
  const savedTimeline = summarizeTimeline(savedState);
  const savedUi = await uiSnapshot();
  const savePath = await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const state = await invoke("load_project_state");
    return await invoke("save_project_state", { state });
  });
  await reloadAndWaitForClip(primaryClipId);
  const reloadedState = await readState();
  const reloadedTimeline = summarizeTimeline(reloadedState);
  const reloadedUi = await uiSnapshot();
  await openTempoMenu();
  const reloadedMenuUi = await uiSnapshot();
  const reloadedTimelineSettings = reloadedTimeline?.settings;
  const reloadedExpectedGridPx = expectedGridPx(reloadedTimelineSettings ?? { bpm: 120, offset: 0, zoom: QA_ZOOM });
  const reloadedActualGridPx = parseFirstPx(reloadedUi.laneBackgroundPosition);
  const persistence = {
    savePath,
    saved: {
      analysisClipId: savedTimeline?.analysisClipId,
      analysis: savedTimeline?.analysis,
      settings: savedTimeline?.settings,
      uiSections: savedUi.sections,
      uiEnergyLineLength: savedUi.energyLineLength,
      uiBpmInput: savedUi.bpmInput,
    },
    reloaded: {
      analysisClipId: reloadedTimeline?.analysisClipId,
      analysis: reloadedTimeline?.analysis,
      settings: reloadedTimelineSettings,
      ui: reloadedUi,
      menu: reloadedMenuUi.menu,
      expectedGridPx: round(reloadedExpectedGridPx),
      actualGridPx: reloadedActualGridPx,
    },
  };
  result.observed.persistence = persistence;
  const sameAnalysis =
    savedTimeline?.analysis &&
    reloadedTimeline?.analysis &&
    savedTimeline.analysis.bpm === reloadedTimeline.analysis.bpm &&
    savedTimeline.analysis.confidence === reloadedTimeline.analysis.confidence &&
    savedTimeline.analysis.offset === reloadedTimeline.analysis.offset &&
    savedTimeline.analysis.energy === reloadedTimeline.analysis.energy &&
    JSON.stringify(savedTimeline.analysis.sections) === JSON.stringify(reloadedTimeline.analysis.sections);
  check(
    "save_project_state + reload preserves analysis and analysisClipId",
    (savePath ?? "").endsWith("autosave.json") &&
      !!sameAnalysis &&
      reloadedTimeline?.analysisClipId === primaryClipId &&
      reloadedUi.sections === savedUi.sections &&
      reloadedUi.sections > 0 &&
      reloadedUi.energyLines === 1 &&
      (reloadedUi.confidenceDot?.className ?? "").includes("good"),
    {
      savePath,
      sameAnalysis: !!sameAnalysis,
      analysisClipId: reloadedTimeline?.analysisClipId,
      savedSections: savedUi.sections,
      reloadedSections: reloadedUi.sections,
      energyLines: reloadedUi.energyLines,
      dot: reloadedUi.confidenceDot,
    },
  );
  check(
    "reload preserves settings.offset 0.250, metronome true, beatsPerBar 3, BPM",
    reloadedTimelineSettings?.offset === 0.25 &&
      reloadedTimelineSettings?.metronome === true &&
      reloadedTimelineSettings?.beatsPerBar === 3 &&
      reloadedTimelineSettings?.bpm === savedTimeline?.settings?.bpm &&
      reloadedUi.bpmInput === savedUi.bpmInput &&
      reloadedMenuUi.menu?.offsetInput === "0.250" &&
      reloadedMenuUi.menu?.beatsPerBar === "3" &&
      reloadedMenuUi.menu?.metronomeOn === true &&
      near(reloadedActualGridPx, reloadedExpectedGridPx, 0.05) &&
      reloadedMenuUi.menu?.confidenceText === pct &&
      reloadedMenuUi.menu?.sectionsText ===
        sectionsLabel(reloadedTimeline?.analysis?.sections?.length ?? 0),
    {
      settings: reloadedTimelineSettings,
      bpmInput: reloadedUi.bpmInput,
      status: reloadedUi.status,
      menu: reloadedMenuUi.menu,
      expectedGridPx: round(reloadedExpectedGridPx),
      actualGridPx: reloadedActualGridPx,
    },
  );

  // ------------------------------------------- F. second track: slow-90.wav
  phase = "second-track";
  await closeTempoMenu();
  const secondaryClipId = "audio-qa-slow-90";
  const secondarySetup = await setupTrack(SECONDARY_TRACK, secondaryClipId);
  const secondaryRun = await analyzeViaUi(secondaryClipId);
  await sleep(250);
  const secondaryState = await readState();
  const secondaryTimeline = summarizeTimeline(secondaryState);
  const secondaryUi = await uiSnapshot();
  const sa = secondaryTimeline?.analysis;
  const secondaryTone =
    (secondaryUi.menu?.confidenceClass ?? "").split(/\s+/).find((name) => ["good", "warn", "low"].includes(name)) ?? null;
  const secondary = {
    setup: secondarySetup,
    elapsedMs: secondaryRun.elapsedMs,
    busySeen: secondaryRun.busySeen,
    bpmInput: secondaryUi.bpmInput,
    offsetInput: secondaryUi.menu?.offsetInput,
    confidenceTone: secondaryTone,
    confidenceText: secondaryUi.menu?.confidenceText,
    confidenceClass: secondaryUi.menu?.confidenceClass,
    dotClass: secondaryUi.confidenceDot?.className,
    sectionsDom: secondaryUi.sections,
    sectionsChips: secondaryUi.sectionChips,
    energyLines: secondaryUi.energyLines,
    energyLineLength: secondaryUi.energyLineLength,
    analysis: sa,
    settings: secondaryTimeline?.settings,
    analysisClipId: secondaryTimeline?.analysisClipId,
    menuError: secondaryUi.menu?.error ?? null,
  };
  result.observed.secondaryAnalysis = secondary;
  check(
    `BPM within ±1 of 90 (${SECONDARY_TRACK}) with good/green confidence`,
    !!sa &&
      near(sa.bpm, 90, 1) &&
      sa.confidence >= 0.65 &&
      secondaryTone === "good" &&
      secondaryUi.menuOpen &&
      secondaryTimeline.analysisClipId === secondaryClipId &&
      near(Number(secondaryUi.bpmInput), sa.bpm, 0.011),
    secondary,
  );
  check(
    "second track renders its own sections, energy curve and offset",
    secondaryUi.sections >= 1 &&
      secondaryUi.sections === (sa?.sections?.length ?? -1) &&
      secondaryUi.energyLines === 1 &&
      secondaryUi.menu?.offsetInput === (sa?.offset ?? 0).toFixed(3) &&
      !secondaryUi.menu?.error,
    {
      sectionsDom: secondaryUi.sections,
      sectionsState: sa?.sections?.length,
      energyLines: secondaryUi.energyLines,
      offsetInput: secondaryUi.menu?.offsetInput,
      offsetState: secondaryTimeline?.settings?.offset,
      error: secondaryUi.menu?.error ?? null,
    },
  );
} catch (error) {
  fatal = error;
  result.fatal = String(error?.stack ?? error);
  process.stderr.write(`[FATAL] ${result.fatal}\n`);
} finally {
  // -------------------------------------------------------------- restore
  if (baseline) {
    phase = "restore";
    try {
      const restoreState =
        baseline.state ?? { version: 1, media: [], timeline: null, favorites: [], banned: [], timings: null };
      await page.evaluate(async (state) => {
        await window.__TAURI_INTERNALS__.invoke("save_project_state", { state });
      }, restoreState);
      await page.reload({ timeout: 20000 }).catch(() => {});
      await sleep(1300);
      const restored = await readState();
      result.observed.restored = {
        media: restored?.media?.length ?? 0,
        clips: restored?.timeline?.clips?.length ?? 0,
        baselineMedia: baseline.state?.media?.length ?? 0,
        baselineClips: baseline.state?.timeline?.clips?.length ?? 0,
        baselineAnalysis: !!baseline.state?.timeline?.analysis,
        restoredAnalysis: !!restored?.timeline?.analysis,
      };
      check(
        "baseline project state restored after QA",
        result.observed.restored.media === result.observed.restored.baselineMedia &&
          result.observed.restored.clips === result.observed.restored.baselineClips &&
          result.observed.restored.restoredAnalysis === result.observed.restored.baselineAnalysis,
        result.observed.restored,
      );
    } catch (restoreError) {
      result.restoreError = String(restoreError?.stack ?? restoreError);
      process.stderr.write(`[RESTORE-FAILED] ${result.restoreError}\n`);
    }
    for (const file of [baseline.file, `${baseline.file}.bak`]) {
      await rm(file, { force: true }).catch(() => {});
    }
  }
}

result.finishedAt = new Date().toISOString();
result.allPassed = !fatal && checks.every((entry) => entry.pass) && result.errors.length === 0;
const failedChecks = checks.filter((entry) => !entry.pass).map((entry) => entry.name);
console.log(
  JSON.stringify(
    {
      allPassed: result.allPassed,
      fatal: result.fatal ?? null,
      restoreError: result.restoreError ?? null,
      failedChecks,
      passed: checks.filter((entry) => entry.pass).length,
      total: checks.length,
      consoleErrorCount: errors.length,
      errors: errors.slice(0, 20),
      checks,
      observed: result.observed,
      startedAt: result.startedAt,
      finishedAt: result.finishedAt,
      screenshots: result.screenshots,
    },
    null,
    2,
  ),
);
process.exit(result.allPassed ? 0 : 1);
