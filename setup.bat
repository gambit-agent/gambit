@echo off
REM Builds Gambit from this checkout and installs it.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1" %*
exit /b %errorlevel%
