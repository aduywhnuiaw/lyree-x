#!/usr/bin/env node
// Repository license and security-policy checks for Lyree X.
// No external dependencies; run with: node scripts/check-licenses.mjs
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BASE_NOTICE_TARGETS, FONT_LICENSE_FILES } from "./release-preflight.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];
const ok = [];

function read(relativePath) {
  return readFileSync(resolve(root, relativePath), "utf8");
}

function check(name, condition, detail) {
  if (condition) {
    ok.push(name);
  } else {
    failures.push(`${name}: ${detail}`);
  }
}

// --- Project license -------------------------------------------------------
const license = read("LICENSE");
check(
  "LICENSE is AGPL-3.0",
  license.includes("GNU AFFERO GENERAL PUBLIC LICENSE") && license.includes("Version 3"),
  "LICENSE does not look like GNU AGPL version 3",
);

const rootPackage = JSON.parse(read("package.json"));
check(
  "package.json license matches workspace",
  rootPackage.license === "AGPL-3.0-or-later",
  `package.json license is ${JSON.stringify(rootPackage.license)}`,
);

const cargoToml = read("Cargo.toml");
check(
  "Cargo.toml license matches workspace",
  /license\s*=\s*"AGPL-3\.0-or-later"/.test(cargoToml),
  "workspace.package.license must be AGPL-3.0-or-later",
);

// --- cargo-deny policy -----------------------------------------------------
check("deny.toml exists", existsSync(resolve(root, "deny.toml")), "missing deny.toml");
if (existsSync(resolve(root, "deny.toml"))) {
  const deny = read("deny.toml");
  for (const section of ["advisories", "licenses", "bans", "sources"]) {
    check(`deny.toml has [${section}]`, deny.includes(`[${section}]`), `missing [${section}]`);
  }
  for (const requiredLicense of [
    "MIT",
    "Apache-2.0",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "ISC",
    "MPL-2.0",
    "AGPL-3.0-or-later",
  ]) {
    check(
      `deny.toml allows ${requiredLicense}`,
      deny.includes(`"${requiredLicense}"`),
      `license ${requiredLicense} is not in the allow list`,
    );
  }
  check(
    "deny.toml blocks unknown registries",
    /unknown-registry\s*=\s*"deny"/.test(deny),
    "sources.unknown-registry must be deny",
  );
  check(
    "deny.toml blocks unknown git sources",
    /unknown-git\s*=\s*"deny"/.test(deny),
    "sources.unknown-git must be deny",
  );
  check(
    "deny.toml has no active advisory ignores",
    !/^\s*ignore\s*=\s*\[\s*[^\]#]/m.test(deny),
    "advisories.ignore must not contain active entries without a documented reason",
  );
}

// --- npm production dependency licenses -----------------------------------
// Kept in sync with deny.toml's permissive/copyleft policy plus OFL for fonts.
const npmAllowed = new Set([
  "MIT",
  "MIT-0",
  "Apache-2.0",
  "Apache-2.0 WITH LLVM-exception",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "0BSD",
  "Zlib",
  "BSL-1.0",
  "MPL-2.0",
  "Unlicense",
  "CC0-1.0",
  "OFL-1.1",
  "AGPL-3.0-or-later",
  "AGPL-3.0-only",
]);

function evalSpdx(expression, allowed) {
  // Minimal SPDX evaluator for AND / OR / parentheses / WITH exception.
  const tokens = expression
    .replace(/\(/g, " ( ")
    .replace(/\)/g, " ) ")
    .match(/\(|\)|AND|OR|[A-Za-z0-9.+-]+(?:\s+WITH\s+[A-Za-z0-9.+-]+)?/g);
  if (!tokens) {
    return false;
  }
  let index = 0;
  function primary() {
    const token = tokens[index++];
    if (token === "(") {
      const value = orExpr();
      if (tokens[index] === ")") {
        index++;
      }
      return value;
    }
    const normalized = token.replace(/\s+/g, " ").trim();
    if (normalized === "UNLICENSED" || normalized === "SEE LICENSE IN") {
      return false;
    }
    return allowed.has(normalized) || allowed.has(normalized.split(" WITH ")[0]);
  }
  function andExpr() {
    let value = primary();
    while (tokens[index] === "AND") {
      index++;
      const rhs = primary();
      value = value && rhs;
    }
    return value;
  }
  function orExpr() {
    let value = andExpr();
    while (tokens[index] === "OR") {
      index++;
      const rhs = andExpr();
      value = value || rhs;
    }
    return value;
  }
  return orExpr();
}

const lock = JSON.parse(read("package-lock.json"));
let productionCount = 0;
const badNpm = [];
for (const [path, pkg] of Object.entries(lock.packages ?? {})) {
  if (!path || pkg.dev || pkg.link) {
    continue;
  }
  productionCount++;
  const licenseValue = pkg.license;
  if (typeof licenseValue !== "string" || !licenseValue.trim()) {
    badNpm.push(`${path}: missing license field`);
    continue;
  }
  if (!evalSpdx(licenseValue, npmAllowed)) {
    badNpm.push(`${path}: ${licenseValue}`);
  }
}
check(
  "npm production dependency licenses are allowed",
  badNpm.length === 0,
  `${badNpm.length} package(s) outside allow list:\n  ${badNpm.join("\n  ")}`,
);
ok.push(`npm production packages checked (${productionCount})`);

// --- Notices and security docs --------------------------------------------
const notices = read("THIRD_PARTY_NOTICES.md");
for (const required of ["FFmpeg", "LGPL", "source offer", "OFL", "AGPL-3.0-or-later"]) {
  check(
    `THIRD_PARTY_NOTICES mentions ${required}`,
    notices.toLowerCase().includes(required.toLowerCase()),
    `missing "${required}" in THIRD_PARTY_NOTICES.md`,
  );
}

// --- Bundled font license texts and installer notice resources ------------
const fontPackages = Object.keys(rootPackage.dependencies ?? {}).filter((name) =>
  name.startsWith("@fontsource/"),
);
check(
  "package.json declares bundled @fontsource fonts",
  fontPackages.length > 0,
  "no @fontsource dependency found",
);
for (const pkgName of fontPackages) {
  const fileName = FONT_LICENSE_FILES[pkgName];
  check(`font package ${pkgName} has an OFL license mapping`, Boolean(fileName), "add it to FONT_LICENSE_FILES");
  if (!fileName) continue;
  const licensePath = `docs/licenses/fonts/${fileName}`;
  const exists = existsSync(resolve(root, licensePath));
  check(`font license text exists: ${licensePath}`, exists, "extract LICENSE from the installed @fontsource package");
  if (exists) {
    const text = read(licensePath);
    check(
      `${licensePath} contains SIL OFL 1.1 text and copyright`,
      /SIL OPEN FONT LICENSE Version 1\.1/i.test(text) && /Copyright/i.test(text),
      "expected the upstream copyright line and full OFL-1.1 text",
    );
  }
}

const tauriBase = JSON.parse(read("src-tauri/tauri.conf.json")).bundle?.resources ?? {};
const tauriFull = JSON.parse(read("src-tauri/tauri.full.conf.json")).bundle?.resources ?? {};
const requiredNoticeTargets = [
  ...BASE_NOTICE_TARGETS,
  ...fontPackages.filter((name) => FONT_LICENSE_FILES[name]).map((name) => `notices/fonts/${FONT_LICENSE_FILES[name]}`),
];
for (const target of requiredNoticeTargets) {
  check(`tauri.conf.json bundles ${target}`, Object.values(tauriBase).includes(target), "missing from app-only installer resources");
  check(`tauri.full.conf.json bundles ${target}`, Object.values(tauriFull).includes(target), "missing from full installer resources");
}
for (const [source, target] of Object.entries(tauriBase)) {
  check(
    `app-only installer excludes full resource ${target}`,
    !source.includes("resources-full/") && !/^(models|ffmpeg)\//.test(target),
    "app-only updates must never bundle or replace the FFmpeg binaries or Whisper model",
  );
}

// --- Tauri CSP and capabilities -------------------------------------------
const tauriConfig = JSON.parse(read("src-tauri/tauri.conf.json"));
const security = tauriConfig.app?.security ?? {};
check(
  "Tauri production CSP is set",
  typeof security.csp === "string" && security.csp.trim().length > 0,
  "app.security.csp must be a non-empty CSP string",
);
check(
  "Tauri devCsp is set",
  typeof security.devCsp === "string" && security.devCsp.trim().length > 0,
  "app.security.devCsp must be set so dev mode does not fall back to prod CSP",
);
check(
  "Tauri freezePrototype is enabled",
  security.freezePrototype === true,
  "app.security.freezePrototype should be true",
);
if (typeof security.csp === "string") {
  check(
    "Tauri production CSP forbids remote scripts",
    /script-src\s+'self'(?:;|$)/.test(security.csp) &&
      !/script-src[^;]*https?:/.test(security.csp) &&
      !/script-src[^;]*'unsafe-eval'/.test(security.csp),
    "script-src must be 'self' without remote origins or unsafe-eval",
  );
  check(
    "Tauri production CSP forbids plugins and framing",
    /object-src\s+'none'/.test(security.csp) && /frame-src\s+'none'/.test(security.csp),
    "object-src and frame-src should be 'none'",
  );
}

const capabilities = JSON.parse(read("src-tauri/capabilities/default.json"));
const permissions = capabilities.permissions ?? [];
check(
  "Capabilities do not use broad default permission sets",
  !permissions.some(
    (permission) =>
      typeof permission === "string" &&
      (permission === "core:default" || permission.endsWith(":default")),
  ),
  "replace :default permission sets with explicit allow-* permissions",
);

// --- .gitignore hygiene ----------------------------------------------------
const gitignore = read(".gitignore");
for (const pattern of [
  "models/",
  "binaries/",
  "*.exe",
  "*.pem",
  "*.pfx",
  "*.key",
  ".env",
  "node_modules/",
  "target/",
]) {
  check(
    `.gitignore ignores ${pattern}`,
    gitignore.split(/\r?\n/).some((line) => line.trim() === pattern),
    `missing "${pattern}" in .gitignore`,
  );
}

// --- Report ---------------------------------------------------------------
for (const line of ok) {
  console.log(`ok   ${line}`);
}
for (const line of failures) {
  console.error(`FAIL ${line}`);
}
if (failures.length > 0) {
  console.error(`\n${failures.length} policy check(s) failed.`);
  process.exit(1);
}
console.log(`\nAll ${ok.length} license/security policy checks passed.`);
