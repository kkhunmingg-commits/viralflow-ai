# One-window live (2026-11-27): a copy of Praew's avatar3b with her cut out onto pure green (#00FF00), so the one-window app
# can key her out and place her smaller in front of the sales screen. avatar3b itself is never changed.
# Reuses the cached BiRefNet person masks of pp_praew_bg.py (praew\studio\praew_bg\alpha) and its edge smoothing, but with NO
# colour shift toward the background (a shift toward green would tint her skin). Then the MuseTalk reference latents are encoded
# again from the green frames (GPU, ~2 min). Output: praew\avatar3b_bg_green
#   venv-gpu\Scripts\python.exe D:\ViralFlowAI\one-window\build_green_avatar.py [--force]
import os, sys, json, glob, time, shutil, argparse
PP = r"D:\ViralFlowAI\workspace\presenter-lab\photo_presenter"; sys.path.insert(0, PP)
import numpy as np, cv2
import pp_praew_bg as B
from pp_common import PRAEW, MT, PY_GPU, run, live_running

ap = argparse.ArgumentParser(); ap.add_argument("--force", action="store_true"); a = ap.parse_args()
OUT = os.path.join(PRAEW, "avatar3b_bg_green")
if os.path.exists(os.path.join(OUT, "latents.pt")) and not a.force: print(json.dumps({"avatar": "avatar3b_bg_green", "reused": True})); sys.exit(0)
if live_running(): sys.exit("the live engine is running - stop it first (the build needs the GPU)")
frames = sorted(glob.glob(os.path.join(B.BASE, "src", "*.png")) + glob.glob(os.path.join(B.BASE, "src", "*.jpg")))
cache = os.path.join(B.WORK, "alpha")
miss = [i for i in range(len(frames)) if not os.path.exists(os.path.join(cache, f"{i:05d}.png"))]
if miss: sys.exit(f"{len(miss)} person masks missing in {cache}: run pp_praew_bg.py once first")
B.log("green avatar:", len(frames), "frames")
al = [cv2.imread(os.path.join(cache, f"{i:05d}.png"), cv2.IMREAD_GRAYSCALE).astype(np.float32) for i in range(len(frames))]
segs = json.load(open(os.path.join(B.BASE, "segments.json")))["segments"]
sm = B.smooth_masks(al, segs, B.coords_of(B.BASE, len(frames)))
tmp = OUT + ".tmp"; shutil.rmtree(tmp, ignore_errors=True); os.makedirs(os.path.join(tmp, "src"))
h, w = cv2.imread(frames[0]).shape[:2]
green = np.zeros((h, w, 3), np.float32); green[..., 1] = 255
for i, f in enumerate(frames):
    fr = cv2.imread(f).astype(np.float32); k = (sm[i] / 255.0)[..., None]
    out = (fr * k + green * (1 - k)).round().clip(0, 255).astype(np.uint8)
    cv2.imwrite(os.path.join(tmp, "src", f"{i:05d}.jpg"), out, [cv2.IMWRITE_JPEG_QUALITY, 95])
for f in B.COPY:
    if os.path.exists(os.path.join(B.BASE, f)): shutil.copy(os.path.join(B.BASE, f), os.path.join(tmp, f))
try: os.link(os.path.join(B.BASE, "masks.pkl"), os.path.join(tmp, "masks.pkl"))
except OSError: shutil.copy(os.path.join(B.BASE, "masks.pkl"), os.path.join(tmp, "masks.pkl"))
run([PY_GPU, os.path.join(PP, "pp_praew_bg_latents.py"), tmp], MT, B.LOG)
cv2.imwrite(os.path.join(tmp, "preview.jpg"), cv2.resize(cv2.imread(os.path.join(tmp, "src", "00000.jpg")), (360, 640), interpolation=cv2.INTER_AREA))
json.dump({"source": "green", "bg": "green #00FF00 (one-window app keys it out)", "frames": len(frames), "built": time.strftime("%Y-%m-%d %H:%M:%S")},
          open(os.path.join(tmp, "scene.json"), "w", encoding="utf-8"), indent=1)
if os.path.exists(OUT): shutil.rmtree(OUT)
os.replace(tmp, OUT); B.log("ready: avatar3b_bg_green"); print(json.dumps({"avatar": "avatar3b_bg_green"}))
