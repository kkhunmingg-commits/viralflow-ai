# ViralFlow clip maker setup. The web page wraps this script in ViralFlow-Setup.cmd with the site address, this
# account's computer token and the worker files filled in; the person only double-clicks that file.
# Installs per Windows user without admin rights: private Node.js, the worker, a hidden start at every logon.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
Add-Type -AssemblyName System.Windows.Forms
$title = 'ViralFlow สร้างคลิป'
function Box([string]$text, [string]$icon = 'Information') { [void][Windows.Forms.MessageBox]::Show($text, $title, 'OK', $icon) }
$portal = '__PORTAL__'
$token = '__TOKEN__'
$version = '__VERSION__'
$files = @{
__FILES__
}
# Where to install (10 Dec, Lucky: keep C: free). A computer that already has the clip maker keeps its folder, so an
# update never moves it. A new install goes to D:\ViralFlowAI, else the other fixed drive with the most free space,
# else %LOCALAPPDATA% on C:. The folder keeps the name ViralFlowClipMaker: Stop-Worker and the uninstaller find it by it.
$oldDir = Join-Path $env:LOCALAPPDATA 'ViralFlowClipMaker'
$onC = $false
if (Test-Path -LiteralPath (Join-Path $oldDir 'app')) { $dir = $oldDir }
else {
  $drives = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' -ErrorAction SilentlyContinue | Where-Object { $_.DeviceID -ne 'C:' -and $_.FreeSpace -gt 2GB })
  $pick = $drives | Where-Object DeviceID -eq 'D:' | Select-Object -First 1
  if (-not $pick) { $pick = $drives | Sort-Object FreeSpace -Descending | Select-Object -First 1 }
  if ($pick) { $dir = Join-Path ($pick.DeviceID + '\') 'ViralFlowAI\ViralFlowClipMaker' } else { $dir = $oldDir; $onC = $true }
}
$app = Join-Path $dir 'app'
$setupLog = Join-Path $dir 'setup.log'
function Say([string]$text) {
  Write-Host $text
  try { Add-Content -LiteralPath $setupLog -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' ' + $text) -Encoding UTF8 } catch {}
}
$log = Join-Path $dir 'worker.log'
# On the owner's own computer, keep using the repo worker's signed-in Google profiles instead of signing in again.
$repoWorkspace = 'D:\ViralFlowAI\workers\flow-browser\workspace'
# Plain text, not Join-Path: Join-Path stops the whole setup on a computer with no D: drive (12 Dec, Lucky's new PC).
$workspace = if (Test-Path -LiteralPath ($repoWorkspace + '\profiles')) { $repoWorkspace } else { Join-Path $dir 'workspace' }
$utf8 = New-Object Text.UTF8Encoding $false

# Stops this program's hidden launcher and worker, and the older repo-based worker, so only one runs.
function Stop-Worker {
  Get-CimInstance Win32_Process | Where-Object {
    ($_.Name -eq 'wscript.exe' -and $_.CommandLine -like '*ViralFlowClipMaker*') -or
    ($_.Name -eq 'cmd.exe' -and $_.CommandLine -like '*ViralFlowClipMaker*farm.mjs*') -or
    ($_.Name -eq 'node.exe' -and ($_.CommandLine -like '*ViralFlowClipMaker*' -or $_.CommandLine -like '*flow-browser*farm.mjs*'))
  } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

# The running worker keeps worker.log open for writing, so read it with sharing allowed.
function Read-Log {
  if (-not (Test-Path -LiteralPath $log)) { return '' }
  try {
    $stream = New-Object IO.FileStream($log, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]'ReadWrite, Delete')
    try { return (New-Object IO.StreamReader($stream, $utf8)).ReadToEnd() } finally { $stream.Dispose() }
  } catch { return '' }
}

function Find-Chrome {
  @($env:ProgramFiles, ${env:ProgramFiles(x86)}, $env:LOCALAPPDATA) | Where-Object { $_ } |
    ForEach-Object { Join-Path $_ 'Google\Chrome\Application\chrome.exe' } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
}

try {
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  Say 'กำลังติดตั้ง ViralFlow (เครื่องสร้างคลิป + ส่วนขยาย Chrome + ทางลัด) ... ใช้เวลา 2-5 นาที อย่าปิดหน้าต่างนี้'
  Say "ติดตั้งที่: $dir"
  if ($onC) { Say 'หมายเหตุ: เครื่องนี้ไม่มีไดรฟ์อื่นนอกจาก C: จึงติดตั้งลง C: (ใช้พื้นที่ประมาณ 0.3 GB)' }
  $chrome = Find-Chrome
  if (-not $chrome -and (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
    Say '0/3 ยังไม่มี Google Chrome กำลังติดตั้งให้ (ถ้ามีหน้าต่างขออนุญาต กด ใช่/Yes) ...'
    try { & winget.exe install --id Google.Chrome --exact --silent --accept-package-agreements --accept-source-agreements | Out-Host } catch {}
    $chrome = Find-Chrome
  }
  if (-not $chrome) {
    Start-Process 'https://www.google.com/chrome/'
    Box "ต้องมี Google Chrome ในเครื่องก่อน`nติดตั้ง Chrome จากหน้าที่เปิดให้ แล้วดับเบิลคลิกไฟล์ติดตั้งนี้อีกครั้ง" 'Warning'
    exit 1
  }

  # The earlier PowerShell-based autostart (repo copy) is replaced by this install.
  Get-ScheduledTask -TaskName 'ViralFlow Flow Farm' -ErrorAction SilentlyContinue | ForEach-Object {
    Stop-ScheduledTask -TaskName $_.TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $_.TaskName -Confirm:$false -ErrorAction SilentlyContinue
  }
  Stop-Worker
  Start-Sleep -Seconds 1
  New-Item -ItemType Directory -Force -Path $dir, $app, $workspace | Out-Null

  # Private Node.js (checked against nodejs.org's published SHA-256), so nothing else on the computer matters.
  $node = Join-Path $dir 'node\node.exe'
  if (-not (Test-Path -LiteralPath $node)) {
    Say '1/3 ดาวน์โหลด Node.js ...'
    $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
    $base = 'https://nodejs.org/dist/latest-v22.x/'
    $sums = [string](Invoke-WebRequest ($base + 'SHASUMS256.txt') -UseBasicParsing).Content
    $match = [regex]::Match($sums, '([0-9a-f]{64})\s+(node-v[0-9.]+-win-' + $arch + ')\.zip')
    if (-not $match.Success) { throw 'NODE_RELEASE_NOT_FOUND' }
    $zip = Join-Path $dir 'node.zip'
    Invoke-WebRequest ($base + $match.Groups[2].Value + '.zip') -OutFile $zip -UseBasicParsing
    if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $match.Groups[1].Value.ToUpper()) { throw 'NODE_DOWNLOAD_CORRUPT' }
    $unpack = Join-Path $dir 'node-unpack'
    Remove-Item -LiteralPath $unpack, (Join-Path $dir 'node') -Recurse -Force -ErrorAction SilentlyContinue
    Expand-Archive -LiteralPath $zip -DestinationPath $unpack -Force
    Move-Item -LiteralPath (Join-Path $unpack $match.Groups[2].Value) -Destination (Join-Path $dir 'node')
    Remove-Item -LiteralPath $unpack, $zip -Recurse -Force -ErrorAction SilentlyContinue
  }

  Say '2/3 ติดตั้งตัวสร้างคลิป ...'
  foreach ($name in $files.Keys) { [IO.File]::WriteAllBytes((Join-Path $app $name), [Convert]::FromBase64String($files[$name])) }
  [IO.File]::WriteAllText((Join-Path $app 'package.json'),
    '{"name":"viralflow-clip-maker","private":true,"type":"module","dependencies":{"playwright":"1.55.0","ffprobe-static":"3.1.0","ffmpeg-static":"5.2.0"}}', $utf8)
  # The worker keeps finished clips in D:\ViralFlowAI\clip-library by default; a computer with no D: keeps them in the install folder.
  $libraryLine = @(); if (-not (Test-Path -LiteralPath 'D:\')) { $libraryLine = @("FLOW_LIBRARY_DIR=$(Join-Path $dir 'clip-library')") }
  [IO.File]::WriteAllText((Join-Path $app 'farm.env'), ((@(
    "FLOW_PORTAL_URL=$portal", "FLOW_WORKER_TOKEN=$token", 'FLOW_WINDOW=offscreen', 'FLOW_CHROME_CHANNEL=chrome',
    'FLOW_MAX_CREDITS_PER_CLIP=10', 'FLOW_WATCH_SECONDS=60', "FLOW_WORKSPACE=$workspace", 'FLOW_INSTALLED=1'
  ) + $libraryLine) -join "`r`n"), $utf8)
  $env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = '1'
  $env:npm_config_cache = Join-Path $dir 'npm-cache'
  $env:Path = (Join-Path $dir 'node') + ';' + $env:Path
  Push-Location -LiteralPath $app
  try { & (Join-Path $dir 'node\npm.cmd') install --omit=dev --no-audit --no-fund --loglevel=error | Out-Host }
  finally { Pop-Location }
  if ($LASTEXITCODE -ne 0) { throw "NPM_INSTALL_FAILED ($LASTEXITCODE)" }

  # 19 Nov (Lucky: one install for everything): the ViralFlow Chrome extension (Shopee/Lazada + auto-post to Facebook,
  # Instagram, YouTube) lives in the app folder; the worker rewrites it on every update and it reloads itself.
  $extension = Join-Path $app 'chrome-extension'
  $writeExtension = "const [app, portal] = process.argv.slice(1); import(require('url').pathToFileURL(require('path').join(app, 'extension.mjs')).href).then(m => m.writeExtension(app, portal)).catch(e => { console.error(e); process.exit(1); })"
  & $node -e $writeExtension $app $portal | Out-Null
  if ($LASTEXITCODE -ne 0) { Say 'เขียนส่วนขยาย Chrome ไม่สำเร็จ (เครื่องสร้างคลิปจะเขียนให้ตอนเริ่มทำงาน)' }

  Say '3/3 ตั้งให้เปิดเองแบบซ่อนทุกครั้งที่เปิดคอม ...'
  # wscript runs the worker with no window and starts it again a minute after it stops.
  $command = 'cmd /c ""' + $node + '" farm.mjs --watch > "' + $log + '" 2>&1"'
  $vbs = Join-Path $dir 'run-hidden.vbs'
  [IO.File]::WriteAllText($vbs, (@(
    'Set shell = CreateObject("WScript.Shell")',
    ('shell.CurrentDirectory = "' + $app + '"'),
    'Do',
    ('  shell.Run "' + $command.Replace('"', '""') + '", 0, True'),
    '  WScript.Sleep 60000',
    'Loop'
  ) -join "`r`n"), [Text.Encoding]::Unicode)
  $startup = 'wscript.exe "' + $vbs + '"'
  Set-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'ViralFlowClipMaker' -Value $startup
  # Desktop shortcut to the website (rewritten each run, so it always points at this site).
  try {
    $desktop = [Environment]::GetFolderPath('Desktop')
    if ($desktop) { [IO.File]::WriteAllText((Join-Path $desktop 'ViralFlow.url'), "[InternetShortcut]`r`nURL=$portal/`r`n", [Text.Encoding]::ASCII) }
  } catch { Say 'สร้างทางลัด ViralFlow บนเดสก์ท็อปไม่สำเร็จ (ข้ามได้)' }

  $uninstallPs1 = Join-Path $dir 'uninstall.ps1'
  [IO.File]::WriteAllText($uninstallPs1, (@'
Add-Type -AssemblyName System.Windows.Forms
$dir = $PSScriptRoot
$answer = [Windows.Forms.MessageBox]::Show("ถอนการติดตั้งเครื่องสร้างคลิป ViralFlow?`nบัญชี Google ที่ล็อกอินไว้ในเครื่องนี้จะถูกลบด้วย (คลิปในเว็บไม่หาย)", 'ViralFlow สร้างคลิป', 'YesNo', 'Question')
if ($answer -ne 'Yes') { exit }
Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'ViralFlowClipMaker' -ErrorAction SilentlyContinue
Remove-Item -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ViralFlowClipMaker' -Recurse -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process | Where-Object { $_.Name -in 'wscript.exe', 'node.exe', 'chrome.exe' -and $_.CommandLine -like '*ViralFlowClipMaker*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2
Start-Process cmd.exe -ArgumentList ('/c timeout /t 2 /nobreak >nul & rmdir /s /q "' + $dir + '"') -WindowStyle Hidden
[void][Windows.Forms.MessageBox]::Show('ถอนการติดตั้งแล้ว', 'ViralFlow สร้างคลิป')
'@), (New-Object Text.UTF8Encoding $true))
  $entry = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ViralFlowClipMaker'
  New-Item -Path $entry -Force | Out-Null
  Set-ItemProperty -Path $entry -Name DisplayName -Value $title
  Set-ItemProperty -Path $entry -Name DisplayVersion -Value $version
  Set-ItemProperty -Path $entry -Name Publisher -Value 'ViralFlow'
  Set-ItemProperty -Path $entry -Name InstallLocation -Value $dir
  Set-ItemProperty -Path $entry -Name UninstallString -Value ('powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $uninstallPs1 + '"')
  Set-ItemProperty -Path $entry -Name NoModify -Value 1 -Type DWord
  Set-ItemProperty -Path $entry -Name NoRepair -Value 1 -Type DWord

  # Clear the last run's log so an old message is not taken for this one; retry while a stopped worker lets go of it.
  Stop-Worker
  foreach ($i in 1..10) {
    Remove-Item -LiteralPath $log -Force -ErrorAction SilentlyContinue
    if (-not (Test-Path -LiteralPath $log)) { break }
    Start-Sleep -Milliseconds 500
  }
  Start-Process wscript.exe -ArgumentList ('"' + $vbs + '"')

  # Wait for the worker's first check with the website: a summary line means the token works.
  Say 'กำลังเชื่อมกับเว็บ ...'
  $deadline = (Get-Date).AddSeconds(90); $text = ''
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 3
    $text = Read-Log
    if ($text -match '"made"|ล็อกอิน|PORTAL_|INVALID_|SET_FLOW|FFPROBE|Error') { break }
  }
  if ($text -match 'PORTAL_ACCOUNTS_401') { throw 'TOKEN_REJECTED: ดาวน์โหลดไฟล์ติดตั้งใหม่จากหน้าเว็บ (ไฟล์เก่าใช้ไม่ได้เมื่อดาวน์โหลดไฟล์ใหม่)' }
  if ($text -notmatch '"made"|ล็อกอิน') { throw ("WORKER_DID_NOT_START`n" + (($text -split "`n" | Select-Object -Last 5) -join "`n")) }
  # Chrome only lets a person add an extension from a folder: if this Chrome does not have it yet, open the page and
  # the folder for them and put the folder's address on the clipboard (done once; later updates need nothing).
  $loaded = $false
  $chromeData = Join-Path $env:LOCALAPPDATA 'Google\Chrome\User Data'
  $needle = $extension.Replace('\', '\\')
  if (Test-Path -LiteralPath $chromeData) {
    foreach ($prefs in Get-ChildItem -LiteralPath $chromeData -Directory -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName 'Secure Preferences' }) {
      if ((Test-Path -LiteralPath $prefs) -and ([IO.File]::ReadAllText($prefs)).IndexOf($needle, [StringComparison]::OrdinalIgnoreCase) -ge 0) { $loaded = $true; break }
    }
  }
  $extensionNote = 'ส่วนขยาย ViralFlow ใน Chrome: ติดตั้งไว้แล้ว อัปเดตเองอัตโนมัติ'
  if ((Test-Path -LiteralPath (Join-Path $extension 'manifest.json')) -and -not $loaded) {
    try { Set-Clipboard -Value $extension } catch {}
    Start-Process $chrome -ArgumentList 'chrome://extensions/'
    # 12 Dec: on a PC with only C: the folder sits deep in hidden AppData and Lucky could not find it in Chrome's picker.
    # Open the folder ABOVE it with chrome-extension selected, ready to drag onto the Extensions page, and leave a
    # desktop shortcut that opens the same view again later.
    Start-Process explorer.exe -ArgumentList ('/select,"' + $extension + '"')
    try {
      $desktop = [Environment]::GetFolderPath('Desktop')
      if ($desktop) {
        $link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $desktop 'ViralFlow ส่วนขยาย Chrome.lnk'))
        $link.TargetPath = 'explorer.exe'; $link.Arguments = '/select,"' + $extension + '"'; $link.Save()
      }
    } catch { Say 'สร้างทางลัดโฟลเดอร์ส่วนขยายบนเดสก์ท็อปไม่สำเร็จ (ข้ามได้)' }
    $extensionNote = "อีกขั้นเดียว (ครั้งเดียว) ติดตั้งส่วนขยาย ViralFlow ใน Chrome ที่เปิดให้:`n1. ในหน้าส่วนขยายของ Chrome เปิดสวิตช์ 'โหมดนักพัฒนาซอฟต์แวร์' มุมขวาบน`n2. ในหน้าต่างโฟลเดอร์ที่เปิดให้ จะมีโฟลเดอร์ chrome-extension ถูกเลือกไว้ ลากโฟลเดอร์นั้นไปปล่อยบนหน้าส่วนขยายของ Chrome`n`nหรือ: กด 'โหลดส่วนขยายที่แยกไว้' แล้วกด Ctrl+V ที่ช่องที่อยู่ (คัดลอกให้แล้ว) แล้วกด 'เลือกโฟลเดอร์'`nเปิดโฟลเดอร์นี้อีกครั้งได้จากทางลัด 'ViralFlow ส่วนขยาย Chrome' บนเดสก์ท็อป`n`nโฟลเดอร์: $extension`nต่อไปส่วนขยายอัปเดตเอง ไม่ต้องติดตั้งซ้ำ"
  }
  Say 'ติดตั้งเสร็จแล้ว'
  Box "ติดตั้งเสร็จแล้ว เครื่องสร้างคลิปทำงานเบื้องหลังและจะเปิดเองทุกครั้งที่เปิดคอม`nทางลัด ViralFlow อยู่บนเดสก์ท็อป`n`n$extensionNote`n`nขั้นต่อไป: ในหน้าเว็บ (สร้างคลิปฟรี) กด + ผูกบัญชี Google`nภายใน 1 นาที Chrome จะเปิดหน้าล็อกอิน Google ให้ ล็อกอินเสร็จแล้วปิดหน้าต่างนั้นได้เลย`n`nถอนการติดตั้ง: Settings > Apps > ViralFlow สร้างคลิป"
  exit 0
} catch {
  Say ('ติดตั้งไม่สำเร็จ: ' + $_.Exception.Message)
  Write-Host ('ติดตั้งไม่สำเร็จ: ' + $_.Exception.Message) -ForegroundColor Red
  try { Set-Content -LiteralPath (Join-Path $env:TEMP 'ViralFlow-setup-error.txt') -Value ($_ | Out-String) -Encoding UTF8 } catch {}
  Box ("ติดตั้งไม่สำเร็จ`n`n" + $_.Exception.Message + "`n`nบันทึก: $setupLog`n$log`nดับเบิลคลิกไฟล์ติดตั้งอีกครั้งได้ ขั้นที่เสร็จแล้วจะข้ามไป") 'Error'
  exit 1
}
