/**
 * Stage 5 QA — layout probe for the lyrics panel at the minimum window size
 * (1440×900, DPR 1). Runs headless Edge against the Vite dev server (browser
 * mode, same DOM/CSS as the Tauri window) and records two UI layout defects
 * found during QA:
 *   1. Header overflow pushes the collapse chevron outside the panel once
 *      lyrics/status are present (only a ~7px sliver remains clickable).
 *   2. The word table shows only one word row at a time for a 3-word line
 *      (23px scroll viewport vs 80px content) because the editor column
 *      wraps two tool rows.
 *
 * Precondition: dev server reachable at LYREE_QA_URL (default
 * http://localhost:1430/; start `scripts\tauri.cmd dev --config …`).
 * Writes evidence screenshots docs/qa/stage-5-header-clipped.png and
 * docs/qa/stage-5-word-table-1row.png.
 */
import { chromium } from "playwright-core";
import path from "node:path";

const URL = process.env.LYREE_QA_URL ?? "http://localhost:1430/";
const SAMPLE = path.resolve("docs/samples/stage5-lyrics.json");
const SHOT_HEADER = path.resolve("docs/qa/stage-5-header-clipped.png");
const SHOT_WORDS = path.resolve("docs/qa/stage-5-word-table-1row.png");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
page.on("pageerror", (error) => errors.push(String(error)));

const measure = () =>
  page.evaluate(() => {
    const q = (selector) => document.querySelector(selector);
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: Math.round(r.left * 10) / 10,
        right: Math.round(r.right * 10) / 10,
        top: Math.round(r.top * 10) / 10,
        bottom: Math.round(r.bottom * 10) / 10,
        width: Math.round(r.width * 10) / 10,
        height: Math.round(r.height * 10) / 10,
      };
    };
    const panel = q(".lyr-panel");
    const head = q(".lyr-head");
    const collapse = q(".lyr-collapse");
    const status = q(".lyr-status");
    const actions = q(".lyr-head-actions");
    const wordScroll = q(".lyr-word-scroll");
    const editor = q(".lyr-editor");
    const rows = Array.from(document.querySelectorAll(".lyr-word-row"));
    const panelRect = rect(panel);
    const collapseRect = rect(collapse);
    const wsRect = wordScroll ? rect(wordScroll) : null;
    const rowMetrics = wsRect
      ? rows.map((row) => {
          const r = rect(row);
          const visible = Math.max(0, Math.min(r.bottom, wsRect.bottom) - Math.max(r.top, wsRect.top));
          return {
            text: row.querySelector('input[aria-label^="Слово "]')?.value ?? null,
            top: r.top,
            bottom: r.bottom,
            visibleHeight: Math.round(visible * 10) / 10,
            visibleFraction: Math.round((visible / r.height) * 100) / 100,
          };
        })
      : [];
    const hitCenter = collapseRect
      ? document.elementFromPoint((collapseRect.left + collapseRect.right) / 2, (collapseRect.top + collapseRect.bottom) / 2)
      : null;
    const hitInsidePanelEdge = collapseRect
      ? document.elementFromPoint(panelRect.right - 1, (collapseRect.top + collapseRect.bottom) / 2)
      : null;
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio },
      panel: panelRect,
      panelScroll: { clientWidth: panel.clientWidth, scrollWidth: panel.scrollWidth, clientHeight: panel.clientHeight, scrollHeight: panel.scrollHeight },
      head: head ? { rect: rect(head), clientWidth: head.clientWidth, scrollWidth: head.scrollWidth } : null,
      status: status ? { text: status.textContent, rect: rect(status), clientWidth: status.clientWidth, scrollWidth: status.scrollWidth } : null,
      actions: actions ? rect(actions) : null,
      collapse: collapseRect
        ? {
            rect: collapseRect,
            visibleWidthInsidePanel: Math.round(Math.max(0, Math.min(collapseRect.right, panelRect.right) - Math.max(collapseRect.left, panelRect.left)) * 10) / 10,
            centerInsidePanel: (collapseRect.left + collapseRect.right) / 2 <= panelRect.right,
            hitAtCenter: hitCenter ? `${hitCenter.tagName}.${String(hitCenter.className || "")}` : null,
            hitAtCenterIsCollapse: hitCenter === collapse || (hitCenter && collapse.contains(hitCenter)),
            hitAtPanelRightEdgeIsCollapse: hitInsidePanelEdge === collapse || (hitInsidePanelEdge && collapse.contains(hitInsidePanelEdge)),
          }
        : null,
      wordTable: wordScroll
        ? {
            editor: rect(editor),
            editorScrollHeight: editor.scrollHeight,
            editorClientHeight: editor.clientHeight,
            actionRow: rect(q(".lyr-action-row")),
            wordTools: rect(q(".lyr-word-tools")),
            scroll: wsRect,
            scrollContentHeight: wordScroll.scrollHeight,
            scrollClientHeight: wordScroll.clientHeight,
            scrollbarWidth: wordScroll.offsetWidth - wordScroll.clientWidth,
            overflowY: getComputedStyle(wordScroll).overflowY,
            rowCount: rows.length,
            rows: rowMetrics,
            mostlyVisibleRows: rowMetrics.filter((row) => row.visibleFraction >= 0.5).length,
            fullyVisibleRows: rowMetrics.filter((row) => row.visibleFraction >= 0.999).length,
          }
        : null,
    };
  });

const findings = [];
let emptyState = null;
let loadedState = null;
let manualCenterClickCollapsed = null;
try {
  await page.goto(URL, { waitUntil: "domcontentloaded" });
  await page.locator(".timings-trigger").click();
  await page.locator(".lyr-panel").waitFor({ state: "visible", timeout: 20000 });
  await sleep(600);
  emptyState = await measure();

  await page.locator(".lyr-head-actions .lyr-btn").filter({ hasText: "Импорт" }).first().click();
  await page.locator(".lyr-import-dialog").waitFor({ state: "visible", timeout: 5000 });
  await page.locator('.lyr-import-dialog input[type="file"]').setInputFiles(SAMPLE);
  await page.waitForFunction(() => document.querySelector(".lyr-import-summary .lyr-badge")?.textContent === "JSON", null, { timeout: 5000 });
  await page.locator(".lyr-import-apply").click();
  await page.waitForFunction(() => document.querySelectorAll(".lyr-line-item").length === 3, null, { timeout: 5000 });
  await sleep(450);
  loadedState = await measure();

  const loadedPanel = loadedState.panel;
  await page.screenshot({
    path: SHOT_HEADER,
    clip: { x: loadedPanel.left, y: loadedPanel.top, width: loadedPanel.width, height: loadedState.wordTable.scroll.bottom - loadedPanel.top + 6 },
  });
  const editor = loadedState.wordTable.editor;
  await page.screenshot({
    path: SHOT_WORDS,
    clip: { x: editor.left - 4, y: loadedState.wordTable.actionRow.top - 4, width: editor.width + 8, height: loadedState.wordTable.scroll.bottom - loadedState.wordTable.actionRow.top + 12 },
  });

  // Real mouse click at the geometric center of the collapse button.
  if (loadedState.collapse) {
    const c = loadedState.collapse.rect;
    await page.mouse.click((c.left + c.right) / 2, (c.top + c.bottom) / 2);
    await sleep(200);
    manualCenterClickCollapsed = await page.locator(".lyr-panel").evaluate((el) => el.classList.contains("is-hidden"));
  }

  if (loadedState.collapse && loadedState.collapse.visibleWidthInsidePanel < loadedState.collapse.rect.width * 0.5) {
    findings.push({
      id: "BUG-1",
      severity: "Minor",
      title: "Panel header overflows: collapse chevron is pushed outside the panel and clipped once lyrics are loaded",
      repro: "Open app at 1440×900 → Импорт → docs/samples/stage5-lyrics.json → Применить. Header shows title/tabs/OK/status/Импорт/Клипы/LRC/SRT/JSON/CSV and the «Свернуть» chevron disappears beyond the right panel edge.",
      observed: {
        panelRight: loadedState.panel.right,
        headClientWidth: loadedState.head.clientWidth,
        headScrollWidth: loadedState.head.scrollWidth,
        panelClientWidth: loadedState.panelScroll.clientWidth,
        panelScrollWidth: loadedState.panelScroll.scrollWidth,
        collapseRect: loadedState.collapse.rect,
        visibleWidthInsidePanel: loadedState.collapse.visibleWidthInsidePanel,
        hitAtCenter: loadedState.collapse.hitAtCenter,
        hitAtCenterIsCollapse: loadedState.collapse.hitAtCenterIsCollapse,
        manualCenterClickCollapsed,
        emptyState: {
          collapseVisibleWidthInsidePanel: emptyState.collapse?.visibleWidthInsidePanel,
          hitAtCenterIsCollapse: emptyState.collapse?.hitAtCenterIsCollapse,
        },
      },
      source: [
        "src/styles/app.css:3778-3789 (.lyr-panel fixed height + overflow:hidden)",
        "src/styles/app.css:3795-3803 (.lyr-head flex, no wrap)",
        "src/styles/app.css:3886-3892 (.lyr-head-actions margin-left:auto, no shrink limit)",
        "src/styles/app.css:3919-3928 (.lyr-collapse)",
        "src/features/lyrics/LyricsPanel.tsx:771-856 (header: title, tabs, OK/issue chip, status, 6 action buttons + collapse)",
      ],
    });
  }
  if (loadedState.wordTable.mostlyVisibleRows <= 1 && loadedState.wordTable.rowCount >= 3) {
    findings.push({
      id: "BUG-2",
      severity: "Major (usability)",
      title: "Word timing table collapses to a single visible word row at 1440×900; remaining words require scrolling a 23px viewport",
      repro: "Open app at 1440×900 → Импорт → docs/samples/stage5-lyrics.json → Применить. Editor for a 3-word line (e.g. «Я так хочу») shows only the first word row «Я»; «так» and «хочу» are below the 23px-tall scroll viewport (80px content, 0px scrollbar width).",
      observed: {
        editorWidth: loadedState.wordTable.editor.width,
        editorHeight: loadedState.wordTable.editor.height,
        actionRowHeight: loadedState.wordTable.actionRow.height,
        wordToolsHeight: loadedState.wordTable.wordTools.height,
        wordTableScrollHeight: loadedState.wordTable.scrollContentHeight,
        wordTableClientHeight: loadedState.wordTable.scrollClientHeight,
        scrollbarWidth: loadedState.wordTable.scrollbarWidth,
        rowCount: loadedState.wordTable.rowCount,
        mostlyVisibleRows: loadedState.wordTable.mostlyVisibleRows,
        fullyVisibleRows: loadedState.wordTable.fullyVisibleRows,
        rows: loadedState.wordTable.rows,
      },
      source: [
        "src/styles/app.css:3778-3784 (.lyr-panel height clamp(236px, 29vh, 256px))",
        "src/styles/app.css:3961-3968 (.lyr-lines-body 172px / 1fr / 194px → 326px editor at 1440px)",
        "src/styles/app.css:4061-4068 (.lyr-editor overflow:hidden)",
        "src/styles/app.css:4094-4101 (.lyr-action-row / .lyr-word-tools wrap → two rows each at 326px)",
        "src/styles/app.css:4155-4164 (.lyr-word-table flex 1 1 auto; min-height 42px)",
        "src/styles/app.css:4187-4191 (.lyr-word-scroll overflow:auto; 23px tall)",
        "src/features/lyrics/LyricsPanel.tsx:951-1034 (line actions, word tools, word table, quick entry in one column)",
      ],
    });
  }
} finally {
  await browser.close().catch(() => {});
}

console.log(
  JSON.stringify(
    {
      url: URL,
      findingsCount: findings.length,
      findings,
      emptyState,
      loadedState,
      errors,
      screenshots: { header: SHOT_HEADER, words: SHOT_WORDS },
    },
    null,
    2,
  ),
);
process.exit(0);
