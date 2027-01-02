import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  BASE_NOTICE_TARGETS,
  FONT_LICENSE_FILES,
  PLACEHOLDER_PUBKEY,
  PUBKEY_PREFIX_B64,
  isRealUpdaterPubkey,
  readVersions,
  validateRepoConfig,
} from "./release-preflight.mjs";
import {
  extractChangelogSection,
  validateSignature,
  writeChecksums,
} from "./build-release-manifest.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tempRoots = [];

function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(dir);
  return dir;
}

after(() => {
  for (const dir of tempRoots) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("release preflight", () => {
  it("accepts the checked-in packaging configuration", () => {
    const { errors, versions } = validateRepoConfig();
    assert.deepEqual(errors, []);
    assert.equal(versions.packageJson, versions.tauriConf);
    assert.equal(versions.cargoWorkspace, versions.tauriConf);
    assert.equal(versions.srcTauriUsesWorkspace, true);
  });

  it("validates updater public key shape", () => {
    const valid = `${PUBKEY_PREFIX_B64}${"A".repeat(80)}`;
    assert.equal(isRealUpdaterPubkey(valid), true);
    assert.equal(isRealUpdaterPubkey(PLACEHOLDER_PUBKEY), false);
    assert.equal(isRealUpdaterPubkey(""), false);
    assert.equal(isRealUpdaterPubkey(`${PUBKEY_PREFIX_B64} with space`), false);
    assert.equal(isRealUpdaterPubkey(`${PUBKEY_PREFIX_B64}short`), false);
    assert.equal(isRealUpdaterPubkey(valid.replace(/^d/, "e")), false);
  });

  it("pins the update endpoint to published stable releases", () => {
    const tauri = JSON.parse(fs.readFileSync(path.join(ROOT, "src-tauri/tauri.conf.json"), "utf8"));
    const endpoints = tauri.plugins.updater.endpoints;
    assert.equal(endpoints.length, 1);
    assert.match(endpoints[0], /\/releases\/latest\/download\/latest\.json$/);
    assert.equal(tauri.plugins.updater.pubkey, PLACEHOLDER_PUBKEY);
    assert.equal(tauri.plugins.updater.requireSignedVersion, true);
    assert.equal(tauri.bundle.windows.nsis.installMode, "currentUser");
    assert.equal(tauri.bundle.windows.webviewInstallMode.type, "offlineInstaller");
    assert.deepEqual(tauri.bundle.windows.nsis.languages, ["Russian", "English"]);
  });

  it("writes the updater override with the public key and optional Authenticode thumbprint", () => {
    const dir = tempDir("lyree-preflight-");
    const out = path.join(dir, "override.json");
    const env = {
      ...process.env,
      TAURI_UPDATER_PUBKEY: `${PUBKEY_PREFIX_B64}${"B".repeat(80)}`,
      WINDOWS_CERTIFICATE_THUMBPRINT: "abcdef0123456789abcdef0123456789abcdef01",
    };
    const result = spawnSync(
      process.execPath,
      ["scripts/release-preflight.mjs", "--write-override", out],
      { cwd: ROOT, env, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    const override = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.equal(override.plugins.updater.pubkey, env.TAURI_UPDATER_PUBKEY);
    assert.equal(override.bundle.windows.certificateThumbprint, "ABCDEF0123456789ABCDEF0123456789ABCDEF01");
    assert.equal(override.bundle.windows.digestAlgorithm, "sha256");
  });

  it("rejects a placeholder public key for release signing", () => {
    const result = spawnSync(
      process.execPath,
      ["scripts/release-preflight.mjs", "--tag", "v0.0.1", "--check-signing"],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          TAURI_SIGNING_PRIVATE_KEY: "",
          TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "",
          TAURI_UPDATER_PUBKEY: PLACEHOLDER_PUBKEY,
        },
        encoding: "utf8",
      },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /TAURI_SIGNING_PRIVATE_KEY/);
    assert.match(result.stderr, /TAURI_UPDATER_PUBKEY/);
  });

  it("rejects mismatched tags", () => {
    const result = spawnSync(process.execPath, ["scripts/release-preflight.mjs", "--tag", "v9.9.9"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /does not match tag v9\.9\.9/);
  });

  it("bundles OFL font license texts and notices in both installer configs", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
    const fontPackages = Object.keys(pkg.dependencies).filter((name) => name.startsWith("@fontsource/"));
    assert.equal(fontPackages.length, 6);
    for (const pkgName of fontPackages) {
      assert.ok(FONT_LICENSE_FILES[pkgName], `${pkgName} needs an OFL license mapping`);
    }
    const base = JSON.parse(fs.readFileSync(path.join(ROOT, "src-tauri/tauri.conf.json"), "utf8"));
    const full = JSON.parse(fs.readFileSync(path.join(ROOT, "src-tauri/tauri.full.conf.json"), "utf8"));
    const baseResources = base.bundle.resources;
    const fullResources = full.bundle.resources;

    for (const target of BASE_NOTICE_TARGETS) {
      assert.ok(Object.values(baseResources).includes(target), `base missing ${target}`);
      assert.ok(Object.values(fullResources).includes(target), `full missing ${target}`);
    }
    assert.equal(baseResources["../docs/licenses/README.md"], "notices/README.md");
    assert.equal(fullResources["../docs/licenses/README.md"], "notices/README.md");

    for (const [pkgName, fileName] of Object.entries(FONT_LICENSE_FILES)) {
      const relative = `docs/licenses/fonts/${fileName}`;
      const text = fs.readFileSync(path.join(ROOT, relative), "utf8");
      assert.match(text, /Copyright/);
      assert.match(text, /SIL OPEN FONT LICENSE Version 1\.1/i);
      assert.equal(baseResources[`../${relative}`], `notices/fonts/${fileName}`, `${pkgName} base mapping`);
      assert.equal(fullResources[`../${relative}`], `notices/fonts/${fileName}`, `${pkgName} full mapping`);
    }

    // App-only update package never contains the model or FFmpeg binaries.
    for (const [source, target] of Object.entries(baseResources)) {
      assert.doesNotMatch(source, /resources-full\//);
      assert.doesNotMatch(target, /^(models|ffmpeg)\//);
    }
    assert.equal(fullResources["resources-full/models/ggml-small.bin"], "models/ggml-small.bin");
    assert.equal(fullResources["resources-full/ffmpeg/LICENSE.txt"], "notices/FFmpeg-LICENSE.txt");
  });

  it("keeps the release workflow draft-only", () => {
    const workflow = fs.readFileSync(path.join(ROOT, ".github/workflows/release.yml"), "utf8");
    assert.match(workflow, /--draft/);
    assert.doesNotMatch(workflow, /--draft=false|--prerelease/);
    assert.match(workflow, /gh release create/);
    assert.doesNotMatch(workflow, /gh release edit[^\n]*--draft=false/);
  });
});

describe("release manifest script", () => {
  it("extracts the version section from CHANGELOG.md", () => {
    const changelog = [
      "# Changelog",
      "",
      "## [Unreleased]",
      "",
      "### Added",
      "",
      "- work in progress",
      "",
      "## [0.2.0] — 2027-01-02",
      "",
      "### Added",
      "",
      "- Новая версия",
      "",
      "## [0.1.0] — 2026-12-01",
      "",
      "- Первый релиз",
    ].join("\n");
    assert.equal(extractChangelogSection(changelog, "0.2.0"), "### Added\n\n- Новая версия");
    assert.equal(extractChangelogSection(changelog, "Unreleased"), "### Added\n\n- work in progress");
    assert.equal(extractChangelogSection(changelog, "9.9.9"), null);
  });

  it("rejects malformed or private-looking signatures", () => {
    const signature = Buffer.from(
      "untrusted comment: signature from tauri secret key\nRWSOMETHING\ntrusted comment: version:0.2.0\nRWGLOBAL",
    ).toString("base64");
    assert.equal(validateSignature(`${signature}\n`, "sig"), signature);
    assert.throws(() => validateSignature("", "sig"), /not a base64/);
    assert.throws(() => validateSignature("-----BEGIN PRIVATE KEY-----", "sig"), /not a base64/);
    assert.throws(
      () =>
        validateSignature(
          Buffer.from("untrusted comment: minisign encrypted secret key\nRWRT...").toString("base64"),
          "sig",
        ),
      /looks like a key file/,
    );
    assert.throws(
      () => validateSignature(Buffer.from("untrusted comment: minisign public key\nRW...").toString("base64"), "sig"),
      /looks like a key file/,
    );
    assert.throws(
      () => validateSignature(Buffer.from("not a signature at all, just some base64 text here").toString("base64"), "sig"),
      /does not decode to a Tauri minisign signature/,
    );
  });

  it("builds latest.json, release notes and checksums from artifacts", () => {
    const dir = tempDir("lyree-manifest-");
    const artifacts = path.join(dir, "artifacts");
    fs.mkdirSync(artifacts, { recursive: true });
    const updateExe = path.join(artifacts, "LyreeX_Update_0.2.0.exe");
    const updateSig = path.join(artifacts, "LyreeX_Update_0.2.0.exe.sig");
    const fullExe = path.join(artifacts, "LyreeX_Setup_0.2.0.exe");
    const changelog = path.join(dir, "CHANGELOG.md");
    fs.writeFileSync(updateExe, "app-only-update-package");
    fs.writeFileSync(fullExe, "full-installer-with-model");
    const signature = Buffer.from(
      "untrusted comment: signature from tauri secret key\nRWSOMETHING\ntrusted comment: version:0.2.0\nRWGLOBAL",
    ).toString("base64");
    fs.writeFileSync(updateSig, `${signature}\n`);
    fs.writeFileSync(
      changelog,
      "# Changelog\n\n## [Unreleased]\n\n- wip\n\n## [0.2.0]\n\n- Обновление рендерера\n- Исправления\n",
    );

    const result = spawnSync(
      process.execPath,
      [
        "scripts/build-release-manifest.mjs",
        "--version",
        "0.2.0",
        "--tag",
        "v0.2.0",
        "--repo",
        "aduywhnuiaw/lyree-x",
        "--artifacts-dir",
        artifacts,
        "--update-exe",
        updateExe,
        "--update-sig",
        updateSig,
        "--full-exe",
        fullExe,
        "--changelog",
        changelog,
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);

    const manifest = JSON.parse(fs.readFileSync(path.join(artifacts, "latest.json"), "utf8"));
    assert.equal(manifest.version, "0.2.0");
    assert.match(manifest.notes, /Обновление рендерера/);
    assert.match(manifest.pub_date, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    const platform = manifest.platforms["windows-x86_64"];
    assert.equal(platform.signature, signature);
    assert.equal(
      platform.url,
      "https://github.com/aduywhnuiaw/lyree-x/releases/download/v0.2.0/LyreeX_Update_0.2.0.exe",
    );
    assert.equal(platform.size, Buffer.byteLength("app-only-update-package"));
    assert.match(platform.sha256, /^[0-9a-f]{64}$/);
    assert.equal(manifest.platforms["windows-x86_64-nsis"], undefined);

    const notes = fs.readFileSync(path.join(artifacts, "release-notes.md"), "utf8");
    assert.match(notes, /^# Lyree X 0\.2\.0/);
    assert.match(notes, /Исправления/);

    const sums = fs.readFileSync(path.join(artifacts, "SHA256SUMS.txt"), "utf8");
    assert.match(sums, /  LyreeX_Update_0\.2\.0\.exe\n/);
    assert.match(sums, /  LyreeX_Setup_0\.2\.0\.exe\n/);
    assert.match(sums, /  latest\.json\n/);
    assert.match(sums, /  THIRD_PARTY_NOTICES\.md\n/);
    assert.doesNotMatch(sums, /SHA256SUMS\.txt/);

    // Manifest signature step: signer writes latest.json.sig, then checksums are refreshed.
    fs.writeFileSync(path.join(artifacts, "latest.json.sig"), signature);
    const refreshed = writeChecksums(artifacts);
    assert.ok(refreshed.includes("latest.json.sig"));
    assert.match(fs.readFileSync(path.join(artifacts, "SHA256SUMS.txt"), "utf8"), /  latest\.json\.sig\n/);
  });

  it("refuses to build a manifest without a signature or changelog section", () => {
    const dir = tempDir("lyree-manifest-missing-");
    const artifacts = path.join(dir, "artifacts");
    fs.mkdirSync(artifacts, { recursive: true });
    const updateExe = path.join(artifacts, "LyreeX_Update_0.2.0.exe");
    fs.writeFileSync(updateExe, "payload");
    const changelog = path.join(dir, "CHANGELOG.md");
    fs.writeFileSync(changelog, "# Changelog\n\n## [Unreleased]\n\n- wip\n");

    const base = [
      "scripts/build-release-manifest.mjs",
      "--version",
      "0.2.0",
      "--repo",
      "aduywhnuiaw/lyree-x",
      "--artifacts-dir",
      artifacts,
      "--changelog",
      changelog,
    ];
    const noSig = spawnSync(
      process.execPath,
      [...base, "--update-exe", updateExe, "--update-sig", path.join(artifacts, "missing.sig")],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.notEqual(noSig.status, 0);
    assert.match(noSig.stderr, /Never ship an unsigned update/);
  });
});

describe("stage-release-resources script (local sources)", () => {
  it("stages ffmpeg, ffprobe, license and model into the output directory", () => {
    const dir = tempDir("lyree-stage-");
    const ffmpegDir = path.join(dir, "ffmpeg-bin");
    const out = path.join(dir, "resources-full");
    fs.mkdirSync(ffmpegDir, { recursive: true });
    fs.writeFileSync(path.join(ffmpegDir, "ffmpeg.exe"), "fake-ffmpeg-binary");
    fs.writeFileSync(path.join(ffmpegDir, "ffprobe.exe"), "fake-ffprobe-binary");
    fs.writeFileSync(path.join(ffmpegDir, "LICENSE.txt"), "LGPL-2.1-or-later text");
    const model = path.join(dir, "model.bin");
    fs.writeFileSync(model, "ggml-weights");

    const result = spawnSync(
      process.execPath,
      [
        "scripts/stage-release-resources.mjs",
        "--ffmpeg-dir",
        ffmpegDir,
        "--model-path",
        model,
        "--out",
        out,
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);

    assert.equal(fs.readFileSync(path.join(out, "ffmpeg", "ffmpeg.exe"), "utf8"), "fake-ffmpeg-binary");
    assert.equal(fs.readFileSync(path.join(out, "ffmpeg", "ffprobe.exe"), "utf8"), "fake-ffprobe-binary");
    assert.equal(fs.readFileSync(path.join(out, "ffmpeg", "LICENSE.txt"), "utf8"), "LGPL-2.1-or-later text");
    assert.equal(fs.readFileSync(path.join(out, "models", "ggml-small.bin"), "utf8"), "ggml-weights");

    const staged = JSON.parse(fs.readFileSync(path.join(out, ".staged.json"), "utf8"));
    assert.equal(staged.ffmpeg.ffmpeg.size, Buffer.byteLength("fake-ffmpeg-binary"));
    assert.equal(staged.model.size, Buffer.byteLength("ggml-weights"));
    assert.match(staged.model.sha256, /^[0-9a-f]{64}$/);
  });

  it("fails clearly when a model checksum mismatches", () => {
    const dir = tempDir("lyree-stage-bad-");
    const ffmpegDir = path.join(dir, "ffmpeg-bin");
    fs.mkdirSync(ffmpegDir, { recursive: true });
    fs.writeFileSync(path.join(ffmpegDir, "ffmpeg.exe"), "a");
    fs.writeFileSync(path.join(ffmpegDir, "ffprobe.exe"), "b");
    fs.writeFileSync(path.join(ffmpegDir, "LICENSE.txt"), "c");
    const model = path.join(dir, "model.bin");
    fs.writeFileSync(model, "weights");
    const result = spawnSync(
      process.execPath,
      [
        "scripts/stage-release-resources.mjs",
        "--ffmpeg-dir",
        ffmpegDir,
        "--model-path",
        model,
        "--model-sha256",
        "0".repeat(64),
        "--out",
        path.join(dir, "out"),
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /SHA-256 mismatch/);
  });
});
