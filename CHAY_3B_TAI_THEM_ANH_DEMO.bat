@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
py -3 --version >nul 2>&1
if errorlevel 1 (
 python "hotel-backend\tools\tai_them_anh_demo.py"
) else (
 py -3 "hotel-backend\tools\tai_them_anh_demo.py"
)
if errorlevel 1 (
 echo [LOI] Kiem tra mang va log. Chay lai de tai anh con thieu.
 pause
 exit /b 1
)
echo [OK] Da tai anh va cap nhat bang anh cuc bo. Chua ghi database.
pause
