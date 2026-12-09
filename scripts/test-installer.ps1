param(
  [string]$Installer
)

$ErrorActionPreference = "Stop"

if (-not $Installer) {
  $Installer = Get-ChildItem "target\release\bundle\nsis\*.exe" |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1 -ExpandProperty FullName
}

if (-not $Installer -or -not (Test-Path $Installer)) {
  throw "Installer not found. Build it with scripts\tauri.cmd build"
}

$sizeMb = [math]::Round((Get-Item $Installer).Length / 1MB, 1)
Write-Host "Installer: $Installer ($sizeMb MB)"

Write-Host "Stopping running Lyree X processes..."
Get-Process lyree-x -ErrorAction SilentlyContinue | Stop-Process -Force

Write-Host "Silent install..."
Start-Process -FilePath $Installer -ArgumentList "/S" -Wait

$candidates = @(
  (Join-Path $env:LOCALAPPDATA "Lyree X\lyree-x.exe"),
  (Join-Path $env:LOCALAPPDATA "Lyree X\Lyree X.exe"),
  (Join-Path $env:LOCALAPPDATA "Programs\Lyree X\lyree-x.exe"),
  (Join-Path $env:LOCALAPPDATA "Programs\Lyree X\Lyree X.exe"),
  (Join-Path $env:ProgramFiles "Lyree X\lyree-x.exe"),
  (Join-Path $env:ProgramFiles "Lyree X\Lyree X.exe")
)

$exe = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $exe) {
  throw "Installed executable not found. Checked: $($candidates -join ', ')"
}

Write-Host "Installed executable: $exe"
Write-Host "Version: $((Get-Item $exe).VersionInfo.FileVersion)"

$process = Start-Process -FilePath $exe -PassThru
Start-Sleep -Seconds 6

if ($process.HasExited) {
  throw "Installed app exited immediately with code $($process.ExitCode)"
}

Write-Host "App launched: PID $($process.Id)"
Stop-Process -Id $process.Id -Force

$uninstaller = Get-ChildItem (Split-Path $exe) -Filter "uninstall*.exe" -ErrorAction SilentlyContinue |
  Select-Object -First 1

if ($uninstaller) {
  Write-Host "Uninstalling: $($uninstaller.FullName)"
  Start-Process -FilePath $uninstaller.FullName -ArgumentList "/S" -Wait
  Write-Host "Uninstall complete."
} else {
  Write-Warning "Uninstaller not found; remove the install manually."
}

Write-Host "Installer check complete."
