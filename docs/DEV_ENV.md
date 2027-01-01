# Development environment

## Verified on

- Windows 11
- Node.js 26.14.0
- npm 11.21.3
- Rust 1.100.1 stable MSVC
- Visual Studio Build Tools 2022, C++ workload
- WebView2 Runtime 158.0.4370.61
- FFmpeg 9.0.2 full build

## Install

```powershell
winget install OpenJS.NodeJS
winget install Rustlang.Rustup
# Visual Studio Build Tools: Desktop development with C++ (includes CMake and MSVC)
# WebView2 Runtime: usually preinstalled on Windows 11
```

### Whisper native dependency (`whisper-rs` / whisper.cpp)

`crates/lyree-whisper` builds whisper.cpp through `whisper-rs-sys` (default
`native` feature). On Windows this needs:

- **CMake** — bundled with Visual Studio Build Tools 2022
  (`Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin`).
- **LLVM / libclang** for bindgen (`LIBCLANG_PATH` pointing at the folder with
  `libclang.dll`). The bindings bundled inside `whisper-rs-sys` are
  Linux-generated and fail MSVC static assertions, so bindgen has to run.
  A lightweight option is `python -m pip install libclang --target <dir>` and
  setting `LIBCLANG_PATH=<dir>\clang\native`.
- Optional `vulkan` feature: Vulkan SDK (`VULKAN_SDK`), and leave
  `WHISPER_DONT_GENERATE_BINDINGS` unset.

`scripts\cargo-env.cmd` and `scripts\tauri.cmd` auto-detect the Build Tools
CMake and libclang in `C:\Users\Kirill\bin\libclang\clang\native` or
`C:\Program Files\LLVM\bin`. See `docs/WHISPER.md` for model locations
(`%LOCALAPPDATA%\com.lyreex.app\models\ggml-*.bin` or `LYREE_WHISPER_MODEL`),
mock backend flags and the Whisper JSON contract.

Rustup is configured with:

```powershell
RUSTUP_HOME=D:\.rustup
CARGO_HOME=D:\.cargo
```

Because PowerShell execution policy may block `npm.ps1`, use `npm.cmd`.

## Run

```powershell
npm.cmd install
npm.cmd run tauri dev
```

## Checks

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run test
npm.cmd run build
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

## Packaging and release checks

```powershell
node scripts/release-preflight.mjs
node --test scripts/release-scripts.test.mjs
npx.cmd tauri info
```

Signing, resource staging and the draft release workflow are documented in
[`docs/RELEASE.md`](RELEASE.md); the in-app updater and rollback in
[`docs/UPDATE.md`](UPDATE.md).

## Clean VM QA

Installer and update stages require clean Windows 10/11 VMs with no Node, Rust, FFmpeg or WebView2 installed. See `docs/planning/RELEASE.md`.

## Knowledge graph (graphify)

The repo keeps a local knowledge graph under `graphify-out/` (gitignored via `.git/info/exclude`). It is a static snapshot, not a live index.

Refresh policy (agent-owned):
- After every major work batch and at every stage merge: run `graphify update .` (incremental, uses the SHA256 cache; seconds to a minute).
- Full rebuild (`/graphify .`) only on structural change: new crate, new feature folder, large refactor, or when the graph drifts noticeably.
- Never run `graphify watch` / `--watch`: it is expensive and not needed for this workflow.
- Keep `graphify-out/` out of commits and PRs; the manifest (`.graphify_build.json`) records corpus exclusions such as `src-tauri/icons/**` and `ico.png`.
- The two AMBIGUOUS edges and dangling/collapsed edges reported by graphify are extraction artifacts, not code defects.
