@echo off
rem ============================================
rem  Monitor system launcher (double-click me)
rem  1) start backend if not running
rem  2) open browser at http://127.0.0.1:8090/
rem ============================================
cd /d "%~dp0building_model"

netstat -ano | findstr "LISTENING" | findstr ":8090" >nul
if %errorlevel%==0 goto open

start "monitor-server" /min cmd /c "python serve_live.py"

set N=0
:wait
timeout /t 1 /nobreak >nul
netstat -ano | findstr "LISTENING" | findstr ":8090" >nul
if %errorlevel%==0 goto open
set /a N+=1
if %N% lss 30 goto wait

echo Server did not start in 30s. Open Claude and say: fix serve_live
pause
exit /b 1

:open
start "" "http://127.0.0.1:8090/"
exit /b 0
