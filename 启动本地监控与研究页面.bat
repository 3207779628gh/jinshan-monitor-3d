@echo off
setlocal EnableExtensions
chcp 65001 >nul

rem 统一启动本 worktree 的正式监控入口和三个隔离研究服务。
rem 只按端口判断是否已启动，不会重复拉起同一服务。
set "ROOT=%~dp0"

echo [1/4] 检查正式监控服务 8090...
call :start_if_missing 8090 "%ROOT%building_model" "python serve_live.py" "monitor-8090"

echo [2/4] 检查园区总览原型 8092...
call :start_if_missing 8092 "%ROOT%building_model\research\campus-layered-overview\prototype-ui" "node dev-server.mjs" "campus-research-8092"

echo [3/4] 检查 4F 历史研究页 18120...
call :start_if_missing 18120 "%ROOT%building_model\research\4f-authority-rebuild" "python -m http.server 18120 --bind 127.0.0.1" "4f-research-18120"

echo [4/4] 检查 1号楼多楼层研究页 65360...
call :start_if_missing 65360 "%ROOT%" "python -m http.server 65360 --bind 127.0.0.1" "t1-multifloor-65360"

echo.
echo 已完成检查。正式入口将打开；研究页网址见 README.md。
start "" "http://127.0.0.1:8090/"
exit /b 0

:start_if_missing
set "PORT=%~1"
set "WORKDIR=%~2"
set "COMMAND=%~3"
set "TITLE=%~4"
call :is_listening %PORT%
if not errorlevel 1 (
  echo   %PORT% 已在监听，跳过启动。
  exit /b 0
)
if not exist "%WORKDIR%" (
  echo   [错误] 工作目录不存在：%WORKDIR%
  exit /b 1
)
pushd "%WORKDIR%"
start "%TITLE%" /min cmd /d /c "%COMMAND%"
popd
echo   已请求启动 %PORT%：%COMMAND%
exit /b 0

:is_listening
netstat -ano | findstr /R /C:":%~1 .*LISTENING" >nul
exit /b %errorlevel%
