# Test GFPGAN v1.4 (Apache-2.0, already on D:) on the lip-synced mouth only: face crop -> 512 -> GFPGAN -> back, blended into the
# lower face with a feathered mask. Writes a before/after strip. Usage: python test_gfpgan_mouth.py <video> <t1,t2,...> <out.jpg> [cpu|cuda]
import sys, os, time, subprocess, numpy as np, cv2, torch
from spandrel import ModelLoader
video, ts, out = sys.argv[1], [float(x) for x in sys.argv[2].split(",")], sys.argv[3]
dev = sys.argv[4] if len(sys.argv) > 4 else "cpu"
M = ModelLoader().load_from_file(r"D:\ViralFlowAI\workspace\presenter-lab\praew\avatar3b_work\models\GFPGANv1.4.pth").to(dev).eval()
torch.set_grad_enabled(False)
BOX = (270, 300, 470, 560)   # face area in the 704x1280 avatar5 frame (x1, y1, x2, y2), square-ish
def restore(fr, w=0.7):
    x1, y1, x2, y2 = BOX; cx, cy, r = (x1 + x2) // 2, (y1 + y2) // 2, max(x2 - x1, y2 - y1) // 2
    crop = fr[cy - r:cy + r, cx - r:cx + r]; s = crop.shape[0]
    t = torch.from_numpy(cv2.resize(crop, (512, 512), interpolation=cv2.INTER_CUBIC)[..., ::-1].copy()).permute(2, 0, 1)[None].float().div(255).to(dev)
    t0 = time.time(); o = M(t * 2 - 1) if False else M(t); dt = time.time() - t0
    o = (o.clamp(0, 1)[0].permute(1, 2, 0).cpu().numpy()[..., ::-1] * 255).astype(np.uint8)
    o = cv2.resize(o, (s, s), interpolation=cv2.INTER_AREA)
    m = np.zeros((s, s), np.float32); cv2.ellipse(m, (s // 2, int(s * 0.70)), (int(s * 0.24), int(s * 0.14)), 0, 0, 360, 1, -1)   # mouth only
    m = cv2.GaussianBlur(m, (0, 0), s * 0.04)[..., None] * w
    res = fr.copy(); res[cy - r:cy + r, cx - r:cx + r] = (crop * (1 - m) + o * m).astype(np.uint8)
    return res, dt
rows = []
for t in ts:
    p = os.path.join(r"D:\ViralFlowAI\tmp", f"gfp_{t}.png")
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", str(t), "-i", video, "-frames:v", "1", p], check=True)
    fr = cv2.imread(p); res, dt = restore(fr)
    x1, y1, x2, y2 = 300, 470, 440, 580
    a = cv2.resize(fr[y1:y2, x1:x2], None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC); b = cv2.resize(res[y1:y2, x1:x2], None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC)
    rows.append(np.hstack([a, np.full((a.shape[0], 8, 3), 30, np.uint8), b])); print(f"t={t} gfpgan {dt:.3f} s on {dev}")
cv2.imwrite(out, np.vstack(rows)); print("saved", out)
