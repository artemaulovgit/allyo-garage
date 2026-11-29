@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist .env copy .env.example .env >nul
echo.
echo  Проверка Telegram-бота «Аллё Гараж!»
echo.
node tg-check.js
echo.
pause
