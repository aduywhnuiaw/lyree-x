@echo off
REM Local Tauri helper for Windows. Sets the MSVC and Rust environment first.

if not defined VCVARS set "VCVARS=D:\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if exist "%VCVARS%" call "%VCVARS%" >nul

if not defined RUSTUP_HOME set "RUSTUP_HOME=D:\.rustup"
if not defined CARGO_HOME set "CARGO_HOME=D:\.cargo"
set "PATH=%CARGO_HOME%\bin;%PATH%"

npx.cmd tauri %*
