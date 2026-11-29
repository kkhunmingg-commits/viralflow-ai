# Mouth audit by phase (2026-11-30, light: streams the clip, keeps only small crops). For a recorded camera clip:
#   phases from the mouth itself: talking (dark gap between lips in the last 6 frames) vs silent
#   start  = first 8 frames after silence -> talking      end = last 6 talking frames + 10 after
#   mid    = talking frames away from starts/ends         silence = silent frames away from transitions
# per phase: lip brightness/redness jumps (max frame-to-frame change of the reddest lip pixels), flicker (2nd difference),
# sharpness. Also stills of every sentence end. Usage: python mouth_audit.py clip.mp4 out_prefix [--flip]
import sys, json, cv2, numpy as np
src, outp = sys.argv[1], sys.argv[2]; FLIP = "--flip" in sys.argv
cap = cv2.VideoCapture(src); C = []
while True:
    ok, f = cap.read()
    if not ok: break
    if FLIP: f = cv2.flip(f, 1)
    C.append(f[460:580, 300:470].copy())
n = len(C)
lab = [cv2.cvtColor(c, cv2.COLOR_BGR2LAB).astype(np.float32) for c in C]
def lip_stats(l):
    a = l[30:100, 40:130, 1]; m = a > np.percentile(a, 80)
    return float(l[30:100, 40:130, 0][m].mean()), float(a[m].mean())
LS = np.array([lip_stats(l) for l in lab]); Lm = LS[:, 0]; Am = LS[:, 1]
gray = [cv2.cvtColor(c, cv2.COLOR_BGR2GRAY) for c in C]
opn = np.array([float(np.percentile(g[40:95, 40:130], 3)) < 14 for g in gray])
talk = np.array([opn[max(0, i - 6):i + 1].any() for i in range(n)])
sharp = np.array([float(cv2.Laplacian(g[30:100, 40:130], cv2.CV_32F).var()) for g in gray])
starts = [i for i in range(1, n) if talk[i] and not talk[i - 1]]; ends = [i for i in range(1, n) if not talk[i] and talk[i - 1]]
phase = np.array(["silence" if not t else "mid" for t in talk], dtype=object)
for s in starts: phase[s:s + 8] = "start"
for e in ends: phase[max(0, e - 6):e + 10] = "end"
dL = np.abs(np.diff(Lm, prepend=Lm[0])); dA = np.abs(np.diff(Am, prepend=Am[0]))
f2 = np.abs(np.concatenate([[0], Lm[2:] - 2 * Lm[1:-1] + Lm[:-2], [0]]))
rep = {"clip": src, "frames": n, "sentences": len(ends)}
for ph in ("start", "mid", "end", "silence"):
    m = phase == ph
    if m.sum() == 0: continue
    rep[ph] = {"frames": int(m.sum()), "lip_L_jump_max": round(float(dL[m].max()), 2), "lip_L_jump_p95": round(float(np.percentile(dL[m], 95)), 2),
               "lip_red_jump_max": round(float(dA[m].max()), 2), "flashes_(L 2nd diff>3)": int((f2[m] > 3).sum()), "sharpness": round(float(sharp[m].mean()), 1)}
# end-of-sentence brightness change over the handoff: lip L 6 frames before end vs 8 frames after
rep["end_lip_L_shift"] = [round(float(Lm[min(n - 1, e + 8)] - Lm[max(0, e - 6)]), 1) for e in ends[:25]]
rows = [np.hstack([cv2.resize(C[k], (128, 90)) for k in range(max(0, e - 8), min(n, e + 12), 2)]) for e in ends[:6]]
rows = [r for r in rows if r.shape[1] == rows[0].shape[1]]
if rows: cv2.imwrite(outp + "_ends.jpg", np.vstack(rows))
print(json.dumps(rep, ensure_ascii=False))
