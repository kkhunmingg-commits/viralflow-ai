# Find visual jumps in a clip: frame-to-frame difference of the whole picture and of the face area; save stills around spikes.
import sys, os, cv2, numpy as np, json
src = sys.argv[1]; out = os.path.dirname(src)
cap = cv2.VideoCapture(src); fr = []
while True:
    ok, f = cap.read()
    if not ok: break
    fr.append(f)
small = [cv2.resize(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY), (90, 160), interpolation=cv2.INTER_AREA).astype(np.float32) for f in fr]
# face box roughly (720x1280 frame): x 300-470, y 380-560 -> in 90x160: x 37-59, y 47-70
d_all = [float(np.mean(np.abs(small[i] - small[i - 1]))) for i in range(1, len(small))]
d_face = [float(np.mean(np.abs(small[i][47:70, 37:59] - small[i - 1][47:70, 37:59]))) for i in range(1, len(small))]
med = np.median(d_all); medf = np.median(d_face)
spikes = [i for i in range(len(d_all)) if d_all[i] > max(3 * med, 2.0) or d_face[i] > max(3 * medf, 4.0)]
print(json.dumps({"frames": len(fr), "median_diff": round(med, 2), "median_face_diff": round(medf, 2), "spikes": [(i + 1, round(d_all[i], 1), round(d_face[i], 1)) for i in spikes][:40]}))
for i in spikes[:8]:
    k = i + 1
    strip = np.hstack([cv2.resize(fr[j], (270, 480)) for j in (k - 2, k - 1, k, k + 1) if 0 <= j < len(fr)])
    cv2.imwrite(os.path.join(out, f"jump_{k:04d}.jpg"), strip)
