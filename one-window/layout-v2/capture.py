# capture the camera picture (app /out.mjpg) for N seconds -> MP4 + still + 20:9 phone crop + frame stats
import sys, time, urllib.request, subprocess, os, hashlib, json
import numpy as np, cv2
N = float(sys.argv[1]) if len(sys.argv) > 1 else 60; OUT = os.path.dirname(os.path.abspath(__file__)); tag = sys.argv[2] if len(sys.argv) > 2 else "preview"
FF = r"C:\Users\luckz\AppData\Local\Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.0.2-full_build\bin\ffmpeg.exe"
r = urllib.request.urlopen("http://127.0.0.1:8790/out.mjpg", timeout=10)
ff = subprocess.Popen([FF, "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", "25", "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20",
                       os.path.join(OUT, f"{tag}-60s.mp4")], stdin=subprocess.PIPE)
buf = b""; t0 = time.time(); ts = []; hs = []; still = None
while time.time() - t0 < N:
    buf += r.read(65536)
    while True:
        a = buf.find(b"\xff\xd8"); b = buf.find(b"\xff\xd9", a + 2) if a >= 0 else -1
        if a < 0 or b < 0: break
        j = buf[a:b + 2]; buf = buf[b + 2:]; ts.append(time.time()); ff.stdin.write(j)
        im = cv2.imdecode(np.frombuffer(j, np.uint8), cv2.IMREAD_GRAYSCALE); hs.append(cv2.resize(im, (90, 160)).astype(np.int16))
        if still is None and time.time() - t0 > N / 2: still = j
ff.stdin.close(); ff.wait()
open(os.path.join(OUT, f"{tag}-still.jpg"), "wb").write(still)
im = cv2.imdecode(np.frombuffer(still, np.uint8), cv2.IMREAD_COLOR); h, w = im.shape[:2]; vis = int(round(h * 9 / 20)); x0 = (w - vis) // 2
ph = im[:, x0:x0 + vis].copy()
# TikTok's own layer, roughly: header (top ~13 %), comments (bottom-left), right action column - outlines only, for checking
cv2.rectangle(ph, (0, 0), (vis - 1, int(h * 0.13)), (0, 200, 255), 2); cv2.rectangle(ph, (0, int(h * 0.80)), (int(vis * 0.75), h - 1), (255, 200, 0), 2)
cv2.imwrite(os.path.join(OUT, f"{tag}-phone-20x9.jpg"), ph, [cv2.IMWRITE_JPEG_QUALITY, 90])
dt = np.diff(ts); same = sum(1 for k in range(1, len(hs)) if np.abs(hs[k] - hs[k - 1]).mean() < 0.15)
st = {"seconds": round(ts[-1] - ts[0], 1), "frames": len(ts), "fps": round((len(ts) - 1) / (ts[-1] - ts[0]), 2), "gap_max_ms": int(dt.max() * 1000),
      "gaps_over_80ms": int((dt > 0.08).sum()), "repeated_frames": same}
json.dump(st, open(os.path.join(OUT, f"{tag}-stats.json"), "w"), indent=1); print(json.dumps(st))
