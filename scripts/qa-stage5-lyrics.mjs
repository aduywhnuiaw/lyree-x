/**
 * Stage 5 QA — lyrics import & timing editor, real Tauri UI over Playwright CDP.
 *
 * Preconditions:
 *   - App running in dev mode with WebView2 remote debugging on the CDP port
 *     (default http://127.0.0.1:9333; override with LYREE_QA_CDP).
 *     QA worktree instance: `scripts\tauri.cmd dev --config <override>` with devUrl
 *     http://localhost:1430 and identifier com.lyreex.app.qastage5 so it does not
 *     collide with other worktree dev apps sharing ports 1420/9222 and the
 *     com.lyreex.app local data dir.
 *   - QA track: C:\Users\Kirill\AppData\Local\Temp\opencode\stage4-qa\tracks\electronic-128.wav
 *     (override with LYREE_QA_TRACK).
 *   - Sample files in docs/samples/stage5-lyrics.{json,csv,lrc,srt}.
 *
 * The current project state is saved to a baseline .lyrx, replaced with a
 * synthetic single-audio-clip project for the QA run, and restored at the end.
 */
import { chromium } from "playwright-core";
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";

const CDP = process.env.LYREE_QA_CDP ?? "http://127.0.0.1:9333";
const TRACK =
  process.env.LYREE_QA_TRACK ??
  "C:\\Users\\Kirill\\AppData\\Local\\Temp\\opencode\\stage4-qa\\tracks\\electronic-128.wav";
const SAMPLES = path.resolve("docs/samples");
const QA_DIR = path.resolve("docs/qa");
const TEMP_QA = "C:\\Users\\Kirill\\AppData\\Local\\Temp\\opencode\\stage5-qa";
const EXPORT_DIR = path.join(TEMP_QA, "exports");
const SHOTS = {
  main: path.join(QA_DIR, "stage-5-lyrics.png"),
  importCsv: path.join(QA_DIR, "stage-5-import.png"),
  importJson: path.join(QA_DIR, "stage-5-import-json.png"),
  table: path.join(QA_DIR, "stage-5-table.png"),
  linked: path.join(QA_DIR, "stage-5-linked.png"),
};
const INITIAL_BPM = 120;
const QA_ZOOM = 36;
const FPS = 30;
const CLIP_ID = "audio-qa-electronic-128";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const near = (a, b, tol) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol;
const round = (value, digits = 3) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};
const norm = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
const parseTimecode = (value) => {
  const match = /(\d+):(\d+)\.(\d+)/.exec(value ?? "");
  return match ? round(Number(match[1]) * 60 + Number(match[2]) + Number(`0.${match[3]}`), 3) : NaN;
};

const checks = [];
function check(name, pass, detail) {
  checks.push({ name, pass: !!pass, detail });
  if (!pass) {
    process.stderr.write(`[FAIL] ${name}: ${JSON.stringify(detail)}\n`);
  }
}

const browser = await chromium.connectOverCDP(CDP);
const pages = browser.contexts().flatMap((context) => context.pages());
const page =
  pages.find((candidate) => /localhost:(1420|1430)/.test(candidate.url()) && !candidate.url().includes("devtools")) ??
  pages.find((candidate) => candidate.url().startsWith("http"));
if (!page) {
  throw new Error(`WebView2 page not found on CDP ${CDP}`);
}
page.setDefaultTimeout(8000);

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
  cdp: CDP,
  pageUrl: page.url(),
  track: TRACK,
  screenshots: {},
  checks,
  observed: {},
  errors,
};

let baseline = null;
let fatal = null;
let baseDoc = null; // summarized canonical JSON state used as base for panel/timeline tests

// ---------------------------------------------------------------------------
// state helpers
// ---------------------------------------------------------------------------

async function readState() {
  return page.evaluate(() => window.__TAURI_INTERNALS__.invoke("load_project_state"));
}

function summarizeState(state) {
  const timeline = state?.timeline ?? null;
  if (!timeline) {
    return {
      hasTimeline: false,
      mediaCount: (state?.media ?? []).length,
      clips: [],
      lyrics: null,
      settings: null,
      analysis: null,
      timings: state?.timings ?? null,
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
          onsets: timeline.analysis.onsets ?? [],
          sections: (timeline.analysis.sections ?? []).map((section) => ({
            start: section.start,
            end: section.end,
            label: section.label,
            energy: section.energy,
          })),
          analysisClipId: timeline.analysisClipId ?? null,
        }
      : null,
    timings: state?.timings ?? null,
  };
}

const isSummary = (value) => value && typeof value === "object" && "hasTimeline" in value;
const asSummary = (value) => (isSummary(value) ? value : summarizeState(value));

async function waitState(predicate, timeout = 5000) {
  const start = Date.now();
  let last = null;
  let lastError = null;
  while (Date.now() - start < timeout) {
    try {
      last = summarizeState(await readState());
      if (predicate(last)) {
        return { ok: true, state: last, elapsedMs: Date.now() - start };
      }
    } catch (error) {
      lastError = String(error);
    }
    await sleep(60);
  }
  return { ok: false, state: last, elapsedMs: Date.now() - start, error: lastError };
}

function getLine(doc, lineId) {
  return doc?.lines?.find((line) => line.id === lineId) ?? null;
}
function linkedClips(stateOrSummary) {
  return asSummary(stateOrSummary).clips.filter((clip) => clip.lyricLineId);
}
function clipForLine(stateOrSummary, lineId) {
  return asSummary(stateOrSummary).clips.find((clip) => clip.lyricLineId === lineId) ?? null;
}
function cleanLyrics(doc) {
  if (!doc) {
    return null;
  }
  return {
    version: doc.version ?? null,
    language: doc.language ?? null,
    lines: (doc.lines ?? []).map((line) => ({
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
  };
}
function lyricsEqual(a, b) {
  return JSON.stringify(cleanLyrics(a)) === JSON.stringify(cleanLyrics(b));
}
function clipSig(clip) {
  return {
    id: clip.id,
    trackId: clip.trackId,
    kind: clip.kind,
    name: clip.name,
    text: clip.text,
    start: clip.start,
    duration: clip.duration,
    lyricLineId: clip.lyricLineId ?? null,
  };
}
function baseMatcher(expectedRawState) {
  const expectedSummary = asSummary(expectedRawState);
  const expectedLyrics = cleanLyrics(expectedSummary.lyrics);
  const expectedClips = expectedSummary.clips.map(clipSig);
  return (summary) => {
    if (!summary?.hasTimeline) {
      return false;
    }
    const clips = summary.clips.map(clipSig);
    return (
      JSON.stringify(cleanLyrics(summary.lyrics)) === JSON.stringify(expectedLyrics) &&
      JSON.stringify(clips) === JSON.stringify(expectedClips)
    );
  };
}

async function undoToState(matcher, maxSteps = 25) {
  let steps = 0;
  let lastSummary = summarizeState(await readState());
  while (!matcher(lastSummary) && steps < maxSteps) {
    const before = JSON.stringify(lastSummary);
    const button = page.locator('button[aria-label="Отменить"]');
    if (await button.isDisabled()) {
      break;
    }
    await button.click();
    steps += 1;
    const started = Date.now();
    while (Date.now() - started < 1500) {
      await sleep(70);
      lastSummary = summarizeState(await readState());
      if (JSON.stringify(lastSummary) !== before) {
        break;
      }
    }
  }
  await sleep(120);
  return { ok: matcher(lastSummary), steps, state: lastSummary };
}

async function undoOnce() {
  const before = JSON.stringify(summarizeState(await readState()));
  await page.locator('button[aria-label="Отменить"]').click();
  const started = Date.now();
  let summary = summarizeState(await readState());
  while (Date.now() - started < 1500) {
    await sleep(70);
    summary = summarizeState(await readState());
    if (JSON.stringify(summary) !== before) {
      break;
    }
  }
  await sleep(120);
  return summary;
}

async function redoOnce() {
  const before = JSON.stringify(summarizeState(await readState()));
  await page.locator('button[aria-label="Повторить"]').click();
  const started = Date.now();
  let summary = summarizeState(await readState());
  while (Date.now() - started < 1500) {
    await sleep(70);
    summary = summarizeState(await readState());
    if (JSON.stringify(summary) !== before) {
      break;
    }
  }
  await sleep(120);
  return summary;
}

async function ensureLyricsPanelOpen() {
  const panel = page.locator(".lyr-panel");
  const hidden = await panel
    .evaluate((el) => el.classList.contains("is-hidden"))
    .catch(() => true);
  if (hidden) {
    await page.locator(".timings-trigger").click();
    await panel.waitFor({ state: "visible", timeout: 10000 });
    await sleep(250);
  }
}

// ---------------------------------------------------------------------------
// DOM snapshots
// ---------------------------------------------------------------------------

async function panelSnapshot() {
  return page.evaluate(() => {
    const q = (selector, root = document) => root.querySelector(selector);
    const qa = (selector, root = document) => Array.from(root.querySelectorAll(selector));
    const normText = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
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
    const lines = qa(".lyr-line-item").map((el) => ({
      text: normText(q(".lyr-line-text", el)?.textContent),
      meta: q(".lyr-line-meta", el)?.textContent ?? null,
      selected: el.classList.contains("selected"),
      hasIssue: el.classList.contains("has-issue"),
      linked: !!q(".lyr-line-link", el),
    }));
    const words = qa(".lyr-word-row").map((el) => {
      const inputs = qa("input", el);
      return {
        word: inputs[0]?.value ?? null,
        start: inputs[1]?.value ?? null,
        end: inputs[2]?.value ?? null,
        selected: el.classList.contains("selected"),
      };
    });
    const tableRows = qa(".lyr-table-row");
    const active = document.activeElement;
    const issuesEl = q(".lyr-issues");
    const quickWord = q(".lyr-quick-word");
    const quickAdd = q(".lyr-quick-add");
    const tapButton = q(".lyr-tap");
    const exportLrc = qa(".lyr-export").find((el) => normText(el.textContent) === "LRC");
    const selectors = {
      head: ".lyr-head",
      body: ".lyr-lines-body",
      lineList: ".lyr-line-list",
      editor: ".lyr-editor",
      wordTable: ".lyr-word-table",
      quickForm: ".lyr-quick",
      quickWord: ".lyr-quick-word",
      quickAdd: ".lyr-quick-add",
      side: ".lyr-side",
      tapButton: ".lyr-tap",
      actionRow: ".lyr-action-row",
      wordTools: ".lyr-word-tools",
    };
    const geometry = {};
    for (const [name, selector] of Object.entries(selectors)) {
      geometry[name] = rect(q(selector));
    }
    geometry.exportLrc = rect(exportLrc);
    const hit = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (r.width <= 0 || r.height <= 0) {
        return { visible: false, className: null, insidePanel: false, inViewport: false };
      }
      const target = document.elementFromPoint(x, y);
      const panelEl = q(".lyr-panel");
      return {
        visible: true,
        x: Math.round(x),
        y: Math.round(y),
        className: target ? `${target.tagName}.${String(target.className || "").split(" ").slice(0, 2).join(".")}` : null,
        hitSelf: target === el || (el.contains && el.contains(target)),
        insidePanel: panelEl ? panelEl.contains(target) : false,
        inViewport: x >= 0 && y >= 0 && x <= window.innerWidth && y <= window.innerHeight,
      };
    };
    return {
      panel: {
        exists: !!panel,
        hidden: panel?.classList.contains("is-hidden") ?? null,
        display: panel ? getComputedStyle(panel).display : null,
        rect: rect(panel),
      },
      tabs: qa(".lyr-tab").map((el) => ({
        text: normText(el.textContent),
        active: el.classList.contains("active"),
        selected: el.getAttribute("aria-selected"),
      })),
      issueChip: normText(q(".lyr-issue-chip")?.textContent),
      issueChipTitle: q(".lyr-issue-chip")?.getAttribute("title") ?? null,
      okChip: normText(q(".lyr-ok-chip")?.textContent),
      status: normText(q(".lyr-status")?.textContent),
      empty: q(".lyr-empty") ? normText(q(".lyr-empty").innerText) : null,
      lineCount: lines.length,
      lines,
      editorTitle: normText(q(".lyr-editor-title")?.textContent),
      editorMeta: normText(q(".lyr-editor-meta")?.textContent),
      words,
      actionButtons: qa(".lyr-action-row button").map((b) => ({
        text: normText(b.textContent),
        title: b.title,
        disabled: b.disabled,
      })),
      wordToolButtons: qa(".lyr-word-tools button").map((b) => ({
        text: normText(b.textContent),
        title: b.title,
        disabled: b.disabled,
      })),
      quick: {
        word: quickWord?.value ?? null,
        start: q('input[aria-label="Начало нового слова"]')?.value ?? null,
        end: q('input[aria-label="Конец нового слова"]')?.value ?? null,
        error: normText(q(".lyr-error")?.textContent),
      },
      tap: {
        mode: normText(q(".lyr-seg button.active")?.textContent),
        status: normText(q(".lyr-tap-hint")?.textContent),
        armed: q(".lyr-arm")?.getAttribute("aria-pressed") === "true",
        armText: normText(q(".lyr-arm")?.textContent),
        buttons: qa(".lyr-mini-row button").map((b) => ({
          text: normText(b.textContent),
          active: b.classList.contains("active"),
          disabled: b.disabled,
        })),
      },
      shiftMs: q('input[aria-label="Сдвиг всех таймингов в миллисекундах"]')?.value ?? null,
      issuesCard: issuesEl
        ? {
            title: normText(q(".lyr-side-title", issuesEl)?.textContent),
            lines: qa(".lyr-issue-line", issuesEl).map((el) => normText(el.textContent)),
          }
        : null,
      table: {
        rows: tableRows.length,
        stats: normText(q(".lyr-table-top span")?.textContent),
        hint: normText(q(".lyr-table-hint")?.textContent),
        firstRow: tableRows[0] ? qa("input", tableRows[0]).map((input) => input.value) : null,
        lastRow: tableRows.length ? qa("input", tableRows[tableRows.length - 1]).map((input) => input.value) : null,
        activeCell:
          active && active.dataset && active.dataset.cellRow !== undefined
            ? {
                row: Number(active.dataset.cellRow),
                col: Number(active.dataset.cellCol),
                value: active.value,
                aria: active.getAttribute("aria-label"),
              }
            : null,
      },
      geometry,
      hitTests: {
        quickWord: hit(quickWord),
        quickAdd: hit(quickAdd),
        tapButton: hit(tapButton),
        exportLrc: hit(exportLrc),
        nudge10: hit(qa(".lyr-nudge button").find((b) => b.title === "Сдвиг +10 мс")),
      },
      panelScroll: panel
        ? { clientHeight: panel.clientHeight, scrollHeight: panel.scrollHeight, clientWidth: panel.clientWidth, scrollWidth: panel.scrollWidth }
        : null,
      viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
    };
  });
}

async function layoutSnapshot() {
  return page.evaluate(() => {
    const rect = (selector) => {
      const el = document.querySelector(selector);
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
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
      centerStage: rect(".center-stage"),
      previewCard: rect(".preview-card"),
      lyrPanel: rect(".lyr-panel"),
      timeline: rect(".tl-timeline"),
    };
  });
}

async function timelineSnapshot() {
  return page.evaluate(() => {
    const q = (selector) => document.querySelector(selector);
    const qa = (selector) => Array.from(document.querySelectorAll(selector));
    const normText = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: Math.round(r.x * 10) / 10,
        y: Math.round(r.y * 10) / 10,
        w: Math.round(r.width * 10) / 10,
        h: Math.round(r.height * 10) / 10,
      };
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
        left: el.style.left,
        width: el.style.width,
        text: normText(el.querySelector(".tl-clip-text")?.textContent),
        title: el.getAttribute("title"),
        rect: rect(el),
      };
    });
    return {
      clips,
      counts: {
        total: clips.length,
        text: clips.filter((clip) => clip.kind === "text").length,
        linked: clips.filter((clip) => clip.linked).length,
        selected: clips.filter((clip) => clip.selected).length,
        selectedLinked: clips.filter((clip) => clip.selected && clip.linked).length,
      },
      time: normText(q(".tl-time")?.textContent),
      playLabel: q(".tl-play")?.getAttribute("aria-label"),
      playing: q(".tl-play")?.classList.contains("playing") ?? false,
      undoDisabled: q('button[aria-label="Отменить"]')?.disabled ?? null,
      redoDisabled: q('button[aria-label="Повторить"]')?.disabled ?? null,
      tempoMenuOpen: !!q(".tl-tempo-menu"),
      zoom: normText(q(".tl-zoom-value")?.textContent),
      bpmInput: q(".bpm-input")?.value ?? null,
      scrollLeft: q(".tl-scroll")?.scrollLeft ?? null,
      rulerRect: rect(q(".tl-ruler")),
    };
  });
}

async function dialogSnapshot() {
  return page.evaluate(() => {
    const d = document.querySelector(".lyr-import-dialog");
    if (!d) return null;
    const q = (selector, root = d) => root.querySelector(selector);
    const qa = (selector, root = d) => Array.from(root.querySelectorAll(selector));
    const normText = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
    const r = d.getBoundingClientRect();
    return {
      rect: {
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
        bottom: Math.round(r.bottom),
        right: Math.round(r.right),
      },
      title: normText(q(".timing-head h2")?.textContent),
      fileName: normText(q(".lyr-import-filename")?.textContent),
      textareaLength: q(".lyr-import-textarea")?.value.length ?? 0,
      badge: normText(q(".lyr-import-summary .lyr-badge")?.textContent),
      summary: normText(q(".lyr-import-summary")?.textContent),
      counts: normText(q(".lyr-import-counts")?.textContent),
      delimiterSelect: q(".lyr-import-mapping-controls select")?.value ?? null,
      hasHeader: q(".lyr-import-mapping-controls input[type=checkbox]")?.checked ?? null,
      mappingHint: normText(q(".lyr-import-mapping-hint")?.textContent),
      roles: qa(".lyr-import-role-row").map((row) => ({
        name: normText(q(".lyr-import-role-name", row)?.textContent),
        role: q("select", row)?.value ?? null,
      })),
      tableHeaders: qa(".lyr-import-table th").map((th) => normText(th.textContent)),
      tableRows: qa(".lyr-import-table tbody tr").map((tr) => qa("td", tr).map((td) => normText(td.textContent))),
      previewLines: qa(".lyr-import-preview .lyr-import-line").map((el) => normText(el.textContent)),
      previewEmpty: normText(q(".lyr-import-empty")?.textContent),
      error: normText(q(".lyr-import-error")?.textContent),
      warningsHead: normText(q(".lyr-import-warning-head")?.textContent),
      warnings: qa(".lyr-import-warning").map((el) => normText(el.textContent)),
      createClips: q(".timing-foot input[type=checkbox]")?.checked ?? null,
      applyDisabled: q(".lyr-import-apply")?.disabled ?? null,
    };
  });
}

// ---------------------------------------------------------------------------
// UI actions
// ---------------------------------------------------------------------------

async function openImport() {
  if ((await page.locator(".lyr-import-dialog").count()) === 0) {
    await page.locator(".lyr-head-actions .lyr-btn").filter({ hasText: "Импорт" }).first().click();
  }
  await page.locator(".lyr-import-dialog").waitFor({ state: "visible", timeout: 5000 });
  await sleep(200);
}

async function closeImportIfOpen() {
  if ((await page.locator(".lyr-import-dialog").count()) === 0) {
    return;
  }
  const cancel = page.locator(".lyr-import-dialog .timing-foot-actions button").filter({ hasText: "Отмена" });
  if ((await cancel.count()) > 0) {
    await cancel.first().click();
    await sleep(250);
  }
  if ((await page.locator(".lyr-import-dialog").count()) > 0) {
    await page.keyboard.press("Escape");
    await sleep(250);
  }
}

async function importFile(sampleName, expectedBadge) {
  await openImport();
  await page.locator('.lyr-import-dialog input[type="file"]').setInputFiles(path.join(SAMPLES, sampleName));
  const started = Date.now();
  while (Date.now() - started < 4000) {
    const snap = await dialogSnapshot();
    if (snap && snap.badge === expectedBadge) {
      await sleep(120);
      return dialogSnapshot();
    }
    await sleep(80);
  }
  return dialogSnapshot();
}

async function applyImport(expectedLines, expectedWords) {
  const beforeSig = JSON.stringify(cleanLyrics(summarizeState(await readState()).lyrics));
  const started = Date.now();
  await page.locator(".lyr-import-dialog .lyr-import-apply").click();
  const waited = await waitState((summary) => {
    if (!summary.lyrics) {
      return false;
    }
    const sig = JSON.stringify(cleanLyrics(summary.lyrics));
    return (
      sig !== beforeSig &&
      summary.lyrics.lines.length === expectedLines &&
      summary.lyrics.lines.reduce((count, line) => count + line.words.length, 0) === expectedWords
    );
  });
  const dialogStart = Date.now();
  while (Date.now() - dialogStart < 3000 && (await page.locator(".lyr-import-dialog").count()) > 0) {
    await sleep(60);
  }
  await sleep(220);
  return { elapsedMs: Date.now() - started, ...waited };
}

async function seekByRuler(seconds) {
  const rect = await page.locator(".tl-ruler").boundingBox();
  if (!rect) {
    throw new Error("ruler not found");
  }
  const x = rect.x + seconds * QA_ZOOM;
  const y = rect.y + Math.max(4, rect.height / 2);
  await page.mouse.click(x, y);
  await sleep(150);
  const time = (await timelineSnapshot()).time;
  return { time, seconds: parseTimecode(time) };
}

async function stopToStart() {
  await page.locator('.tl-transport button[aria-label="В начало"]').click();
  await sleep(160);
}

async function clickLineItem(lineId) {
  const summary = summarizeState(await readState());
  const lines = summary.lyrics?.lines ?? [];
  const idx = lines.findIndex((line) => line.id === lineId);
  await page.locator(".lyr-line-item").nth(idx >= 0 ? idx : 0).click();
  await sleep(180);
}

async function clickWordRow(label) {
  const row = page.locator(".lyr-word-row").filter({ has: page.locator(`input[aria-label="Слово ${label}"]`) });
  await row.locator('input[aria-label^="Слово "]').click();
  await sleep(130);
}

async function fillInputAndCommit(locator, value) {
  await locator.click();
  await locator.fill(value);
  await locator.press("Enter");
  await sleep(220);
}

// Export format mirrors from src/features/lyrics/export.ts (independent expected output).
function fmtMinSecMs(seconds) {
  const ms = Math.round(Math.max(0, seconds) * 1000);
  const minutes = Math.floor(ms / 60000);
  const secs = Math.floor((ms % 60000) / 1000);
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
}
function fmtHmsMs(seconds) {
  const ms = Math.round(Math.max(0, seconds) * 1000);
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const secs = Math.floor((ms % 60000) / 1000);
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(ms % 1000).padStart(3, "0")}`;
}
function expectedLrc(doc) {
  const lines = [...doc.lines].sort((a, b) => a.start - b.start);
  return `${lines.map((line) => `[${fmtMinSecMs(line.start)}]${line.text}`).join("\n")}\n`;
}
function expectedSrt(doc) {
  const lines = [...doc.lines].sort((a, b) => a.start - b.start);
  return `${lines
    .map((line, index) => `${index + 1}\n${fmtHmsMs(line.start)} --> ${fmtHmsMs(line.end)}\n${line.text || "—"}`)
    .join("\n\n")}\n`;
}
function expectedCsv(doc) {
  const cell = (value) => (/[",\r\n;]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  const rows = ["line,word,start,end"];
  doc.lines.forEach((line, lineIndex) => {
    const words = line.words ?? [];
    if (words.length === 0) {
      rows.push([String(lineIndex + 1), cell(line.text), fmtMinSecMs(line.start), fmtMinSecMs(line.end)].join(","));
      return;
    }
    for (const word of words) {
      rows.push([String(lineIndex + 1), cell(word.text), fmtMinSecMs(word.start), fmtMinSecMs(word.end)].join(","));
    }
  });
  return `${rows.join("\n")}\n`;
}
function expectedJson(doc) {
  const payload = { version: 1 };
  if (doc.language && doc.language.trim()) {
    payload.language = doc.language.trim();
  }
  payload.lines = doc.lines.map((line) => ({
    text: line.text,
    start: round(line.start),
    end: round(line.end),
    words: line.words.map((word) => ({ text: word.text, start: round(word.start), end: round(word.end) })),
  }));
  return `${JSON.stringify(payload, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// run
// ---------------------------------------------------------------------------

const sampleJson = JSON.parse(await readFile(path.join(SAMPLES, "stage5-lyrics.json"), "utf8"));

try {
  await mkdir(QA_DIR, { recursive: true });
  await mkdir(EXPORT_DIR, { recursive: true });

  // ------------------------------------------------------------- baseline
  phase = "baseline";
  baseline = await page.evaluate(async () => {
    const invoke = window.__TAURI_INTERNALS__.invoke;
    const state = await invoke("load_project_state");
    const directory = await invoke("projects_directory");
    const file = `${directory}\\Stage 5 QA Baseline.lyrx`;
    await invoke("save_project_to", {
      path: file,
      state: state ?? { version: 1, media: [], timeline: null },
    });
    return { file, state, directory };
  });
  const baselineSummary = baseline.state ? summarizeState(baseline.state) : null;
  result.observed.baseline = {
    file: baseline.file,
    directory: baseline.directory,
    origin: await page.evaluate(() => window.location.origin),
    media: baselineSummary?.mediaCount ?? 0,
    clips: baselineSummary?.clips?.length ?? 0,
    hasTimeline: !!baselineSummary?.hasTimeline,
    lyricsLines: baselineSummary?.lyrics?.lines?.length ?? 0,
    isolatedDataDir: /qastage5/i.test(baseline.directory ?? ""),
    hadState: !!baseline.state,
  };

  // ---------------------------------------------------------- 1. setup + UI
  phase = "setup";
  const setup = await page.evaluate(
    async ({ trackPath, clipId, bpm, zoom, fps }) => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const imported = await invoke("import_media", { paths: [trackPath] });
      const item = (imported ?? []).find((entry) => entry.kind === "audio") ?? (imported ?? [])[0];
      if (!item) {
        throw new Error(`import_media returned no item for ${trackPath}`);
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
            id: clipId,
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
        settings: { bpm, beatsPerBar: 4, offset: 0, fps, snap: "off", zoom, loop: false, follow: true, metronome: false },
      };
      await invoke("save_project_state", { state: { ...state, version: 1, media, timeline } });
      return {
        item: {
          id: item.id,
          name: item.name,
          kind: item.kind,
          path: item.path,
          duration: item.duration,
          waveformLength: item.waveform?.length ?? 0,
        },
        clipId,
        mediaPoolSize: media.length,
      };
    },
    { trackPath: TRACK, clipId: CLIP_ID, bpm: INITIAL_BPM, zoom: QA_ZOOM, fps: FPS },
  );
  await page.reload({ timeout: 20000 }).catch(() => {});
  await page.locator(`.tl-clip.audio[data-clip-id="${CLIP_ID}"]`).waitFor({ state: "visible", timeout: 25000 });
  await ensureLyricsPanelOpen();
  await sleep(1000);

  const layout0 = await layoutSnapshot();
  const panel0 = await panelSnapshot();
  const timeline0 = await timelineSnapshot();
  result.observed.setup = {
    setup,
    layout: layout0,
    panel: { ...panel0, lines: undefined, words: undefined },
    timeline: { ...timeline0, clips: undefined },
  };
  check("import_media returns electronic-128.wav audio item", setup.item.kind === "audio" && setup.item.name === "electronic-128.wav", setup.item);
  check(
    "audio clip rendered on Audio lane after reload",
    timeline0.clips.some((clip) => clip.kind === "audio" && clip.id === CLIP_ID),
    { clips: timeline0.counts },
  );
  check(
    "lyrics panel is visible under the preview by default (inside viewport, correct order)",
    panel0.panel.exists &&
      panel0.panel.hidden === false &&
      panel0.panel.display !== "none" &&
      panel0.panel.rect.w > 300 &&
      panel0.panel.rect.h >= 235 &&
      panel0.panel.rect.h <= 257 &&
      layout0.previewCard &&
      panel0.panel.rect.y >= layout0.previewCard.bottom - 1 &&
      panel0.panel.rect.bottom <= panel0.viewport.height + 0.5 &&
      panel0.panel.rect.x >= layout0.centerStage.x - 1 &&
      panel0.panel.rect.right <= layout0.centerStage.right + 1,
    { panel: panel0.panel.rect, preview: layout0.previewCard, center: layout0.centerStage, viewport: panel0.viewport },
  );
  check(
    "empty lyrics panel shows empty state and disabled export/clips actions",
    (panel0.empty ?? "").includes("Таймингов пока нет") &&
      panel0.empty.includes("Импорт таймингов") &&
      panel0.empty.includes("Добавить строку") &&
      (await page.locator(".lyr-export").first().isDisabled()) &&
      (await page.locator(".lyr-head-actions .lyr-btn").filter({ hasText: "Клипы" }).first().isDisabled()),
    { empty: panel0.empty },
  );

  // analyze for onsets
  phase = "analyze";
  await page.locator(".analyze-pill").click();
  const analysisStart = Date.now();
  let menuOpened = false;
  while (Date.now() - analysisStart < 90000) {
    if ((await page.locator(".tl-tempo-menu").count()) > 0) {
      menuOpened = true;
      break;
    }
    await sleep(100);
  }
  const analysisElapsed = Date.now() - analysisStart;
  if ((await page.locator(".tl-tempo-menu").count()) > 0) {
    await page.keyboard.press("Escape");
    await sleep(250);
  }
  const afterAnalyze = await waitState((summary) => !!summary.analysis && summary.analysis.onsets.length > 0);
  const analyzeSummary = afterAnalyze.state;
  result.observed.analysis = {
    menuOpened,
    elapsedMs: analysisElapsed,
    bpm: analyzeSummary?.analysis?.bpm ?? null,
    confidence: analyzeSummary?.analysis?.confidence ?? null,
    onsets: analyzeSummary?.analysis?.onsets?.length ?? 0,
    sections: analyzeSummary?.analysis?.sections?.length ?? 0,
    analysisClipId: analyzeSummary?.analysis?.analysisClipId ?? null,
  };
  check(
    "Stage 4 analysis available for onset snapping (onsets > 0, BPM ≈ 128)",
    menuOpened &&
      afterAnalyze.ok &&
      near(analyzeSummary.analysis.bpm, 128, 1) &&
      analyzeSummary.analysis.onsets.length > 0 &&
      analyzeSummary.analysis.analysisClipId === CLIP_ID,
    result.observed.analysis,
  );
  const timelineOnsets = analyzeSummary.analysis.onsets.map((time) => round(Math.max(0, time), 3));

  // ----------------------------------------------------------- import JSON
  phase = "import-json";
  const jsonDialog = await importFile("stage5-lyrics.json", "JSON");
  result.observed.importJsonDialog = jsonDialog;
  check(
    "JSON canonical: auto-detected, counts 3 lines / 9 words, preview lines, apply enabled",
    jsonDialog.badge === "JSON" &&
      jsonDialog.counts === "Строк: 3 · Слов: 9" &&
      jsonDialog.previewLines.length === 3 &&
      jsonDialog.previewLines[0].includes("00:01.250 — 00:02.500") &&
      jsonDialog.previewLines[0].includes("Я так хочу") &&
      jsonDialog.error === null &&
      jsonDialog.warnings.length === 0 &&
      jsonDialog.applyDisabled === false &&
      jsonDialog.createClips === true &&
      jsonDialog.fileName === "stage5-lyrics.json",
    jsonDialog,
  );
  await page.screenshot({ path: SHOTS.importJson });
  result.screenshots.importJson = SHOTS.importJson;

  const jsonApply = await applyImport(3, 9);
  const jsonState = jsonApply.state;
  const jsonLyrics = jsonState?.lyrics;
  const jsonLyricsExpected = cleanLyrics(sampleJson);
  const jsonLinked = jsonState?.clips.filter((clip) => clip.lyricLineId) ?? [];
  const jsonTimeline = await timelineSnapshot();
  const jsonPanel = await panelSnapshot();
  result.observed.importJson = {
    applyMs: jsonApply.elapsedMs,
    lyrics: jsonLyrics,
    linkedClips: jsonLinked,
    panelLines: jsonPanel.lines,
    panelWords: jsonPanel.words,
    panelStatus: jsonPanel.status,
    timelineCounts: jsonTimeline.counts,
  };
  check(
    "JSON apply creates 3 lyric lines / 9 words with ids and millisecond timings preserved",
    jsonApply.ok &&
      lyricsEqual(jsonLyrics, jsonLyricsExpected) &&
      getLine(jsonLyrics, "qa-line-1").words[1].start === 1.5 &&
      getLine(jsonLyrics, "qa-line-3").start === 8.001 &&
      getLine(jsonLyrics, "qa-line-3").end === 9.999,
    { ok: jsonApply.ok, lyrics: jsonLyrics },
  );
  check(
    "JSON apply creates 3 linked text clips on the Text lane synced to line bounds",
    jsonLinked.length === 3 &&
      jsonLinked.every((clip) => {
        const line = getLine(jsonLyrics, clip.lyricLineId);
        return (
          clip.trackId === "text" &&
          clip.kind === "text" &&
          near(clip.start, line.start, 0.0005) &&
          near(clip.duration, round(line.end - line.start), 0.0005)
        );
      }) &&
      jsonTimeline.counts.text === 3 &&
      jsonTimeline.counts.linked === 3 &&
      jsonTimeline.clips
        .filter((clip) => clip.kind === "text")
        .every((clip) => clip.linked && clip.title === "Связан со строкой текста" && clip.track === "text"),
    { linked: jsonLinked, dom: jsonTimeline.counts, domClips: jsonTimeline.clips.filter((clip) => clip.kind === "text") },
  );
  check(
    "panel shows imported lines/words with 3-decimal timecodes, linked icons and status",
    jsonPanel.lineCount === 3 &&
      jsonPanel.lines.every((line) => line.linked) &&
      jsonPanel.lines[0].text === "Я так хочу" &&
      jsonPanel.lines[0].meta === "00:01.250" &&
      jsonPanel.lines[2].meta === "00:08.001" &&
      jsonPanel.words.length === 3 &&
      jsonPanel.words[0].word === "Я" &&
      jsonPanel.words[0].start === "00:01.250" &&
      jsonPanel.words[0].end === "00:01.500" &&
      jsonPanel.words[1].start === "00:01.500" &&
      jsonPanel.words[1].end === "00:01.860" &&
      jsonPanel.words[2].end === "00:02.500" &&
      jsonPanel.words[0].selected === true &&
      jsonPanel.okChip === "OK" &&
      (jsonPanel.status ?? "").includes("Импортировано: строк 3, слов 9"),
    { lines: jsonPanel.lines, words: jsonPanel.words, status: jsonPanel.status, ok: jsonPanel.okChip, issue: jsonPanel.issueChip },
  );

  // ------------------------------------------------------------ import CSV
  phase = "import-csv";
  const csvInitial = await importFile("stage5-lyrics.csv", "CSV");
  result.observed.importCsvInitial = csvInitial;
  check(
    "CSV initial auto-detect: semicolon delimiter, header detected from group/token aliases, missing start/end mapping error",
    csvInitial.badge === "CSV" &&
      csvInitial.delimiterSelect === ";" &&
      csvInitial.hasHeader === true &&
      JSON.stringify(csvInitial.tableHeaders) === JSON.stringify(["group", "token", "from_ms", "to_ms"]) &&
      csvInitial.roles.map((role) => role.role).join(",") === "line,word,ignore,ignore" &&
      (csvInitial.error ?? "").length > 0 &&
      csvInitial.applyDisabled === true &&
      csvInitial.fileName === "stage5-lyrics.csv",
    csvInitial,
  );

  // uncheck header: column roles stay assigned by index, labels switch to «Колонка N»
  await page.locator(".lyr-import-mapping-controls input[type=checkbox]").uncheck();
  await sleep(280);
  const csvNoHeader = await dialogSnapshot();
  result.observed.importCsvNoHeader = csvNoHeader;
  check(
    "CSV header toggle off: labels become «Колонка N», existing column roles kept, mapping still incomplete",
    csvNoHeader.hasHeader === false &&
      csvNoHeader.mappingHint.includes("Колонка 1") &&
      csvNoHeader.roles.length === 4 &&
      csvNoHeader.roles.map((role) => role.role).join(",") === "line,word,ignore,ignore" &&
      (csvNoHeader.error ?? "").length > 0 &&
      csvNoHeader.applyDisabled === true,
    csvNoHeader,
  );

  await page.locator(".lyr-import-mapping-controls input[type=checkbox]").check();
  await sleep(280);
  const csvHeaderOn = await dialogSnapshot();
  result.observed.importCsvHeaderOn = csvHeaderOn;
  check(
    "CSV header toggle on again: headers group/token/from_ms/to_ms, mapping error until roles assigned",
    csvHeaderOn.hasHeader === true &&
      JSON.stringify(csvHeaderOn.tableHeaders) === JSON.stringify(["group", "token", "from_ms", "to_ms"]) &&
      csvHeaderOn.roles.map((role) => role.role).join(",") === "line,word,ignore,ignore" &&
      (csvHeaderOn.error ?? "").length > 0 &&
      csvHeaderOn.applyDisabled === true,
    csvHeaderOn,
  );

  const roleByColumn = { group: "line", token: "word", from_ms: "start", to_ms: "end" };
  for (const [column, role] of Object.entries(roleByColumn)) {
    await page.locator(`.lyr-import-dialog select[aria-label="Назначение колонки ${column}"]`).selectOption(role);
    await sleep(160);
  }
  const csvMapped = await dialogSnapshot();
  result.observed.importCsvMapped = csvMapped;
  await page.screenshot({ path: SHOTS.importCsv });
  result.screenshots.importCsv = SHOTS.importCsv;
  check(
    "CSV mapping preview: 2 lines / 4 words, sample table rows, preview lines, no error, apply enabled",
    csvMapped.roles.map((role) => role.role).join(",") === "line,word,start,end" &&
      csvMapped.counts === "Строк: 2 · Слов: 4" &&
      csvMapped.error === null &&
      csvMapped.applyDisabled === false &&
      csvMapped.tableRows.length === 4 &&
      csvMapped.tableRows[0].join("|") === "1|Привет|0:00.500|0:00.820" &&
      csvMapped.previewLines.length === 2 &&
      csvMapped.previewLines[0].includes("00:00.500 — 00:01.250") &&
      csvMapped.previewLines[0].includes("Привет мир") &&
      csvMapped.previewLines[0].includes("2 сл.") &&
      csvMapped.previewLines[1].includes("00:01.500 — 00:02.100") &&
      csvMapped.previewLines[1].includes("Как дела"),
    csvMapped,
  );

  const csvApply = await applyImport(2, 4);
  const csvState = csvApply.state;
  const csvTimeline = await timelineSnapshot();
  const csvPanel = await panelSnapshot();
  result.observed.importCsv = { applyMs: csvApply.elapsedMs, lyrics: csvState?.lyrics, linked: linkedClips(csvState), dom: csvTimeline.counts };
  const csvLine1 = csvState?.lyrics?.lines?.[0];
  const csvLine2 = csvState?.lyrics?.lines?.[1];
  check(
    "CSV apply groups words into 2 lines by line column with exact ms timings",
    csvApply.ok &&
      csvLine1?.text === "Привет мир" &&
      csvLine1?.start === 0.5 &&
      csvLine1?.end === 1.25 &&
      csvLine1?.words?.length === 2 &&
      csvLine1.words[0].text === "Привет" &&
      csvLine1.words[0].start === 0.5 &&
      csvLine1.words[0].end === 0.82 &&
      csvLine1.words[1].start === 0.82 &&
      csvLine1.words[1].end === 1.25 &&
      csvLine2?.text === "Как дела" &&
      csvLine2?.start === 1.5 &&
      csvLine2?.end === 2.1 &&
      csvLine2?.words?.[1].end === 2.1,
    { line1: csvLine1, line2: csvLine2 },
  );
  check(
    "CSV apply replaces linked clips: 2 text clips linked at 0.500/1.500, no stale clips",
    csvState?.clips.filter((clip) => clip.lyricLineId).length === 2 &&
      csvTimeline.counts.text === 2 &&
      csvTimeline.counts.linked === 2 &&
      csvTimeline.clips.filter((clip) => clip.kind === "text").every((clip) => clip.linked) &&
      csvPanel.lines.length === 2 &&
      csvPanel.lines[0].text === "Привет мир" &&
      csvPanel.lines[0].meta === "00:00.500" &&
      (csvPanel.status ?? "").includes("Импортировано: строк 2, слов 4"),
    { dom: csvTimeline.counts, panel: csvPanel.lines, status: csvPanel.status, stateClips: csvState?.clips },
  );

  // ------------------------------------------------------------ import LRC
  phase = "import-lrc";
  const lrcDialog = await importFile("stage5-lyrics.lrc", "LRC");
  result.observed.importLrcDialog = lrcDialog;
  check(
    "LRC auto-detected: 3 lines / 3 words, preview shows parsed ms and derived end times",
    lrcDialog.badge === "LRC" &&
      lrcDialog.counts === "Строк: 3 · Слов: 3" &&
      lrcDialog.previewLines.length === 3 &&
      lrcDialog.previewLines[0].includes("00:01.250 — 00:04.125") &&
      lrcDialog.previewLines[0].includes("Я так хочу") &&
      lrcDialog.previewLines[2].includes("00:08.001 — 00:10.001") &&
      lrcDialog.error === null &&
      lrcDialog.applyDisabled === false,
    lrcDialog,
  );
  const lrcApply = await applyImport(3, 3);
  const lrcLyrics = lrcApply.state?.lyrics;
  result.observed.importLrc = { applyMs: lrcApply.elapsedMs, lyrics: lrcLyrics, linked: linkedClips(lrcApply.state) };
  check(
    "LRC apply: [mm:ss.xx] → 1.250, next-line end derivation, sorted, 3 linked clips",
    lrcApply.ok &&
      lrcLyrics.lines.length === 3 &&
      lrcLyrics.lines[0].start === 1.25 &&
      lrcLyrics.lines[0].end === 4.125 &&
      lrcLyrics.lines[1].start === 4.125 &&
      lrcLyrics.lines[1].end === 8.001 &&
      lrcLyrics.lines[2].start === 8.001 &&
      lrcLyrics.lines[2].end === 10.001 &&
      lrcLyrics.lines.every((line) => line.words.length === 1 && line.words[0].text === line.text) &&
      linkedClips(lrcApply.state).length === 3,
    lrcLyrics,
  );

  // ------------------------------------------------------------ import SRT
  phase = "import-srt";
  const srtDialog = await importFile("stage5-lyrics.srt", "SRT");
  result.observed.importSrtDialog = srtDialog;
  check(
    "SRT auto-detected: 3 blocks / 3 words, formatting tags stripped in preview",
    srtDialog.badge === "SRT" &&
      srtDialog.counts === "Строк: 3 · Слов: 3" &&
      srtDialog.previewLines.length === 3 &&
      srtDialog.previewLines[0].includes("00:01.250 — 00:02.500") &&
      srtDialog.previewLines[2].includes("И снова тишина") &&
      !srtDialog.previewLines[2].includes("<i>") &&
      srtDialog.applyDisabled === false,
    srtDialog,
  );
  const srtApply = await applyImport(3, 3);
  const srtLyrics = srtApply.state?.lyrics;
  const srtState = srtApply.state;
  const srtPanel = await panelSnapshot();
  result.observed.importSrt = { applyMs: srtApply.elapsedMs, lyrics: srtLyrics, linked: linkedClips(srtState), okChip: srtPanel.okChip, issueChip: srtPanel.issueChip };
  check(
    "SRT apply: hh:mm:ss,mmm times, tags stripped, 3 lines / 3 words / 3 linked clips, valid (OK)",
    srtApply.ok &&
      srtLyrics.lines[0].start === 1.25 &&
      srtLyrics.lines[0].end === 2.5 &&
      srtLyrics.lines[1].start === 4.125 &&
      srtLyrics.lines[1].end === 6.375 &&
      srtLyrics.lines[2].start === 8.001 &&
      srtLyrics.lines[2].end === 9.999 &&
      srtLyrics.lines[2].text === "И снова тишина" &&
      linkedClips(srtState).length === 3 &&
      srtPanel.okChip === "OK" &&
      srtPanel.issueChip === null,
    { lyrics: srtLyrics, ok: srtPanel.okChip, issue: srtPanel.issueChip, linked: linkedClips(srtState).length },
  );

  // ------------------------------------------------------- import invalid
  phase = "import-invalid";
  await openImport();
  await page.locator(".lyr-import-dialog .lyr-import-textarea").fill('{ "lines": [');
  await page.locator(".lyr-import-source-actions button").filter({ hasText: "Разобрать" }).click();
  await sleep(250);
  const invalidJson = await dialogSnapshot();
  await page.locator(".lyr-import-dialog .lyr-import-textarea").fill("not a timing here\nneither is this");
  await page.locator(".lyr-import-source-actions button").filter({ hasText: "Разобрать" }).click();
  await sleep(250);
  const invalidCsv = await dialogSnapshot();
  await closeImportIfOpen();
  const afterInvalid = summarizeState(await readState());
  result.observed.importInvalid = { invalidJson, invalidCsv, dialogClosed: (await page.locator(".lyr-import-dialog").count()) === 0 };
  check(
    "Malformed JSON/CSV show clear errors, disable apply, and cancel leaves lyrics unchanged",
    invalidJson.badge === "JSON" &&
      (invalidJson.error ?? "").includes("Некорректный JSON") &&
      invalidJson.applyDisabled === true &&
      invalidCsv.badge === "CSV" &&
      (invalidCsv.error ?? "").length > 0 &&
      invalidCsv.applyDisabled === true &&
      (await page.locator(".lyr-import-dialog").count()) === 0 &&
      lyricsEqual(afterInvalid.lyrics, srtLyrics),
    { invalidJson, invalidCsv, unchanged: lyricsEqual(afterInvalid.lyrics, srtLyrics) },
  );

  // -------------------------------------------------- import final JSON base
  phase = "import-base";
  await importFile("stage5-lyrics.json", "JSON");
  const baseApply = await applyImport(3, 9);
  baseDoc = baseApply.state;
  const baseLyrics = cleanLyrics(baseDoc.lyrics);
  await sleep(400);
  const baseState = await readState();
  result.observed.base = {
    applied: baseApply.ok,
    applyMs: baseApply.elapsedMs,
    lyrics: baseDoc.lyrics,
    linkedClips: linkedClips(baseDoc),
    clips: baseDoc.clips,
  };
  check(
    "Re-import canonical JSON restores base 3 lines / 9 words / 3 linked clips",
    baseApply.ok && lyricsEqual(baseDoc.lyrics, jsonLyricsExpected) && linkedClips(baseDoc).length === 3,
    { ok: baseApply.ok, lines: baseDoc.lyrics?.lines?.length, linked: linkedClips(baseDoc).length },
  );
  const isBase = baseMatcher(baseState);

  // ------------------------------------------------------- panel geometry
  phase = "panel-geometry";
  const geoPanel = await panelSnapshot();
  result.observed.panelGeometry = {
    geometry: geoPanel.geometry,
    hitTests: geoPanel.hitTests,
    panelScroll: geoPanel.panelScroll,
    panelRect: geoPanel.panel.rect,
  };
  const panelRect = geoPanel.panel.rect;
  const insidePanel = (rect) => rect && rect.y >= panelRect.y - 0.5 && rect.bottom <= panelRect.bottom + 0.5 && rect.h > 0;
  const hitOk = (test) => test && test.visible && test.hitSelf && test.insidePanel && test.inViewport;
  const geometryOk = {
    head: insidePanel(geoPanel.geometry.head),
    lineList: insidePanel(geoPanel.geometry.lineList),
    editor: insidePanel(geoPanel.geometry.editor),
    side: insidePanel(geoPanel.geometry.side),
    wordTable: insidePanel(geoPanel.geometry.wordTable),
    quickForm: insidePanel(geoPanel.geometry.quickForm),
    quickWord: insidePanel(geoPanel.geometry.quickWord),
  };
  check(
    "panel geometry: key regions inside panel, no scroll overflow, quick entry / tap / export hit-testable",
    Object.values(geometryOk).every(Boolean) &&
      geoPanel.panelScroll.scrollHeight <= geoPanel.panelScroll.clientHeight + 1 &&
      hitOk(geoPanel.hitTests.quickWord) &&
      hitOk(geoPanel.hitTests.quickAdd) &&
      hitOk(geoPanel.hitTests.tapButton) &&
      hitOk(geoPanel.hitTests.exportLrc) &&
      hitOk(geoPanel.hitTests.nudge10) &&
      geoPanel.actionButtons.length >= 6,
    { geometryOk, hitTests: geoPanel.hitTests, panelScroll: geoPanel.panelScroll, geometry: geoPanel.geometry, panelRect },
  );

  // collapse / reopen
  await page.locator(".lyr-collapse").click();
  await sleep(200);
  const collapsed = await panelSnapshot();
  await page.locator(".timings-trigger").click();
  await sleep(250);
  const reopened = await panelSnapshot();
  result.observed.collapse = { collapsed: collapsed.panel, reopened: reopened.panel };
  check(
    "panel collapses via chevron and reopens via Timeline Timings button",
    collapsed.panel.hidden === true &&
      collapsed.panel.display === "none" &&
      reopened.panel.hidden === false &&
      reopened.panel.display !== "none",
    { collapsed: collapsed.panel, reopened: reopened.panel },
  );

  // ------------------------------------------------------------ panel edits
  phase = "panel-add-line";
  await page.locator('button[aria-label="Добавить строку"]').click();
  const added = await waitState((summary) => summary.lyrics?.lines.length === 4 && linkedClips(summary).length === 4);
  const addedState = added.state;
  const addedPanel = await panelSnapshot();
  const newLine = addedState?.lyrics?.lines?.[3] ?? null;
  const newLineClip = newLine ? clipForLine(addedState, newLine.id) : null;
  result.observed.addLine = {
    ok: added.ok,
    line: newLine,
    linkedClip: newLineClip,
    selectedLine: addedPanel.lines.findIndex((line) => line.selected),
    panelLines: addedPanel.lines,
    words: addedPanel.words,
  };
  check(
    "Add line: creates «Новая строка» at lastEnd+0.250 with linked clip and selects it",
    added.ok &&
      newLine?.text === "Новая строка" &&
      newLine.start === 10.249 &&
      newLine.end === 11.249 &&
      newLine.words.length === 1 &&
      newLine.words[0].start === 10.249 &&
      newLine.words[0].end === 11.249 &&
      newLineClip?.start === 10.249 &&
      newLineClip?.duration === 1 &&
      newLineClip?.trackId === "text" &&
      addedPanel.lineCount === 4 &&
      addedPanel.lines[3].selected === true &&
      addedPanel.lines[3].linked === true &&
      addedPanel.editorTitle === "Новая строка" &&
      addedPanel.okChip === "OK",
    { newLine, newLineClip, panel: addedPanel.lines, editorTitle: addedPanel.editorTitle, ok: addedPanel.okChip },
  );

  phase = "panel-quick-entry";
  const quickWord = page.locator('input[aria-label="Новое слово"]');
  const quickStart = page.locator('input[aria-label="Начало нового слова"]');
  const quickEnd = page.locator('input[aria-label="Конец нового слова"]');
  await quickWord.fill("тест");
  await quickStart.fill("0:10.500");
  await quickEnd.fill("0:10.750");
  await quickEnd.press("Enter");
  const quickAdded = await waitState((summary) => {
    const line = summary.lyrics?.lines?.[3];
    return line?.words?.length === 2 && line.words[1].text === "тест";
  });
  const quickPanel = await panelSnapshot();
  const quickLine = quickAdded.state?.lyrics?.lines?.[3] ?? null;
  result.observed.quickEntry = {
    ok: quickAdded.ok,
    line: quickLine,
    linkClip: quickLine ? clipForLine(quickAdded.state, quickLine.id) : null,
    panelQuick: quickPanel.quick,
    words: quickPanel.words,
  };
  check(
    "Quick entry: word/start/end accepted (0:10.500–0:10.750), appended, line text synced, next start prefilled",
    quickAdded.ok &&
      quickLine.words[1].text === "тест" &&
      quickLine.words[1].start === 10.5 &&
      quickLine.words[1].end === 10.75 &&
      quickLine.text === "Новая строка тест" &&
      quickPanel.words.length === 2 &&
      quickPanel.words[1].start === "00:10.500" &&
      quickPanel.words[1].end === "00:10.750" &&
      quickPanel.words[1].selected === true &&
      quickPanel.quick.word === "" &&
      quickPanel.quick.start === "00:10.750" &&
      quickPanel.quick.end === "" &&
      clipForLine(quickAdded.state, quickLine.id)?.duration === 1,
    { line: quickLine, panelQuick: quickPanel.quick, words: quickPanel.words },
  );

  await quickWord.fill("ошибка");
  await quickStart.fill("0:12.000");
  await quickEnd.fill("0:11.000");
  await quickEnd.press("Enter");
  await sleep(200);
  const errOrder = await panelSnapshot();
  const errOrderState = summarizeState(await readState());
  await quickStart.fill("abc");
  await quickEnd.fill("");
  await quickEnd.press("Enter");
  await sleep(200);
  const errParse = await panelSnapshot();
  const errParseState = summarizeState(await readState());
  await quickWord.fill("");
  await quickStart.fill("");
  await quickEnd.fill("");
  result.observed.quickEntryErrors = {
    orderError: errOrder.quick.error,
    parseError: errParse.quick.error,
    wordsAfter: errParseState.lyrics?.lines?.[3]?.words?.length,
  };
  check(
    "Quick entry validation: end before start and invalid time produce Russian errors, no word added",
    errOrder.quick.error === "Конец раньше начала" &&
      errParse.quick.error === "Неверное время начала" &&
      errOrderState.lyrics.lines[3].words.length === 2 &&
      errParseState.lyrics.lines[3].words.length === 2,
    result.observed.quickEntryErrors,
  );

  phase = "panel-playhead-buttons";
  await clickLineItem("qa-line-2");
  await clickWordRow("Бегать");
  const seekStart = await seekByRuler(4.5);
  const tStart = seekStart.seconds;
  await page.locator('.lyr-word-tools button[title="Начало слова = позиция плейхеда"]').click();
  const setStartWait = await waitState((summary) => getLine(summary.lyrics, "qa-line-2")?.words?.[0]?.start === tStart);
  const line2AfterStart = getLine(setStartWait.state?.lyrics, "qa-line-2");
  const clip2AfterStart = clipForLine(setStartWait.state, "qa-line-2");
  result.observed.setWordStartFromPlayhead = { rulerTime: seekStart.time, tStart, ok: setStartWait.ok, line: line2AfterStart, clip: clip2AfterStart };
  check(
    "«Начало ← ПХ» sets word start from playhead (~4.500), line bounds and linked clip follow",
    setStartWait.ok &&
      near(tStart, 4.5, 0.03) &&
      line2AfterStart.words[0].start === tStart &&
      line2AfterStart.words[0].end === 4.875 &&
      line2AfterStart.start === tStart &&
      line2AfterStart.end === 6.375 &&
      clip2AfterStart?.start === tStart &&
      clip2AfterStart?.duration === round(6.375 - tStart, 3),
    { line: line2AfterStart, clip: clip2AfterStart, rulerTime: seekStart.time },
  );

  await clickWordRow("краю");
  const seekEnd = await seekByRuler(6.123);
  const tEnd = seekEnd.seconds;
  await page.locator('.lyr-word-tools button[title="Конец слова = позиция плейхеда"]').click();
  const setEndWait = await waitState((summary) => getLine(summary.lyrics, "qa-line-2")?.words?.[2]?.end === tEnd);
  const line2AfterEnd = getLine(setEndWait.state?.lyrics, "qa-line-2");
  const clip2AfterEnd = clipForLine(setEndWait.state, "qa-line-2");
  result.observed.setWordEndFromPlayhead = { rulerTime: seekEnd.time, tEnd, ok: setEndWait.ok, line: line2AfterEnd, clip: clip2AfterEnd };
  check(
    "«Конец ← ПХ» sets word end from playhead with 3-decimal precision, linked clip resized",
    setEndWait.ok &&
      /^00:06\.\d{3}$/.test(seekEnd.time ?? "") &&
      tEnd !== 6 &&
      tEnd > 5.25 &&
      line2AfterEnd.words[2].end === tEnd &&
      line2AfterEnd.words[2].start === 5.25 &&
      line2AfterEnd.end === tEnd &&
      clip2AfterEnd?.start === tStart &&
      clip2AfterEnd?.duration === round(tEnd - tStart, 3),
    { line: line2AfterEnd, clip: clip2AfterEnd, rulerTime: seekEnd.time },
  );
  const undoRes = await undoToState(isBase);
  check("undo restores base after word playhead-button edits", undoRes.ok, { steps: undoRes.steps, clips: undoRes.state?.clips?.length });

  phase = "panel-line-playhead";
  await clickLineItem("qa-line-1");
  const seekLineEnd = await seekByRuler(3.0);
  const tLineEnd = seekLineEnd.seconds;
  await page.locator('button[title="Конец строки = позиция плейхеда"]').click();
  const lineEndWait = await waitState((summary) => getLine(summary.lyrics, "qa-line-1")?.end === tLineEnd);
  const line1Rescaled = getLine(lineEndWait.state?.lyrics, "qa-line-1");
  const clip1Rescaled = clipForLine(lineEndWait.state, "qa-line-1");
  const rescaleWord = (t, oldStart, oldEnd, newStart, newEnd) =>
    round(newStart + ((t - oldStart) / (oldEnd - oldStart)) * (newEnd - newStart), 3);
  const baseLine1 = getLine(baseLyrics, "qa-line-1");
  const expWordsEnd = baseLine1.words.map((word) => ({
    text: word.text,
    start: rescaleWord(word.start, baseLine1.start, baseLine1.end, baseLine1.start, tLineEnd),
    end: rescaleWord(word.end, baseLine1.start, baseLine1.end, baseLine1.start, tLineEnd),
  }));
  const lineEndWordsOk = line1Rescaled && line1Rescaled.words.every((word, index) => near(word.start, expWordsEnd[index].start, 0.001) && near(word.end, expWordsEnd[index].end, 0.001));
  result.observed.lineEndFromPlayhead = {
    ok: lineEndWait.ok,
    rulerTime: seekLineEnd.time,
    tLineEnd,
    line: line1Rescaled,
    clip: clip1Rescaled,
    expectedWords: expWordsEnd,
  };
  check(
    "«Конец ← ПХ» on line rescales words proportionally (~3.000) and resizes linked clip",
    lineEndWait.ok &&
      near(tLineEnd, 3.0, 0.03) &&
      line1Rescaled.end === tLineEnd &&
      lineEndWordsOk &&
      clip1Rescaled?.start === 1.25 &&
      clip1Rescaled?.duration === round(tLineEnd - 1.25, 3),
    result.observed.lineEndFromPlayhead,
  );

  const seekLineStart = await seekByRuler(1.0);
  const tLineStart = seekLineStart.seconds;
  await page.locator('button[title="Начало строки = позиция плейхеда"]').click();
  const lineStartWait = await waitState((summary) => getLine(summary.lyrics, "qa-line-1")?.start === tLineStart);
  const line1Moved = getLine(lineStartWait.state?.lyrics, "qa-line-1");
  const clip1Moved = clipForLine(lineStartWait.state, "qa-line-1");
  const lineDur = round(tLineEnd - 1.25, 3);
  const expectedMovedEnd = round(tLineStart + lineDur, 3);
  const expWordsMoved = line1Rescaled
    ? line1Rescaled.words.map((word) => ({
        text: word.text,
        start: rescaleWord(word.start, line1Rescaled.start, line1Rescaled.end, tLineStart, expectedMovedEnd),
        end: rescaleWord(word.end, line1Rescaled.start, line1Rescaled.end, tLineStart, expectedMovedEnd),
      }))
    : [];
  const movedWordsOk = line1Moved && line1Moved.words.every((word, index) => near(word.start, expWordsMoved[index].start, 0.002) && near(word.end, expWordsMoved[index].end, 0.002));
  result.observed.lineStartFromPlayhead = {
    ok: lineStartWait.ok,
    rulerTime: seekLineStart.time,
    tLineStart,
    line: line1Moved,
    clip: clip1Moved,
    expectedWords: expWordsMoved,
  };
  check(
    "«Строка ← ПХ» moves line start to playhead (~1.000) keeping duration, words/clip follow",
    lineStartWait.ok &&
      near(tLineStart, 1.0, 0.03) &&
      line1Moved.start === tLineStart &&
      line1Moved.end === expectedMovedEnd &&
      movedWordsOk &&
      clip1Moved?.start === tLineStart &&
      clip1Moved?.duration === lineDur,
    result.observed.lineStartFromPlayhead,
  );
  const undoLineRes = await undoToState(isBase);
  check("undo restores base after line playhead edits", undoLineRes.ok, { steps: undoLineRes.steps });

  phase = "panel-nudge";
  await clickLineItem("qa-line-2");
  await clickWordRow("Бегать");
  const nudgeSeq = [];
  for (const [title, expectedStart, expectedEnd] of [
    ["Сдвиг +10 мс", 4.135, 4.885],
    ["Сдвиг +100 мс", 4.235, 4.985],
    ["Сдвиг -10 мс", 4.225, 4.975],
    ["Сдвиг -100 мс", 4.125, 4.875],
  ]) {
    await page.locator(`.lyr-word-tools button[title="${title}"]`).click();
    const waited = await waitState((summary) => getLine(summary.lyrics, "qa-line-2")?.words?.[0]?.start === expectedStart);
    const word = getLine(waited.state?.lyrics, "qa-line-2")?.words?.[0] ?? null;
    nudgeSeq.push({ title, expectedStart, expectedEnd, ok: waited.ok, word });
  }
  await clickLineItem("qa-line-1");
  await clickWordRow("Я");
  await page.locator('.lyr-word-tools button[title="Сдвиг -100 мс"]').click();
  const edgeUndo = await waitState((summary) => getLine(summary.lyrics, "qa-line-1")?.start === 1.15);
  const edgeLine = getLine(edgeUndo.state?.lyrics, "qa-line-1");
  const edgeClip = clipForLine(edgeUndo.state, "qa-line-1");
  const edgeDom = await panelSnapshot();
  await page.locator('.lyr-word-tools button[title="Сдвиг +100 мс"]').click();
  const edgeBack = await waitState((summary) => getLine(summary.lyrics, "qa-line-1")?.start === 1.25);
  result.observed.nudge = {
    wordNudges: nudgeSeq,
    edge: { ok: edgeUndo.ok, line: edgeLine, clip: edgeClip, domWords: edgeDom.words },
    edgeBackOk: edgeBack.ok,
  };
  check(
    "Word nudge ±10/±100 ms steps exactly (4.125→4.135→4.235→4.225→4.125), line bounds intact",
    nudgeSeq.every((entry) => entry.ok && entry.word?.start === entry.expectedStart && entry.word?.end === entry.expectedEnd) &&
      edgeUndo.ok &&
      edgeLine.start === 1.15 &&
      edgeLine.words[0].start === 1.15 &&
      edgeLine.words[0].end === 1.4 &&
      edgeLine.end === 2.5 &&
      edgeClip?.start === 1.15 &&
      edgeClip?.duration === 1.35 &&
      edgeDom.words[0].start === "00:01.150" &&
      edgeBack.ok,
    result.observed.nudge,
  );

  phase = "panel-snap";
  await clickLineItem("qa-line-1");
  await clickWordRow("Я");
  const nearestTo = (time, list) => {
    let best = list[0];
    for (const candidate of list) {
      if (Math.abs(candidate - time) < Math.abs(best - time)) best = candidate;
    }
    return best;
  };
  const wordBeforeSnap = getLine(baseLyrics, "qa-line-1").words[0];
  const expectedWordOnset = nearestTo(wordBeforeSnap.start, timelineOnsets);
  const expectedNewLineStart = Math.min(expectedWordOnset, 1.5, 1.86);
  const snapWordEnabled = !(await page.locator('.lyr-word-tools button[title="Привязать слово к ближайшему онсету"]').isDisabled());
  await page.locator('.lyr-word-tools button[title="Привязать слово к ближайшему онсету"]').click();
  const wordSnapWait = await waitState((summary) => getLine(summary.lyrics, "qa-line-1")?.words?.[0]?.start === expectedWordOnset);
  const wordSnapped = getLine(wordSnapWait.state?.lyrics, "qa-line-1")?.words?.[0] ?? null;
  const line1AfterWordSnap = getLine(wordSnapWait.state?.lyrics, "qa-line-1");
  await clickLineItem("qa-line-3");
  const line3BeforeSnap = getLine(wordSnapWait.state?.lyrics, "qa-line-3");
  const expectedLineOnset = nearestTo(line3BeforeSnap.start, timelineOnsets);
  const lineSnapEnabled = !(await page.locator('.lyr-action-row button[title="Привязать начало строки к ближайшему онсету"]').isDisabled());
  await page.locator('.lyr-action-row button[title="Привязать начало строки к ближайшему онсету"]').click();
  const lineSnapWait = await waitState((summary) => getLine(summary.lyrics, "qa-line-3")?.start === expectedLineOnset);
  const line3Snapped = getLine(lineSnapWait.state?.lyrics, "qa-line-3");
  const line3Clip = clipForLine(lineSnapWait.state, "qa-line-3");
  const snapDelta = round(expectedLineOnset - line3BeforeSnap.start, 3);
  const expectedSnappedWords = line3BeforeSnap.words.map((word) => ({
    text: word.text,
    start: round(word.start + snapDelta, 3),
    end: round(word.end + snapDelta, 3),
  }));
  result.observed.snap = {
    onsetsCount: timelineOnsets.length,
    firstOnsets: timelineOnsets.slice(0, 12),
    word: {
      enabled: snapWordEnabled,
      before: wordBeforeSnap,
      expectedOnset: expectedWordOnset,
      ok: wordSnapWait.ok,
      after: wordSnapped,
      line1: line1AfterWordSnap,
      expectedLineStart: expectedNewLineStart,
    },
    line: {
      enabled: lineSnapEnabled,
      before: line3BeforeSnap,
      expectedOnset: expectedLineOnset,
      delta: snapDelta,
      ok: lineSnapWait.ok,
      after: line3Snapped,
      expectedWords: expectedSnappedWords,
      clip: line3Clip,
    },
  };
  check(
    "Snap word to nearest analysis onset moves start (duration kept), line/clip bounds updated",
    snapWordEnabled &&
      wordSnapWait.ok &&
      wordSnapped.start === expectedWordOnset &&
      wordSnapped.end === round(expectedWordOnset + (wordBeforeSnap.end - wordBeforeSnap.start), 3) &&
      line1AfterWordSnap.start === expectedNewLineStart &&
      clipForLine(wordSnapWait.state, "qa-line-1")?.start === expectedNewLineStart,
    result.observed.snap.word,
  );
  check(
    "Snap line to nearest onset shifts all words by the same delta and moves the linked clip",
    lineSnapEnabled &&
      lineSnapWait.ok &&
      line3Snapped.start === expectedLineOnset &&
      line3Snapped.end === round(line3BeforeSnap.end + snapDelta, 3) &&
      line3Snapped.words.every((word, index) => word.start === expectedSnappedWords[index].start && word.end === expectedSnappedWords[index].end) &&
      line3Clip?.start === expectedLineOnset,
    result.observed.snap.line,
  );
  const undoSnap = await undoToState(isBase);
  check("undo restores base after snap edits", undoSnap.ok, { steps: undoSnap.steps });

  phase = "panel-split-merge";
  await clickLineItem("qa-line-1");
  await clickWordRow("так");
  await page.locator(".lyr-action-row button").filter({ hasText: "Разделить" }).click();
  const splitWait = await waitState((summary) => summary.lyrics?.lines.length === 4 && linkedClips(summary).length === 4);
  const splitState = splitWait.state;
  const splitLines = splitState?.lyrics?.lines ?? [];
  const splitPanel = await panelSnapshot();
  result.observed.split = {
    ok: splitWait.ok,
    lines: splitLines.map((line) => ({ id: line.id, text: line.text, start: line.start, end: line.end, words: line.words.map((word) => word.text) })),
    linked: linkedClips(splitState),
    selectedIndex: splitPanel.lines.findIndex((line) => line.selected),
    words: splitPanel.words,
  };
  check(
    "Split at selected word «так»: 4 lines, new line «так хочу» with linked clip, selects new line/word",
    splitWait.ok &&
      splitLines.length === 4 &&
      splitLines[0].text === "Я" &&
      splitLines[0].start === 1.25 &&
      splitLines[0].end === 1.5 &&
      splitLines[1].text === "так хочу" &&
      splitLines[1].start === 1.5 &&
      splitLines[1].end === 2.5 &&
      splitLines[1].words.length === 2 &&
      splitLines[2].id === "qa-line-2" &&
      linkedClips(splitState).length === 4 &&
      near(clipForLine(splitState, splitLines[0].id)?.duration ?? 0, 0.25, 0.0005) &&
      splitPanel.lines[1].selected === true &&
      splitPanel.words.map((word) => word.word).join(",") === "так,хочу" &&
      splitPanel.words[0].selected === true,
    result.observed.split,
  );
  await page.locator(".lyr-action-row button").filter({ hasText: "Объединить" }).click();
  const mergeWait = await waitState(
    (summary) =>
      summary.lyrics?.lines.length === 3 &&
      summary.lyrics.lines[1].text === "так хочу Бегать по краю" &&
      summary.lyrics.lines[1].words.length === 5 &&
      linkedClips(summary).length === 3,
  );
  const mergeState = mergeWait.state;
  result.observed.merge = {
    ok: mergeWait.ok,
    lines: mergeState?.lyrics?.lines?.map((line) => ({ id: line.id, text: line.text, start: line.start, end: line.end, words: line.words.length })),
    linked: linkedClips(mergeState),
  };
  check(
    "Merge with next: 3 lines, combined text/words 1.500–6.375, removed line's clip dropped (3 linked clips)",
    mergeWait.ok &&
      mergeState.lyrics.lines[1].start === 1.5 &&
      mergeState.lyrics.lines[1].end === 6.375 &&
      mergeState.lyrics.lines[1].words.map((word) => word.text).join(",") === "так,хочу,Бегать,по,краю" &&
      mergeState.lyrics.lines[2].id === "qa-line-3" &&
      linkedClips(mergeState).length === 3 &&
      !mergeState.lyrics.lines.some((line) => line.id === "qa-line-2") &&
      !mergeState.clips.some((clip) => clip.lyricLineId === "qa-line-2"),
    result.observed.merge,
  );
  const undoMerge = await undoToState(isBase);
  check("undo restores base after split + merge", undoMerge.ok, { steps: undoMerge.steps });

  phase = "panel-shift-all";
  const shiftInput = page.locator('input[aria-label="Сдвиг всех таймингов в миллисекундах"]');
  await shiftInput.fill("250");
  await page.locator('button[title="Сдвинуть все тайминги позже"]').click();
  const shiftPlus = await waitState((summary) => getLine(summary.lyrics, "qa-line-1")?.start === 1.5);
  const plusState = shiftPlus.state;
  const plusWordsOk = baseLyrics.lines.every((baseLine, lineIndex) => {
    const line = plusState?.lyrics?.lines?.[lineIndex];
    return (
      line &&
      near(line.start, round(baseLine.start + 0.25), 0.0005) &&
      near(line.end, round(baseLine.end + 0.25), 0.0005) &&
      line.words.every(
        (word, wordIndex) =>
          near(word.start, round(baseLine.words[wordIndex].start + 0.25), 0.0005) &&
          near(word.end, round(baseLine.words[wordIndex].end + 0.25), 0.0005),
      )
    );
  });
  const plusClipsOk = (plusState?.clips.filter((clip) => clip.lyricLineId) ?? []).every((clip) => {
    const line = getLine(plusState.lyrics, clip.lyricLineId);
    return line && near(clip.start, line.start, 0.0005) && near(clip.duration, round(line.end - line.start), 0.0005);
  });
  result.observed.shiftAll = {
    plus: { ok: shiftPlus.ok, wordsOk: plusWordsOk, clipsOk: plusClipsOk, line1: plusState?.lyrics?.lines?.[0], line3: plusState?.lyrics?.lines?.[2], linked: linkedClips(plusState) },
  };
  check(
    "Shift all +250 ms: every line, word and linked clip shifts by exactly +0.250",
    shiftPlus.ok && plusWordsOk && plusClipsOk && getLine(plusState.lyrics, "qa-line-3").start === 8.251,
    result.observed.shiftAll.plus,
  );
  await undoToState(isBase);
  await page.locator('button[title="Сдвинуть все тайминги раньше"]').click();
  const shiftMinus = await waitState((summary) => getLine(summary.lyrics, "qa-line-1")?.start === 1);
  const minusState = shiftMinus.state;
  const minusWordsOk = baseLyrics.lines.every((baseLine, lineIndex) => {
    const line = minusState?.lyrics?.lines?.[lineIndex];
    return line && near(line.start, round(baseLine.start - 0.25), 0.0005) && near(line.end, round(baseLine.end - 0.25), 0.0005);
  });
  await shiftInput.fill("60000");
  await page.locator('button[title="Сдвинуть все тайминги раньше"]').click();
  const clampWait = await waitState((summary) => getLine(summary.lyrics, "qa-line-1")?.start === 0);
  const clampState = clampWait.state;
  const clampLine3 = getLine(clampState?.lyrics, "qa-line-3");
  const clampWordsOk = clampState?.lyrics?.lines?.every((line) => line.words.every((word) => word.start >= 0 && word.end >= word.start)) ?? false;
  const clampSpacingOk =
    near(clampLine3?.start ?? -1, round(8.001 - 0.25 - 1), 0.001) &&
    near(clampLine3?.end ?? -1, round(9.999 - 0.25 - 1), 0.001) &&
    getLine(clampState?.lyrics, "qa-line-2")?.start === round(4.125 - 0.25 - 1, 3);
  result.observed.shiftAll.minus = { ok: shiftMinus.ok, wordsOk: minusWordsOk, lines: minusState?.lyrics?.lines?.map((line) => ({ id: line.id, start: line.start, end: line.end })) };
  result.observed.shiftAll.clamp = { ok: clampWait.ok, line1: clampState?.lyrics?.lines?.[0], line3: clampLine3, wordsOk: clampWordsOk, spacingOk: clampSpacingOk, linked: linkedClips(clampState) };
  check(
    "Shift all −250 ms and large negative clamp at 0 preserving spacing and clip sync",
    shiftMinus.ok &&
      minusWordsOk &&
      clampWait.ok &&
      clampWordsOk &&
      clampSpacingOk &&
      linkedClips(clampState).length === 3 &&
      near(clampState.clips.find((clip) => clip.lyricLineId === "qa-line-3")?.start ?? -1, clampLine3.start, 0.0005),
    result.observed.shiftAll,
  );
  const undoShift = await undoToState(isBase);
  check("undo restores base after shift-all edits", undoShift.ok, { steps: undoShift.steps });

  phase = "panel-delete";
  await clickLineItem("qa-line-3");
  await page.locator('.lyr-word-row button[aria-label="Удалить И"]').click();
  const delWordWait = await waitState((summary) => getLine(summary.lyrics, "qa-line-3")?.words?.length === 2);
  const afterDelWord = getLine(delWordWait.state?.lyrics, "qa-line-3");
  const clipAfterDelWord = clipForLine(delWordWait.state, "qa-line-3");
  await page.locator(".lyr-action-row button").filter({ hasText: "Удалить строку" }).click();
  const delLineWait = await waitState((summary) => summary.lyrics?.lines.length === 2 && linkedClips(summary).length === 2);
  const delLinePanel = await panelSnapshot();
  result.observed.delete = {
    word: { ok: delWordWait.ok, line: afterDelWord, clip: clipAfterDelWord },
    line: { ok: delLineWait.ok, lines: delLineWait.state?.lyrics?.lines?.length, linked: linkedClips(delLineWait.state).length, panelLines: delLinePanel.lineCount },
  };
  check(
    "Delete word removes it and updates line text/bounds/clip; delete line removes line + linked clip",
    delWordWait.ok &&
      afterDelWord.text === "снова тишина" &&
      afterDelWord.start === 8.2 &&
      afterDelWord.end === 9.999 &&
      afterDelWord.words.length === 2 &&
      clipAfterDelWord?.start === 8.2 &&
      clipAfterDelWord?.duration === 1.799 &&
      delLineWait.ok &&
      delLineWait.state.lyrics.lines.length === 2 &&
      delLineWait.state.lyrics.lines.every((line) => line.id !== "qa-line-3") &&
      linkedClips(delLineWait.state).length === 2 &&
      delLinePanel.lineCount === 2,
    result.observed.delete,
  );
  const undoDelete = await undoToState(isBase);
  check("undo restores base after word/line delete", undoDelete.ok, { steps: undoDelete.steps });

  phase = "panel-ms-undo-redo";
  await clickLineItem("qa-line-1");
  await clickWordRow("Я");
  await fillInputAndCommit(page.locator('.lyr-word-row input[aria-label="Начало Я"]'), "1.2346");
  const msWait = await waitState((summary) => getLine(summary.lyrics, "qa-line-1")?.words?.[0]?.start === 1.235);
  const msPanel = await panelSnapshot();
  const msClip = clipForLine(msWait.state, "qa-line-1");
  result.observed.msPrecision = {
    ok: msWait.ok,
    input: "1.2346",
    stateStart: getLine(msWait.state?.lyrics, "qa-line-1")?.words?.[0]?.start ?? null,
    domStart: msPanel.words[0]?.start ?? null,
    clipStart: msClip?.start ?? null,
    lineStart: getLine(msWait.state?.lyrics, "qa-line-1")?.start ?? null,
  };
  check(
    "Field edit rounds to millisecond precision (1.2346 → 1.235, DOM 00:01.235) and updates line/clip",
    msWait.ok && msPanel.words[0].start === "00:01.235" && msClip?.start === 1.235 && getLine(msWait.state.lyrics, "qa-line-1").start === 1.235,
    result.observed.msPrecision,
  );
  const undo1 = await undoOnce();
  const undoUi1 = await panelSnapshot();
  const undo1Clip = clipForLine(undo1, "qa-line-1");
  const redoDisabledAfterUndo = await page.locator('button[aria-label="Повторить"]').isDisabled();
  const redo1 = await redoOnce();
  const redoUi1 = await panelSnapshot();
  const redo1Clip = clipForLine(redo1, "qa-line-1");
  const undo2 = await undoOnce();
  const finalPanel = await panelSnapshot();
  result.observed.undoRedo = {
    afterUndo: {
      lyricsEqualBase: lyricsEqual(undo1.lyrics, baseLyrics),
      wordStart: getLine(undo1.lyrics, "qa-line-1")?.words?.[0]?.start ?? null,
      clipStart: undo1Clip?.start ?? null,
      domStart: undoUi1.words[0]?.start ?? null,
      redoDisabled: redoDisabledAfterUndo,
    },
    afterRedo: {
      wordStart: getLine(redo1.lyrics, "qa-line-1")?.words?.[0]?.start ?? null,
      clipStart: redo1Clip?.start ?? null,
      domStart: redoUi1.words[0]?.start ?? null,
    },
    afterUndoAgain: { lyricsEqualBase: lyricsEqual(undo2.lyrics, baseLyrics), domStart: finalPanel.words[0]?.start ?? null },
  };
  check(
    "Undo/redo for timing edits: undo reverts word/line/clip (00:01.250), redo reapplies (00:01.235), undo again restores",
    lyricsEqual(undo1.lyrics, baseLyrics) &&
      undo1Clip?.start === 1.25 &&
      undoUi1.words[0]?.start === "00:01.250" &&
      redoDisabledAfterUndo === false &&
      getLine(redo1.lyrics, "qa-line-1")?.words?.[0]?.start === 1.235 &&
      redo1Clip?.start === 1.235 &&
      redoUi1.words[0]?.start === "00:01.235" &&
      lyricsEqual(undo2.lyrics, baseLyrics) &&
      finalPanel.words[0]?.start === "00:01.250",
    result.observed.undoRedo,
  );

  // ------------------------------------------------------------- tap sync
  phase = "tap-word";
  await clickLineItem("qa-line-1");
  await clickWordRow("Я");
  await stopToStart();
  await page.locator(".tl-play").click();
  await sleep(350);
  const tapButton = page.locator(".lyr-tap");
  const tapWordEvents = [];
  const captureTap = async (index) => {
    const before = await timelineSnapshot();
    await tapButton.click();
    await sleep(120);
    const after = await timelineSnapshot();
    const stateAfter = summarizeState(await readState());
    const panelAfter = await panelSnapshot();
    tapWordEvents.push({
      index,
      tlTimeBefore: before.time,
      tlTimeAfter: after.time,
      status: panelAfter.tap.status,
      selectedLineIndex: panelAfter.lines.findIndex((line) => line.selected),
      selectedWord: panelAfter.words.find((word) => word.selected)?.word ?? null,
      line1Words: getLine(stateAfter.lyrics, "qa-line-1")?.words ?? null,
      line2Start: getLine(stateAfter.lyrics, "qa-line-2")?.start ?? null,
      line2Words: getLine(stateAfter.lyrics, "qa-line-2")?.words ?? null,
      line3Start: getLine(stateAfter.lyrics, "qa-line-3")?.start ?? null,
      line3Words: getLine(stateAfter.lyrics, "qa-line-3")?.words ?? null,
      line1Start: getLine(stateAfter.lyrics, "qa-line-1")?.start ?? null,
      line1ClipStart: clipForLine(stateAfter, "qa-line-1")?.start ?? null,
      line2ClipStart: clipForLine(stateAfter, "qa-line-2")?.start ?? null,
      line3ClipStart: clipForLine(stateAfter, "qa-line-3")?.start ?? null,
      playing: after.playing,
    });
  };
  for (let index = 0; index < 4; index += 1) {
    if (index > 0) await sleep(470);
    await captureTap(index);
  }
  // double-tap same word on last line (auto-advance stays on last word)
  await clickLineItem("qa-line-3");
  await clickWordRow("тишина");
  await sleep(120);
  await captureTap(4);
  await sleep(470);
  await captureTap(5);
  await page.locator('.lyr-mini-row button[title="Остановить воспроизведение"]').click();
  await sleep(250);
  const stopped = await timelineSnapshot();
  const stoppedPanel = await panelSnapshot();
  result.observed.tapWord = { events: tapWordEvents, afterStop: { playing: stopped.playing, playLabel: stopped.playLabel, panelHidden: stoppedPanel.panel.hidden } };
  const tw = tapWordEvents;
  const tTap = (event) => parseTimecode(event.tlTimeBefore);
  const statusTapTime = (status) => {
    const match = /(\d{2}:\d{2}\.\d{3})/.exec(status ?? "");
    return match ? parseTimecode(match[1]) : NaN;
  };
  const sTap = tw.map((event) => statusTapTime(event.status));
  const clickLatencyOk = tw.every((event, index) => Number.isFinite(sTap[index]) && sTap[index] >= tTap(event) - 0.001 && sTap[index] - tTap(event) <= 0.9);
  const finalWords1 = tw[3].line1Words;
  const e0 = tw[0];
  const e1 = tw[1];
  const e2 = tw[2];
  const e3 = tw[3];
  const e4 = tw[4];
  const e5 = tw[5];
  result.observed.tapWord.statusTimes = sTap;
  result.observed.tapWord.snapshotTimes = tw.map(tTap);
  check(
    "Tap word mode: 4 taps update word start/end from playhead, advance selection across lines, status feedback",
    tw.length === 6 &&
      (e0.status ?? "").startsWith("Тап: «Я»") &&
      (e1.status ?? "").startsWith("Тап: «так»") &&
      (e2.status ?? "").startsWith("Тап: «хочу»") &&
      (e3.status ?? "").startsWith("Тап: «Бегать»") &&
      e0.selectedWord === "так" &&
      e1.selectedWord === "хочу" &&
      e2.selectedWord === "Бегать" &&
      e2.selectedLineIndex === 1 &&
      e3.selectedWord === "по" &&
      clickLatencyOk &&
      sTap[0] < sTap[1] &&
      sTap[1] < sTap[2] &&
      sTap[2] < sTap[3] &&
      e0.line1Words[0].start !== 1.25 &&
      e0.line1Words[0].start === sTap[0] &&
      e0.line1Words[0].end === 1.5 &&
      e1.line1Words[0].end === sTap[1] &&
      e1.line1Words[1].start === sTap[1] &&
      e1.line1Words[1].end === 1.86 &&
      e2.line1Words[1].end === sTap[2] &&
      e2.line1Words[2].start === sTap[2] &&
      e3.line1Words[2].end === sTap[3] &&
      e3.line2Words[0].start === sTap[3] &&
      finalWords1[0].end === finalWords1[1].start &&
      finalWords1[1].end === finalWords1[2].start &&
      e3.line1Start === sTap[0] &&
      e3.line2Start === sTap[3] &&
      e3.line1ClipStart === e3.line1Start &&
      e3.line2ClipStart === e3.line2Start,
    { events: tw, statusTimes: sTap, snapshotTimes: tw.map(tTap) },
  );
  const wTishina4 = e4.line3Words.find((word) => word.text === "тишина");
  const wTishina5 = e5.line3Words.find((word) => word.text === "тишина");
  check(
    "Tap word mode: double tap on last word «тишина» sets start then finalizes end; selection stays on line 3",
    (e4.status ?? "").startsWith("Тап: «тишина»") &&
      (e5.status ?? "").startsWith("Конец «тишина»") &&
      e4.selectedLineIndex === 2 &&
      e5.selectedLineIndex === 2 &&
      sTap[4] > sTap[3] &&
      sTap[5] > sTap[4] &&
      wTishina4.start === sTap[4] &&
      wTishina4.end === 9.999 &&
      wTishina5.start === sTap[4] &&
      wTishina5.end === sTap[5] &&
      wTishina5.end > wTishina5.start &&
      e5.line3Start === sTap[4] &&
      e5.line3ClipStart === e5.line3Start,
    { e4: { status: e4.status, statusTime: sTap[4], w: wTishina4 }, e5: { status: e5.status, statusTime: sTap[5], w: wTishina5, line3Start: e5.line3Start, line3ClipStart: e5.line3ClipStart } },
  );
  check(
    "Stop button stops playback and panel remains visible",
    stopped.playing === false && stopped.playLabel === "Играть" && stoppedPanel.panel.hidden === false,
    result.observed.tapWord.afterStop,
  );
  const undoTaps1 = await undoToState(isBase);
  check("undo restores base after word tap edits", undoTaps1.ok, { steps: undoTaps1.steps });

  phase = "tap-line";
  await clickLineItem("qa-line-1");
  await page.locator(".lyr-seg button").filter({ hasText: "Строки" }).click();
  await sleep(150);
  const modePanel = await panelSnapshot();
  await stopToStart();
  await page.locator(".tl-time").click();
  await page.keyboard.press("Space");
  await sleep(400);
  const spacePlaying = await timelineSnapshot();
  const spacePanel = await panelSnapshot();
  result.observed.spaceWhilePanel = {
    playingAfterSpace: spacePlaying.playing,
    playLabel: spacePlaying.playLabel,
    panelHidden: spacePanel.panel.hidden,
    panelDisplay: spacePanel.panel.display,
    dialogOpen: (await page.locator(".lyr-import-dialog").count()) > 0,
  };
  check(
    "Space starts playback with panel open and does not close the panel",
    modePanel.tap.mode === "Строки" &&
      spacePlaying.playing === true &&
      spacePanel.panel.hidden === false &&
      spacePanel.panel.display !== "none" &&
      (await page.locator(".lyr-import-dialog").count()) === 0,
    { mode: modePanel.tap.mode, ...result.observed.spaceWhilePanel },
  );
  const tapLineEvents = [];
  for (let index = 0; index < 4; index += 1) {
    if (index > 0) await sleep(480);
    const before = await timelineSnapshot();
    await page.locator(".lyr-tap").click();
    await sleep(120);
    const stateAfter = summarizeState(await readState());
    const panelAfter = await panelSnapshot();
    tapLineEvents.push({
      index,
      tlTimeBefore: before.time,
      status: panelAfter.tap.status,
      selectedLineIndex: panelAfter.lines.findIndex((line) => line.selected),
      lines: stateAfter.lyrics.lines.map((line) => ({
        id: line.id,
        start: line.start,
        end: line.end,
        words: line.words.map((word) => ({ text: word.text, start: word.start, end: word.end })),
      })),
      linked: linkedClips(stateAfter).map((clip) => ({ id: clip.lyricLineId, start: clip.start, duration: clip.duration })),
    });
  }
  await page.locator('.lyr-mini-row button[title="Остановить воспроизведение"]').click();
  await sleep(250);
  result.observed.tapLine = { events: tapLineEvents };
  const tl = tapLineEvents;
  const lineAt = (event, lineId) => event.lines.find((line) => line.id === lineId);
  const l1 = lineAt(tl[3], "qa-line-1");
  const l2 = lineAt(tl[3], "qa-line-2");
  const l3 = lineAt(tl[3], "qa-line-3");
  const tt = tl.map((event) => parseTimecode(event.tlTimeBefore));
  const wordsRescaledOk = (line, baseLine) => {
    if (!line || !baseLine) return false;
    const oldSpan = baseLine.end - baseLine.start;
    const newSpan = line.end - line.start;
    return (
      near(line.start, line.start, 0) &&
      line.words.every((word, index) => {
        const baseWord = baseLine.words[index];
        const expectedStart = round(line.start + ((baseWord.start - baseLine.start) / oldSpan) * newSpan, 3);
        const expectedEnd = round(line.start + ((baseWord.end - baseLine.start) / oldSpan) * newSpan, 3);
        return near(word.start, expectedStart, 0.004) && near(word.end, expectedEnd, 0.004);
      })
    );
  };
  const lineTol = 0.35;
  check(
    "Tap line mode: 4 taps update line bounds with proportional word rescale, cycle selection, finalize end",
    tl.length === 4 &&
      (tl[0].status ?? "").startsWith("Строка 1 →") &&
      tl[0].selectedLineIndex === 1 &&
      (tl[1].status ?? "").startsWith("Строка 2 →") &&
      tl[1].selectedLineIndex === 2 &&
      (tl[2].status ?? "").startsWith("Строка 3 →") &&
      tl[2].selectedLineIndex === 2 &&
      (tl[3].status ?? "").startsWith("Конец строки →") &&
      tl[3].selectedLineIndex === 2 &&
      near(l1.start, tt[0], lineTol) &&
      near(l1.end, tt[1], lineTol) &&
      near(l2.start, tt[1], lineTol) &&
      near(l2.end, tt[2], lineTol) &&
      near(l3.start, tt[2], lineTol) &&
      near(l3.end, tt[3], lineTol) &&
      l1.end > l1.start &&
      l2.end > l2.start &&
      l3.end > l3.start &&
      wordsRescaledOk(l1, getLine(baseLyrics, "qa-line-1")) &&
      wordsRescaledOk(l2, getLine(baseLyrics, "qa-line-2")) &&
      wordsRescaledOk(l3, getLine(baseLyrics, "qa-line-3")) &&
      tl[3].linked.some((clip) => clip.id === "qa-line-1" && near(clip.start, l1.start, 0.0005)) &&
      tl[3].linked.some((clip) => clip.id === "qa-line-2" && near(clip.start, l2.start, 0.0005)) &&
      tl[3].linked.some((clip) => clip.id === "qa-line-3" && near(clip.start, l3.start, 0.0005)),
    { events: tl, tTaps: tt, final: { l1, l2, l3 } },
  );
  const undoTaps2 = await undoToState(isBase);
  check("undo restores base after line tap edits", undoTaps2.ok, { steps: undoTaps2.steps });

  phase = "tap-hotkey";
  await clickLineItem("qa-line-1");
  await page.locator(".lyr-seg button").filter({ hasText: "Слова" }).click();
  await sleep(120);
  await page.locator(".lyr-arm").click();
  await sleep(140);
  const armedPanel = await panelSnapshot();
  await page.locator(".tl-time").click();
  await page.keyboard.press("Space");
  await sleep(420);
  const tBeforeKey = (await timelineSnapshot()).time;
  await page.keyboard.press("t");
  await sleep(180);
  const keyPanel = await panelSnapshot();
  const keyState = summarizeState(await readState());
  const keyAfter = await timelineSnapshot();
  await page.locator(".tl-time").click();
  await page.keyboard.press("Space");
  await sleep(280);
  const spacePaused = await timelineSnapshot();
  const spacePausedPanel = await panelSnapshot();
  await page.locator(".lyr-arm").click();
  await sleep(140);
  await page.keyboard.press("t");
  await sleep(220);
  const afterDisarmPanel = await panelSnapshot();
  result.observed.tapHotkey = {
    armed: armedPanel.tap.armed,
    armText: armedPanel.tap.armText,
    tBeforeKey,
    keyStatus: keyPanel.tap.status,
    keySelectedWord: keyPanel.words.find((word) => word.selected)?.word ?? null,
    line1Words: getLine(keyState.lyrics, "qa-line-1")?.words ?? null,
    playingAfterKeyTap: keyAfter.playing,
    playingAfterSpacePause: spacePaused.playing,
    panelHiddenAfterSpace: spacePausedPanel.panel.hidden,
    statusAfterDisarmT: afterDisarmPanel.tap.status,
  };
  check(
    "Armed T hotkey taps at playhead, Space toggles playback without closing panel, disarmed T ignored",
    armedPanel.tap.armed === true &&
      armedPanel.tap.armText === "T вкл" &&
      (keyPanel.tap.status ?? "").startsWith("Тап: «Я»") &&
      keyPanel.words.find((word) => word.selected)?.word === "так" &&
      getLine(keyState.lyrics, "qa-line-1").words[0].start !== 1.25 &&
      near(getLine(keyState.lyrics, "qa-line-1").words[0].start, parseTimecode(tBeforeKey), 0.35) &&
      keyAfter.playing === true &&
      spacePaused.playing === false &&
      spacePausedPanel.panel.hidden === false &&
      afterDisarmPanel.tap.status === keyPanel.tap.status,
    result.observed.tapHotkey,
  );

  await page.locator('input[aria-label="Новое слово"]').click();
  await page.keyboard.type("а б");
  await sleep(180);
  const typedPanel = await panelSnapshot();
  const playingAfterTyping = (await timelineSnapshot()).playing;
  await page.locator('input[aria-label="Новое слово"]').fill("");
  result.observed.spaceInInput = { inputValue: typedPanel.quick.word, playing: playingAfterTyping, panelHidden: typedPanel.panel.hidden };
  check(
    "Space inside quick-entry input types a space and does not toggle playback or close panel",
    typedPanel.quick.word === "а б" && playingAfterTyping === false && typedPanel.panel.hidden === false,
    result.observed.spaceInInput,
  );

  await openImport();
  await page.locator(".lyr-import-dialog .lyr-import-textarea").click();
  await page.keyboard.type("x y");
  await sleep(160);
  const dialogSpace = {
    dialogOpen: (await page.locator(".lyr-import-dialog").count()) > 0,
    textarea: await page.locator(".lyr-import-dialog .lyr-import-textarea").inputValue(),
    playing: (await timelineSnapshot()).playing,
    panelHidden: (await panelSnapshot()).panel.hidden,
  };
  await closeImportIfOpen();
  result.observed.spaceInDialog = { ...dialogSpace, dialogOpenAfterCancel: (await page.locator(".lyr-import-dialog").count()) > 0 };
  check(
    "Space while import dialog is open stays in dialog (dialog open, no playback, panel open, Cancel closes)",
    dialogSpace.dialogOpen &&
      dialogSpace.textarea === "x y" &&
      dialogSpace.playing === false &&
      dialogSpace.panelHidden === false &&
      result.observed.spaceInDialog.dialogOpenAfterCancel === false,
    result.observed.spaceInDialog,
  );
  const undoTaps3 = await undoToState(isBase);
  check("undo restores base after hotkey tap edits", undoTaps3.ok, { steps: undoTaps3.steps });

  // ----------------------------------------------------------- table view
  phase = "table-nav";
  await page.locator(".lyr-tab").filter({ hasText: "Таблица" }).click();
  await sleep(300);
  const table0 = await panelSnapshot();
  const cell = (row, col) => page.locator(`.lyr-table-scroll input[data-cell-row="${row}"][data-cell-col="${col}"]`);
  await cell(0, 0).click();
  await sleep(100);
  const navSteps = [];
  const recordNav = async (label) => {
    const snap = await panelSnapshot();
    navSteps.push({ label, active: snap.table.activeCell ? `${snap.table.activeCell.row}:${snap.table.activeCell.col}` : null });
  };
  await recordNav("initial focus row0 col0");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowRight");
  await sleep(80);
  await recordNav("End + ArrowRight -> row0 col1");
  await page.keyboard.press("Tab");
  await sleep(80);
  await recordNav("Tab -> row0 col2");
  await page.keyboard.press("Tab");
  await sleep(80);
  await recordNav("Tab -> row1 col0 (wrap)");
  await page.keyboard.press("Shift+Tab");
  await sleep(80);
  await recordNav("Shift+Tab -> row0 col2");
  await page.keyboard.press("Enter");
  await sleep(100);
  await recordNav("Enter -> row1 col2 (commit-down)");
  await page.keyboard.press("ArrowDown");
  await sleep(80);
  await recordNav("ArrowDown -> row2 col2");
  await page.keyboard.press("ArrowUp");
  await sleep(80);
  await recordNav("ArrowUp -> row1 col2");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowLeft");
  await sleep(80);
  await recordNav("Home + ArrowLeft -> row1 col1");
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowLeft");
  await sleep(80);
  await recordNav("Home + ArrowLeft -> row1 col0");
  result.observed.tableNav = {
    initial: { rows: table0.table.rows, stats: table0.table.stats, hint: table0.table.hint, firstRow: table0.table.firstRow, lastRow: table0.table.lastRow },
    steps: navSteps,
  };
  const nav = navSteps.map((step) => step.active).join(" ");
  check(
    "Table view keyboard navigation: arrows, Enter (commit-down), Tab/Shift+Tab wrap, caret-aware ArrowLeft",
    table0.table.rows === 9 &&
      table0.table.stats === "Строк: 3 · Слов: 9" &&
      table0.table.firstRow.join("|") === "Я|00:01.250|00:01.500" &&
      table0.table.lastRow.join("|") === "тишина|00:08.750|00:09.999" &&
      nav === "0:0 0:1 0:2 1:0 0:2 1:2 2:2 1:2 1:1 1:0",
    { table: result.observed.tableNav, nav },
  );

  await cell(0, 1).click();
  await cell(0, 1).fill("99.000");
  await page.keyboard.press("Escape");
  await sleep(220);
  const escSnap = await panelSnapshot();
  const escState = summarizeState(await readState());
  result.observed.tableEsc = {
    domValue: await cell(0, 1).inputValue(),
    stateStart: getLine(escState.lyrics, "qa-line-1")?.words?.[0]?.start,
    active: escSnap.table.activeCell,
  };
  check(
    "Table Esc cancels edit (draft reverts, state unchanged)",
    (await cell(0, 1).inputValue()) === "00:01.250" && getLine(escState.lyrics, "qa-line-1")?.words?.[0]?.start === 1.25,
    result.observed.tableEsc,
  );

  await cell(0, 1).click();
  await cell(0, 1).fill("1.234");
  await page.keyboard.press("Enter");
  const tableEditWait = await waitState((summary) => getLine(summary.lyrics, "qa-line-1")?.words?.[0]?.start === 1.234);
  await sleep(180);
  const tableEditSnap = await panelSnapshot();
  const tableEditState = tableEditWait.state;
  result.observed.tableEdit = {
    ok: tableEditWait.ok,
    domCell: await cell(0, 1).inputValue(),
    active: tableEditSnap.table.activeCell,
    word: getLine(tableEditState?.lyrics, "qa-line-1")?.words?.[0] ?? null,
    clip: clipForLine(tableEditState, "qa-line-1"),
  };
  check(
    "Table cell edit commits on Enter, moves down, updates line/clip in DOM and state",
    tableEditWait.ok &&
      (await cell(0, 1).inputValue()) === "00:01.234" &&
      tableEditSnap.table.activeCell?.row === 1 &&
      tableEditSnap.table.activeCell?.col === 1 &&
      getLine(tableEditState.lyrics, "qa-line-1").words[0].start === 1.234 &&
      clipForLine(tableEditState, "qa-line-1")?.start === 1.234,
    result.observed.tableEdit,
  );

  await cell(0, 2).click();
  await cell(0, 2).fill("zzz");
  await page.keyboard.press("Enter");
  await sleep(280);
  const invalidCellValue = await cell(0, 2).inputValue();
  const stateAfterInvalid = summarizeState(await readState());
  result.observed.tableInvalidEdit = {
    domValue: invalidCellValue,
    stateEnd: getLine(stateAfterInvalid.lyrics, "qa-line-1")?.words?.[0]?.end ?? null,
  };
  check(
    "Table invalid time reverts to previous value (00:01.500) without changing state",
    invalidCellValue === "00:01.500" && getLine(stateAfterInvalid.lyrics, "qa-line-1")?.words?.[0]?.end === 1.5,
    result.observed.tableInvalidEdit,
  );
  const undoTable = await undoToState(isBase);
  await sleep(200);
  const tableAfterUndo = await panelSnapshot();
  result.observed.tableAfterUndo = tableAfterUndo.table.firstRow;
  check("undo restores base after table edit", undoTable.ok, { steps: undoTable.steps });
  check(
    "table view reflects undo (row0 start back to 00:01.250)",
    tableAfterUndo.table.firstRow?.[1] === "00:01.250",
    { row: tableAfterUndo.table.firstRow },
  );

  // --------------------------------------------------------- 500-word smoke
  phase = "table-500";
  const perfLines = [];
  for (let lineIndex = 0; lineIndex < 50; lineIndex += 1) {
    const lineStart = round(1 + lineIndex * 3, 3);
    const words = [];
    const tokens = [];
    for (let wordIndex = 0; wordIndex < 10; wordIndex += 1) {
      const start = round(lineStart + wordIndex * 0.28, 3);
      const text = `сл${lineIndex + 1}${wordIndex + 1}`;
      tokens.push(text);
      words.push({ id: `p-w-${lineIndex}-${wordIndex}`, text, start, end: round(start + 0.22, 3) });
    }
    perfLines.push({
      id: `p-l-${lineIndex}`,
      text: `Строка ${lineIndex + 1} ${tokens.join(" ")}`,
      start: lineStart,
      end: round(lineStart + 2.74, 3),
      words,
    });
  }
  const bigJson = JSON.stringify({ version: 1, language: "ru", lines: perfLines });
  await openImport();
  const bigTextarea = page.locator(".lyr-import-dialog .lyr-import-textarea");
  await bigTextarea.fill(bigJson);
  const parseStart = Date.now();
  await page.locator(".lyr-import-source-actions button").filter({ hasText: "Разобрать" }).click();
  let bigDialog = null;
  while (Date.now() - parseStart < 12000) {
    bigDialog = await dialogSnapshot();
    if ((bigDialog?.counts ?? "").includes("Слов: 500")) break;
    await sleep(50);
  }
  const parseMs = Date.now() - parseStart;
  const bigApplyStart = Date.now();
  await page.locator(".lyr-import-dialog .lyr-import-apply").click();
  const bigApplyWait = await waitState(
    (summary) =>
      summary.lyrics?.lines.length === 50 &&
      summary.lyrics.lines.reduce((count, line) => count + line.words.length, 0) === 500 &&
      linkedClips(summary).length === 50,
    20000,
  );
  const applyMs500 = Date.now() - bigApplyStart;
  const afterBigApply = await timelineSnapshot();
  const panelAfterBig = await panelSnapshot();
  const tableSwitchStart = Date.now();
  await page.locator(".lyr-tab").filter({ hasText: "Таблица" }).click();
  let rows500 = 0;
  let tableSwitchMs = 0;
  while (Date.now() - tableSwitchStart < 20000) {
    rows500 = await page.locator(".lyr-table-row").count();
    if (rows500 === 500) {
      tableSwitchMs = Date.now() - tableSwitchStart;
      break;
    }
    await sleep(25);
  }
  await sleep(250);
  const table500Panel = await panelSnapshot();
  await page.screenshot({ path: SHOTS.table });
  result.screenshots.table = SHOTS.table;
  const editCell = page.locator('.lyr-table-scroll input[data-cell-row="250"][data-cell-col="1"]');
  await editCell.click();
  await editCell.fill("900.123");
  const commitStart = Date.now();
  await page.keyboard.press("Enter");
  const commitWait = await waitState((summary) => summary.lyrics?.lines?.[25]?.words?.[0]?.start === 900.123, 5000);
  const commitMs = Date.now() - commitStart;
  await sleep(160);
  const editValueAfter = await page.locator('.lyr-table-scroll input[data-cell-row="250"][data-cell-col="1"]').inputValue();
  const navCell = page.locator('.lyr-table-scroll input[data-cell-row="0"][data-cell-col="0"]');
  await navCell.click();
  await sleep(80);
  const navStart = Date.now();
  for (let i = 0; i < 20; i += 1) {
    await page.keyboard.press("ArrowDown");
  }
  const navMs = Date.now() - navStart;
  await sleep(140);
  const navPanel500 = await panelSnapshot();
  const rowHeight = await page.locator(".lyr-table-row").first().evaluate((el) => el.getBoundingClientRect().height);
  result.observed.perf500 = {
    jsonBytes: bigJson.length,
    parseMs,
    dialogCounts: bigDialog?.counts ?? null,
    dialogWarnings: bigDialog?.warnings?.length ?? null,
    applyMs: applyMs500,
    applyOk: bigApplyWait.ok,
    applyWaitReportedMs: bigApplyWait.elapsedMs,
    linkedClips: linkedClips(bigApplyWait.state).length,
    domTextClips: afterBigApply.counts.text,
    domLinkedClips: afterBigApply.counts.linked,
    panelLinesAfterApply: panelAfterBig.lineCount,
    tableSwitchMs,
    rows: rows500,
    tableStats: table500Panel.table.stats,
    commitMs,
    commitOk: commitWait.ok,
    editValueAfter,
    nav20RowsMs: navMs,
    navActiveCellAfter: navPanel500.table.activeCell,
    rowHeightPx: rowHeight,
  };
  check(
    "500-word import: preview counts 50/500, apply creates 500 words + 50 linked clips",
    (bigDialog?.counts ?? "") === "Строк: 50 · Слов: 500" &&
      bigApplyWait.ok &&
      linkedClips(bigApplyWait.state).length === 50 &&
      afterBigApply.counts.text === 50 &&
      afterBigApply.counts.linked === 50,
    { counts: bigDialog?.counts, applyMs: applyMs500, applyOk: bigApplyWait.ok, dom: afterBigApply.counts },
  );
  check(
    "500-word table renders 500 rows; cell edit commits and 20×ArrowDown navigation works",
    rows500 === 500 &&
      table500Panel.table.rows === 500 &&
      table500Panel.table.stats === "Строк: 50 · Слов: 500" &&
      commitWait.ok &&
      editValueAfter === "15:00.123" &&
      navPanel500.table.activeCell?.row === 20 &&
      navPanel500.table.activeCell?.col === 0,
    {
      rows: rows500,
      stats: table500Panel.table.stats,
      commitOk: commitWait.ok,
      editValueAfter,
      navActive: navPanel500.table.activeCell,
    },
  );
  const undo500 = await undoToState(isBase, 6);
  check("undo restores base after 500-word import + edit", undo500.ok, { steps: undo500.steps, clips: undo500.state?.clips?.length });
  await page.locator(".lyr-tab").filter({ hasText: "Строки" }).click();
  await sleep(250);
  await undoToState(isBase);

  // ------------------------------------------------------- timeline linkage
  phase = "timeline-link";
  const isBaseNow2 = await undoToState(isBase);
  await stopToStart();
  await sleep(200);
  const linkTimeline0 = await timelineSnapshot();
  const linkClipChecks = linkTimeline0.clips
    .filter((clip) => clip.kind === "text")
    .map((clip) => {
      const stateClip = baseDoc.clips.find((candidate) => candidate.id === clip.id);
      const targetLine = stateClip ? getLine(baseLyrics, stateClip.lyricLineId) : null;
      const ok =
        !!targetLine &&
        near(clip.start, targetLine.start, 0.0005) &&
        near(clip.duration, round(targetLine.end - targetLine.start), 0.0005) &&
        near(parseFloat(clip.left), round(targetLine.start * QA_ZOOM, 3), 0.05) &&
        near(parseFloat(clip.width), round((targetLine.end - targetLine.start) * QA_ZOOM, 3), 0.05);
      return { clip, stateClip, targetLine, ok };
    });
  result.observed.linkBase = { ok: isBaseNow2.ok, settings: baseDoc.settings, timeline: linkTimeline0.counts, clips: linkClipChecks };
  check(
    "linked text clips match lyric line bounds visually (left = start×36, width = duration×36)",
    isBaseNow2.ok &&
      linkTimeline0.counts.linked === 3 &&
      linkClipChecks.length === 3 &&
      linkClipChecks.every((entry) => entry.ok),
    result.observed.linkBase,
  );

  await clickLineItem("qa-line-2");
  const sync1Timeline = await timelineSnapshot();
  const sync1Panel = await panelSnapshot();
  const line2ClipId = clipForLine(baseDoc, "qa-line-2")?.id;
  const line3ClipId = clipForLine(baseDoc, "qa-line-3")?.id;
  await page.locator(`.tl-clip[data-clip-id="${line3ClipId}"]`).click();
  await sleep(280);
  const sync2Timeline = await timelineSnapshot();
  const sync2Panel = await panelSnapshot();
  result.observed.selectionSync = {
    panelToTimeline: {
      selectedClipIds: sync1Timeline.clips.filter((clip) => clip.selected).map((clip) => clip.id),
      expectedClipId: line2ClipId,
      selectedLineIndex: sync1Panel.lines.findIndex((line) => line.selected),
      selectedLinked: sync1Timeline.counts.selectedLinked,
    },
    timelineToPanel: {
      clickedClipId: line3ClipId,
      selectedClipIds: sync2Timeline.clips.filter((clip) => clip.selected).map((clip) => clip.id),
      selectedLineIndex: sync2Panel.lines.findIndex((line) => line.selected),
      editorTitle: sync2Panel.editorTitle,
      selectedLineText: sync2Panel.lines.find((line) => line.selected)?.text ?? null,
    },
  };
  check(
    "selection sync: selecting panel line selects its linked text clip; clicking a linked clip selects its line in panel",
    sync1Timeline.clips.filter((clip) => clip.selected).map((clip) => clip.id).join(",") === line2ClipId &&
      sync1Timeline.counts.selectedLinked === 1 &&
      sync1Panel.lines.findIndex((line) => line.selected) === 1 &&
      sync2Timeline.clips.filter((clip) => clip.selected).map((clip) => clip.id).join(",") === line3ClipId &&
      sync2Panel.lines.findIndex((line) => line.selected) === 2 &&
      sync2Panel.editorTitle === "И снова тишина",
    result.observed.selectionSync,
  );

  // drag linked clip (line 3) right by 90px = +2.5s
  phase = "timeline-drag";
  const line3Before = getLine(baseLyrics, "qa-line-3");
  const line3ClipBefore = clipForLine(baseDoc, "qa-line-3");
  const clipEl = page.locator(`.tl-clip[data-clip-id="${line3ClipId}"]`);
  const clipBox = await clipEl.boundingBox();
  const dragX = Math.round(clipBox.x + clipBox.width / 2);
  const dragY = Math.round(clipBox.y + clipBox.height / 2);
  const DRAG_DX = 90; // +2.5 s at zoom 36
  await page.mouse.move(dragX, dragY);
  await page.mouse.down();
  await page.mouse.move(dragX + DRAG_DX, dragY, { steps: 12 });
  await sleep(90);
  await page.mouse.up();
  const dragWait = await waitState((summary) => (clipForLine(summary, "qa-line-3")?.start ?? 0) > 9, 4000);
  const dragState = dragWait.state;
  const line3AfterDrag = getLine(dragState?.lyrics, "qa-line-3");
  const line3ClipAfterDrag = clipForLine(dragState, "qa-line-3");
  const dragTimeline = await timelineSnapshot();
  const dragDelta = round(line3ClipAfterDrag.start - line3ClipBefore.start, 3);
  const dragWordsOk =
    line3AfterDrag &&
    line3Before.words.every(
      (word, index) =>
        near(line3AfterDrag.words[index].start, round(word.start + dragDelta, 3), 0.0015) &&
        near(line3AfterDrag.words[index].end, round(word.end + dragDelta, 3), 0.0015),
    );
  const dragDomClip = dragTimeline.clips.find((clip) => clip.id === line3ClipId);
  result.observed.dragLinked = {
    ok: dragWait.ok,
    pixelDx: DRAG_DX,
    expectedDelta: 2.5,
    clipDelta: dragDelta,
    before: { clip: line3ClipBefore, line: line3Before },
    after: { clip: line3ClipAfterDrag, line: line3AfterDrag },
    wordsOk: dragWordsOk,
    lineStartEqClipStart: near(line3AfterDrag?.start ?? NaN, line3ClipAfterDrag?.start ?? NaN, 0.0005),
    domClip: dragDomClip,
    line2Untouched: JSON.stringify(getLine(dragState?.lyrics, "qa-line-2")) === JSON.stringify(getLine(baseLyrics, "qa-line-2")),
  };
  check(
    "drag linked text clip +90px (+2.5 s) shifts line and all words by same ms delta, clip/line aligned, other lines untouched",
    dragWait.ok &&
      near(dragDelta, 2.5, 0.03) &&
      dragWordsOk &&
      near(line3AfterDrag.start, line3ClipAfterDrag.start, 0.0005) &&
      near(line3AfterDrag.end, round(line3AfterDrag.start + (line3Before.end - line3Before.start), 3), 0.002) &&
      getLine(dragState.lyrics, "qa-line-2").start === 4.125 &&
      dragDomClip?.linked === true &&
      near(parseFloat(dragDomClip?.left ?? "NaN"), round(line3ClipAfterDrag.start * QA_ZOOM, 2), 1),
    result.observed.dragLinked,
  );
  const undoDrag = await undoToState(isBase);
  check("undo restores linked clip + line after drag", undoDrag.ok, { steps: undoDrag.steps });
  const redoDrag = await redoOnce();
  const redoDragClip = clipForLine(redoDrag, "qa-line-3");
  check(
    "redo reapplies linked clip drag",
    redoDragClip && near(redoDragClip.start, line3ClipAfterDrag.start, 0.0005) && near(getLine(redoDrag.lyrics, "qa-line-3").start, line3ClipAfterDrag.start, 0.0005),
    { redoClipStart: redoDragClip?.start ?? null, expected: line3ClipAfterDrag.start },
  );
  const undoDrag2 = await undoToState(isBase);
  check("undo after redo returns to base", undoDrag2.ok, { steps: undoDrag2.steps });

  // trim linked clip (line 2) right handle +36px = +1.0 s
  phase = "timeline-trim";
  const line2BeforeTrim = getLine(baseLyrics, "qa-line-2");
  const line2ClipBeforeTrim = clipForLine(baseDoc, "qa-line-2");
  const trimHandle = page.locator(`.tl-clip[data-clip-id="${line2ClipBeforeTrim.id}"] .tl-trim-right`);
  const trimBox = await trimHandle.boundingBox();
  const trimX = Math.round(trimBox.x + trimBox.width / 2);
  const trimY = Math.round(trimBox.y + trimBox.height / 2);
  const TRIM_DX = 36; // +1.0 s at zoom 36
  await page.mouse.move(trimX, trimY);
  await page.mouse.down();
  await page.mouse.move(trimX + TRIM_DX, trimY, { steps: 12 });
  await sleep(90);
  await page.mouse.up();
  const trimWait = await waitState((summary) => (clipForLine(summary, "qa-line-2")?.duration ?? 0) > 3, 4000);
  const trimState = trimWait.state;
  const line2AfterTrim = getLine(trimState?.lyrics, "qa-line-2");
  const line2ClipAfterTrim = clipForLine(trimState, "qa-line-2");
  const trimTimeline = await timelineSnapshot();
  const oldSpan = line2BeforeTrim.end - line2BeforeTrim.start;
  const newSpan = line2AfterTrim ? line2AfterTrim.end - line2AfterTrim.start : 0;
  const expectedTrimWords = line2BeforeTrim.words.map((word) => ({
    text: word.text,
    start: round(line2BeforeTrim.start + ((word.start - line2BeforeTrim.start) / oldSpan) * newSpan, 3),
    end: round(line2BeforeTrim.start + ((word.end - line2BeforeTrim.start) / oldSpan) * newSpan, 3),
  }));
  const trimWordsOk =
    line2AfterTrim &&
    line2AfterTrim.words.length === expectedTrimWords.length &&
    line2AfterTrim.words.every((word, index) => near(word.start, expectedTrimWords[index].start, 0.0015) && near(word.end, expectedTrimWords[index].end, 0.0015));
  result.observed.trimLinked = {
    ok: trimWait.ok,
    pixelDx: TRIM_DX,
    before: { clip: line2ClipBeforeTrim, line: line2BeforeTrim },
    after: { clip: line2ClipAfterTrim, line: line2AfterTrim },
    expectedWords: expectedTrimWords,
    wordsOk: trimWordsOk,
    domWidth: trimTimeline.clips.find((clip) => clip.id === line2ClipBeforeTrim.id)?.width ?? null,
    startUnchanged: line2AfterTrim ? near(line2AfterTrim.start, line2BeforeTrim.start, 0.0005) : false,
    endEqClipEnd: line2AfterTrim && line2ClipAfterTrim ? near(line2AfterTrim.end, line2ClipAfterTrim.start + line2ClipAfterTrim.duration, 0.0005) : false,
  };
  check(
    "trim linked clip right handle +36px (+1.0 s): duration grows ~3.25, words rescale proportionally, start unchanged",
    trimWait.ok &&
      near(line2ClipAfterTrim.duration, 3.25, 0.03) &&
      near(line2AfterTrim.end, line2ClipAfterTrim.start + line2ClipAfterTrim.duration, 0.001) &&
      near(line2AfterTrim.start, line2BeforeTrim.start, 0.0005) &&
      trimWordsOk &&
      near(parseFloat(trimTimeline.clips.find((clip) => clip.id === line2ClipBeforeTrim.id)?.width ?? "NaN"), round(line2ClipAfterTrim.duration * QA_ZOOM, 2), 1),
    result.observed.trimLinked,
  );
  await page.screenshot({ path: SHOTS.linked });
  result.screenshots.linked = SHOTS.linked;
  const undoTrim = await undoToState(isBase);
  check("undo restores base after linked clip trim", undoTrim.ok, { steps: undoTrim.steps });

  // split + copy/paste unlink
  phase = "timeline-split-paste";
  await page.locator(`.tl-clip[data-clip-id="${line2ClipBeforeTrim.id}"]`).click();
  await sleep(160);
  const splitSeek = await seekByRuler(5.25);
  await page.locator(".tl-time").click();
  await page.keyboard.press("s");
  const splitClipWait = await waitState((summary) => summary.clips.filter((clip) => clip.kind === "text").length === 4, 4000);
  const splitClipState = splitClipWait.state;
  const leftClip = splitClipState?.clips.find((clip) => clip.lyricLineId === "qa-line-2") ?? null;
  const rightClip = splitClipState?.clips.find((clip) => clip.kind === "text" && !clip.lyricLineId && near(clip.start, splitSeek.seconds, 0.05)) ?? null;
  const splitClipDom = await timelineSnapshot();
  result.observed.splitClip = {
    ok: splitClipWait.ok,
    splitTime: splitSeek.time,
    left: leftClip,
    right: rightClip,
    linkedCount: linkedClips(splitClipState).length,
    textClips: splitClipDom.counts.text,
    domLinked: splitClipDom.counts.linked,
    lyricsUnchanged: lyricsEqual(splitClipState?.lyrics, baseLyrics),
  };
  check(
    "Split linked text clip at playhead (~5.250): left keeps lyricLineId, right copy unlinked, lyrics unchanged",
    splitClipWait.ok &&
      near(splitSeek.seconds, 5.25, 0.03) &&
      leftClip &&
      near(leftClip.start, 4.125, 0.001) &&
      near(leftClip.start + leftClip.duration, splitSeek.seconds, 0.01) &&
      rightClip &&
      rightClip.lyricLineId === null &&
      near(rightClip.start, splitSeek.seconds, 0.01) &&
      near(rightClip.duration, 6.375 - splitSeek.seconds, 0.01) &&
      linkedClips(splitClipState).length === 3 &&
      splitClipDom.counts.text === 4 &&
      splitClipDom.counts.linked === 3 &&
      lyricsEqual(splitClipState.lyrics, baseLyrics),
    result.observed.splitClip,
  );
  await page.locator(`.tl-clip[data-clip-id="${line2ClipBeforeTrim.id}"]`).click();
  await sleep(120);
  await page.locator(".tl-time").click();
  await page.keyboard.press("Control+c");
  await sleep(120);
  const pasteSeek = await seekByRuler(20);
  await page.locator(".tl-time").click();
  await page.keyboard.press("Control+v");
  const pasteClipWait = await waitState((summary) => summary.clips.filter((clip) => clip.kind === "text").length === 5, 4000);
  const pasteClipState = pasteClipWait.state;
  const pastedClip = pasteClipState?.clips.find((clip) => clip.kind === "text" && near(clip.start, pasteSeek.seconds, 0.05)) ?? null;
  const pasteDom = await timelineSnapshot();
  result.observed.pasteClip = {
    ok: pasteClipWait.ok,
    pasteTime: pasteSeek.time,
    pasted: pastedClip,
    linkedCount: linkedClips(pasteClipState).length,
    textClips: pasteDom.counts.text,
    domLinked: pasteDom.counts.linked,
    linkedIds: linkedClips(pasteClipState).map((clip) => clip.id),
  };
  check(
    "Copy linked clip + paste at ~20.000 creates an unlinked copy (no lyricLineId, no linked class), lyrics untouched",
    pasteClipWait.ok &&
      near(pasteSeek.seconds, 20, 0.03) &&
      pastedClip &&
      pastedClip.lyricLineId === null &&
      near(pastedClip.start, pasteSeek.seconds, 0.01) &&
      near(pastedClip.duration, leftClip.duration, 0.001) &&
      linkedClips(pasteClipState).length === 3 &&
      pasteDom.counts.text === 5 &&
      pasteDom.counts.linked === 3 &&
      pasteDom.clips.find((clip) => clip.id === pastedClip.id)?.linked === false &&
      lyricsEqual(pasteClipState.lyrics, baseLyrics),
    result.observed.pasteClip,
  );
  const undoAllClip = await undoToState(isBase);
  check("undo restores base after clip split + paste (2 steps)", undoAllClip.ok, { steps: undoAllClip.steps, clips: undoAllClip.state?.clips?.length });

  // ------------------------------------------------------- overlap validation
  phase = "overlap-validation";
  await page.locator(".lyr-tab").filter({ hasText: "Строки" }).click();
  await sleep(180);
  await clickLineItem("qa-line-1");
  await clickWordRow("так");
  await fillInputAndCommit(page.locator('.lyr-word-row input[aria-label="Начало так"]'), "1.400");
  const wordOverlapWait = await waitState((summary) => getLine(summary.lyrics, "qa-line-1")?.words?.[1]?.start === 1.4);
  const wordOverlapPanel = await panelSnapshot();
  const wordOverlapState = wordOverlapWait.state;
  result.observed.wordOverlap = {
    ok: wordOverlapWait.ok,
    issueChip: wordOverlapPanel.issueChip,
    issueChipTitle: wordOverlapPanel.issueChipTitle,
    okChip: wordOverlapPanel.okChip,
    issuesCard: wordOverlapPanel.issuesCard,
    lines: wordOverlapPanel.lines,
    line: getLine(wordOverlapState?.lyrics, "qa-line-1"),
  };
  check(
    "Word overlap validation: chip «Проблемы: 1», warning message, line marked has-issue",
    wordOverlapWait.ok &&
      /Проблемы:\s*1/.test(wordOverlapPanel.issueChip ?? "") &&
      (wordOverlapPanel.issuesCard?.title ?? "").startsWith("Проверка ·") &&
      wordOverlapPanel.issuesCard.lines.some((line) => line.includes("Слова «Я» и «так» перекрываются")) &&
      wordOverlapPanel.lines[0].hasIssue === true &&
      wordOverlapPanel.okChip === null,
    result.observed.wordOverlap,
  );
  await clickLineItem("qa-line-2");
  await clickWordRow("Бегать");
  await fillInputAndCommit(page.locator('.lyr-word-row input[aria-label="Начало Бегать"]'), "2.000");
  const lineOverlapWait = await waitState((summary) => getLine(summary.lyrics, "qa-line-2")?.start === 2);
  const lineOverlapPanel = await panelSnapshot();
  const lineOverlapState = lineOverlapWait.state;
  result.observed.lineOverlap = {
    ok: lineOverlapWait.ok,
    issueChip: lineOverlapPanel.issueChip,
    issueChipTitle: lineOverlapPanel.issueChipTitle,
    issuesCard: lineOverlapPanel.issuesCard,
    lines: lineOverlapPanel.lines,
    line2: getLine(lineOverlapState?.lyrics, "qa-line-2"),
  };
  check(
    "Line overlap validation: second overlap detected, line-level overlap warning shown, chip count 2",
    lineOverlapWait.ok &&
      /Проблемы:\s*2/.test(lineOverlapPanel.issueChip ?? "") &&
      (lineOverlapPanel.issueChipTitle ?? "").includes("перекрываются") &&
      lineOverlapPanel.issuesCard.lines.some((line) => /Строки «.*» и «.*» перекрываются/.test(line)) &&
      lineOverlapPanel.lines[1].hasIssue === true &&
      lineOverlapPanel.lines[0].hasIssue === true,
    result.observed.lineOverlap,
  );
  const undoOverlap = await undoToState(isBase);
  const cleanPanel = await panelSnapshot();
  result.observed.overlapCleared = { undoOk: undoOverlap.ok, chip: cleanPanel.issueChip, okChip: cleanPanel.okChip, hasIssueLines: cleanPanel.lines.filter((line) => line.hasIssue).length };
  check(
    "Undo clears overlap warnings (OK chip, no has-issue lines)",
    undoOverlap.ok && cleanPanel.issueChip === null && cleanPanel.okChip === "OK" && cleanPanel.lines.every((line) => !line.hasIssue),
    result.observed.overlapCleared,
  );

  await clickLineItem("qa-line-2");
  await clickWordRow("по");
  await fillInputAndCommit(page.locator('.lyr-word-row input[aria-label="Конец по"]'), "4.875");
  const zeroWait = await waitState((summary) => getLine(summary.lyrics, "qa-line-2")?.words?.[1]?.end === 4.875);
  const zeroPanel = await panelSnapshot();
  result.observed.zeroDuration = { ok: zeroWait.ok, issueChip: zeroPanel.issueChip, issuesCard: zeroPanel.issuesCard };
  check(
    "Zero-duration word validation message shown",
    zeroWait.ok &&
      zeroPanel.issuesCard?.lines.some((line) => line.includes("Слово «по» без длительности")) &&
      /Проблемы:\s*1/.test(zeroPanel.issueChip ?? ""),
    result.observed.zeroDuration,
  );
  await undoToState(isBase);
  await clickLineItem("qa-line-1");
  await clickWordRow("Я");
  await fillInputAndCommit(page.locator('.lyr-word-row input[aria-label="Слово Я"]'), "");
  await sleep(280);
  const emptyState = summarizeState(await readState());
  const emptyPanel = await panelSnapshot();
  result.observed.emptyText = {
    wordText: getLine(emptyState.lyrics, "qa-line-1")?.words?.[0]?.text ?? null,
    lineText: getLine(emptyState.lyrics, "qa-line-1")?.text ?? null,
    issueChip: emptyPanel.issueChip,
    issuesCard: emptyPanel.issuesCard,
  };
  check(
    "Empty word text validation message shown",
    getLine(emptyState.lyrics, "qa-line-1")?.words?.[0]?.text === "" &&
      /Проблемы:\s*1/.test(emptyPanel.issueChip ?? "") &&
      emptyPanel.issuesCard?.lines.some((line) => line.includes("Пустой текст слова")),
    result.observed.emptyText,
  );
  const undoEmpty = await undoToState(isBase);
  check("undo restores base after validation edits", undoEmpty.ok, { steps: undoEmpty.steps });

  // ---------------------------------------------------------------- export
  phase = "export";
  const invokeDescriptor = await page.evaluate(() => {
    const descriptor = Object.getOwnPropertyDescriptor(window.__TAURI_INTERNALS__ ?? {}, "invoke");
    return { writable: descriptor?.writable ?? null, configurable: descriptor?.configurable ?? null };
  });
  const tauriExportButtons = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".lyr-export")).map((button) => ({
      text: button.textContent.trim(),
      title: button.title,
      disabled: button.disabled,
    })),
  );
  check(
    "Tauri export toolbar: LRC/SRT/JSON/CSV buttons enabled with format titles",
    tauriExportButtons.length === 4 &&
      tauriExportButtons.map((button) => button.text).join(",") === "LRC,SRT,JSON,CSV" &&
      tauriExportButtons.every((button) => button.disabled === false && button.title === `Экспорт ${button.text}`),
    tauriExportButtons,
  );

  // Headless Edge in browser mode (isTauri() === false) against the same dev
  // server: verifies the canonical «Пример JSON» button and the four export
  // generators/downloads through the real UI. The native Windows save dialog
  // cannot surface in this non-interactive desktop session (a standalone WinForms
  // SaveFileDialog also creates no visible window here), so the Tauri save dialog
  // itself is not clickable; write_text_file is verified separately below with
  // the generated payloads.
  const exampleDoc = {
    version: 1,
    language: "ru",
    lines: [
      {
        id: "import-line-0",
        text: "Я так хочу",
        start: 12.48,
        end: 14.02,
        words: [
          { id: "import-w-0-0", text: "Я", start: 12.48, end: 12.64 },
          { id: "import-w-0-1", text: "так", start: 12.64, end: 13.1 },
          { id: "import-w-0-2", text: "хочу", start: 13.1, end: 14.02 },
        ],
      },
      {
        id: "import-line-1",
        text: "Бегать по краю",
        start: 14.3,
        end: 15.9,
        words: [
          { id: "import-w-1-0", text: "Бегать", start: 14.3, end: 14.98 },
          { id: "import-w-1-1", text: "по", start: 14.98, end: 15.18 },
          { id: "import-w-1-2", text: "краю", start: 15.18, end: 15.9 },
        ],
      },
    ],
  };
  const browserExports = {};
  const browserErrors = [];
  let browserExample = null;
  let edgeBrowser = null;
  try {
    edgeBrowser = await chromium.launch({ channel: "msedge", headless: true });
    const context = await edgeBrowser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const bpage = await context.newPage();
    bpage.on("console", (message) => {
      if (message.type() === "error") {
        browserErrors.push({ kind: "console", text: message.text() });
      }
    });
    bpage.on("pageerror", (error) => browserErrors.push({ kind: "pageerror", text: String(error) }));
    await bpage.goto("http://localhost:1430/", { waitUntil: "domcontentloaded" });
    await bpage.locator(".timings-trigger").click();
    await bpage.locator(".lyr-panel").waitFor({ state: "visible", timeout: 20000 });
    await sleep(500);
    await bpage.locator(".lyr-head-actions .lyr-btn").filter({ hasText: "Импорт" }).first().click();
    await bpage.locator(".lyr-import-dialog").waitFor({ state: "visible", timeout: 5000 });
    await bpage.locator(".lyr-import-example").click();
    await sleep(320);
    const exampleDialog = await bpage.evaluate(() => {
      const dialog = document.querySelector(".lyr-import-dialog");
      const normText = (text) => (text ? String(text).replace(/\s+/g, " ").trim() : null);
      return {
        isTauri: "__TAURI_INTERNALS__" in window,
        filename: normText(dialog.querySelector(".lyr-import-filename")?.textContent),
        badge: normText(dialog.querySelector(".lyr-import-summary .lyr-badge")?.textContent),
        counts: normText(dialog.querySelector(".lyr-import-counts")?.textContent),
        previewLines: Array.from(dialog.querySelectorAll(".lyr-import-preview .lyr-import-line")).map((el) => normText(el.textContent)),
        applyDisabled: dialog.querySelector(".lyr-import-apply")?.disabled ?? null,
        textareaLength: dialog.querySelector(".lyr-import-textarea")?.value.length ?? 0,
      };
    });
    await bpage.locator(".lyr-import-apply").click();
    await sleep(450);
    const examplePanel = await bpage.evaluate(() => ({
      lines: Array.from(document.querySelectorAll(".lyr-line-item")).map((el) => ({
        text: el.querySelector(".lyr-line-text")?.textContent?.trim() ?? null,
        meta: el.querySelector(".lyr-line-meta")?.textContent ?? null,
      })),
      status: document.querySelector(".lyr-status")?.textContent?.trim() ?? null,
      words: Array.from(document.querySelectorAll(".lyr-word-row")).map((row) =>
        Array.from(row.querySelectorAll("input")).map((input) => input.value),
      ),
    }));
    browserExample = { dialog: exampleDialog, panel: examplePanel };
    for (const format of ["lrc", "srt", "json", "csv"]) {
      const [download] = await Promise.all([
        bpage.waitForEvent("download", { timeout: 8000 }),
        bpage.locator(".lyr-export").filter({ hasText: format.toUpperCase() }).click(),
      ]);
      const downloadPath = await download.path();
      const content = downloadPath ? await readFile(downloadPath, "utf8") : null;
      await sleep(120);
      const statusText = await bpage.locator(".lyr-status").innerText().catch(() => null);
      browserExports[format] = { suggested: download.suggestedFilename(), content, statusText };
    }
  } finally {
    if (edgeBrowser) {
      await edgeBrowser.close().catch(() => {});
    }
  }

  const expectedExample = {
    lrc: expectedLrc(exampleDoc),
    srt: expectedSrt(exampleDoc),
    json: expectedJson(exampleDoc),
    csv: expectedCsv(exampleDoc),
  };
  check(
    "«Пример JSON» canonical sample button: 2 lines / 6 words preview, apply creates 2 lines and 6 words",
    browserExample?.dialog?.isTauri === false &&
      browserExample.dialog.filename === "файл не выбран" &&
      browserExample.dialog.badge === "JSON" &&
      browserExample.dialog.counts === "Строк: 2 · Слов: 6" &&
      browserExample.dialog.previewLines.length === 2 &&
      browserExample.dialog.previewLines[0].includes("00:12.480 — 00:14.020") &&
      browserExample.dialog.previewLines[0].includes("Я так хочу") &&
      browserExample.dialog.previewLines[1].includes("00:14.300 — 00:15.900") &&
      browserExample.dialog.previewLines[1].includes("Бегать по краю") &&
      browserExample.dialog.applyDisabled === false &&
      browserExample.panel.lines.length === 2 &&
      browserExample.panel.lines[0].meta === "00:12.480" &&
      browserExample.panel.lines[1].meta === "00:14.300" &&
      browserExample.panel.words.length === 3 &&
      browserExample.panel.words[0].join("|") === "Я|00:12.480|00:12.640" &&
      browserExample.panel.words[2].join("|") === "хочу|00:13.100|00:14.020",
    browserExample,
  );
  const exportOk = (format) =>
    browserExports[format]?.suggested === `timings.${format}` &&
    browserExports[format]?.content === expectedExample[format] &&
    browserExports[format]?.statusText === `Экспортировано: timings.${format}`;
  result.observed.export = {
    invokeDescriptor,
    tauriExportButtons,
    browser: {
      example: browserExample,
      exports: browserExports,
      errors: browserErrors,
      expected: expectedExample,
    },
  };
  check(
    "Browser export LRC: status «Экспортировано», [mm:ss.mmm] lines match canonical millisecond timings (12.480, 14.300)",
    exportOk("lrc") && browserExports.lrc.content.includes("[00:12.480]Я так хочу\n[00:14.300]Бегать по краю\n"),
    { result: browserExports.lrc, expected: expectedExample.lrc },
  );
  check(
    "Browser export SRT: hh:mm:ss,mmm blocks match (00:00:12,480 --> 00:00:14,020)",
    exportOk("srt") && browserExports.srt.content.includes("1\n00:00:12,480 --> 00:00:14,020\nЯ так хочу\n"),
    { result: browserExports.srt, expected: expectedExample.srt },
  );
  check(
    "Browser export JSON: canonical schema round-trips text/timings exactly",
    exportOk("json") && (() => {
      try {
        const parsed = JSON.parse(browserExports.json.content);
        return parsed.version === 1 && parsed.language === "ru" && parsed.lines.length === 2 && parsed.lines[1].words[2].end === 15.9;
      } catch {
        return false;
      }
    })(),
    { result: browserExports.json, expected: expectedExample.json },
  );
  check(
    "Browser export CSV: header + 6 word rows with mm:ss.mmm match",
    exportOk("csv") && browserExports.csv.content.includes("line,word,start,end\n1,Я,00:12.480,00:12.640\n"),
    { result: browserExports.csv, expected: expectedExample.csv },
  );

  // Tauri write_text_file command with the generated payloads
  const writeChecks = {};
  for (const format of ["lrc", "srt", "json", "csv"]) {
    const target = path.join(EXPORT_DIR, `tauri-timings.${format}`);
    await rm(target, { force: true });
    const payload = expectedExample[format];
    let invoked = null;
    let error = null;
    try {
      invoked = await page.evaluate(
        async ({ path: filePath, contents }) => window.__TAURI_INTERNALS__.invoke("write_text_file", { path: filePath, contents }),
        { path: target, contents: payload },
      );
    } catch (invokeError) {
      error = String(invokeError);
    }
    let written = null;
    let bytes = 0;
    try {
      written = await readFile(target, "utf8");
      bytes = (await stat(target)).size;
    } catch {
      written = null;
    }
    writeChecks[format] = { target, invoked, error, bytes, equal: written === payload };
  }
  result.observed.export.tauriWrite = writeChecks;
  check(
    "Tauri write_text_file writes exact exported LRC/SRT/JSON/CSV payloads to disk",
    Object.entries(writeChecks).every(([format, entry]) => entry.equal && entry.bytes === Buffer.byteLength(expectedExample[format], "utf8") && entry.invoked && !entry.error),
    writeChecks,
  );

  // ------------------------------------------------------------ persistence
  phase = "persistence";
  const isBaseNow3 = await undoToState(isBase);
  await clickLineItem("qa-line-1");
  await clickWordRow("хочу");
  await fillInputAndCommit(page.locator('.lyr-word-row input[aria-label="Конец хочу"]'), "2.512");
  const persistEdit1 = await waitState((summary) => getLine(summary.lyrics, "qa-line-1")?.end === 2.512);
  await clickLineItem("qa-line-2");
  await clickWordRow("по");
  await fillInputAndCommit(page.locator('.lyr-word-row input[aria-label="Начало по"]'), "4.900");
  const persistEdit2 = await waitState((summary) => getLine(summary.lyrics, "qa-line-2")?.words?.[1]?.start === 4.9);
  const persistedExpected = persistEdit2.state;
  await sleep(800);
  const stateBeforeReload = summarizeState(await readState());
  const projectsDir = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("projects_directory"));
  const autosavePath = path.join(projectsDir, "autosave.json");
  let autosaveFileBytes = 0;
  let autosaveHasLyrics = false;
  let autosaveLinked = 0;
  try {
    const raw = await readFile(autosavePath, "utf8");
    autosaveFileBytes = raw.length;
    const parsed = JSON.parse(raw);
    autosaveHasLyrics = lyricsEqual(parsed?.timeline?.lyrics, persistedExpected.lyrics);
    autosaveLinked = (parsed?.timeline?.clips ?? []).filter((clip) => clip.lyricLineId).length;
  } catch (error) {
    autosaveHasLyrics = false;
  }
  const timelineBeforeReload = await timelineSnapshot();
  const panelBeforeReload = await panelSnapshot();
  result.observed.persistence = {
    baseOk: isBaseNow3.ok,
    edit1Ok: persistEdit1.ok,
    edit2Ok: persistEdit2.ok,
    autosavePath,
    autosaveFileBytes,
    autosaveHasLyrics,
    autosaveLinked,
    before: {
      lyrics: persistedExpected.lyrics,
      clips: persistedExpected.clips,
      domTextClips: timelineBeforeReload.counts.text,
      domLinked: timelineBeforeReload.counts.linked,
      panelWords: panelBeforeReload.words,
    },
  };
  check(
    "distinctive edits persisted to autosave.json (2.512 end, 4.900 start) with 3 linked clips",
    persistEdit1.ok && persistEdit2.ok && autosaveHasLyrics && autosaveLinked === 3 && autosaveFileBytes > 0,
    { autosavePath, autosaveFileBytes, autosaveHasLyrics, autosaveLinked, edit1: persistEdit1.ok, edit2: persistEdit2.ok },
  );

  const lyxFile = path.join(TEMP_QA, "stage5-roundtrip.lyrx");
  const roundtrip = await page.evaluate(
    async ({ target }) => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const state = await invoke("load_project_state");
      const saved = await invoke("save_project_to", { path: target, state });
      const loaded = await invoke("load_project_from", { path: target });
      return { saved, loaded };
    },
    { target: lyxFile },
  );
  const roundtripSummary = summarizeState(roundtrip.loaded);
  result.observed.roundtrip = {
    saved: roundtrip.saved,
    lyricsEqual: lyricsEqual(roundtripSummary.lyrics, persistedExpected.lyrics),
    linkedCount: linkedClips(roundtripSummary).length,
  };
  check(
    "save_project_to + load_project_from roundtrip keeps lyrics and linked clips",
    lyricsEqual(roundtripSummary.lyrics, persistedExpected.lyrics) &&
      linkedClips(roundtripSummary).length === 3 &&
      lyricsEqual(roundtripSummary.lyrics, stateBeforeReload.lyrics),
    result.observed.roundtrip,
  );
  await rm(lyxFile, { force: true }).catch(() => {});
  await rm(`${lyxFile}.bak`, { force: true }).catch(() => {});

  await page.reload({ timeout: 20000 }).catch(() => {});
  await page.locator(`.tl-clip.audio[data-clip-id="${CLIP_ID}"]`).waitFor({ state: "visible", timeout: 25000 });
  await ensureLyricsPanelOpen();
  await sleep(1000);
  const afterReloadState = summarizeState(await readState());
  const afterReloadTimeline = await timelineSnapshot();
  const afterReloadPanel = await panelSnapshot();
  const clipsMatch = JSON.stringify(afterReloadState.clips.map(clipSig)) === JSON.stringify(persistedExpected.clips.map(clipSig));
  const lyricsMatch = lyricsEqual(afterReloadState.lyrics, persistedExpected.lyrics);
  const wordRowsLine1 = afterReloadPanel.words;
  await clickLineItem("qa-line-2");
  await sleep(220);
  const line2PanelAfterReload = await panelSnapshot();
  result.observed.persistence.afterReload = {
    lyricsMatch,
    clipsMatch,
    lines: afterReloadState.lyrics?.lines?.length ?? null,
    words: afterReloadState.lyrics?.lines?.reduce((count, line) => count + line.words.length, 0) ?? null,
    linkedClips: linkedClips(afterReloadState).length,
    domCounts: afterReloadTimeline.counts,
    domClipPositions: afterReloadTimeline.clips.filter((clip) => clip.kind === "text").map((clip) => ({ id: clip.id, left: clip.left, width: clip.width, linked: clip.linked, selected: clip.selected })),
    panelLines: afterReloadPanel.lines,
    wordRowsLine1,
    line2Words: line2PanelAfterReload.words,
    panelHidden: afterReloadPanel.panel.hidden,
    okChip: afterReloadPanel.okChip,
    issueChip: afterReloadPanel.issueChip,
    timelineBefore: timelineBeforeReload.counts,
  };
  check(
    "reload: lyrics lines/words/timings and linked clips persist identically (no data loss)",
    lyricsMatch &&
      clipsMatch &&
      afterReloadState.lyrics.lines.length === 3 &&
      afterReloadState.lyrics.lines.reduce((count, line) => count + line.words.length, 0) === 9 &&
      linkedClips(afterReloadState).length === 3 &&
      afterReloadTimeline.counts.text === 3 &&
      afterReloadTimeline.counts.linked === 3 &&
      afterReloadPanel.lineCount === 3 &&
      afterReloadPanel.panel.hidden === false &&
      afterReloadPanel.okChip === "OK",
    { lyricsMatch, clipsMatch, counts: afterReloadTimeline.counts, panelLines: afterReloadPanel.lines.length },
  );
  check(
    "reload: DOM shows persisted 00:02.512 end on line 1 and 00:04.900 start on line 2; all text clips linked",
    wordRowsLine1[2]?.end === "00:02.512" &&
      line2PanelAfterReload.words[1]?.start === "00:04.900" &&
      afterReloadTimeline.clips.filter((clip) => clip.kind === "text").every((clip) => clip.linked && clip.title === "Связан со строкой текста"),
    { row: wordRowsLine1, line2: line2PanelAfterReload.words, domClips: afterReloadTimeline.clips.filter((clip) => clip.kind === "text") },
  );

  // ------------------------------------------------------------- screenshots
  phase = "screenshots";
  await clickLineItem("qa-line-2");
  await seekByRuler(4.912);
  await sleep(280);
  await page.screenshot({ path: SHOTS.main });
  result.screenshots.main = SHOTS.main;
  const shotPanel = await panelSnapshot();
  const shotTimeline = await timelineSnapshot();
  result.observed.mainShot = {
    panel: shotPanel.panel.rect,
    selectedLine: shotPanel.lines.findIndex((line) => line.selected),
    selectedClip: shotTimeline.clips.filter((clip) => clip.selected).map((clip) => ({ id: clip.id, linked: clip.linked })),
  };
} catch (error) {
  fatal = error;
  result.fatal = String(error?.stack ?? error);
  process.stderr.write(`[FATAL] ${result.fatal}\n`);
} finally {
  if (baseline) {
    phase = "restore";
    try {
      const restoreState = baseline.state ?? { version: 1, media: [], timeline: null, favorites: [], banned: [], timings: null };
      await page.evaluate(async (state) => {
        await window.__TAURI_INTERNALS__.invoke("save_project_state", { state });
      }, restoreState);
      await page.reload({ timeout: 20000 }).catch(() => {});
      await page.locator(".tl-timeline").waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
      await sleep(1200);
      const restored = await readState();
      const restoredSummary = restored ? summarizeState(restored) : null;
      const baselineSummary = baseline.state ? summarizeState(baseline.state) : null;
      result.observed.restored = {
        media: restoredSummary?.mediaCount ?? 0,
        clips: restoredSummary?.clips?.length ?? 0,
        lyricsLines: restoredSummary?.lyrics?.lines?.length ?? 0,
        hasTimeline: restoredSummary?.hasTimeline ?? false,
        baselineMedia: baselineSummary?.mediaCount ?? 0,
        baselineClips: baselineSummary?.clips?.length ?? 0,
        baselineLyricsLines: baselineSummary?.lyrics?.lines?.length ?? 0,
        baselineHasTimeline: baselineSummary?.hasTimeline ?? false,
      };
      check(
        "baseline project state restored after QA",
        result.observed.restored.media === result.observed.restored.baselineMedia &&
          result.observed.restored.clips === result.observed.restored.baselineClips &&
          result.observed.restored.lyricsLines === result.observed.restored.baselineLyricsLines &&
          result.observed.restored.hasTimeline === result.observed.restored.baselineHasTimeline,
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
result.allPassed = !fatal && checks.every((entry) => entry.pass) && errors.length === 0;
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
