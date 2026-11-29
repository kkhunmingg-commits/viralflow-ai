# Readiness soak (light): every minute log camera/engine frame stats, feeder repeats, free memory, audio guard; send a test
# comment every 4 minutes. Detached; writes logs\soak.jsonl. Test helper 2026-11-29.   python soak_check.py [minutes]
import json, time, sys, urllib.request
M = int(sys.argv[1]) if len(sys.argv) > 1 else 30
A = "http://127.0.0.1:8790"
Q = ["ส่งกี่วันคะ", "ผ้าปูนุ่มไหมคะ", "มีสีอะไรบ้างคะ", "ซักเครื่องได้ไหมคะ", "ราคาเท่าไหร่คะ", "มีไซส์ 6 ฟุตไหมคะ", "เก็บเงินปลายทางได้ไหม", "ของแท้ไหมคะ"]
def get(p):
    try: return json.load(urllib.request.urlopen(A + p, timeout=5))
    except Exception as e: return {"error": repr(e)[:80]}
def post(p, b):
    try: urllib.request.urlopen(urllib.request.Request(A + p, json.dumps(b).encode(), {"Content-Type": "application/json"}), timeout=5).read()
    except Exception: pass
out = open(r"D:\ViralFlowAI\one-window\logs\soak.jsonl", "a", encoding="utf-8")
t0 = time.time(); k = 0
for m in range(M):
    if m % 4 == 1: post("/api/comment", {"text": Q[k % len(Q)]}); k += 1
    time.sleep(60)
    f = get("/api/framestats"); s = get("/api/state")
    try: vc = open(r"D:\ViralFlowAI\one-window\logs\vcam.log", encoding="utf-8").read().strip().splitlines()[-1]
    except Exception: vc = ""
    rec = {"min": m + 1, "t": time.strftime("%H:%M:%S"), "cam_n": (f.get("camera") or {}).get("n"), "cam_over100": (f.get("camera") or {}).get("over100"),
           "eng_max": (f.get("engine") or {}).get("max_ms"), "praew_repeat": f.get("praew_repeat"), "vcam": vc,
           "mem_free_gb": s.get("mem_free_gb"), "engine": ((s.get("status") or {}).get("parts") or {}).get("engine"),
           "audio_alarm": (s.get("audio") or {}).get("alarm"), "voice_age": (s.get("audio") or {}).get("voice_age_s")}
    out.write(json.dumps(rec, ensure_ascii=False) + "\n"); out.flush()
out.write(json.dumps({"done": True, "t": time.strftime("%H:%M:%S")}) + "\n"); out.close()
