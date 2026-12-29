@echo off
rem ViralFlow: take out what home-way.cmd added (when this computer is used away from home)
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
set "NAME=luck.tail831301.ts.net"
set "PC=192.168.1.33"
set "HOSTS=%SystemRoot%\System32\drivers\etc\hosts"

powershell -NoProfile -Command "$p=$env:HOSTS; $l=@(Get-Content -LiteralPath $p); Set-Content -LiteralPath $p -Encoding ascii -Value @($l | Where-Object { $_ -notmatch '# ViralFlow home\s*$' })"
ipconfig /flushdns >nul
echo Done.
pause
