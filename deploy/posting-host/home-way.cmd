@echo off
rem ViralFlow: at home, open the ViralFlow address straight on the PC Luck. Undo: home-way-off.cmd
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
set "NAME=luck.tail831301.ts.net"
set "PC=192.168.1.33"
set "HOSTS=%SystemRoot%\System32\drivers\etc\hosts"

echo Checking the PC Luck...
curl.exe -s -o nul --max-time 15 --resolve %NAME%:443:%PC% https://%NAME%/login
if errorlevel 1 (
  echo.
  echo NOT CHANGED: the PC Luck does not answer at %PC%.
  echo Check that it is on, signed in, and on the same home network.
  pause
  exit /b 1
)
findstr /i /c:"%NAME%" "%HOSTS%" >nul && (
  echo Already set up on this computer.
) || (
  >>"%HOSTS%" echo.
  >>"%HOSTS%" echo %PC% %NAME% # ViralFlow home
  ipconfig /flushdns >nul
)
curl.exe -s -o nul --max-time 15 https://%NAME%/login
if errorlevel 1 (echo PROBLEM: the address still does not open.) else (echo OK: this computer can open https://%NAME%/login)
pause
