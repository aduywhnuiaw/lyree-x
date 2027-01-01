#!/usr/bin/env node
/**
 * Builds the Tauri updater manifest and release checksums from build artifacts.
 *
 * Typical release usage (artifacts dir already contains the renamed installers):
 *   node scripts/build-release-manifest.mjs \
 *     --version 0.0.1 --tag v0.0.1 --repo aduywhnuiaw/lyree-x \
 *     --artifacts-dir artifacts \
 *     --update-exe artifacts/LyreeX_Update_0.0.1.exe \
 *     --update-sig artifacts/LyreeX_Update_0.0.1.exe.sig \
 *     --full-exe artifacts/LyreeX_Setup_0.0.1.exe \
 *     --changelog CHANGELOG.md
 *
 * Then sign latest.json:
 *   npx tauri signer sign artifacts/latest.json --app-version 0.0.1
 *   node scripts/build-release-manifest.mjs --checksums-only --artifacts-dir artifacts
 *
 * Output:
 *   artifacts/latest.json         Tauri static updater manifest (points to the app-only package)
 *   artifacts/release-notes.md    Russian release notes from CHANGELOG.md
 *   artifacts/SHA256SUMS.txt      checksums for every release asset
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export function parseArgs(argv) {
  const options = { checksumsOnly: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--checksums-only") {
      options.checksumsOnly = true;
      continue;
    }
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    const value = argv[i + 1];
    if (value === undefined) throw new Error(`Missing value for ${arg}`);
    options[arg.slice(2)] = value;
    i += 1;
  }
  return options;
}

export function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

export function validateSignature(signature, label) {
  const value = String(signature ?? "").trim();
  if (value.length < 40 || !BASE64_RE.test(value)) {
    throw new Error(`${label} is not a base64 updater signature (.sig file from the Tauri bundler)`);
  }
  let decoded = "";
  try {
    decoded = Buffer.from(value, "base64").toString("utf8");
  } catch {
    decoded = "";
  }
  if (/minisign encrypted secret key|minisign public key|PRIVATE KEY/.test(decoded)) {
    throw new Error(`${label} looks like a key file, not a minisign signature`);
  }
  if (!decoded.startsWith("untrusted comment:") || !decoded.includes("signature from")) {
    throw new Error(`${label} does not decode to a Tauri minisign signature (.sig)`);
  }
  return value;
}

/** Extracts `## [x.y.z]` (or `## [Unreleased]` via `version = "Unreleased"`) from CHANGELOG.md. */
export function extractChangelogSection(markdown, version) {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Allow variants like "## [0.2.0] — 2027-01-02", but never cross the line break.
  const heading = new RegExp(`^##[ \\t]+\\[?v?${escaped}\\]?(?=[ \\t]|$|—|-)(?:[ \\t]+.*)?$`, "m");
  const match = heading.exec(markdown);
  if (!match) return null;
  const start = match.index + match[0].length;
  const rest = markdown.slice(start);
  const next = /\n##\s+/.exec(rest);
  return (next ? rest.slice(0, next.index) : rest).trim();
}

export function buildLatestJson({ version, tag, repo, notes, signature, updateExe, now = new Date() }) {
  const stat = fs.statSync(updateExe);
  const pubDate = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const fileName = path.basename(updateExe);
  return {
    version,
    notes,
    pub_date: pubDate,
    platforms: {
      "windows-x86_64": {
        signature,
        url: `https://github.com/${repo}/releases/download/${tag}/${fileName}`,
        size: stat.size,
        sha256: sha256File(updateExe),
      },
    },
  };
}

export function writeChecksums(artifactsDir) {
  const files = fs
    .readdirSync(artifactsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== "SHA256SUMS.txt")
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
  const lines = files.map((name) => `${sha256File(path.join(artifactsDir, name))}  ${name}`);
  fs.writeFileSync(path.join(artifactsDir, "SHA256SUMS.txt"), `${lines.join("\n")}\n`);
  return files;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const artifactsDir = path.resolve(ROOT, options["artifacts-dir"] ?? "artifacts");
  if (!fs.existsSync(artifactsDir)) throw new Error(`Artifacts directory not found: ${artifactsDir}`);

  if (options["checksums-only"]) {
    const files = writeChecksums(artifactsDir);
    console.log(`Wrote SHA256SUMS.txt for ${files.length} files`);
    return;
  }

  const version = options.version;
  if (!version || !SEMVER.test(version)) throw new Error(`--version must be semver, got: ${version}`);
  const tag = options.tag ?? `v${version}`;
  if (tag !== `v${version}`) throw new Error(`--tag ${tag} does not match --version ${version}`);
  const repo = options.repo ?? process.env.GITHUB_REPOSITORY;
  if (!repo || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new Error("--repo <owner>/<name> (or GITHUB_REPOSITORY) is required");
  }
  const updateExe = path.resolve(ROOT, options["update-exe"] ?? "");
  const updateSig = path.resolve(ROOT, options["update-sig"] ?? "");
  if (!options["update-exe"] || !fs.existsSync(updateExe)) throw new Error(`Update package not found: ${updateExe}`);
  if (!options["update-sig"] || !fs.existsSync(updateSig)) {
    throw new Error(`Updater signature (.sig) not found: ${updateSig}. Never ship an unsigned update.`);
  }
  const fullExe = options["full-exe"] ? path.resolve(ROOT, options["full-exe"]) : null;
  if (fullExe && !fs.existsSync(fullExe)) throw new Error(`Full installer not found: ${fullExe}`);

  const changelogPath = path.resolve(ROOT, options.changelog ?? "CHANGELOG.md");
  if (!fs.existsSync(changelogPath)) throw new Error(`CHANGELOG not found: ${changelogPath}`);
  const notes = extractChangelogSection(fs.readFileSync(changelogPath, "utf8"), version);
  if (!notes) {
    throw new Error(`CHANGELOG.md has no "## [${version}]" section; add Russian release notes before tagging`);
  }

  const noticesSource = path.resolve(ROOT, options.notices ?? "THIRD_PARTY_NOTICES.md");
  const noticesTarget = path.join(artifactsDir, "THIRD_PARTY_NOTICES.md");
  if (fs.existsSync(noticesSource) && path.resolve(noticesSource) !== path.resolve(noticesTarget)) {
    fs.copyFileSync(noticesSource, noticesTarget);
  }

  const signature = validateSignature(fs.readFileSync(updateSig, "utf8"), path.basename(updateSig));
  const manifest = buildLatestJson({ version, tag, repo, notes, signature, updateExe });
  if (manifest.platforms["windows-x86_64"].size <= 0) throw new Error("Update package is empty");

  fs.writeFileSync(path.join(artifactsDir, "latest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  fs.writeFileSync(
    path.join(artifactsDir, "release-notes.md"),
    `# Lyree X ${version}\n\n${notes}\n`,
  );
  const files = writeChecksums(artifactsDir);

  console.log(`latest.json -> Lyree X ${version} (app-only package ${path.basename(updateExe)}, ${manifest.platforms["windows-x86_64"].size} bytes)`);
  if (fullExe) console.log(`full installer: ${path.basename(fullExe)} (${fs.statSync(fullExe).size} bytes)`);
  console.log(`SHA256SUMS.txt covers: ${files.join(", ")}`);
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  try {
    main();
  } catch (error) {
    console.error(`error: ${error.message}`);
    process.exit(1);
  }
}
