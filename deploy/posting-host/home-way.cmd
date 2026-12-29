@echo off
rem ViralFlow: at home, open the ViralFlow address straight on the PC Luck. Run again if it stops opening. Undo: home-way-off.cmd
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
set "SELF=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "iex ((Get-Content -Raw -LiteralPath $env:SELF) -split '#PS#',3)[2]"
pause
exit /b
#PS#
$name = 'luck.tail831301.ts.net'
$hosts = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
function Test-Pc($ip) { & curl.exe -s -o NUL --max-time 10 --resolve "${name}:443:$ip" "https://$name/login"; $LASTEXITCODE -eq 0 }
Write-Host 'Looking for the PC Luck on this home network...'
$mine = @(Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | ForEach-Object { $_.IPv4Address.IPAddress } | Where-Object { $_ -match '^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\.' })
$found = $null
foreach ($ip in $mine) {
  $net = $ip -replace '\.\d+$', ''
  $try = 1..254 | ForEach-Object { $c = New-Object Net.Sockets.TcpClient; [pscustomobject]@{ Ip = "$net.$_"; Client = $c; Task = $c.ConnectAsync("$net.$_", 443) } }
  Start-Sleep -Seconds 3
  $open = @($try | Where-Object { $_.Task.Status -eq 'RanToCompletion' } | ForEach-Object { $_.Ip })
  $try | ForEach-Object { $_.Client.Close() }
  # The certificate proves which one is the PC Luck.
  foreach ($one in $open) { if (Test-Pc $one) { $found = $one; break } }
  if ($found) { break }
}
if (-not $found) { Write-Host 'NOT CHANGED: the PC Luck was not found. Is it on, signed in, and on this same home network?' -ForegroundColor Yellow; return }
$keep = @(Get-Content -LiteralPath $hosts -Encoding Default | Where-Object { $_ -notmatch '# ViralFlow home\s*$' })
try { Set-Content -LiteralPath $hosts -Encoding Default -ErrorAction Stop -Value ($keep + "$found $name # ViralFlow home") }
catch { Write-Host 'NOT CHANGED: this computer did not allow the hosts file to be changed.' -ForegroundColor Yellow; return }
ipconfig /flushdns | Out-Null
& curl.exe -s -o NUL --max-time 15 "https://$name/login"
if ($LASTEXITCODE -eq 0) { Write-Host "OK: open https://$name/login on this computer." -ForegroundColor Green } else { Write-Host 'PROBLEM: found the PC, but the address still does not open.' -ForegroundColor Yellow }
