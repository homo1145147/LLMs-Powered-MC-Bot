@echo off
chcp 936 >nul
setlocal
cd /d "%~dp0"
title bot 代理控制台

rem ---- 查找 node.exe：优先包内 runtime\node.exe，其次 PATH，再找常见安装位置和 WorkBuddy 自带 ----
set "NODE_EXE="
if exist "%~dp0runtime\node.exe" set "NODE_EXE=%~dp0runtime\node.exe"
if not defined NODE_EXE for %%I in (node.exe) do if not defined NODE_EXE set "NODE_EXE=%%~$PATH:I"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE (
    for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do if exist "%%~D\node.exe" set "NODE_EXE=%%~D\node.exe"
)

set "MENU=0"
if /i "%~1"=="run" goto :run
if /i "%~1"=="stop" goto :stop
if /i "%~1"=="log" goto :log
if /i "%~1"=="test" goto :selftest
if /i "%~1"=="status" goto :status
if /i "%~1"=="switch" goto :switch
if /i "%~1"=="ids" goto :editids

:menu
if not defined NODE_EXE (
    echo [错误] 未找到 node.exe，请先安装 Node.js 并加入 PATH。
    goto :done
)
call :ensureids
if errorlevel 1 exit /b 1
set "MENU=1"
cls
echo ================================================
echo                bot 代理控制台
echo ================================================
echo   1. 启动 bot 代理   先选游戏进程，再前台运行
echo   2. 停止 bot 代理
echo   3. 查看最近 25 行日志
echo   4. 自检             连 MCP + DeepSeek，不发聊天
echo   5. 查看运行状态
echo   6. 切换桥接的游戏进程 代理不关闭
echo   7. 修改 OWNER / SELF 账号
echo   0. 退出
echo ================================================
echo.
set "choice="
set /p "choice=请输入编号后回车: "
if "%choice%"=="1" goto :run
if "%choice%"=="2" goto :stop
if "%choice%"=="3" goto :log
if "%choice%"=="4" goto :selftest
if "%choice%"=="5" goto :status
if "%choice%"=="6" goto :switch
if "%choice%"=="7" goto :editids
if "%choice%"=="0" exit /b 0
goto :menu

:run
if not defined NODE_EXE (
    echo [错误] 未找到 node.exe，请先安装 Node.js 并加入 PATH。
    goto :done
)
call :ensureids
if errorlevel 1 goto :done
if not exist "llm_config.json" (
    echo [错误] 缺少 llm_config.json，请先配置 DeepSeek 的 baseUrl / model / apiKey。
    goto :done
)
chcp 65001 >nul
"%NODE_EXE%" select_mc.mjs select
set "SEL=%errorlevel%"
chcp 936 >nul
if not "%SEL%"=="0" (
    echo [提示] 未选定游戏进程，已取消启动。
    goto :done
)
echo [提示] 请确认所选 Minecraft 已启动并进入服务器；没启动的话代理会自动等待。
echo [提示] 停止代理：按 Ctrl+C，或运行本脚本选 2。重复运行会自动顶掉旧代理。
echo.
chcp 65001 >nul
"%NODE_EXE%" bot_agent.mjs
set "RC=%errorlevel%"
chcp 936 >nul
if not "%RC%"=="0" echo [警告] 代理异常退出，错误码 %RC%
goto :done

:switch
if not defined NODE_EXE (
    echo [错误] 未找到 node.exe，请先安装 Node.js 并加入 PATH。
    goto :done
)
chcp 65001 >nul
"%NODE_EXE%" select_mc.mjs switch
chcp 936 >nul
goto :done

:stop
set "PID="
if exist "bot_agent.pid" set /p PID=<bot_agent.pid
if not defined PID (
    echo 当前没有 pid 文件，代理可能未在运行。
    goto :done
)
taskkill /f /pid %PID% >nul 2>nul
if errorlevel 1 (
    echo 未找到进程 %PID%，可能已停止。
) else (
    echo 已停止 bot 代理，pid=%PID%。
)
del "bot_agent.pid" >nul 2>nul
goto :done

:log
if not exist "bot_agent.log" (
    echo 暂无日志文件。
    goto :done
)
chcp 65001 >nul
"%NODE_EXE%" -e "const fs=require('fs');const l=fs.readFileSync('bot_agent.log','utf8').trim().split(/\r?\n/);console.log(l.slice(-25).join('\n'))"
chcp 936 >nul
goto :done

:status
chcp 65001 >nul
"%NODE_EXE%" -e "const fs=require('fs');try{const p=parseInt(fs.readFileSync('bot_agent.pid','utf8'),10);if(!p)throw 0;process.kill(p,0);console.log('bot 代理运行中，pid='+p)}catch(e){console.log('bot 代理未运行')};try{const t=JSON.parse(fs.readFileSync('bot_target.json','utf8'));console.log('当前目标：pid='+(t.pid||'-')+' user='+(t.user||'-')+' dir='+t.gameDir)}catch(e){console.log('当前目标：未指定，默认跟随最后启动的游戏')}"
chcp 936 >nul
goto :done

:editids
if not defined NODE_EXE (
    echo [错误] 未找到 node.exe，请先安装 Node.js 并加入 PATH。
    goto :done
)
"%NODE_EXE%" bot_ids.mjs check >nul 2>nul
if errorlevel 1 (
    echo [提示] 当前账号尚未填写，请先完成首次配置。
    call :promptids 1
    goto :done
)
echo.
echo ---- 修改 OWNER / SELF 账号 ----
call :promptids 0
goto :done

:selftest
if not defined NODE_EXE (
    echo [错误] 未找到 node.exe。
    goto :done
)
chcp 65001 >nul
"%NODE_EXE%" bot_agent.mjs --selftest
chcp 936 >nul
goto :done

rem ---- 首次配置检查：bot_agent.mjs 里的 OWNER / SELF 为空或占位符时，先要求输入 ----
:ensureids
if not defined NODE_EXE exit /b 1
"%NODE_EXE%" bot_ids.mjs check >nul 2>nul
if not errorlevel 1 exit /b 0
echo.
echo ================================================
echo  [账号配置] 检测到 bot_agent.mjs 里的 OWNER / SELF 还没填写
echo    OWNER = 主人账号（你自己，可以指挥 bot 做事）
echo    SELF  = 小号账号（bot 在游戏里操控的角色）
echo  请填写与游戏内 ID 完全一致的账号（3~16 位字母/数字/下划线）
echo ================================================
call :promptids 1
if errorlevel 1 exit /b 1
echo.
exit /b 0

rem ---- 读取当前 OWNER / SELF 到 CUR_OWNER / CUR_SELF ----
:loadids
set "CUR_OWNER="
set "CUR_SELF="
for /f "usebackq tokens=1,* delims=," %%A in (`"%NODE_EXE%" bot_ids.mjs get 2^>nul`) do (
    set "CUR_OWNER=%%A"
    set "CUR_SELF=%%B"
)
exit /b 0

rem ---- 交互输入 OWNER / SELF 并写入；%1=1 必填，%1=0 可留空保持原值 ----
:promptids
set "P_MODE=%~1"
if not "%P_MODE%"=="0" goto :promptids_owner
call :loadids
echo 当前 OWNER=%CUR_OWNER%   SELF=%CUR_SELF%
echo 直接回车表示保持原值。
:promptids_owner
set "IN_OWNER="
if "%P_MODE%"=="0" (
    set /p "IN_OWNER=新的 OWNER（主人账号，留空不改）: "
) else (
    set /p "IN_OWNER=请输入主人账号 OWNER（你自己的游戏 ID）: "
)
if not defined IN_OWNER if "%P_MODE%"=="1" (
    echo [提示] OWNER 不能为空，请重新输入。
    goto :promptids_owner
)
:promptids_self
set "IN_SELF="
if "%P_MODE%"=="0" (
    set /p "IN_SELF=新的 SELF（小号账号，留空不改）: "
) else (
    set /p "IN_SELF=请输入小号账号 SELF（bot 操控的游戏 ID）: "
)
if not defined IN_SELF if "%P_MODE%"=="1" (
    echo [提示] SELF 不能为空，请重新输入。
    goto :promptids_self
)
"%NODE_EXE%" bot_ids.mjs set "%IN_OWNER%" "%IN_SELF%" >nul 2>nul
set "RC=%errorlevel%"
if "%RC%"=="0" goto :promptids_ok
if "%RC%"=="2" echo [错误] OWNER 不合法：需 3~16 位字母/数字/下划线，且不能是占位符（如 YourMainAccount）。
if "%RC%"=="3" echo [错误] SELF 不合法：需 3~16 位字母/数字/下划线，且不能是占位符（如 YourBotAccount）。
if "%RC%"=="4" echo [错误] OWNER 和 SELF 不能是同一个账号。
if "%RC%"=="5" (
    echo [错误] 在 bot_agent.mjs 中找不到 OWNER / SELF 常量定义，无法写入。
    exit /b 1
)
echo [提示] 请重新输入。
if "%P_MODE%"=="0" goto :promptids
goto :promptids_owner
:promptids_ok
set "OUT_OWNER="
set "OUT_SELF="
for /f "usebackq tokens=1,* delims=," %%A in (`"%NODE_EXE%" bot_ids.mjs get 2^>nul`) do (
    set "OUT_OWNER=%%A"
    set "OUT_SELF=%%B"
)
echo [完成] 已写入：OWNER=%OUT_OWNER%   SELF=%OUT_SELF%
exit /b 0

:done
if "%MENU%"=="1" (
    echo .
    pause
    goto :menu
)
exit /b 0
