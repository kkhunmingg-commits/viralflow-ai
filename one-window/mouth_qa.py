# Mouth QA: find the 20 s where the mouth moves most, write a 2x close-up clip, a grid of consecutive mouth frames, and numbers:
# sharpness (Laplacian variance of the mouth), flapping (frame-to-frame mouth change), patch drift (mouth position jitter).
#   venv-gpu python mouth_qa.py clip.mp4 out_prefix
import sys, json, cv2, numpy as np
src, outp = sys.argv[1], sys.argv[2]
cap = cv2.VideoCapture(src); fr = []
while True:
    ok, f = cap.read()
    if not ok: break
    fr.append(f)
# mouth box in the 720x1280 camera frame (Praew full-frame, head ~ x 300-470, y 380-560): lips about y 495-545, x 340-430
X0, X1, Y0, Y1 = 320, 450, 470, 570
crop = [f[Y0:Y1, X0:X1] for f in fr]
g = [cv2.cvtColor(c, cv2.COLOR_BGR2GRAY).astype(np.float32) for c in crop]
mot = np.array([0] + [float(np.abs(g[i] - g[i - 1]).mean()) for i in range(1, len(g))])
opn = np.array([float(np.percentile(x[35:85, 30:100], 3)) < 14 for x in g])   # dark gap between the lips = she is talking
W = min(len(fr), 500); best = max(range(0, len(fr) - W + 1, 25), key=lambda s: opn[s:s + W].sum())
seg = range(best, best + W)
sharp = [float(cv2.Laplacian(g[i], cv2.CV_32F).var()) for i in seg]
# flapping: how often the mouth change reverses direction quickly (open-close-open within 3 frames)
mo = np.array([float(g[i][45:85, 30:100].mean()) for i in seg]); d = np.diff(mo); flips = int(np.sum(np.sign(d[1:]) * np.sign(d[:-1]) < 0))
# drift: centroid of dark lip pixels (red channel low vs face) per frame
cx = []
for i in seg:
    c = crop[i].astype(np.int16); lip = (c[..., 2] - c[..., 1] > 60)
    ys, xs = np.nonzero(lip); cx.append((float(xs.mean()) if len(xs) else np.nan, float(ys.mean()) if len(ys) else np.nan))
cx = np.array(cx); jit = float(np.nanmean(np.abs(np.diff(cx, axis=0))))
rep = {"clip": src, "window_start_s": round(best / 25, 1), "mouth_motion_mean": round(float(mot[seg.start:seg.stop].mean()), 2),
       "sharpness_mean": round(float(np.mean(sharp)), 1), "direction_flips_per_s": round(flips / (W / 25), 2), "lip_centre_jitter_px": round(jit, 2)}
vw = cv2.VideoWriter(outp + "_mouth20s.mp4", cv2.VideoWriter_fourcc(*"mp4v"), 25, ((X1 - X0) * 3, (Y1 - Y0) * 3))
for i in seg: vw.write(cv2.resize(crop[i], None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC))
vw.release()
grid = np.vstack([np.hstack([cv2.resize(crop[best + 100 + r * 12 + k], None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC) for k in range(12)]) for r in range(3)])
cv2.imwrite(outp + "_mouth_grid.jpg", grid)
print(json.dumps(rep))
