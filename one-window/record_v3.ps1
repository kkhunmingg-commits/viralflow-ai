# Record the proof clip: canvas (camera output) video + Praew's own audio from the engine, with one test comment. All on D:.
param([string]$Out = "D:\ViralFlowAI\one-window\motion-test-v3.mp4", [int]$Seconds = 24, [string]$Comment = "ชุดเครื่องนอนนี่ผ้านุ่มไหมคะ")
$env:TEMP = "D:\ViralFlowAI\tmp"
$T = "D:\ViralFlowAI\tmp"; $eng = "$T\v3_engine.mp4"; $can = "$T\v3_canvas.mp4"
Remove-Item $eng, $can -ErrorAction SilentlyContinue
$ctl = { param($b) Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8760/api/control -ContentType 'application/json' -Body $b }
& $ctl '{"action":"rec_start","path":"D:\\ViralFlowAI\\tmp\\v3_engine.mp4"}' | Out-Null
$t0 = Get-Date
$job = Start-Job -ArgumentList $Comment { param($c) Start-Sleep 2; Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8790/api/comment -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes((@{text = $c} | ConvertTo-Json))) }
& D:\ViralFlowAI\workspace\presenter-lab\venv-gpu\Scripts\python.exe D:\ViralFlowAI\one-window\record_test.py $can $Seconds
& $ctl '{"action":"rec_stop"}' | Out-Null
Receive-Job $job -Wait | Out-Null
for ($i = 0; $i -lt 60 -and -not (Test-Path $eng); $i++) { Start-Sleep 1 }
Start-Sleep 2
# canvas video + engine audio (both started within ~0.3 s of each other)
ffmpeg -y -v error -i $can -i $eng -map 0:v -map 1:a -c:v copy -c:a aac -b:a 160k -shortest $Out
"done $Out"
