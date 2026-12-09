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
# Visual Studio Build Tools: Desktop development with C++
# WebView2 Runtime: usually preinstalled on Windows 11
```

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

## Clean VM QA

Installer and update stages require clean Windows 10/11 VMs with no Node, Rust, FFmpeg or WebView2 installed. See `docs/planning/RELEASE.md`.
