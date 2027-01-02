/**
 * Runtime font probe for Lyree X (headless Edge, production build + CSP).
 *
 * Usage:
 *   npm.cmd run build
 *   node scripts/font-probe.mjs
 *
 * Loads dist/ behind the production CSP, then verifies for every built-in
 * family/weight from BUILT_IN_FONTS (fonts.ts):
 *   - both Cyrillic and Latin woff2 faces load (status "loaded", correct
 *     unicode-range);
 *   - canvas renders non-empty ink for Cyrillic and Latin text and the output
 *     differs from the generic fallback (no silent fallback to system fonts);
 *   - only .woff2 assets are requested (no legacy .woff), none fail;
 *   - UI stacks resolve to IBM Plex Sans / Mono and Unbounded.
 *
 * Writes docs/qa/font-probe-results.json. Exits non-zero on any failure.
 */
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const QA_DIR = path.join(ROOT, "docs", "qa");
const PORT = Number(process.env.FONT_PROBE_PORT || 4217);
const EDGE =
  process.env.AUDIT_BROWSER ||
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

if (!existsSync(path.join(DIST, "index.html"))) {
  console.error("dist/index.html not found — run `npm.cmd run build` first.");
  process.exit(1);
}

/* Expected families/weights — same source of truth as the bundle. */
const fontsSource = await readFile(path.join(ROOT, "src", "features", "text", "fonts.ts"), "utf8");
const builtInMatch = /export const BUILT_IN_FONTS[^=]*=\s*\[([\s\S]*?)\n\];/.exec(fontsSource);
if (!builtInMatch) {
  console.error("Could not parse BUILT_IN_FONTS from src/features/text/fonts.ts.");
  process.exit(1);
}
const expectedFamilies = [];
for (const match of builtInMatch[1].matchAll(
  /id:\s*"([^"]+)"[\s\S]*?weights:\s*\[([^\]]*)\]/g,
)) {
  const weights = match[2]
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value > 0);
  expectedFamilies.push({ family: match[1], weights });
}

const tauriConf = JSON.parse(await readFile(path.join(ROOT, "src-tauri", "tauri.conf.json"), "utf8"));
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
    const file = path.join(DIST, rel);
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
      res.writeHead(404);
      res.end();
      return;
    }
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

const launchOptions = existsSync(EDGE)
  ? { executablePath: EDGE, headless: true }
  : { channel: "msedge", headless: true };
const browser = await chromium.launch(launchOptions);
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
page.setDefaultTimeout(30000);

const fontRequests = [];
const failedFontRequests = [];
const pageErrors = [];
const consoleErrors = [];
page.on("response", (response) => {
  const name = response.url().split("/").pop() ?? "";
  if (/\.(?:woff2?|ttf|otf)(?:$|\?)/i.test(name)) {
    fontRequests.push({ name, status: response.status() });
  }
});
page.on("requestfailed", (request) => {
  if (/\.(?:woff2?|ttf|otf)(?:$|\?)/i.test(request.url())) {
    failedFontRequests.push({ url: request.url(), error: request.failure()?.errorText ?? "failed" });
  }
});
page.on("pageerror", (error) => pageErrors.push(String(error)));
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});

await page.goto(BASE, { waitUntil: "load", timeout: 120000 });
await page.waitForSelector('[data-testid="preview-text-canvas"]', { timeout: 120000 });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(1200);
const bootFontRequests = [...fontRequests];

const result = await page.evaluate(async ({ families }) => {
  const CYR = "Я так хочу ёж ЁҐ №";
  const LAT = "Lyree X 123 — Prize €";
  const parseRange = (value) =>
    value
      .replace(/\s+/g, "")
      .split(",")
      .map((token) => {
        const match = /^U\+([0-9A-Fa-f?]+)(?:-([0-9A-Fa-f]+))?$/.exec(token);
        if (!match) return null;
        if (match[1].includes("?")) {
          return [
            parseInt(match[1].replace(/\?/g, "0"), 16),
            parseInt(match[1].replace(/\?/g, "F"), 16),
          ];
        }
        const start = parseInt(match[1], 16);
        return [start, match[2] ? parseInt(match[2], 16) : start];
      })
      .filter(Boolean);
  const covers = (ranges, codePoint) =>
    ranges.some(([start, end]) => codePoint >= start && codePoint <= end);
  const faceFamily = (value) => value.replace(/^["']|["']$/g, "");
  const normalizeRange = (value) => parseRange(value);

  const loadJobs = [];
  for (const { family, weights } of families) {
    for (const weight of weights) {
      loadJobs.push(document.fonts.load(`${weight} 64px "${family}"`, CYR));
      loadJobs.push(document.fonts.load(`${weight} 64px "${family}"`, LAT));
    }
  }
  await Promise.allSettled(loadJobs);
  await document.fonts.ready;

  const faces = [...document.fonts].map((face) => ({
    family: faceFamily(face.family),
    weight: Number(face.weight),
    style: face.style,
    status: face.status,
    unicodeRange: face.unicodeRange,
  }));

  const canvas = document.createElement("canvas");
  canvas.width = 420;
  canvas.height = 96;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  function renderPixels(fontSpec, text) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#ffffff";
    ctx.font = fontSpec;
    ctx.textBaseline = "middle";
    ctx.fillText(text, 8, 48);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let ink = 0;
    let hash = 2166136261;
    for (let index = 3; index < data.length; index += 4) {
      const alpha = data[index];
      if (alpha > 16) ink += 1;
      hash = Math.imul(hash ^ alpha, 16777619) >>> 0;
    }
    return { ink, hash, width: Math.round(ctx.measureText(text).width * 100) / 100 };
  }

  const fallback = {
    cyr: renderPixels(`48px monospace`, CYR),
    lat: renderPixels(`48px monospace`, LAT),
  };

  const checks = [];
  const failures = [];
  for (const { family, weights } of families) {
    for (const weight of weights) {
      const cyrFaces = faces.filter(
        (face) =>
          face.family === family &&
          face.weight === weight &&
          face.style === "normal" &&
          face.status === "loaded" &&
          covers(normalizeRange(face.unicodeRange), 0x042f) &&
          !covers(normalizeRange(face.unicodeRange), 0x0041),
      );
      const latFaces = faces.filter(
        (face) =>
          face.family === family &&
          face.weight === weight &&
          face.style === "normal" &&
          face.status === "loaded" &&
          covers(normalizeRange(face.unicodeRange), 0x0041) &&
          !covers(normalizeRange(face.unicodeRange), 0x042f),
      );
      const cyr = renderPixels(`${weight} 48px "${family}", monospace`, CYR);
      const lat = renderPixels(`${weight} 48px "${family}", monospace`, LAT);
      const checksList = {
        cyrillicFaceLoaded: cyrFaces.length === 1,
        latinFaceLoaded: latFaces.length === 1,
        cyrillicInk: cyr.ink > 100,
        latinInk: lat.ink > 100,
        cyrillicDiffersFromFallback: cyr.hash !== fallback.cyr.hash,
        latinDiffersFromFallback: lat.hash !== fallback.lat.hash,
      };
      for (const [name, pass] of Object.entries(checksList)) {
        if (!pass) failures.push(`${family} ${weight}: ${name} failed`);
      }
      checks.push({
        family,
        weight,
        ...checksList,
        cyrillicWidth: cyr.width,
        latinWidth: lat.width,
        cyrillicInkPixels: cyr.ink,
        latinInkPixels: lat.ink,
      });
    }
  }

  const bodyFont = getComputedStyle(document.body).fontFamily;
  const monoElement = document.querySelector(".mono");
  const monoFont = monoElement ? getComputedStyle(monoElement).fontFamily : "";
  const displayElement =
    document.querySelector(".brand-name") ??
    document.querySelector(".brand-mark") ??
    document.querySelector(".panel-heading h2");
  const displayFont = displayElement ? getComputedStyle(displayElement).fontFamily : "";
  const displayWeight = displayElement ? getComputedStyle(displayElement).fontWeight : "";
  const uiChecks = {
    bodyUsesIbmPlexSans: bodyFont.includes("IBM Plex Sans"),
    monoUsesIbmPlexMono: monoFont.includes("IBM Plex Mono"),
    displayUsesUnbounded: displayFont.includes("Unbounded"),
    bodyFont,
    monoFont,
    displayFont,
    displayWeight,
  };
  if (!uiChecks.bodyUsesIbmPlexSans) failures.push("body font stack is not IBM Plex Sans");
  if (!uiChecks.monoUsesIbmPlexMono) failures.push(".mono font stack is not IBM Plex Mono");
  if (!uiChecks.displayUsesUnbounded) failures.push("display font stack is not Unbounded");

  const loadedFaces = faces.filter((face) => face.status === "loaded").length;
  const expectedFaceCount = families.reduce((sum, family) => sum + family.weights.length * 2, 0);
  if (loadedFaces < expectedFaceCount) {
    failures.push(`only ${loadedFaces}/${expectedFaceCount} font faces loaded`);
  }

  return {
    checks,
    uiChecks,
    failures,
    loadedFaces,
    expectedFaceCount,
    fallback,
    fontFacesInDocument: faces.length,
  };
}, { families: expectedFamilies });

const woffRequests = fontRequests.filter((request) => request.name.endsWith(".woff"));
const failedStatuses = fontRequests.filter((request) => request.status >= 400);
const failures = [...result.failures];
if (woffRequests.length > 0) {
  failures.push(`legacy .woff assets requested: ${woffRequests.map((item) => item.name).join(", ")}`);
}
if (failedFontRequests.length > 0) {
  failures.push(`failed font requests: ${failedFontRequests.map((item) => item.name ?? item.url).join(", ")}`);
}
if (failedStatuses.length > 0) {
  failures.push(`font responses with error status: ${failedStatuses.map((item) => `${item.name}(${item.status})`).join(", ")}`);
}
if (result.fontFacesInDocument !== result.expectedFaceCount) {
  failures.push(`document.fonts has ${result.fontFacesInDocument} faces, expected ${result.expectedFaceCount}`);
}

const report = {
  generatedAt: new Date().toISOString(),
  url: BASE,
  userAgent: await page.evaluate(() => navigator.userAgent),
  expectedFamilies,
  expectedFaceCount: result.expectedFaceCount,
  loadedFaces: result.loadedFaces,
  bootFontRequests,
  totalFontRequests: fontRequests.length,
  uniqueFontAssetsRequested: [...new Set(fontRequests.map((item) => item.name))].length,
  woffRequests: woffRequests.length,
  failedFontRequests,
  consoleErrors,
  pageErrors,
  uiChecks: result.uiChecks,
  checks: result.checks,
  failures,
  pass: failures.length === 0,
};

await mkdir(QA_DIR, { recursive: true });
await writeFile(path.join(QA_DIR, "font-probe-results.json"), `${JSON.stringify(report, null, 2)}\n`);

console.log("Font runtime probe — Lyree X\n");
console.log(`Edge: ${report.userAgent}`);
console.log(
  `Boot font requests: ${bootFontRequests.length} woff2 (${new Set(bootFontRequests.map((item) => item.name)).size} files), ` +
    `${fontRequests.length} total requests, ${report.uniqueFontAssetsRequested} unique assets, ${woffRequests.length} .woff`,
);
console.log(`Loaded faces: ${result.loadedFaces}/${result.expectedFaceCount}`);
console.log(`UI stacks: body=${result.uiChecks.bodyFont}; mono=${result.uiChecks.monoFont}; display=${result.uiChecks.displayFont} (${result.uiChecks.displayWeight})`);
console.log("\nPer-family/weight Cyrillic + Latin render checks:");
for (const { family, weights } of expectedFamilies) {
  const rows = result.checks.filter((check) => check.family === family);
  const passCount = rows.filter(
    (row) =>
      row.cyrillicFaceLoaded &&
      row.latinFaceLoaded &&
      row.cyrillicInk &&
      row.latinInk &&
      row.cyrillicDiffersFromFallback &&
      row.latinDiffersFromFallback,
  ).length;
  console.log(`  ${family.padEnd(18)} ${passCount}/${weights.length} weights pass; weights: ${weights.join(", ")}`);
  for (const row of rows) {
    const ok =
      row.cyrillicFaceLoaded &&
      row.latinFaceLoaded &&
      row.cyrillicInk &&
      row.latinInk &&
      row.cyrillicDiffersFromFallback &&
      row.latinDiffersFromFallback;
    console.log(
      `    ${String(row.weight).padEnd(4)} ${ok ? "ok  " : "FAIL"} cyr ink=${row.cyrillicInkPixels} w=${row.cyrillicWidth}  lat ink=${row.latinInkPixels} w=${row.latinWidth}`,
    );
  }
}

await browser.close();
server.close();

if (failures.length > 0) {
  console.error("\nFAIL — font probe violations:");
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
if (consoleErrors.length > 0 || pageErrors.length > 0) {
  console.warn(`\nNote: ${consoleErrors.length} console error(s), ${pageErrors.length} page error(s) (not fatal for font probe).`);
}
console.log("\nPASS — all built-in families/weights load Cyrillic + Latin woff2 and render via canvas.");
