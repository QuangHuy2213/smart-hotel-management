@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0hotel-backend"
if errorlevel 1 goto fail
if not exist "tools\tao_5_khach_san_demo.ts" goto fail
if not exist "data\imports\vietnam\prepared\VOYNESTA_VIETNAM_READY.json" goto fail
if not exist "data\imports\vietnam\prepared\VOYNESTA_DEMO_IMAGE_MAP.json" goto fail
echo =============================================================
echo VOYNESTA - KICH HOAT CAC KHACH SAN DRAFT DA DU DIEU KIEN
echo CHI DUNG DB DEMO TACH BIET, KHONG NHAN KHACH THAT, VNPAY SANDBOX
echo KHONG SUA ACTIVE/INACTIVE, KHONG NHAP TRUNG, KHONG XOA
echo =============================================================
echo [1/2] XEM TRUOC - KHONG GHI DATABASE
call npx tsx tools/tao_5_khach_san_demo.ts --publish --all-drafts
if errorlevel 1 goto fail
echo.
echo Kiem tra danh sach DU DIEU KIEN va BO QUA.
echo Neu DB dang dung cho website cong khai nhan khach that, DUNG LAI.
set "ACK="
set /p "ACK=Nhap CHAP NHAN DEMO de ghi DB DEMO (Enter de huy): "
if /i not "%ACK%"=="CHAP NHAN DEMO" (
  echo [HUY] Chua ghi database.
  pause
  exit /b 0
)
echo [2/2] GHI DATABASE DEMO
set "VOYNESTA_DEMO_BATCH=ISOLATED_DEMO_ONLY"
set "VOYNESTA_DEMO_PUBLISH=LOCAL_ONLY"
call npx tsx tools/tao_5_khach_san_demo.ts --publish --all-drafts --apply
set "RC=%errorlevel%"
if not "%RC%"=="0" goto fail
echo [OK] Kiem tra tong ket va danh sach bo qua.
pause
exit /b 0
:fail
echo [LOI] Xem log ben tren. Neu da ghi mot phan, co the chay lai sau khi sua loi.
pause
exit /b 1
