@echo off
chcp 65001 >nul
call "%~dp0启动监控系统.bat"
exit /b %errorlevel%
