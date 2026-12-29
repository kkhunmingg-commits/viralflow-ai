@echo off
rem ViralFlow: take out what home-way.cmd added (when this computer is used away from home)
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
powershell -NoProfile -Command "$p=Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'; $l=@(Get-Content -LiteralPath $p -Encoding Default | Where-Object { $_ -notmatch '# ViralFlow home\s*$' }); Set-Content -LiteralPath $p -Encoding Default -Value $l"
ipconfig /flushdns >nul
echo Done.
pause
