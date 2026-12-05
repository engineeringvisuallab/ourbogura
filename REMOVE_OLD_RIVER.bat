@echo off
rem OUR BOGURA: remove the OLD river (shapefile raster Major_River) completely. Run once in the ourbogura folder, after the changed files are copied in.
rem The old river lived in 3 places (all replaced by the new files, nothing else has to be deleted by hand):
rem   src\bogura\BoguraTerrainData.ts  (RIVER_B64 line)   src\bogura\BoguraTerrain.ts (boguraRiver)   src\terrain\TerrainGenerator.ts (the Bogura river block)
rem This file (1) deletes the build caches that can still hold the old river, (2) checks that no old-river code is left anywhere.
cd /d "%~dp0"
echo.
echo === 1. delete build caches ===
if exist "node_modules\.vite" rmdir /s /q "node_modules\.vite" & echo deleted node_modules\.vite
if exist "dist" rmdir /s /q "dist" & echo deleted dist
echo.
echo === 2. look for the old river ===
set FOUND=0
findstr /s /i /m /c:"RIVER_B64" /c:"boguraRiver" src\*.ts tools\*.py > "%TEMP%\ob_oldriver.txt" 2>nul
for /f "usebackq delims=" %%f in ("%TEMP%\ob_oldriver.txt") do (
  set FOUND=1
  echo STILL HAS OLD RIVER: %%f
)
del "%TEMP%\ob_oldriver.txt" >nul 2>&1
if "%FOUND%"=="0" (echo OK: no old river code or data left.) else (echo Copy the changed files again, then run this file again.)
echo.
echo === 3. new water ===
if exist "src\bogura\water\BoguraWaterData.ts" (echo OK: src\bogura\water\BoguraWaterData.ts) else (echo MISSING: src\bogura\water\BoguraWaterData.ts - run: python tools\make_bogura_water.py .)
if exist "tools\water\Waterbody.kmz" (echo OK: tools\water\Waterbody.kmz) else (echo MISSING: tools\water\Waterbody.kmz)
echo.
echo Next: npx tsc --noEmit ^&^& npm run dev
pause
