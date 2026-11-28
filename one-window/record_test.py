# Record N seconds of the one-window camera output to an mp4. Test helper, all on D:.
#   venv-gpu\Scripts\python.exe record_test.py out.mp4 [seconds]
# 2026-11-28: reads the /out.mjpg stream and keeps EVERY frame (polling /out.jpg on its own 25 Hz clock aliased with the 25 fps
# source and itself produced repeated/skipped frames that were not in the camera feed).
import sys, time, urllib.request, subprocess, json
out = sys.argv[1]; secs = float(sys.argv[2]) if len(sys.argv) > 2 else 20
FPS = 25
ff = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-preset", "veryfast",
                       "-crf", "19", "-pix_fmt", "yuv420p", out], stdin=subprocess.PIPE)
r = urllib.request.urlopen("http://127.0.0.1:8790/out.mjpg", timeout=5)
t0 = time.time(); n = 0; last = None; dup = 0; gaps = 0; tl = None; buf = b""
while n < secs * FPS:
    d = r.read1(262144) if hasattr(r, "read1") else r.read(65536)
    if not d: break
    buf += d
    while True:
        a = buf.find(b"\xff\xd8"); b = buf.find(b"\xff\xd9", a + 2) if a >= 0 else -1
        if a < 0 or b < 0: break
        jpg = buf[a:b + 2]; buf = buf[b + 2:]; now = time.time()
        if tl and now - tl > 0.06: gaps += 1
        tl = now
        if jpg == last: dup += 1
        last = jpg; ff.stdin.write(jpg); n += 1
ff.stdin.close(); ff.wait()
print(json.dumps({"frames": n, "repeated_frames": dup, "gaps_over_60ms": gaps, "seconds": round(time.time() - t0, 1)}))
