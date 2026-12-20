@echo off
setlocal
title Skrapheim     
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install it from https://nodejs.org and try again.
  pause
  exit /b 1
)
if not defined WORKBENCH_NO_OPEN set WORKBENCH_OPEN=1

:run
node server.mjs
set CODE=%errorlevel%
set WORKBENCH_OPEN=
if "%CODE%"=="75" goto run
if not "%CODE%"=="0" (
  echo.
  echo The server stopped because of an error, shown above.
  pause
)
exit /b %CODE%
