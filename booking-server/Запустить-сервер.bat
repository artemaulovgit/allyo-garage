@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist .env copy .env.example .env >nul
echo.
echo  Аллё Гараж! — сайт и запись
echo  Сайт:    http://127.0.0.1:3000
echo  Админка: http://127.0.0.1:3000/admin/
echo.
echo  Не закрывайте это окно, пока сайт нужен.
echo.
node server.js
pause
