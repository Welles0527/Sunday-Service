@echo off
chcp 65001 >nul
title 聚会出席看板
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -TemporaryAccessCode 2468
echo.
echo 看板已停止。按任意键关闭窗口。
pause >nul
