@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
node "%~dp0scripts\erp-local-launcher.mjs" start
if errorlevel 1 (
  timeout /t 15 /nobreak >nul
  exit /b 1
)
start "" "http://127.0.0.1:5173/home"
exit /b 0
