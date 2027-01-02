@echo off
tasklist /fi "imagename eq AgentDock.exe" | find /i "AgentDock.exe" >nul && (echo Please close AgentDock first, then run this again. & pause & exit /b 1)
if not exist "%APPDATA%\AgentDock" (echo AgentDock data not found. & pause & exit /b 1)
robocopy "%APPDATA%\AgentDock" "%~dp0AgentDock" /E /R:1 /W:1 /XD "Cache" "Code Cache" "GPUCache" "DawnGraphiteCache" "DawnWebGPUCache" "GrShaderCache" "ShaderCache" "CacheStorage" "ScriptCache"
if errorlevel 8 (echo Copy FAILED. See messages above.) else (echo Done. Copy the AgentDock folder to %%APPDATA%% on the new computer.)
pause
