/**
 * Font asset guard for Lyree X.
 *
 * Usage:
 *   npm run build
 *   npm run check:fonts
 *
 * Verifies the built dist/ font pipeline:
 *   - parses all @font-face rules from built CSS;
 *   - expects exactly the faces required by BUILT_IN_FONTS (fonts.ts): one
 *     Cyrillic and one Latin woff2 face per family/weight, no italics/extras;
 *   - rejects legacy .woff/TTF/OTF payloads and unreferenced font files;
 *   - verifies explicit unicode-range on every face covers Cyrillic or Latin
 *     and that the two ranges are disjoint around the sampled glyphs;
 *   - enforces budgets on font file count, total font bytes and @font-face CSS;
 *   - rejects direct imports of @fontsource CSS (index/full-weight pulls).
 *
 * Exits non-zero on any regression. No dependencies outside Node stdlib.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const ASSETS = path.join(DIST, "assets");
const FONTS_SOURCE = path.join(ROOT, "src", "features", "text", "fonts.ts");

/* ------------------------------------------------------------------ */
/* Budgets (measured after woff2-only + unicode-range, ~10% headroom) */
/* ------------------------------------------------------------------ */
const BUDGETS = {
  fontFiles: 54, // 27 weights × (cyrillic + latin)
  fontBytes: 1_200_000, // measured ~1.086 MB
  fontCssBytes: 18_000, // measured ~15.1 kB raw inside entry CSS
};

const failures = [];
const fail = (message) => failures.push(message);

if (!existsSync(ASSETS)) {
  console.error("dist/assets not found — run `npm run build` first.");
  process.exit(1);
}

/* ------------------------------------------------------------------ */
/* Expected families/weights (source of truth: BUILT_IN_FONTS)        */
/* ------------------------------------------------------------------ */
const fontsSource = readFileSync(FONTS_SOURCE, "utf8");
const builtInMatch = /export const BUILT_IN_FONTS[^=]*=\s*\[([\s\S]*?)\n\];/.exec(fontsSource);
if (!builtInMatch) {
  console.error("Could not parse BUILT_IN_FONTS from src/features/text/fonts.ts.");
  process.exit(1);
}
const expectedWeights = new Map();
for (const match of builtInMatch[1].matchAll(
  /id:\s*"([^"]+)"[\s\S]*?weights:\s*\[([^\]]*)\]/g,
)) {
  const weights = match[2]
    .split(",")
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value > 0);
  expectedWeights.set(match[1], weights);
}
if (expectedWeights.size === 0) {
  console.error("BUILT_IN_FONTS parsed empty — check the guard regex.");
  process.exit(1);
}
const expectedFaces = new Map(); // key "family|weight|subset" -> true
for (const [family, weights] of expectedWeights) {
  for (const weight of weights) {
    for (const subset of ["cyrillic", "latin"]) {
      expectedFaces.set(`${family}|${weight}|${subset}`, { family, weight, subset });
    }
  }
}

/* ------------------------------------------------------------------ */
/* Source hygiene: no direct @fontsource CSS imports                  */
/* ------------------------------------------------------------------ */
const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
for (const file of walk(path.join(ROOT, "src"))) {
  if (!/\.(?:ts|tsx|css)$/.test(file)) continue;
  const text = readFileSync(file, "utf8");
  const relative = path.relative(ROOT, file).replace(/\\/g, "/");
  if (/import\s+["']@fontsource\/[^"']+\.css["']/.test(text)) {
    fail(`${relative}: imports @fontsource CSS directly; declare faces in src/styles/fonts.css.`);
  }
  if (/@import\s+["']@fontsource\/[^"']+\.css["']/.test(text)) {
    fail(`${relative}: @imports @fontsource CSS; declare faces in src/styles/fonts.css.`);
  }
  if (/@fontsource\/[^"'()\s]+\.css/.test(text)) {
    fail(`${relative}: references @fontsource CSS file; declare faces in src/styles/fonts.css.`);
  }
}

/* ------------------------------------------------------------------ */
/* Parse built CSS                                                    */
/* ------------------------------------------------------------------ */
const cssFiles = readdirSync(ASSETS)
  .filter((name) => name.endsWith(".css"))
  .map((name) => `assets/${name}`);
if (cssFiles.length === 0) {
  fail("No built CSS files found in dist/assets.");
}

const parseUnicodeRange = (value) =>
  value.split(",").map((raw) => {
    const token = raw.trim();
    const match = /^U\+([0-9A-Fa-f?]+)(?:-([0-9A-Fa-f]+))?$/.exec(token);
    if (!match) throw new Error(`invalid unicode-range token ${token}`);
    if (match[1].includes("?")) {
      return [
        parseInt(match[1].replace(/\?/g, "0"), 16),
        parseInt(match[1].replace(/\?/g, "F"), 16),
      ];
    }
    const start = parseInt(match[1], 16);
    return [start, match[2] ? parseInt(match[2], 16) : start];
  });
const covers = (ranges, codePoint) =>
  ranges.some(([start, end]) => codePoint >= start && codePoint <= end);

const SUBSET_SAMPLES = {
  cyrillic: {
    must: [0x0401, 0x042f, 0x0451, 0x0490, 0x2116], // Ё Я ё Ґ №
    mustNot: [0x0041, 0x0061, 0x007a], // A a z
  },
  latin: {
    must: [0x0041, 0x0061, 0x007a, 0x00e9, 0x2014, 0x20ac], // A a z é — €
    mustNot: [0x0401, 0x042f, 0x0451, 0x2116], // Ё Я ё №
  },
};

const seenFaces = new Map();
const referencedFiles = new Set();
let fontCssBytes = 0;

for (const cssFile of cssFiles) {
  const css = readFileSync(path.join(DIST, cssFile), "utf8");
  for (const match of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const rule = match[1];
    fontCssBytes += match[0].length;
    const props = new Map();
    for (const declaration of rule.split(";")) {
      const colon = declaration.indexOf(":");
      if (colon < 0) continue;
      props.set(declaration.slice(0, colon).trim().toLowerCase(), declaration.slice(colon + 1).trim());
    }
    const family = (props.get("font-family") ?? "").replace(/^["']|["']$/g, "");
    const weight = Number(props.get("font-weight"));
    const style = props.get("font-style") ?? "normal";
    const display = props.get("font-display");
    const src = props.get("src") ?? "";
    const unicodeRange = props.get("unicode-range");

    if (style !== "normal") fail(`${family} ${weight}: unexpected font-style ${style}.`);
    if (display !== "swap") fail(`${family} ${weight}: expected font-display: swap.`);
    if (!unicodeRange) {
      fail(`${family} ${weight}: missing unicode-range (subsets would overlap and both download).`);
    }

    const urls = [...src.matchAll(/url\(([^)]+)\)/g)].map((item) =>
      item[1].trim().replace(/^["']|["']$/g, ""),
    );
    const formats = [...src.matchAll(/format\(([^)]+)\)/g)].map((item) =>
      item[1].trim().replace(/^["']|["']$/g, ""),
    );
    if (urls.length !== 1) {
      fail(`${family} ${weight}: expected exactly 1 woff2 src, found ${urls.length}.`);
    }
    for (const url of urls) {
      if (!url.endsWith(".woff2")) {
        fail(`${family} ${weight}: non-woff2 font source ${url}.`);
      }
      if (url.endsWith(".woff")) {
        fail(`${family} ${weight}: legacy .woff fallback must not ship (${url}).`);
      }
      const relative = url.replace(/^\//, "");
      const absolute = path.join(DIST, relative);
      if (!existsSync(absolute)) {
        fail(`${family} ${weight}: referenced font file missing from dist: ${url}.`);
      }
      referencedFiles.add(relative);
      const base = path.basename(relative);
      const fileMatch = /-(cyrillic|latin)-(\d+)-normal-[A-Za-z0-9_-]+\.woff2$/.exec(base);
      if (!fileMatch) {
        fail(`${family} ${weight}: unexpected font filename ${base} (only cyrillic/latin normal subsets allowed).`);
      } else {
        const [, subset, fileWeight] = fileMatch;
        if (Number(fileWeight) !== weight) {
          fail(`${family} ${weight}: source file weight mismatch (${base}).`);
        }
        if (unicodeRange) {
          let ranges;
          try {
            ranges = parseUnicodeRange(unicodeRange);
          } catch (error) {
            fail(`${family} ${weight}: ${error.message}.`);
            continue;
          }
          const samples = SUBSET_SAMPLES[subset];
          for (const codePoint of samples.must) {
            if (!covers(ranges, codePoint)) {
              fail(`${family} ${weight} ${subset}: unicode-range misses U+${codePoint.toString(16).toUpperCase()}.`);
            }
          }
          for (const codePoint of samples.mustNot) {
            if (covers(ranges, codePoint)) {
              fail(`${family} ${weight} ${subset}: unicode-range overlaps U+${codePoint.toString(16).toUpperCase()}.`);
            }
          }
        }
        const key = `${family}|${weight}|${subset}`;
        if (seenFaces.has(key)) {
          fail(`${family} ${weight} ${subset}: duplicate @font-face rule.`);
        } else {
          seenFaces.set(key, { family, weight, subset, url });
        }
      }
    }
    if (formats.length !== 1 || formats[0] !== "woff2") {
      fail(`${family} ${weight}: expected single format("woff2") in src.`);
    }
  }
}

for (const key of expectedFaces.keys()) {
  if (!seenFaces.has(key)) {
    const [family, weight, subset] = key.split("|");
    fail(`Missing @font-face for ${family} ${weight} ${subset}.`);
  }
}
for (const key of seenFaces.keys()) {
  if (!expectedFaces.has(key)) {
    const [family, weight, subset] = key.split("|");
    fail(`Unexpected @font-face ${family} ${weight} ${subset} (not declared in BUILT_IN_FONTS or not cyrillic/latin).`);
  }
}

/* ------------------------------------------------------------------ */
/* Font files on disk                                                 */
/* ------------------------------------------------------------------ */
const FONT_EXTENSIONS = new Set([".woff2", ".woff", ".ttf", ".otf"]);
const assetEntries = readdirSync(ASSETS, { withFileTypes: true }).filter((entry) => entry.isFile());
const fontFiles = assetEntries
  .map((entry) => `assets/${entry.name}`)
  .filter((file) => FONT_EXTENSIONS.has(path.extname(file).toLowerCase()));

for (const file of fontFiles) {
  if (path.extname(file).toLowerCase() !== ".woff2") {
    fail(`Non-woff2 font payload shipped: ${file}.`);
  }
  if (!referencedFiles.has(file)) {
    fail(`Unreferenced font asset in dist: ${file}.`);
  }
}
for (const file of referencedFiles) {
  if (!fontFiles.includes(file)) {
    fail(`Referenced font asset not found in dist/assets: ${file}.`);
  }
}

const perFamily = new Map();
let totalBytes = 0;
for (const file of fontFiles) {
  const bytes = statSync(path.join(DIST, file)).size;
  totalBytes += bytes;
  const match = /^([a-z0-9-]+)-(cyrillic|latin)-\d+-/.exec(path.basename(file));
  const family = match ? match[1] : "other";
  const row = perFamily.get(family) ?? { files: 0, bytes: 0 };
  row.files += 1;
  row.bytes += bytes;
  perFamily.set(family, row);
}

/* ------------------------------------------------------------------ */
/* Budgets                                                            */
/* ------------------------------------------------------------------ */
if (fontFiles.length > BUDGETS.fontFiles) {
  fail(`Font file count ${fontFiles.length} exceeds budget ${BUDGETS.fontFiles}.`);
}
if (totalBytes > BUDGETS.fontBytes) {
  fail(`Font payload ${(totalBytes / 1000).toFixed(2)} kB exceeds budget ${BUDGETS.fontBytes / 1000} kB.`);
}
if (fontCssBytes > BUDGETS.fontCssBytes) {
  fail(`@font-face CSS ${(fontCssBytes / 1000).toFixed(2)} kB exceeds budget ${BUDGETS.fontCssBytes / 1000} kB.`);
}

/* ------------------------------------------------------------------ */
/* Report                                                             */
/* ------------------------------------------------------------------ */
const kib = (bytes) => (bytes / 1000).toFixed(2);
console.log("Font asset guard — Lyree X\n");
console.log(`Families (${expectedWeights.size}): ${[...expectedWeights.keys()].join(", ")}`);
for (const [family, weights] of expectedWeights) {
  console.log(`  ${family.padEnd(18)} weights: ${weights.join(", ")}`);
}
console.log("\nBuilt @font-face faces:");
for (const [family, row] of [...perFamily.entries()].sort()) {
  const faceCount = [...seenFaces.values()].filter((face) => face.family.toLowerCase().replace(/\s+/g, "-") === family).length;
  console.log(
    `  ${family.padEnd(20)} ${String(row.files).padStart(2)} woff2  ${String(faceCount).padStart(2)} faces  ${kib(row.bytes).padStart(8)} kB`,
  );
}
console.log(
  `  ${"TOTAL".padEnd(20)} ${String(fontFiles.length).padStart(2)} woff2  ${String(seenFaces.size).padStart(2)} faces  ${kib(totalBytes).padStart(8)} kB`,
);
console.log(
  `  budgets: files <= ${BUDGETS.fontFiles}, bytes <= ${kib(BUDGETS.fontBytes)} kB, @font-face CSS <= ${kib(BUDGETS.fontCssBytes)} kB (actual ${kib(fontCssBytes)} kB)\n`,
);

if (failures.length > 0) {
  console.error("FAIL — font asset guard violations:");
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log("PASS — font payload is cyrillic+latin woff2 only, matches BUILT_IN_FONTS, and is within budget.");
