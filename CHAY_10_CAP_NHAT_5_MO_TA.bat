@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0hotel-backend" || (echo [LOI] Khong tim thay hotel-backend & pause & exit /b 1)
echo ===========================================================
echo VOYNESTA - RUT GON MO TA KHACH SAN OSM - XEM TRUOC ROI GHI DB
echo ===========================================================
echo.
echo [1/2] XEM TRUOC - CHUA GHI DATABASE
call npx tsx tools/cleanup_demo_hotel_text.ts
if errorlevel 1 (
  echo [LOI] Xem truoc that bai. Khong ghi database.
  pause
  exit /b 1
)
echo.
set "ANSWER="
set /p "ANSWER=Nhap CHAP NHAN de CAP NHAT MO TA (Enter de huy): "
if /I not "%ANSWER%"=="CHAP NHAN" (
  echo [HUY] Chua ghi database.
  pause
  exit /b 0
)
echo.
echo [2/2] CAP NHAT VA SAO LUU MO TA CU
set "VOYNESTA_DESCRIPTION_UPDATE=YES"
call npx tsx tools/cleanup_demo_hotel_text.ts --apply
set "VOYNESTA_DESCRIPTION_UPDATE="
if errorlevel 1 (
  echo [LOI] Cap nhat that bai; xem thong bao o tren.
  pause
  exit /b 1
)
echo [OK] Hoan tat. Tai lai trang chi tiet khach san bang Ctrl+F5.
pause
