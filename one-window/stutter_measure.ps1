# 2-minute frame-timing measurement with two test comments (off-air). Prints /api/framestats. Test helper.
param([int]$Warm = 45)
Start-Sleep $Warm
$j = Start-Job { Start-Sleep 20; Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8790/api/comment -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes('{"text":"ส่งกี่วันคะ"}'))
                 Start-Sleep 45; Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8790/api/comment -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes('{"text":"ซักเครื่องได้ไหมคะ"}')) }
Start-Sleep 125; Receive-Job $j -Wait | Out-Null
Invoke-RestMethod http://127.0.0.1:8790/api/framestats | ConvertTo-Json -Depth 4 -Compress
