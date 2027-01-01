#!/usr/bin/env node
/**
 * Stages the heavy resources for the FULL installer:
 *   src-tauri/resources-full/ffmpeg/ffmpeg.exe
 *   src-tauri/resources-full/ffmpeg/ffprobe.exe
 *   src-tauri/resources-full/ffmpeg/LICENSE.txt
 *   src-tauri/resources-full/models/<model-name>
 *   src-tauri/resources-full/.staged.json
 *
 * Sources (CLI flags win over environment variables):
 *   --ffmpeg-url / LYREE_FFMPEG_LGPL_URL        https URL of an LGPL FFmpeg zip (no GPL x264/x265)
 *   --ffmpeg-sha256 / LYREE_FFMPEG_LGPL_SHA256  required with URL
 *   --ffmpeg-dir / LYREE_FFMPEG_LGPL_DIR        local folder with ffmpeg.exe, ffprobe.exe, license
 *   --ffmpeg-license / LYREE_FFMPEG_LICENSE_FILE optional explicit license text path
 *   --model-url / LYREE_WHISPER_MODEL_URL       https URL of the ggml Whisper model
 *   --model-sha256 / LYREE_WHISPER_MODEL_SHA256 required with URL
 *   --model-path / LYREE_WHISPER_MODEL_PATH     local model file
 *   --model-name / LYREE_WHISPER_MODEL_NAME     default ggml-small.bin
 *   --out <dir>                                 default src-tauri/resources-full
 *
 * This script never deletes user data; it only writes inside the output
 * directory and its .cache subfolder. Nothing here is committed to git.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHA256_RE = /^[0-9a-f]{64}$/i;

export function sha256File(file) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      const read = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (read === 0) break;
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    const key = arg.slice(2);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`Missing value for ${arg}`);
    options[key] = value;
    i += 1;
  }
  return options;
}

function envOr(options, flag, envName, fallback) {
  return options[flag] ?? process.env[envName] ?? fallback;
}

async function download(url, destination, expectedSha256) {
  if (!/^https:\/\//.test(url)) {
    throw new Error(`Refusing non-https download URL: ${url}`);
  }
  const sha = (expectedSha256 ?? "").trim().toLowerCase();
  if (!SHA256_RE.test(sha)) {
    throw new Error(`A 64-character SHA-256 is required to verify ${url}`);
  }
  if (fs.existsSync(destination) && sha256File(destination) === sha) {
    console.log(`  cached ${path.basename(destination)}`);
    return;
  }
  console.log(`  downloading ${url}`);
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) {
    throw new Error(`Download failed (${response.status} ${response.statusText}): ${url}`);
  }
  const temp = `${destination}.part`;
  fs.writeFileSync(temp, Buffer.from(await response.arrayBuffer()));
  const actual = sha256File(temp);
  if (actual !== sha) {
    fs.rmSync(temp, { force: true });
    throw new Error(`SHA-256 mismatch for ${url}: expected ${sha}, got ${actual}`);
  }
  fs.renameSync(temp, destination);
}

function extractZip(archive, destination) {
  fs.mkdirSync(destination, { recursive: true });
  const tar = spawnSync("tar", ["-xf", archive, "-C", destination], { encoding: "utf8" });
  if (tar.status === 0) {
    return;
  }
  const ps = spawnSync(
    "powershell",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `Expand-Archive -LiteralPath '${archive.replace(/'/g, "''")}' -DestinationPath '${destination.replace(/'/g, "''")}' -Force`,
    ],
    { encoding: "utf8" },
  );
  if (ps.status !== 0) {
    throw new Error(`Could not extract ${archive}: ${tar.stderr || ps.stderr || "unknown error"}`);
  }
}

function findFiles(root, names, maxDepth, options = {}) {
  const wanted = names.map((name) => name.toLowerCase());
  const pattern = options.pattern ?? null;
  const found = [];
  const walk = (dir, depth) => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        if (wanted.includes(lower) || (pattern && pattern.test(entry.name))) {
          found.push(full);
        }
      }
    }
  };
  walk(root, 0);
  return found;
}

function pickLicense(searchRoot, explicitPath) {
  if (explicitPath) {
    if (!fs.existsSync(explicitPath)) throw new Error(`FFmpeg license file not found: ${explicitPath}`);
    return explicitPath;
  }
  const priority = ["license.txt", "license", "license.md", "copying.lgplv2.1", "copying.lgplv3", "copying.lgpl", "copying"];
  for (const name of priority) {
    const hit = findFiles(searchRoot, [name], 2);
    if (hit.length > 0) return hit[0];
  }
  const loose = findFiles(searchRoot, [], 3, { pattern: /^(licen[cs]e|copying)/i });
  return loose[0] ?? null;
}

function copyFfmpegFromDir(ffmpegDir, licenseOverride, outFfmpeg) {
  const dir = path.resolve(ffmpegDir);
  if (!fs.existsSync(dir)) throw new Error(`FFmpeg directory not found: ${dir}`);
  const ffmpeg = findFiles(dir, ["ffmpeg.exe"], 2)[0];
  const ffprobe = findFiles(dir, ["ffprobe.exe"], 2)[0];
  if (!ffmpeg || !ffprobe) {
    throw new Error(`ffmpeg.exe and ffprobe.exe are required in ${dir} (or its bin/ subfolder)`);
  }
  const license = pickLicense(dir, licenseOverride ? path.resolve(licenseOverride) : null);
  if (!license) {
    throw new Error(`FFmpeg LGPL license text not found in ${dir}; pass --ffmpeg-license <path>`);
  }
  fs.mkdirSync(outFfmpeg, { recursive: true });
  fs.copyFileSync(ffmpeg, path.join(outFfmpeg, "ffmpeg.exe"));
  fs.copyFileSync(ffprobe, path.join(outFfmpeg, "ffprobe.exe"));
  fs.copyFileSync(license, path.join(outFfmpeg, "LICENSE.txt"));
  return { source: "local-dir", licenseSource: path.basename(license) };
}

async function stageFfmpeg(options, outDir) {
  const outFfmpeg = path.join(outDir, "ffmpeg");
  const ffmpegDir = envOr(options, "ffmpeg-dir", "LYREE_FFMPEG_LGPL_DIR");
  const licenseOverride = envOr(options, "ffmpeg-license", "LYREE_FFMPEG_LICENSE_FILE");
  if (ffmpegDir) {
    console.log("Staging FFmpeg from local directory");
    return copyFfmpegFromDir(ffmpegDir, licenseOverride, outFfmpeg);
  }

  const url = envOr(options, "ffmpeg-url", "LYREE_FFMPEG_LGPL_URL", "");
  const sha = envOr(options, "ffmpeg-sha256", "LYREE_FFMPEG_LGPL_SHA256", "");
  if (!url) {
    throw new Error(
      "FFmpeg source is not configured: set LYREE_FFMPEG_LGPL_URL + LYREE_FFMPEG_LGPL_SHA256 (LGPL build) or pass --ffmpeg-dir",
    );
  }
  console.log("Staging FFmpeg from pinned archive");
  const cache = path.join(outDir, ".cache");
  fs.mkdirSync(cache, { recursive: true });
  const archive = path.join(cache, `ffmpeg-lgpl-${sha.toLowerCase()}.zip`);
  await download(url, archive, sha);
  const extractDir = path.join(cache, `ffmpeg-extract-${sha.toLowerCase().slice(0, 12)}`);
  extractZip(archive, extractDir);
  const ffmpeg = findFiles(extractDir, ["ffmpeg.exe"], 4)[0];
  const ffprobe = findFiles(extractDir, ["ffprobe.exe"], 4)[0];
  if (!ffmpeg || !ffprobe) {
    throw new Error("The FFmpeg archive does not contain ffmpeg.exe and ffprobe.exe");
  }
  const license = pickLicense(extractDir, licenseOverride ? path.resolve(licenseOverride) : null);
  if (!license) {
    throw new Error(
      "The FFmpeg archive does not include a license file; pass --ffmpeg-license (LYREE_FFMPEG_LICENSE_FILE) with the LGPL text",
    );
  }
  fs.mkdirSync(outFfmpeg, { recursive: true });
  fs.copyFileSync(ffmpeg, path.join(outFfmpeg, "ffmpeg.exe"));
  fs.copyFileSync(ffprobe, path.join(outFfmpeg, "ffprobe.exe"));
  fs.copyFileSync(license, path.join(outFfmpeg, "LICENSE.txt"));
  return { source: url, archiveSha256: sha.toLowerCase(), licenseSource: path.basename(license) };
}

async function stageModel(options, outDir) {
  const outModels = path.join(outDir, "models");
  const modelName = envOr(options, "model-name", "LYREE_WHISPER_MODEL_NAME", "ggml-small.bin");
  if (!/^[A-Za-z0-9._-]+$/.test(modelName)) {
    throw new Error(`Invalid model file name: ${modelName}`);
  }
  if (modelName !== "ggml-small.bin") {
    throw new Error(
      `tauri.full.conf.json maps resources-full/models/ggml-small.bin; keep LYREE_WHISPER_MODEL_NAME=ggml-small.bin or update both configs`,
    );
  }
  const modelPath = envOr(options, "model-path", "LYREE_WHISPER_MODEL_PATH");
  const modelShaFlag = envOr(options, "model-sha256", "LYREE_WHISPER_MODEL_SHA256", "").trim().toLowerCase();
  fs.mkdirSync(outModels, { recursive: true });
  const destination = path.join(outModels, modelName);

  if (modelShaFlag && !SHA256_RE.test(modelShaFlag)) {
    throw new Error("Whisper model SHA-256 must be a 64-character hex string");
  }
  if (modelPath) {
    const source = path.resolve(modelPath);
    if (!fs.existsSync(source)) throw new Error(`Whisper model not found: ${source}`);
    const actual = sha256File(source);
    if (modelShaFlag && actual !== modelShaFlag) {
      throw new Error(`Whisper model SHA-256 mismatch: expected ${modelShaFlag}, got ${actual}`);
    }
    fs.copyFileSync(source, destination);
    return { source: "local-path", name: modelName, sha256: actual };
  }

  const url = envOr(options, "model-url", "LYREE_WHISPER_MODEL_URL", "");
  if (!url) {
    throw new Error(
      "Whisper model source is not configured: set LYREE_WHISPER_MODEL_URL + LYREE_WHISPER_MODEL_SHA256 or pass --model-path",
    );
  }
  const cache = path.join(outDir, ".cache");
  fs.mkdirSync(cache, { recursive: true });
  const downloaded = path.join(cache, `${modelName}.download`);
  await download(url, downloaded, modelShaFlag);
  fs.copyFileSync(downloaded, destination);
  return { source: url, name: modelName, sha256: sha256File(destination) };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const outDir = path.resolve(ROOT, envOr(options, "out", "LYREE_RESOURCES_OUT", "src-tauri/resources-full"));
  console.log(`Staging full-installer resources into ${path.relative(ROOT, outDir)}`);
  fs.mkdirSync(outDir, { recursive: true });

  const ffmpegMeta = await stageFfmpeg(options, outDir);
  const modelMeta = await stageModel(options, outDir);

  const ffmpegExe = path.join(outDir, "ffmpeg", "ffmpeg.exe");
  const ffprobeExe = path.join(outDir, "ffmpeg", "ffprobe.exe");
  const licenseTxt = path.join(outDir, "ffmpeg", "LICENSE.txt");
  const modelFile = path.join(outDir, "models", modelMeta.name);

  for (const file of [ffmpegExe, ffprobeExe, licenseTxt, modelFile]) {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size === 0) {
      throw new Error(`Staged resource is empty: ${file}`);
    }
  }

  const staged = {
    stagedAt: new Date().toISOString(),
    ffmpeg: {
      ...ffmpegMeta,
      ffmpeg: { file: "ffmpeg.exe", size: fs.statSync(ffmpegExe).size, sha256: sha256File(ffmpegExe) },
      ffprobe: { file: "ffprobe.exe", size: fs.statSync(ffprobeExe).size, sha256: sha256File(ffprobeExe) },
      license: { file: "LICENSE.txt", size: fs.statSync(licenseTxt).size, sha256: sha256File(licenseTxt) },
    },
    model: {
      ...modelMeta,
      size: fs.statSync(modelFile).size,
    },
  };
  fs.writeFileSync(path.join(outDir, ".staged.json"), `${JSON.stringify(staged, null, 2)}\n`);

  console.log("Staged resources:");
  console.log(`  ffmpeg.exe   ${staged.ffmpeg.ffmpeg.size} bytes  sha256 ${staged.ffmpeg.ffmpeg.sha256}`);
  console.log(`  ffprobe.exe  ${staged.ffmpeg.ffprobe.size} bytes  sha256 ${staged.ffmpeg.ffprobe.sha256}`);
  console.log(`  LICENSE.txt  ${staged.ffmpeg.license.size} bytes`);
  console.log(`  ${modelMeta.name}  ${staged.model.size} bytes  sha256 ${staged.model.sha256}`);
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((error) => {
    console.error(`error: ${error.message}`);
    process.exit(1);
  });
}
