@echo off
cd /d "%~dp0"
title AgentDock launcher

if exist "runtime\AgentDock.exe" goto run

echo First run: downloading the runtime (about 110 MB), please wait...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $urls=@('https://npmmirror.com/mirrors/electron/33.2.0/electron-v33.2.0-win32-x64.zip','https://cdn.npmmirror.com/binaries/electron/33.2.0/electron-v33.2.0-win32-x64.zip','https://github.com/electron/electron/releases/download/v33.2.0/electron-v33.2.0-win32-x64.zip'); $ok=$false; foreach($u in $urls){ try{ Write-Host ('Trying ' + $u); Invoke-WebRequest -Uri $u -OutFile 'electron.zip' -UseBasicParsing -TimeoutSec 600; $h=(Get-FileHash 'electron.zip' -Algorithm SHA256).Hash.ToLower(); if($h -eq '9f2cb12d87761a5e0bbd69960507172223132cbbfc32737dc4ed9803ae971288'){ Write-Host 'Checksum OK (matches the official Electron release)'; $ok=$true; break } else { Write-Host 'CHECKSUM MISMATCH - file rejected'; Remove-Item 'electron.zip' -Force } } catch { Write-Host 'Failed, trying next source...' } }; if(-not $ok){ exit 1 }; Expand-Archive -Force -Path 'electron.zip' -DestinationPath 'runtime'; Remove-Item 'electron.zip'"
if errorlevel 1 (
  echo.
  echo Download failed. Please check your network or turn on your proxy/VPN, then double-click start.bat again.
  pause
  exit /b 1
)
if not exist "runtime\electron.exe" (
  echo Unexpected download content. Delete the runtime folder and try again.
  pause
  exit /b 1
)
move /y "runtime\electron.exe" "runtime\AgentDock.exe" >nul

:run
if exist "runtime\resources\app" rmdir /s /q "runtime\resources\app"
mkdir "runtime\resources\app"
xcopy /e /y /q "app\*" "runtime\resources\app\" >nul
if exist "runtime\resources\default_app.asar" del /q "runtime\resources\default_app.asar"
start "" "runtime\AgentDock.exe"
exit /b 0
