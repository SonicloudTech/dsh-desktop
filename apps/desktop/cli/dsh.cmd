@echo off
setlocal DisableDelayedExpansion
set "ELECTRON_RUN_AS_NODE=1"
rem The application executable carries a localized product name; resolve the
rem single exe beside the launcher instead of naming it, so the batch stays ASCII.
set "app="
for %%F in ("%~dp0..\..\..\..\*.exe") do set "app=%%~fF"
if not defined app (
  echo dsh: no application executable found beside the launcher 1>&2
  exit /b 1
)
"%app%" --expose-internals "%~dp0..\..\..\app.asar\dsh\node_modules\@deepseek-ai\dsh-desktop-host\lib\cli.js" %*
exit /b %errorlevel%
