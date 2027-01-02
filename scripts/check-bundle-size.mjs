/**
 * Bundle size guard for Lyree X.
 *
 * Usage:
 *   npm run build
 *   npm run check:bundle
 *
 * Reads dist/index.html + dist/.vite/manifest.json (emitted by vite build),
 * then:
 *   1. computes the initial JS static graph (entry + its static imports);
 *   2. enforces raw/gzip budgets on the initial JS and entry CSS;
 *   3. verifies heavy feature chunks (export dialog/engine/mediabunny,
 *      Whisper, Pulse generator, text inspector, lyrics import, updater
 *      dialog, spike panel) are dynamic entries and absent from the initial
 *      static graph yet still reachable through dynamic imports.
 *
 * Exits non-zero on any regression. No dependencies outside Node stdlib.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const MANIFEST_PATH = path.join(DIST, ".vite", "manifest.json");

/* ------------------------------------------------------------------ */
/* Budgets (measured post-split, with ~10-15% headroom)               */
/* ------------------------------------------------------------------ */
const BUDGETS = {
  // Initial entry JS (entry chunk + any static imports/preload chunks).
  initialRawKB: 600,
  initialGzipKB: 180,
  // Entry CSS bundle (fonts + app styles).
  cssRawKB: 160,
  cssGzipKB: 30,
};

if (!existsSync(path.join(DIST, "index.html")) || !existsSync(MANIFEST_PATH)) {
  console.error("dist/ build with manifest not found — run `npm run build` first.");
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
const entry = manifest["index.html"];
if (!entry || !entry.file) {
  console.error("manifest has no index.html entry chunk.");
  process.exit(1);
}

const kib = (bytes) => (bytes / 1000).toFixed(2);
const readAsset = (rel) => readFileSync(path.join(DIST, rel));
const measure = (rel) => {
  const bytes = readAsset(rel);
  return { raw: bytes.length, gzip: gzipSync(bytes, { level: 9 }).length };
};

const manifestEntry = (key) => manifest[key];
const jsEntries = () =>
  Object.entries(manifest).filter(
    ([, item]) => item && typeof item.file === "string" && item.file.endsWith(".js"),
  );

/* ------------------------------------------------------------------ */
/* Initial static graph                                                */
/* ------------------------------------------------------------------ */
const initialKeys = new Set();
const visitStatic = (key) => {
  if (initialKeys.has(key)) return;
  const item = manifestEntry(key);
  if (!item) return;
  initialKeys.add(key);
  for (const dep of item.imports ?? []) visitStatic(dep);
};
visitStatic("index.html");

const initialFiles = [...initialKeys]
  .map((key) => manifestEntry(key)?.file)
  .filter((file) => typeof file === "string" && file.endsWith(".js"));
const initialFileSet = new Set(initialFiles);

/* ------------------------------------------------------------------ */
/* Dynamic reachability from entry                                     */
/* ------------------------------------------------------------------ */
const dynamicKeys = new Set();
const visitDynamic = (key) => {
  if (dynamicKeys.has(key)) return;
  const item = manifestEntry(key);
  if (!item) return;
  dynamicKeys.add(key);
  for (const dep of item.dynamicImports ?? []) visitDynamic(dep);
};
for (const key of entry.dynamicImports ?? []) visitDynamic(key);

/* ------------------------------------------------------------------ */
/* Heavy lazy features that must stay out of the initial bundle        */
/* ------------------------------------------------------------------ */
const HEAVY_FEATURES = [
  {
    label: "Export dialog UI",
    match: (key, item) => item.name === "ExportDialog" || key.includes("ExportDialog"),
  },
  {
    label: "Export engine + mediabunny",
    match: (key) => key === "src/features/export/runner.ts" || key.includes("runner"),
  },
  {
    label: "Whisper dialog/panel",
    match: (key, item) => key.includes("WhisperDialog") || item.name === "WhisperDialog",
  },
  {
    label: "Pulse generator panel",
    match: (key) => key === "src/features/generate/GeneratePanel.tsx",
  },
  {
    label: "Pulse generator engine",
    match: (key) =>
      key === "src/features/pulse/generator.ts" ||
      (key.includes("_generator-") && manifest[key]?.isDynamicEntry),
  },
  {
    label: "Text inspector",
    match: (key) => key === "src/features/text/TextInspector.tsx",
  },
  {
    label: "Lyrics import dialog",
    match: (key) => key === "src/features/lyrics/LyricsImportDialog.tsx",
  },
  {
    label: "Update dialog",
    match: (key) => key === "src/features/updates/UpdateDialog.tsx",
  },
  {
    label: "Spike panel",
    match: (key) => key === "src/features/spike/SpikePanel.tsx",
  },
];

const failures = [];
const heavyRows = [];

for (const feature of HEAVY_FEATURES) {
  const found = Object.entries(manifest).find(([key, item]) => feature.match(key, item));
  if (!found) {
    failures.push(`${feature.label}: chunk not found in manifest (expected a lazy chunk).`);
    heavyRows.push({ label: feature.label, file: "—", raw: 0, gzip: 0, status: "MISSING" });
    continue;
  }
  const [key, item] = found;
  const file = item.file;
  const isInitial = initialFileSet.has(file) || initialKeys.has(key);
  const reachable = dynamicKeys.has(key) || [...dynamicKeys].some((k) => manifest[k]?.file === file);
  const isDynamic = item.isDynamicEntry === true;
  let status = "ok";
  if (isInitial) {
    failures.push(`${feature.label}: ${file} is in the initial static graph.`);
    status = "INITIAL";
  } else if (!isDynamic || !reachable) {
    failures.push(`${feature.label}: ${file} is not a reachable dynamic chunk.`);
    status = "UNREACHABLE";
  }
  const sizes = measure(file);
  heavyRows.push({
    label: feature.label,
    file,
    raw: sizes.raw,
    gzip: sizes.gzip,
    status,
  });
}

// Mediabunny must never be reachable from the initial static closure.
const initialJsText = initialFiles.map((file) => readAsset(file).toString("utf8")).join("\n");
// The export dialog UI mentions mediabunny in Russian help text, so look for
// API markers that only the bundled library emits.
if (/\bMp4OutputFormat\b/.test(initialJsText) || /\bCanvasSource\b/.test(initialJsText)) {
  failures.push("mediabunny encoder API is referenced by an initial chunk.");
}

/* ------------------------------------------------------------------ */
/* Sizes + budgets                                                     */
/* ------------------------------------------------------------------ */
const initialSizes = initialFiles.map((file) => ({ file, ...measure(file) }));
const initialRaw = initialSizes.reduce((sum, item) => sum + item.raw, 0);
const initialGzip = initialSizes.reduce((sum, item) => sum + item.gzip, 0);

const cssFiles = entry.css ?? [];
const cssSizes = cssFiles.map((file) => ({ file, ...measure(file) }));
const cssRaw = cssSizes.reduce((sum, item) => sum + item.raw, 0);
const cssGzip = cssSizes.reduce((sum, item) => sum + item.gzip, 0);

const allJsFiles = [
  ...new Set(
    jsEntries()
      .map(([, item]) => item.file)
      .filter((file) => existsSync(path.join(DIST, file))),
  ),
];
const allJsSizes = allJsFiles.map((file) => ({ file, ...measure(file) }));
const totalRaw = allJsSizes.reduce((sum, item) => sum + item.raw, 0);
const totalGzip = allJsSizes.reduce((sum, item) => sum + item.gzip, 0);

// Any JS file in dist/assets that is not in the manifest? Flag it (stale or
// unexpected output would distort the guard).
const distJsFiles = existsSync(path.join(DIST, "assets"))
  ? readdirSync(path.join(DIST, "assets"))
      .filter((name) => name.endsWith(".js"))
      .map((name) => `assets/${name}`)
  : [];
const unknown = distJsFiles.filter((file) => !allJsFiles.includes(file));
for (const file of unknown) failures.push(`Unlisted JS asset in dist: ${file}`);

if (initialRaw > BUDGETS.initialRawKB * 1000) {
  failures.push(
    `Initial JS raw ${kib(initialRaw)} kB exceeds budget ${BUDGETS.initialRawKB} kB.`,
  );
}
if (initialGzip > BUDGETS.initialGzipKB * 1000) {
  failures.push(
    `Initial JS gzip ${kib(initialGzip)} kB exceeds budget ${BUDGETS.initialGzipKB} kB.`,
  );
}
if (cssRaw > BUDGETS.cssRawKB * 1000) {
  failures.push(`Entry CSS raw ${kib(cssRaw)} kB exceeds budget ${BUDGETS.cssRawKB} kB.`);
}
if (cssGzip > BUDGETS.cssGzipKB * 1000) {
  failures.push(`Entry CSS gzip ${kib(cssGzip)} kB exceeds budget ${BUDGETS.cssGzipKB} kB.`);
}

/* ------------------------------------------------------------------ */
/* Report                                                              */
/* ------------------------------------------------------------------ */
const pad = (value, len) => String(value).padStart(len);
console.log("Bundle size guard — Lyree X\n");

console.log(`Initial JS (static graph from index.html): ${initialSizes.length} file(s)`);
for (const item of initialSizes) {
  console.log(`  ${item.file.padEnd(34)} ${pad(kib(item.raw), 9)} kB raw  ${pad(kib(item.gzip), 9)} kB gz`);
}
console.log(
  `  ${"TOTAL".padEnd(34)} ${pad(kib(initialRaw), 9)} kB raw  ${pad(kib(initialGzip), 9)} kB gz`,
);
console.log(
  `  budgets: raw <= ${BUDGETS.initialRawKB} kB, gzip <= ${BUDGETS.initialGzipKB} kB\n`,
);

console.log("Entry CSS:");
for (const item of cssSizes) {
  console.log(`  ${item.file.padEnd(34)} ${pad(kib(item.raw), 9)} kB raw  ${pad(kib(item.gzip), 9)} kB gz`);
}
console.log(
  `  budgets: raw <= ${BUDGETS.cssRawKB} kB, gzip <= ${BUDGETS.cssGzipKB} kB\n`,
);

console.log("Heavy feature chunks (must be lazy, not in initial graph):");
for (const row of heavyRows) {
  console.log(
    `  ${row.label.padEnd(30)} ${row.file.padEnd(40)} ${pad(kib(row.raw), 9)} kB raw  ${pad(kib(row.gzip), 9)} kB gz  [${row.status}]`,
  );
}

const lazyOnly = allJsSizes
  .filter((item) => !initialFileSet.has(item.file))
  .sort((a, b) => b.raw - a.raw);
console.log(
  `\nAll JS chunks: ${allJsSizes.length} files, ${kib(totalRaw)} kB raw / ${kib(totalGzip)} kB gz ` +
    `(${lazyOnly.length} lazy, ${kib(lazyOnly.reduce((s, i) => s + i.raw, 0))} kB raw)` ,
);

if (failures.length > 0) {
  console.error("\nFAIL — bundle guard violations:");
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log("\nPASS — initial bundle within budget; heavy chunks are lazy.");
