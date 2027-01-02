#!/usr/bin/env node
/**
 * Release / packaging preflight.
 *
 * Usage:
 *   node scripts/release-preflight.mjs                 # repo sanity (CI)
 *   node scripts/release-preflight.mjs --tag v0.0.1    # + versions match the tag
 *   node scripts/release-preflight.mjs --tag v0.0.1 --check-signing
 *   node scripts/release-preflight.mjs --write-override .release/updater-override.json
 *
 * Never prints secret values.
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const PLACEHOLDER_PUBKEY = "REPLACE_WITH_TAURI_UPDATER_PUBLIC_KEY";
export const PUBKEY_PREFIX_B64 = "dW50cnVzdGVkIGNvbW1lbnQ6";
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** Bundled `@fontsource/*` production packages -> installer OFL license file. */
export const FONT_LICENSE_FILES = {
  "@fontsource/caveat": "OFL-1.1-Caveat.txt",
  "@fontsource/ibm-plex-mono": "OFL-1.1-IBM-Plex-Mono.txt",
  "@fontsource/ibm-plex-sans": "OFL-1.1-IBM-Plex-Sans.txt",
  "@fontsource/oswald": "OFL-1.1-Oswald.txt",
  "@fontsource/playfair-display": "OFL-1.1-Playfair-Display.txt",
  "@fontsource/unbounded": "OFL-1.1-Unbounded.txt",
};

/** Notice targets every installer build (full and app-only) must ship. */
export const BASE_NOTICE_TARGETS = [
  "notices/THIRD_PARTY_NOTICES.md",
  "notices/LICENSE.txt",
  "notices/README.md",
  "notices/FFmpeg-SOURCE-OFFER.md",
];

export function isRealUpdaterPubkey(pubkey) {
  return (
    typeof pubkey === "string" &&
    pubkey.length >= 64 &&
    pubkey.startsWith(PUBKEY_PREFIX_B64) &&
    /^[A-Za-z0-9+/=_-]+$/.test(pubkey)
  );
}

function readJson(relative) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relative), "utf8"));
}

export function readVersions() {
  const pkg = readJson("package.json");
  const tauri = readJson("src-tauri/tauri.conf.json");
  const cargoToml = fs.readFileSync(path.join(ROOT, "Cargo.toml"), "utf8");
  const workspace = cargoToml.match(/\[workspace\.package\][\s\S]*?^\s*version\s*=\s*"([^"]+)"/m);
  const cargoSrc = fs.readFileSync(path.join(ROOT, "src-tauri/Cargo.toml"), "utf8");
  const srcUsesWorkspace = /version\.workspace\s*=\s*true/.test(cargoSrc);
  return {
    packageJson: pkg.version,
    tauriConf: tauri.version,
    cargoWorkspace: workspace ? workspace[1] : null,
    srcTauriUsesWorkspace: srcUsesWorkspace,
  };
}

function fail(errors, message) {
  errors.push(message);
}

function missingFontLicenseTargets() {
  return Object.keys(FONT_LICENSE_FILES).map(
    (pkgName) => `notices/fonts/${FONT_LICENSE_FILES[pkgName]}`,
  );
}

export function validateRepoConfig() {
  const errors = [];
  const notes = [];

  // --- tauri.conf.json -----------------------------------------------------
  const tauri = readJson("src-tauri/tauri.conf.json");
  if (!SEMVER.test(tauri.version ?? "")) fail(errors, `tauri.conf.json version is not semver: ${tauri.version}`);
  if (tauri.identifier !== "com.lyreex.app") fail(errors, "unexpected identifier (updater/AppData path depends on it)");
  const bundle = tauri.bundle ?? {};
  if (!Array.isArray(bundle.targets) || !bundle.targets.includes("nsis")) fail(errors, "bundle.targets must include nsis");
  if (bundle.createUpdaterArtifacts !== true) fail(errors, "bundle.createUpdaterArtifacts must be true");
  if (!bundle.licenseFile) fail(errors, "bundle.licenseFile (installer license page) is required");
  else if (!fs.existsSync(path.join(ROOT, "src-tauri", bundle.licenseFile))) fail(errors, `licenseFile not found: ${bundle.licenseFile}`);
  if (!bundle.license) fail(errors, "bundle.license is required");
  const resources = bundle.resources ?? {};
  if (Array.isArray(resources)) fail(errors, "bundle.resources should be a source->target map");
  else {
    for (const source of Object.keys(resources)) {
      if (!fs.existsSync(path.join(ROOT, "src-tauri", source))) fail(errors, `bundled resource missing: ${source}`);
    }
    // App-only update package: no FFmpeg binaries and no Whisper model may
    // ever be bundled, so an in-app update can never replace or delete them.
    for (const [source, target] of Object.entries(resources)) {
      if (source.includes("resources-full/")) {
        fail(errors, `app-only tauri.conf.json must not reference staged full resources: ${source}`);
      }
      if (/^(models|ffmpeg)\//.test(target)) {
        fail(errors, `app-only tauri.conf.json must not bundle ${target} (full installer only)`);
      }
    }
    const baseFontTargets = missingFontLicenseTargets();
    for (const expected of [...BASE_NOTICE_TARGETS, ...baseFontTargets]) {
      if (!Object.values(resources).includes(expected)) fail(errors, `bundle.resources must map ${expected}`);
    }
    if (resources["../docs/licenses/README.md"] !== "notices/README.md") {
      fail(errors, "bundle.resources must map ../docs/licenses/README.md to notices/README.md");
    }
    for (const [target, source] of Object.entries(resources)) {
      if (target.startsWith("notices/fonts/")) {
        const expectedSource = `../docs/licenses/fonts/${target.slice("notices/fonts/".length)}`;
        if (source !== expectedSource) fail(errors, `font license ${target} must map from ${expectedSource}`);
      }
    }
  }
  for (const [pkgName, fileName] of Object.entries(FONT_LICENSE_FILES)) {
    const licensePath = path.join(ROOT, "docs/licenses/fonts", fileName);
    if (!fs.existsSync(licensePath)) {
      fail(errors, `font license text missing: docs/licenses/fonts/${fileName} (${pkgName})`);
      continue;
    }
    const text = fs.readFileSync(licensePath, "utf8");
    if (!/SIL OPEN FONT LICENSE Version 1\.1/i.test(text)) {
      fail(errors, `docs/licenses/fonts/${fileName} does not contain the SIL OFL 1.1 text`);
    }
    if (!/Copyright/i.test(text)) {
      fail(errors, `docs/licenses/fonts/${fileName} has no copyright line`);
    }
  }
  const pkg = readJson("package.json");
  for (const dep of Object.keys(pkg.dependencies ?? {})) {
    if (dep.startsWith("@fontsource/") && !FONT_LICENSE_FILES[dep]) {
      fail(errors, `bundled font package ${dep} has no OFL license mapping (add docs/licenses/fonts/ and configs)`);
    }
  }
  if (!fs.existsSync(path.join(ROOT, "docs/licenses/README.md"))) {
    fail(errors, "docs/licenses/README.md (installer notices index) missing");
  }
  // --- security baseline (CSP + freezePrototype) ---------------------------
  const security = tauri.app?.security ?? {};
  if (typeof security.csp !== "string" || !security.csp.trim()) {
    fail(errors, "app.security.csp (strict production CSP) must be set");
  } else {
    if (!/script-src\s+'self'(?:;|$)/.test(security.csp)) fail(errors, "production CSP script-src must be 'self'");
    if (/script-src[^;]*https?:/.test(security.csp) || /script-src[^;]*'unsafe-eval'/.test(security.csp)) {
      fail(errors, "production CSP must not allow remote or unsafe-eval scripts");
    }
    if (!/object-src\s+'none'/.test(security.csp) || !/frame-src\s+'none'/.test(security.csp)) {
      fail(errors, "production CSP must forbid object-src and frame-src");
    }
  }
  if (typeof security.devCsp !== "string" || !security.devCsp.trim()) {
    fail(errors, "app.security.devCsp must be set for dev mode");
  }
  if (security.freezePrototype !== true) fail(errors, "app.security.freezePrototype must be true");

  const assoc = bundle.fileAssociations ?? [];
  if (!assoc.some((item) => Array.isArray(item.ext) && item.ext.includes("lyrx"))) fail(errors, ".lyrx file association missing");
  const win = bundle.windows ?? {};
  if (win.webviewInstallMode?.type !== "offlineInstaller") fail(errors, "webviewInstallMode must be offlineInstaller");
  if (win.allowDowngrades !== false) fail(errors, "bundle.windows.allowDowngrades should be false");
  const nsis = win.nsis ?? {};
  if (nsis.installMode !== "currentUser") fail(errors, "NSIS installMode must be currentUser (no admin)");
  if (!Array.isArray(nsis.languages) || !nsis.languages.includes("Russian") || !nsis.languages.includes("English")) {
    fail(errors, "NSIS languages must include Russian and English");
  }

  const updater = tauri.plugins?.updater;
  if (!updater) fail(errors, "plugins.updater config missing");
  else {
    const pubkey = updater.pubkey;
    if (pubkey !== PLACEHOLDER_PUBKEY && !isRealUpdaterPubkey(pubkey)) {
      fail(errors, "plugins.updater.pubkey must be the placeholder or a base64 minisign public key");
    }
    const endpoints = updater.endpoints ?? [];
    if (!Array.isArray(endpoints) || endpoints.length === 0) fail(errors, "plugins.updater.endpoints missing");
    for (const endpoint of endpoints) {
      if (!/^https:\/\//.test(endpoint)) fail(errors, `updater endpoint must be https: ${endpoint}`);
      if (!/\/releases\/latest\/download\/latest\.json$/.test(endpoint)) {
        fail(errors, `updater endpoint must use releases/latest/download/latest.json: ${endpoint}`);
      }
    }
    if (updater.windows?.installMode !== "quiet") fail(errors, "plugins.updater.windows.installMode should be quiet");
    if (updater.requireSignedVersion !== true) notes.push("plugins.updater.requireSignedVersion is not enabled");
  }

  // --- tauri.full.conf.json ------------------------------------------------
  const full = readJson("src-tauri/tauri.full.conf.json");
  const fullResources = full.bundle?.resources ?? {};
  const expectedFull = {
    "ffmpeg/ffmpeg.exe": "ffmpeg.exe",
    "ffmpeg/ffprobe.exe": "ffprobe.exe",
    "notices/FFmpeg-LICENSE.txt": "LICENSE.txt",
    "models/ggml-small.bin": "model",
  };
  for (const target of Object.keys(expectedFull)) {
    if (!Object.values(fullResources).includes(target)) fail(errors, `tauri.full.conf.json must bundle ${target}`);
  }
  // The full config is merged onto the base config, but duplicate every notice
  // mapping so the merged resources stay complete even if merging changes.
  for (const expected of [
    ...BASE_NOTICE_TARGETS,
    ...missingFontLicenseTargets(),
    "notices/FFmpeg-LICENSE.txt",
  ]) {
    if (!Object.values(fullResources).includes(expected)) {
      fail(errors, `tauri.full.conf.json must bundle ${expected}`);
    }
  }
  for (const [source, target] of Object.entries(fullResources)) {
    if (!source.includes("resources-full/") && !fs.existsSync(path.join(ROOT, "src-tauri", source))) {
      fail(errors, `tauri.full.conf.json resource source missing: ${source} (${target})`);
    }
  }
  if (fullResources["../docs/licenses/README.md"] !== "notices/README.md") {
    fail(errors, "tauri.full.conf.json must map ../docs/licenses/README.md to notices/README.md");
  }
  for (const target of Object.keys(fullResources).filter((value) => value.startsWith("notices/fonts/"))) {
    const expectedSource = `../docs/licenses/fonts/${target.slice("notices/fonts/".length)}`;
    if (fullResources[target] !== expectedSource) {
      fail(errors, `tauri.full.conf.json font license ${target} must map from ${expectedSource}`);
    }
  }

  // --- capabilities ---------------------------------------------------------
  const capability = readJson("src-tauri/capabilities/default.json");
  const permissions = capability.permissions ?? [];
  if (!permissions.includes("updater:allow-check")) fail(errors, "capability must allow updater:allow-check");
  if (!permissions.includes("updater:allow-download-and-install")) {
    fail(errors, "capability must allow updater:allow-download-and-install");
  }
  if (permissions.includes("updater:default")) {
    fail(errors, "use least-privilege updater permissions instead of updater:default");
  }
  for (const permission of permissions) {
    if (typeof permission === "string" && (permission === "core:default" || permission.endsWith(":default"))) {
      fail(errors, `capability uses broad default permission set: ${permission}`);
    }
  }

  // --- versions -------------------------------------------------------------
  const versions = readVersions();
  if (versions.packageJson !== versions.tauriConf) fail(errors, `version mismatch: package.json ${versions.packageJson} vs tauri.conf.json ${versions.tauriConf}`);
  if (versions.cargoWorkspace !== versions.tauriConf) fail(errors, `version mismatch: Cargo.toml ${versions.cargoWorkspace} vs tauri.conf.json ${versions.tauriConf}`);
  if (!versions.srcTauriUsesWorkspace) fail(errors, "src-tauri/Cargo.toml should inherit version.workspace = true");

  // --- workflow -------------------------------------------------------------
  const workflowPath = path.join(ROOT, ".github/workflows/release.yml");
  if (!fs.existsSync(workflowPath)) fail(errors, ".github/workflows/release.yml missing");
  else {
    const workflow = fs.readFileSync(workflowPath, "utf8");
    for (const needle of ["--draft", "latest.json", "TAURI_SIGNING_PRIVATE_KEY", "build-release-manifest.mjs"]) {
      if (!workflow.includes(needle)) fail(errors, `release.yml is missing "${needle}"`);
    }
    if (/gh release edit[^\n]*--draft[= ]+false/.test(workflow)) {
      fail(errors, "release.yml must never publish a release automatically");
    }
    if (!/^permissions:\s*\n\s+contents:\s*read\s*$/m.test(workflow)) {
      fail(errors, "release.yml must default to workflow-level permissions: contents: read");
    }
    if (/^permissions:\s*\n\s+contents:\s*write\s*$/m.test(workflow)) {
      fail(errors, "release.yml must not grant contents: write at workflow level");
    }
    if (!/^ {4}permissions:\s*\n {6}contents:\s*write\s*$/m.test(workflow)) {
      fail(errors, "release.yml must grant contents: write only on the draft-release job");
    }
  }

  if (!fs.existsSync(path.join(ROOT, "THIRD_PARTY_NOTICES.md"))) fail(errors, "THIRD_PARTY_NOTICES.md missing");

  return { errors, notes, versions };
}

function checkStagedResources() {
  const errors = [];
  const full = readJson("src-tauri/tauri.full.conf.json");
  for (const source of Object.keys(full.bundle?.resources ?? {})) {
    if (source.includes("resources-full/") && !fs.existsSync(path.join(ROOT, "src-tauri", source))) {
      errors.push(`staged full-installer resource missing: ${source}`);
    }
  }
  return errors;
}

function parseArgs(argv) {
  const args = { tag: null, checkSigning: false, checkStaged: false, writeOverride: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--tag") args.tag = argv[++i];
    else if (arg === "--check-signing") args.checkSigning = true;
    else if (arg === "--check-staged") args.checkStaged = true;
    else if (arg === "--write-override") args.writeOverride = argv[++i];
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const { errors, notes, versions } = validateRepoConfig();

  if (args.tag) {
    const tagVersion = String(args.tag).replace(/^v/, "");
    if (!/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(args.tag)) {
      errors.push(`tag must look like vX.Y.Z, got: ${args.tag}`);
    }
    for (const [name, value] of Object.entries({
      "package.json": versions.packageJson,
      "tauri.conf.json": versions.tauriConf,
      "Cargo.toml": versions.cargoWorkspace,
    })) {
      if (value !== tagVersion) errors.push(`${name} version ${value} does not match tag ${args.tag}`);
    }
  }

  const pubkeyEnv = process.env.TAURI_UPDATER_PUBKEY ?? "";
  if (args.writeOverride) {
    if (!isRealUpdaterPubkey(pubkeyEnv)) {
      errors.push("TAURI_UPDATER_PUBKEY is missing or not a base64 minisign public key (run `npm run tauri signer generate`)");
    } else {
      const override = {
        plugins: { updater: { pubkey: pubkeyEnv } },
      };
      const thumbprint = (process.env.WINDOWS_CERTIFICATE_THUMBPRINT ?? "").replace(/\s+/g, "");
      if (thumbprint) {
        if (!/^[0-9A-Fa-f]{40}$/.test(thumbprint)) {
          errors.push("WINDOWS_CERTIFICATE_THUMBPRINT must be a 40-character SHA-1 certificate thumbprint");
        } else {
          override.bundle = {
            windows: {
              certificateThumbprint: thumbprint.toUpperCase(),
              digestAlgorithm: "sha256",
              timestampUrl: "http://timestamp.digicert.com",
            },
          };
        }
      }
      const target = path.resolve(ROOT, args.writeOverride);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, `${JSON.stringify(override, null, 2)}\n`);
      console.log(`Wrote updater config override: ${path.relative(ROOT, target)}`);
      if (thumbprint) console.log("Included optional Authenticode signing settings (certificate thumbprint).");
    }
  }

  if (args.checkSigning) {
    const key = process.env.TAURI_SIGNING_PRIVATE_KEY ?? "";
    const password = process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "";
    if (!key.trim()) errors.push("Missing secret TAURI_SIGNING_PRIVATE_KEY (minisign private key for updater artifacts)");
    if (!password) errors.push("Missing secret TAURI_SIGNING_PRIVATE_KEY_PASSWORD");
    if (!isRealUpdaterPubkey(pubkeyEnv)) {
      errors.push("Missing or invalid TAURI_UPDATER_PUBKEY (repository variable/secret with the base64 public key)");
    }
    if (key && /BEGIN [A-Z ]*PRIVATE KEY/.test(key)) {
      errors.push("TAURI_SIGNING_PRIVATE_KEY looks like a PEM key; expected the Tauri signer private key content");
    }
  }

  if (args.checkStaged) errors.push(...checkStagedResources());

  for (const note of notes) console.log(`note: ${note}`);
  if (errors.length > 0) {
    for (const error of errors) console.error(`error: ${error}`);
    process.exit(1);
  }
  console.log(
    `Release preflight OK (version ${versions.tauriConf}${args.tag ? `, tag ${args.tag}` : ""}${args.checkSigning ? ", signing secrets present" : ""}).`,
  );
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main();
}
