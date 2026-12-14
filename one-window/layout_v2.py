# 2026-12-01 layout v2 (coordinator, after Lucky's reference lives that TikTok does not restrict): product-first screen.
#   top band     : product banner (drawn by the page graphics layer: Thai text needs the browser)
#   middle-left  : Praew, head + upper body, ~43 % of the height (her own engine frame, cropped and scaled here, every frame)
#   right inset  : the pinned product's real photos, slow pan/zoom (Ken Burns), cross-fading every few seconds (here, every frame)
#   bottom band  : lineup strip, clock, latest real comment (page graphics layer)
# Everything is composed at the camera size 720x1280 in the app's composer thread; cost ~2-4 ms a frame on the CPU.
import os, glob, math, time, hashlib, threading, urllib.request
import numpy as np, cv2

W, H = 720, 1280
# Praew: source crop (engine frame 720x1280) -> box on screen
SRC = (122, 290, 500, 662)            # x, y, w, h in the engine frame: head + upper body with room for her turns
BOX = (24, 400, 416, 550)             # x, y, w, h on screen (same aspect as SRC: 500/662 ~ 416/550)
INSET = (452, 470, 188, 270)          # product media window, right of Praew (inside the phone-safe width 80..640)
MEDIA_DIR = r"D:\ViralFlowAI\product-media"
SLIDE_S = 4.0                         # each photo / pan lasts this long
FADE_S = 0.6

def _round_mask(w, h, r):
    m = np.zeros((h, w), np.uint8); cv2.rectangle(m, (r, 0), (w - r, h), 255, -1); cv2.rectangle(m, (0, r), (w, h - r), 255, -1)
    for cx, cy in ((r, r), (w - r - 1, r), (r, h - r - 1), (w - r - 1, h - r - 1)): cv2.circle(m, (cx, cy), r, 255, -1, cv2.LINE_AA)
    return cv2.merge([m] * 3)

class Layout:
    def __init__(self):
        self.bg = None; self.bg_t = 0.0
        self.pmask = _round_mask(BOX[2], BOX[3], 28); self.pinv = 255 - self.pmask
        self.imask = _round_mask(INSET[2], INSET[3], 22); self.iinv = 255 - self.imask
        self.media_key = None; self.media = []; self.media_t0 = time.time(); self.lock = threading.Lock()
        self.kb = [(1.00, 1.18, (-0.06, -0.04), (0.05, 0.04)), (1.20, 1.02, (0.06, 0.05), (-0.04, -0.03)),
                   (1.05, 1.25, (0.00, 0.06), (0.00, -0.06)), (1.25, 1.05, (-0.05, 0.00), (0.06, 0.02))]

    # ---- background: Praew's own room, blurred and dimmed (refreshed every 20 s from her frame; ~6 ms)
    def _background(self, f):
        small = cv2.resize(f, (W // 8, H // 8), interpolation=cv2.INTER_AREA)
        small = cv2.GaussianBlur(small, (0, 0), 4)
        bg = cv2.resize(small, (W, H), interpolation=cv2.INTER_LINEAR)
        g = np.linspace(0.55, 0.30, H, dtype=np.float32)[:, None, None]
        self.bg = (bg.astype(np.float32) * g).astype(np.uint8); self.bg_t = time.time()

    # ---- product media (real photos of the pinned product, kept on D:)
    def set_product(self, key, sources):
        """key: product identity; sources: list of image paths/URLs (the product's own photos). Loads in the background."""
        if key == self.media_key: return
        self.media_key = key
        threading.Thread(target=self._load, args=(key, list(sources)), daemon=True).start()
    def _load(self, key, sources):
        d = os.path.join(MEDIA_DIR, hashlib.sha1(str(key).encode("utf-8")).hexdigest()[:16]); os.makedirs(d, exist_ok=True)
        files = []
        for k, s in enumerate(sources):
            try:
                if s.startswith("https://"):
                    p = os.path.join(d, f"src{k}.jpg")
                    if not os.path.isfile(p):
                        req = urllib.request.Request(s, headers={"User-Agent": "Mozilla/5.0"})
                        with urllib.request.urlopen(req, timeout=10) as r: open(p, "wb").write(r.read(8_000_000))
                    files.append(p)
                elif os.path.isfile(s): files.append(s)
            except Exception: pass
        # more real photos of this product put in its folder later (e.g. from the product page) are used too
        files += [p for p in sorted(glob.glob(os.path.join(d, "*.jpg")) + glob.glob(os.path.join(d, "*.png"))) if p not in files]
        imgs = []
        for p in files[:8]:
            im = cv2.imread(p)
            if im is None: continue
            s = 640 / max(im.shape[:2]); imgs.append(cv2.resize(im, None, fx=s, fy=s, interpolation=cv2.INTER_AREA) if s < 1 else im)
        if key == self.media_key:
            with self.lock: self.media = imgs; self.media_t0 = time.time()

    def _kb_frame(self, im, k, u):
        """Ken Burns: photo `im` filling the inset, zoom/pan path k at progress u (0..1)."""
        iw, ih = INSET[2], INSET[3]; z0, z1, (ax, ay), (bx, by) = self.kb[k % len(self.kb)]
        e = 0.5 - 0.5 * math.cos(math.pi * min(1.0, max(0.0, u)))
        z = z0 + (z1 - z0) * e; ox = ax + (bx - ax) * e; oy = ay + (by - ay) * e
        h0, w0 = im.shape[:2]; s = max(iw / w0, ih / h0) * z
        tx = iw / 2 - w0 * s / 2 + ox * iw; ty = ih / 2 - h0 * s / 2 + oy * ih
        M = np.float32([[s, 0, tx], [0, s, ty]])
        return cv2.warpAffine(im, M, (iw, ih), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=(245, 245, 245))

    def _inset(self, t):
        with self.lock: imgs, t0 = self.media, self.media_t0
        if not imgs: return None
        el = t - t0; n = int(el // SLIDE_S); u = (el - n * SLIDE_S) / SLIDE_S
        a = self._kb_frame(imgs[n % len(imgs)], n, (el - n * SLIDE_S + FADE_S) / (SLIDE_S + FADE_S))
        if n > 0 and el - n * SLIDE_S < FADE_S:   # cross-fade from the previous slide
            b = self._kb_frame(imgs[(n - 1) % len(imgs)], n - 1, 1.0)
            w = (el - n * SLIDE_S) / FADE_S; a = cv2.addWeighted(a, w, b, 1 - w, 0)
        return a

    def compose(self, f, pm=None, inv=None, t=None):
        t = time.time() if t is None else t
        if self.bg is None or t - self.bg_t > 20: self._background(f)
        o = self.bg.copy()
        x, y, w, h = BOX; sx, sy, sw, sh = SRC
        pr = cv2.resize(f[sy:sy + sh, sx:sx + sw], (w, h), interpolation=cv2.INTER_AREA)
        roi = o[y:y + h, x:x + w]; o[y:y + h, x:x + w] = cv2.add(cv2.multiply(pr, self.pmask, scale=1 / 255.0), cv2.multiply(roi, self.pinv, scale=1 / 255.0))
        ins = self._inset(t)
        if ins is not None:
            x, y, w, h = INSET; roi = o[y:y + h, x:x + w]
            o[y:y + h, x:x + w] = cv2.add(cv2.multiply(ins, self.imask, scale=1 / 255.0), cv2.multiply(roi, self.iinv, scale=1 / 255.0))
        if pm is not None: o = cv2.add(cv2.multiply(o, inv, scale=1 / 255.0), pm)
        return o
