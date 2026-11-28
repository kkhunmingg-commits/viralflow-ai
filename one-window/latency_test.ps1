# Off-air latency test: N test comments ~25 s apart, logs VRAM peak / camera fps / reply timing. All on D:.
param([int]$Gap = 25)
$comments = @("ผ้าปูนี่ร้อนไหมคะ", "มีสีอื่นไหมคะ", "ส่งกี่วันคะ", "ซักเครื่องได้ไหม", "ขนาด 6 ฟุตมีไหมคะ")
$t0 = Get-Date; $peak = 0; $fps = @()
foreach ($c in $comments) {
    Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8790/api/comment -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes((@{text = $c} | ConvertTo-Json))) | Out-Null
    $end = (Get-Date).AddSeconds($Gap)
    while ((Get-Date) -lt $end) {
        $m = [int](nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits); if ($m -gt $peak) { $peak = $m }
        $a = (Invoke-RestMethod http://127.0.0.1:8790/api/state).out_n; Start-Sleep 2; $b = (Invoke-RestMethod http://127.0.0.1:8790/api/state).out_n; $fps += ($b - $a) / 2
    }
}
Start-Sleep 30
"VRAM peak MiB: $peak"; "camera fps min/avg: {0} / {1:N1}" -f ($fps | Measure -Minimum).Minimum, ($fps | Measure -Average).Average
$since = $t0.AddSeconds(-5)
Get-Content D:\ViralFlowAI\workspace\presenter-lab\live\logs\answers.jsonl -Tail 12 | ForEach-Object { $_ | ConvertFrom-Json } | Where-Object { $_.kind -eq 'reply' } | Select-Object -Last 5 |
    ForEach-Object { "reply: latency {0}s (wait {1} llm {2} tts {3} gen {4} {5}fps) stalls {6}" -f $_.latency_s, $_.wait_s, $_.llm_s, $_.tts_s, $_.gen_s, $_.gen_fps, $_.stalls }
