# Store an avatar's frames as JPEG (q95) so the engine loads them in seconds (PNG decode + re-encode of 1747 frames took ~4 min
# at every start and the watchdog restarted the engine). PNGs are moved to <avatar>\src_png (kept, nothing deleted).
#   venv-gpu\Scripts\python.exe src_to_jpg.py D:\ViralFlowAI\workspace\presenter-lab\praew\avatar5
import os, sys, glob, shutil, cv2
av = sys.argv[1]; src = os.path.join(av, "src"); bak = os.path.join(av, "src_png"); os.makedirs(bak, exist_ok=True)
pngs = sorted(glob.glob(os.path.join(src, "*.png"))); n = 0
for p in pngs:
    im = cv2.imread(p); j = p[:-4] + ".jpg"
    if im is None or not cv2.imwrite(j, im, [cv2.IMWRITE_JPEG_QUALITY, 95]): raise SystemExit("failed " + p)
    shutil.move(p, os.path.join(bak, os.path.basename(p))); n += 1
print({"converted": n, "jpg_total": len(glob.glob(os.path.join(src, "*.jpg"))), "png_left": len(glob.glob(os.path.join(src, "*.png")))})
