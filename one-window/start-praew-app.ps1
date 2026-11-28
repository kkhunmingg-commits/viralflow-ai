# Praew LIVE - one window. Double-click "แพรวไลฟ์" on the desktop (runs this hidden).
#  1. closes the old stacked windows (OBS / OBS projector, the old "Praew Live" picture window)
#  2. starts the app server (praew_app.py on 127.0.0.1:8790; it starts the supervisor, the virtual camera feeder, the web bridge)
#  3. opens ONE Chrome app window "แพรวไลฟ์" (own profile on D:, never the normal Chrome)
# -Autostart : also press Start (used when the ViralFlow website starts the live)
param([switch]$Autostart)
$ErrorActionPreference = "Continue"
$OW = "D:\ViralFlowAI\one-window"; $LIVE = "D:\ViralFlowAI\workspace\presenter-lab\live"
$env:TEMP = "D:\ViralFlowAI\tmp"; $env:TMP = "D:\ViralFlowAI\tmp"; $env:PYTHONIOENCODING = "utf-8"; $env:PYTHONDONTWRITEBYTECODE = "1"
New-Item -ItemType Directory -Force "$OW\logs", "D:\ViralFlowAI\tmp" | Out-Null
function Log($m) { Add-Content -Path "$OW\logs\launcher.log" -Value ("{0} {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $m) -Encoding UTF8 }
function Up($u) { try { Invoke-RestMethod -Uri $u -TimeoutSec 2 | Out-Null; return $true } catch { return $false } }
Log "launcher start (autostart=$Autostart)"

# 1) old windows: OBS (+ its projector) and an engine that still opens its own window
Get-Process obs64 -ErrorAction SilentlyContinue | ForEach-Object { Log "closing OBS pid $($_.Id)"; $_.CloseMainWindow() | Out-Null; Start-Sleep 3; if (-not $_.HasExited) { Stop-Process -Id $_.Id -Force } }
$oldEngine = Get-CimInstance Win32_Process -Filter "name='python.exe'" | Where-Object { $_.CommandLine -match 'live_engine\.py' -and $_.CommandLine -notmatch '--headless' }
if ($oldEngine) {
    Log "old engine with its own window found: stopping the old supervisor (the app restarts it headless)"
    try { Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8760/api/shutdown -ContentType "application/json" -Body "{}" -TimeoutSec 30 | Out-Null } catch {}
    Start-Sleep 12
    $oldEngine | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

# 2) app server (hidden)
if (-not (Up "http://127.0.0.1:8790/api/state")) {
    Start-Process -WindowStyle Hidden -FilePath "$LIVE\venv-tiktok\Scripts\python.exe" -ArgumentList "`"$OW\praew_app.py`"" -WorkingDirectory $OW `
        -RedirectStandardOutput "$OW\logs\app_stdout.log" -RedirectStandardError "$OW\logs\app_stderr.log"
    for ($i = 0; $i -lt 60 -and -not (Up "http://127.0.0.1:8790/api/state"); $i++) { Start-Sleep -Milliseconds 500 }
    Log "app server up: $(Up 'http://127.0.0.1:8790/api/state')"
}
if ($Autostart) { try { Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8790/api/start -ContentType "application/json" -Body "{}" -TimeoutSec 5 | Out-Null; Log "autostart sent" } catch { Log "autostart failed $_" } }

# 3) the one window (bring it to the front if it is already open)
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public class W { public delegate bool EnumProc(IntPtr h, IntPtr p);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr p);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 public static IntPtr Find(string t) { IntPtr r = IntPtr.Zero; EnumWindows((h, p) => { var s = new StringBuilder(256); GetWindowText(h, s, 256);
   if (IsWindowVisible(h) && s.ToString() == t) { r = h; return false; } return true; }, IntPtr.Zero); return r; } }
"@
$h = [W]::Find("แพรวไลฟ์")
if ($h -ne [IntPtr]::Zero) { [W]::ShowWindow($h, 9) | Out-Null; [W]::SetForegroundWindow($h) | Out-Null; Log "window already open: brought to front"; exit }
$chrome = @("C:\Program Files\Google\Chrome\Application\chrome.exe", "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe", "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
$prof = "$OW\chrome-profile"; New-Item -ItemType Directory -Force $prof | Out-Null
$cargs = @("--app=http://127.0.0.1:8790/", "--user-data-dir=`"$prof`"", "--disk-cache-dir=`"$prof\cache`"", "--window-position=0,0", "--window-size=1560,1040",
          "--no-first-run", "--no-default-browser-check", "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
          "--disable-backgrounding-occluded-windows", "--disable-features=CalculateNativeWinOcclusion,Translate", "--autoplay-policy=no-user-gesture-required")
Start-Process -FilePath $chrome -ArgumentList $cargs
Log "window opened with $chrome"
