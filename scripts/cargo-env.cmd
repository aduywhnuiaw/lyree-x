@echo off
REM Local Windows build helper for Lyree X.
REM Edit VCVARS if Visual Studio Build Tools live elsewhere.

if not defined VCVARS set "VCVARS=D:\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
if exist "%VCVARS%" call "%VCVARS%" >nul

if not defined RUSTUP_HOME set "RUSTUP_HOME=D:\.rustup"
if not defined CARGO_HOME set "CARGO_HOME=D:\.cargo"
set "PATH=%CARGO_HOME%\bin;%PATH%"

REM CMake ships with Visual Studio Build Tools; add it for whisper-rs-sys.
if exist "D:\BuildTools\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe" set "PATH=D:\BuildTools\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin;%PATH%"
if exist "C:\Program Files\Microsoft Visual Studio\2022\Community\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe" set "PATH=C:\Program Files\Microsoft Visual Studio\2022\Community\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin;%PATH%"

REM whisper-rs-sys generates Windows bindings with bindgen, which needs libclang.
if not defined LIBCLANG_PATH if exist "C:\Users\Kirill\bin\libclang\clang\native\libclang.dll" set "LIBCLANG_PATH=C:\Users\Kirill\bin\libclang\clang\native"
if not defined LIBCLANG_PATH if exist "C:\Program Files\LLVM\bin\libclang.dll" set "LIBCLANG_PATH=C:\Program Files\LLVM\bin"

cargo %*
