@echo off
setlocal EnableExtensions
cd /d "%~dp0"
set "VMS_INTERVIEW=1"
if not exist ".venv\Scripts\python.exe" (
    where py >nul 2>nul
    if errorlevel 1 (
        python -m venv ".venv"
    ) else (
        py -3 -m venv ".venv"
    )
    if errorlevel 1 goto failed
)
".venv\Scripts\python.exe" -c "import flask, requests, cryptography, shapely" >nul 2>nul
if errorlevel 1 (
    ".venv\Scripts\python.exe" -m pip install -r "building_model\requirements.txt"
    if errorlevel 1 goto failed
)
".venv\Scripts\python.exe" -X utf8 "building_model\serve_live.py" --open-browser
if errorlevel 1 goto failed
exit /b 0

:failed
echo Could not start the local demo. Install Python 3.10+ and check the error above.
pause
exit /b 1
