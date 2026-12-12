# 中部3天2夜小旅行 — PowerShell 一鍵啟動腳本
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

Write-Host "正在啟動「中部3天2夜小旅行」本機網站（優先使用 http://127.0.0.1:8081）..." -ForegroundColor Green

if (Get-Command node -ErrorAction SilentlyContinue) {
    node server.js --open
} elseif (Get-Command python -ErrorAction SilentlyContinue) {
    Write-Host "未偵測到 Node.js，改用 Python 內建伺服器啟動於 http://127.0.0.1:8081 ..." -ForegroundColor Yellow
    Start-Process "http://127.0.0.1:8081"
    python -m http.server 8081 --bind 127.0.0.1
} else {
    Write-Host "錯誤：找不到 Node.js 或 Python，請先安裝其中任一工具。" -ForegroundColor Red
    Read-Host "按 Enter 鍵結束"
    exit 1
}
