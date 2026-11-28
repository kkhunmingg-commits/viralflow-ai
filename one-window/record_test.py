# Record N seconds of the one-window canvas output (what goes to the virtual camera) to an mp4. Test helper, all on D:.
#   venv-gpu\Scripts\python.exe record_test.py out.mp4 [seconds]
import sys, time, urllib.request, subprocess, json
out = sys.argv[1]; secs = float(sys.argv[2]) if len(sys.argv) > 2 else 20
FPS = 25
ff = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-preset", "veryfast",
                       "-crf", "19", "-pix_fmt", "yuv420p", out], stdin=subprocess.PIPE)
t0 = time.time(); n = 0; last = None; dup = 0
while n < secs * FPS:
    try: jpg = urllib.request.urlopen("http://127.0.0.1:8790/out.jpg", timeout=2).read()
    except Exception: jpg = last
    if jpg is None: time.sleep(0.04); continue
    if jpg == last: dup += 1
    last = jpg; ff.stdin.write(jpg); n += 1
    time.sleep(max(0.0, t0 + n / FPS - time.time()))
ff.stdin.close(); ff.wait()
print(json.dumps({"frames": n, "repeated_frames": dup, "seconds": round(time.time() - t0, 1)}))
