@echo off
chcp 65001 >nul
title 中部3天2夜小旅行 - 本機網站啟動器
cd /d "%~dp0"
echo ======================================================
echo   正在啟動「中部3天2夜小旅行」本機網站...
echo   優先網址：http://127.0.0.1:8081
echo ======================================================
where node >nul 2>nul
if %errorlevel%==0 (
    node server.js --open
) else (
    where python >nul 2>nul
    if %errorlevel%==0 (
        start "" "http://127.0.0.1:8081"
        python -m http.server 8081 --bind 127.0.0.1
    ) else (
        echo [錯誤] 本機未安裝 Node.js 或 Python，無法啟動伺服器。
        pause
    )
)
