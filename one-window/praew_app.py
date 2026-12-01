# Praew LIVE - one-window app server (2026-11-27). Pure standard library (runs with live\venv-tiktok python).
#   http://127.0.0.1:8790/   the one window (opened by เปิดแพรวไลฟ์.cmd as a Chrome app window)
# Left = the 9:16 broadcast canvas (Praew keyed out of the green avatar + promo banner, price, feature icons, product images,
# comment bubble). Right = comments, stats, product picker, start/stop. No other window: the engine runs --headless and its
# picture comes in through /stream.mjpg (same-origin proxy of the engine's MJPEG so the page can key it with WebGL).
# The supervisor (live\supervisor.py) still runs every part; this server starts it hidden if it is not running.
# All files stay on D:. Closing the window stops everything after 40 s without a heartbeat (re-open within 40 s = nothing stops).
import os, sys, json, time, threading, subprocess, urllib.request, collections, re, mimetypes, socket, glob
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
HERE = os.path.dirname(os.path.abspath(__file__))
LIVE = r"D:\ViralFlowAI\workspace\presenter-lab\live"; LAB = os.path.dirname(LIVE)
sys.path.insert(0, LIVE)
import sales   # product list (read only here)
PORT = 8790
SUP = "http://127.0.0.1:8760"; ENGINE = "http://127.0.0.1:8775"; MJPEG = ("127.0.0.1", 8776)
PY_TT = os.path.join(LIVE, "venv-tiktok", "Scripts", "python.exe")
PY_GPU = os.path.join(LAB, "venv-gpu", "Scripts", "python.exe")
ENGINE_ARGS = ("--headless --avatar avatar7 --mouth_detail 2.4 --mouth_colour 0.9 --audio_smooth 0.45 --deflicker 1 --blend_in 5 --blend_out 8 " + os.environ.get("PRAEW_ENGINE_EXTRA", "")).strip()   # extra: tests only (e.g. --audio_device none)
SET_P = os.path.join(HERE, "app_settings.json"); PIN_P = os.path.join(LIVE, "pinned.json")
BG_DIR = os.path.join(LAB, "praew", "bg_lib")
LOG_P = os.path.join(HERE, "logs", "app.log"); os.makedirs(os.path.dirname(LOG_P), exist_ok=True)
ENV = dict(os.environ, TEMP=r"D:\ViralFlowAI\tmp", TMP=r"D:\ViralFlowAI\tmp", PYTHONIOENCODING="utf-8", PYTHONDONTWRITEBYTECODE="1")

def log(*a):
    s = time.strftime("%Y-%m-%d %H:%M:%S ") + " ".join(str(x) for x in a)
    print(s, flush=True)
    with open(LOG_P, "a", encoding="utf-8") as f: f.write(s + "\n")

def http(url, body=None, timeout=3):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data, {"Content-Type": "application/json"} if data is not None else {})
    return json.loads(urllib.request.urlopen(req, timeout=timeout).read() or b"{}")

DEFAULT_SET = {"headline": "ราคาพิเศษ ดูในตะกร้า", "subline": "", "theme": "shop", "deco": "sale", "badge_ship": False, "badge_cod": False, "praew_size": 0.56,
               "rotate_s": 6, "show_price": False, "bg_rotate": False, "accent": "#ff2d55",
               # 2026-12-01 Lucky chose the wider shot (82 %, no camera zoom): a smaller face makes the redrawn mouth less visible
               "frame_scale": 0.82, "camera_motion": False}
def settings():
    try: return {**DEFAULT_SET, **json.load(open(SET_P, encoding="utf-8"))}
    except Exception: return dict(DEFAULT_SET)
def save_settings(d):
    s = settings()
    for k, v in d.items():
        if k in ("headline", "subline", "v2_headline") and isinstance(v, str): s[k] = v.strip()[:60]
        elif k == "layout" and v in ("clean", "rich", "v2", "v3"): s[k] = v
        elif k == "theme" and isinstance(v, str) and re.fullmatch(r"[a-z]{2,20}", v) and os.path.exists(os.path.join(BG_DIR, v + ".png")): s[k] = v
        elif k == "praew_size": s[k] = max(0.4, min(0.75, float(v)))
        elif k == "frame_scale": s[k] = max(0.6, min(1.0, float(v)))
        elif k == "rotate_s": s[k] = max(3, min(20, int(v)))
        elif k in ("show_price", "bg_rotate", "badge_ship", "badge_cod", "flip_for_studio", "show_zones", "auto_pin", "camera_motion"): s[k] = bool(v)
        elif k == "deco" and v in ("sale", "halloween", "xmas", "newyear", "none"): s[k] = v
        elif k == "accent" and isinstance(v, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", v): s[k] = v
        elif k == "music_track" and v in ("upbeat_a", "upbeat_b", "upbeat_c", "bed_calm", "off"):
            # 2026-11-30: background music choice -> live_config (next starts) + switched live in the engine now
            s[k] = v
            try:
                cp = os.path.join(LIVE, "live_config.json"); c = json.load(open(cp, encoding="utf-8"))
                c["music_bed"] = v != "off"
                if v != "off": c["music_file"] = os.path.join(LIVE, "music", v + ".wav")
                json.dump(c, open(cp, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
                if v == "off": http(SUP + "/api/control", {"action": "music", "value": 0}, timeout=3)
                else: http(SUP + "/api/control", {"action": "music_file", "path": c["music_file"]}, timeout=5)
            except Exception as e: log("music switch:", repr(e)[:120])
    json.dump(s, open(SET_P, "w", encoding="utf-8"), ensure_ascii=False, indent=1); return s

# ---------------------------------------------------------------- comment feed + stats (tapped from tiktok_bridge.py)
feed = collections.deque(maxlen=80); feed_lock = threading.Lock(); seq = [0]
stats = {"viewers": 0, "likes": 0, "comments": 0, "hands": 0, "follows": 0, "gifts": 0, "shares": 0, "since": time.time()}
def add_feed(ev):
    t = ev.get("type")
    if t == "viewers": stats["viewers"] = int(ev.get("count") or 0); return
    if t == "likes_total": stats["likes"] = max(stats["likes"], int(ev.get("count") or 0)); return
    if t == "comment":
        stats["comments"] += 1
        if sales.HANDS.match(ev.get("text", "") or ""): stats["hands"] += 1
    elif t == "follow": stats["follows"] += 1
    elif t == "gift": stats["gifts"] += int(ev.get("count") or 1)
    elif t == "share": stats["shares"] += 1
    elif t == "like" and not stats.get("_likes_from_total"): stats["likes"] += int(ev.get("count") or 0)
    if t not in ("comment", "follow", "gift", "share", "join", "test"): return
    with feed_lock:
        seq[0] += 1
        feed.append({"id": seq[0], "t": time.strftime("%H:%M:%S"), "type": t, "user": str(ev.get("user") or "")[:24], "text": str(ev.get("text") or "")[:200]})

IMG_CACHE = {}
praew_frame = {"jpg": None, "n": 0, "t": 0.0}; praew_cv = threading.Condition(); praew_served = {}
# frame timing (2026-11-28 stutter work): engine frame arrivals, camera frame arrivals + which engine frame each one showed
FSTAT = {"eng": collections.deque(maxlen=6000), "out": collections.deque(maxlen=6000)}
def frame_stats(window=120.0):
    now = time.time()
    def iv(ts): ts = [t for t in ts if now - t <= window]; return [round((b - a) * 1000) for a, b in zip(ts, ts[1:])]
    eng = iv(FSTAT["eng"]); outs = [(t, n) for t, n in FSTAT["out"] if now - t <= window]
    out_iv = [round((b[0] - a[0]) * 1000) for a, b in zip(outs, outs[1:])]
    steps = [b[1] - a[1] for a, b in zip(outs, outs[1:])]
    def summ(v):
        if not v: return {}
        s = sorted(v); return {"n": len(v), "median_ms": s[len(s) // 2], "p99_ms": s[int(len(s) * 0.99) - 1], "max_ms": s[-1], "over60": sum(x > 60 for x in v), "over100": sum(x > 100 for x in v)}
    return {"window_s": window, "engine": summ(eng), "camera": summ(out_iv), "praew_repeat": sum(x == 0 for x in steps), "praew_skip": sum(x > 1 for x in steps), "praew_steps": len(steps)}
def praew_reader():   # keep the engine's latest frame here; the page fetches single JPEGs (an MJPEG <img> grew the page memory until it crashed)
    while True:
        try:
            s = socket.create_connection(MJPEG, timeout=3); s.sendall(b"GET /stream.mjpg HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n"); s.settimeout(10)
            buf = b""
            while True:
                d = s.recv(262144)
                if not d: break
                buf += d
                a = buf.find(b"\xff\xd8"); b = buf.find(b"\xff\xd9", a + 2) if a >= 0 else -1
                while a >= 0 and b >= 0:
                    with praew_cv:
                        praew_frame["jpg"] = buf[a:b + 2]; praew_frame["n"] += 1; praew_frame["t"] = time.time(); praew_cv.notify_all()
                    FSTAT["eng"].append(time.time())
                    buf = buf[b + 2:]; a = buf.find(b"\xff\xd8"); b = buf.find(b"\xff\xd9", a + 2) if a >= 0 else -1
                if len(buf) > 4_000_000: buf = b""
        except Exception: pass
        time.sleep(2)
out_frame = {"jpg": None, "n": 0, "t": 0.0}; out_cv = threading.Condition()

# 2026-11-28 (stutter, step 2): compose the camera picture HERE instead of in the page. The page only sends its graphics layer
# (transparent PNG/WebP, ~10x a second); every engine frame is laid under the latest graphics and goes to the camera at the
# engine's own steady 25 fps. Hiccups of the browser (encode, garbage collection, UI) can no longer delay or skip Praew's frames.
try:
    import numpy as np, cv2
    cv2.setNumThreads(2)
except Exception:
    np = cv2 = None
OVL = {"pm": None, "inv": None, "t": 0.0, "win": None}; ovl_lock = threading.Lock()
def set_overlay(raw, win):
    if cv2 is None: return False
    a = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_UNCHANGED)
    if a is None or a.ndim != 3 or a.shape[2] != 4: return False
    if a.shape[:2] != (1280, 720): a = cv2.resize(a, (720, 1280), interpolation=cv2.INTER_AREA)
    al = cv2.merge([a[:, :, 3]] * 3)
    pm = cv2.multiply(a[:, :, :3], al, scale=1 / 255.0)          # exported canvas images carry straight alpha
    with ovl_lock: OVL.update(pm=pm, inv=255 - al, t=time.time(), win=win)
    return True
FLIP = [False]   # settings flip_for_studio (refreshed by refresher())
# 2026-12-01 (Lucky: "Praew moves the same as before"): a slow camera on Praew's picture only (graphics stay fixed): zoom 0-4 %
# and a small drift, from three slow waves with unrelated periods (never repeats, never quick). The mouth is already pasted
# into the engine frame, so the whole frame moves together. Settings "camera_motion": false turns it off.
CAM = [True]
def cam_warp(f, t):
    h, w = f.shape[:2]; import math
    z = 1.0 + 0.02 + 0.012 * math.sin(t / 23.0) + 0.008 * math.sin(t / 61.0 + 1.3)          # 1.00 .. 1.04
    dx = 0.35 * (z - 1.0) * w * math.sin(t / 37.0 + 0.7); dy = 0.30 * (z - 1.0) * h * math.sin(t / 53.0 + 2.1)
    M = np.float32([[z, 0, (1 - z) * w / 2 + dx], [0, z, (1 - z) * h * 0.42 + dy]])        # zoom around the face height
    return cv2.warpAffine(f, M, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
# 2026-12-01 (preview, Lucky: "why do others' mouths look smooth"): a wider shot - Praew's picture scaled down (settings
# "frame_scale" < 1, e.g. 0.82), standing on the bottom edge, the space around filled with her own room, blurred, with a soft seam.
# A smaller face makes the redrawn mouth less visible. Default 1.0 = unchanged.
FSCALE = [1.0]; _FS = {}
def frame_scale(f, k):
    h, w = f.shape[:2]; nw, nh = int(w * k) // 2 * 2, int(h * k) // 2 * 2
    small = cv2.resize(f, (w // 8, h // 8), interpolation=cv2.INTER_AREA)
    bg = cv2.resize(cv2.GaussianBlur(small, (0, 0), 3), (w, h), interpolation=cv2.INTER_LINEAR)
    fg = cv2.resize(f, (nw, nh), interpolation=cv2.INTER_AREA); x0, y0 = (w - nw) // 2, h - nh
    m = _FS.get((nw, nh))
    if m is None:
        mm = np.zeros((nh, nw), np.float32); e = max(8, nw // 14); mm[e:, e:nw - e] = 1.0
        mm = (cv2.GaussianBlur(mm, (0, 0), e / 2.5) * 255).astype(np.uint8); m = _FS[(nw, nh)] = (cv2.merge([mm] * 3), cv2.merge([255 - mm] * 3))
    roi = bg[y0:, x0:x0 + nw]
    bg[y0:, x0:x0 + nw] = cv2.add(cv2.multiply(fg, m[0], scale=1 / 255.0), cv2.multiply(roi, m[1], scale=1 / 255.0))
    return bg
# 2026-12-01 layout v2 (settings "layout": "v2"): Praew smaller + product photo window, composed here (layout_v2.py)
LAYOUT = ["clean"]
try:
    import layout_v2; LV2 = layout_v2.Layout()
except Exception as _e:
    LV2 = None
def v2_product_sync():
    if LV2 is None: return
    try:
        st = products_state(); ps = sales.products(); i = st.get("spot")
        if i is None or i >= len(ps): return
        p = ps[i]; LV2.set_product(p.get("name"), [x for x in (p.get("image"), p.get("image_url")) if x] + media_for(p.get("name")))
    except Exception as e: log("v2 product: %s" % e)
def composer():
    last = -1
    while True:
        try:
            with praew_cv:
                praew_cv.wait_for(lambda: praew_frame["n"] != last, timeout=0.5)
                jpg, n = praew_frame["jpg"], praew_frame["n"]
            if n == last or jpg is None: continue
            last = n
            with ovl_lock: pm, inv, ot, win = OVL["pm"], OVL["inv"], OVL["t"], OVL["win"]
            # 2026-11-29: keep composing with the last graphics layer while the app window is alive (after an engine restart the page
            # took up to a minute to send a fresh layer and the camera fell back to the slower page frames = stutter)
            # 2026-12-01: also while the window is being reopened (no heartbeat for a few seconds): Praew keeps moving under the
            # last graphics for up to 5 min instead of the camera freezing
            if pm is None or time.time() - ot > 300: continue
            f = cv2.imdecode(np.frombuffer(jpg, np.uint8), cv2.IMREAD_COLOR)
            if f is None: continue
            if f.shape[:2] != (1280, 720): f = cv2.resize(f, (720, 1280), interpolation=cv2.INTER_AREA)
            if CAM[0] and not (LAYOUT[0] == "v2"): f = cam_warp(f, time.time())
            if FSCALE[0] < 0.999: f = frame_scale(f, FSCALE[0])
            o = LV2.compose(f, pm, inv) if (LAYOUT[0] == "v2" and LV2 is not None) else cv2.add(cv2.multiply(f, inv, scale=1 / 255.0), pm)
            if FLIP[0]: o = cv2.flip(o, 1)   # 2026-11-29: TikTok LIVE Studio mirrors its camera layer and the Mirror switch could not be found
            ok, enc = cv2.imencode(".jpg", o, [cv2.IMWRITE_JPEG_QUALITY, 85])
            if not ok: continue
            with out_cv:
                out_frame["win"] = "compose:" + str(win); out_frame["jpg"] = enc.tobytes(); out_frame["n"] += 1; out_frame["t"] = time.time(); out_cv.notify_all()
            FSTAT["out"].append((time.time(), n))
        except Exception as e:
            log("composer: %s" % e); time.sleep(1)
def composing(): return str(out_frame.get("win") or "").startswith("compose:") and time.time() - out_frame["t"] < 0.5

# ---------------------------------------------------------------- processes (all hidden)
procs = {}
VCAM = os.path.join(LIVE, "vcam_feeder.py")
def start_vcam():   # composed picture -> "OBS Virtual Camera" (no OBS, no window). LIVE Studio picks that camera.
    if not os.path.isfile(VCAM) or "--no_vcam" in sys.argv: return
    try:
        r = subprocess.run(["wmic", "process", "where", "name='python.exe'", "get", "CommandLine"], capture_output=True, text=True, timeout=8)
        for l in (r.stdout or "").splitlines():
            if "vcam_feeder.py" in l and "8790/out.mjpg" not in l: log("another vcam_feeder is running (not ours):", l.strip()[:160])
            if "8790/out.mjpg" in l: VC["ext"] = True; return
    except Exception: pass
    VC["ext"] = False
    out = open(os.path.join(HERE, "logs", "vcam.log"), "a", encoding="utf-8")
    procs["vcam"] = subprocess.Popen([PY_GPU, VCAM, "--src", "http://127.0.0.1:%d/out.mjpg" % PORT, "--fps", "25"], cwd=LIVE, env=ENV,
                                     stdout=out, stderr=subprocess.STDOUT, creationflags=0x08000000)
    log("started vcam feeder pid", procs["vcam"].pid)
VC = {"ext": False}
def vcam_watch():   # the feeder can die (e.g. MemoryError while the engine loads and RAM is short): start it again
    while True:
        p = procs.get("vcam")
        if p is None or p.poll() is not None:
            if p is not None: log("vcam feeder exited with", p.returncode, "- restarting"); procs.pop("vcam", None)
            start_vcam()
        time.sleep(10)
# 2026-11-28: comments from the TikTok LIVE Studio window (on-screen text, read-only). The TikTokLive sign server now refuses
# without a key and Lucky wants no extra steps; the reader idles until LIVE Studio is open. Off with --no_ocr.
OCR = os.path.join(LIVE, "ocr_reader.py"); PY_OCR = os.path.join(LIVE, "venv-ocr", "Scripts", "python.exe")
def ocr_watch():
    if "--no_ocr" in sys.argv or not (os.path.isfile(OCR) and os.path.isfile(PY_OCR)): return
    while True:
        p = procs.get("ocr")
        if p is None or p.poll() is not None:
            if p is not None: log("comment reader exited with", p.returncode, "- restarting")
            out = open(os.path.join(HERE, "logs", "ocr.log"), "a", encoding="utf-8")
            procs["ocr"] = subprocess.Popen([PY_OCR, OCR], cwd=LIVE, env=dict(ENV, OMP_THREAD_LIMIT="1"), stdout=out, stderr=subprocess.STDOUT,
                                            creationflags=0x08000000 | 0x00004000)   # no window, below-normal priority
            log("started comment reader (LIVE Studio screen) pid", procs["ocr"].pid)
        time.sleep(15)
def vcam_state():
    p = procs.get("vcam")
    if p is None: return ("ส่งภาพอยู่" if time.time() - out_frame["t"] < 3 else "รอภาพจากหน้าต่าง") if VC["ext"] else "ไม่ได้เปิด"
    if p.poll() is not None: return "หยุด (ดู logs\\vcam.log)"
    return "ส่งภาพอยู่" if time.time() - out_frame["t"] < 3 else "รอภาพจากหน้าต่าง"
def up(url):
    try: http(url, timeout=1.5); return True
    except Exception: return False
def start_supervisor():
    if up(SUP + "/api/status"): return
    out = open(os.path.join(LIVE, "logs", "supervisor_stdout.log"), "a", encoding="utf-8")
    procs["supervisor"] = subprocess.Popen([PY_TT, os.path.join(LIVE, "supervisor.py"), f"--engine_args={ENGINE_ARGS}"], cwd=LIVE, env=ENV,
                                           stdout=out, stderr=subprocess.STDOUT, creationflags=0x08000000)
    log("started supervisor pid", procs["supervisor"].pid, "engine args:", ENGINE_ARGS)
    for _ in range(40):
        if up(SUP + "/api/status"): return
        time.sleep(0.5)
def bridge_running():
    try:
        r = subprocess.run(["wmic", "process", "where", "name='python.exe'", "get", "CommandLine"], capture_output=True, text=True, timeout=8)
        return "praew_bridge.py" in (r.stdout or "")
    except Exception: return False
def start_web_bridge():   # the ViralFlow website / Chrome-extension bridge (was the "Praew Live Bridge" scheduled task)
    if bridge_running(): return
    out = open(os.path.join(LIVE, "logs", "bridge_stdout.log"), "a", encoding="utf-8")
    procs["web_bridge"] = subprocess.Popen([PY_GPU, os.path.join(LIVE, "bridge", "praew_bridge.py")], cwd=os.path.join(LIVE, "bridge"), env=ENV,
                                           stdout=out, stderr=subprocess.STDOUT, creationflags=0x08000000)
    log("started web bridge pid", procs["web_bridge"].pid)

def status():
    st = {"supervisor": False, "parts": {}, "engine": {}}
    try:
        s = http(SUP + "/api/status", timeout=2); st.update(supervisor=True, parts={k: v.get("state") for k, v in s.get("parts", {}).items()},
                                                      engine=s.get("engine") or {}, tiktok_username=s.get("tiktok_username", ""),
                                                      engine_choice=s.get("engine_choice"), disk=s.get("disk_free_gb"), guard=(s.get("guard") or {}))
    except Exception: pass
    return st

# ---------------------------------------------------------------- products for the canvas
def raw_prices():   # sales.py blanks prices while say_price is off; the screen may still show the list price if Lucky turns it on
    out = {}
    for f in (sales.P_WEB, sales.P_LOCAL):
        try:
            d = json.load(open(f, encoding="utf-8")); items = d.get("products", []) if isinstance(d, dict) else d
            for q in items: out[str(q.get("name", "")).strip()[:120]] = re.sub(r"\s*\([^)]*\)", "", str(q.get("price") or "")).strip()
        except Exception: pass
    return out
def product_view(p, i, n, rp=None):
    img = f"/pimg?i={i}&k={abs(hash(p.get('image_url') or p.get('image') or ''))%10**8}" if (p.get("image_url") or (p.get("image") and os.path.isfile(p["image"]))) else ""
    return {"i": i, "n": n, "name": p["name"], "short": p.get("short", ""), "price": sales.price_plain(p) or (rp or {}).get(p["name"], ""), "promo": p.get("promo") if sales.promo_active(p) else "",
            "promo_end": sales.promo_end_ts(p), "facts": p.get("facts", [])[:5], "shipping": p.get("shipping") or sales.cfg().get("shipping", ""),
            "cod": p.get("cod") or sales.cfg().get("cod", ""), "where": p.get("where", ""), "img": img}
# 2026-12-01: prices read from LIVE Manager's own basket rows (ViralFlow extension -> bridge -> live_prices.json) and photos
# saved from product pages Lucky opened (bridge -> product-media/<id>/). Matched to Praew's products by title.
LIVE_PRICES_P = os.path.join(LIVE, "live_prices.json"); MEDIA_DIR = r"D:\ViralFlowAI\product-media"
def _tkey(t): return re.sub(r"[^a-z0-9฀-๿]+", "", re.sub(r"^\s*\[live\]\s*", "", str(t or "").lower()))
def same_title(a, b):
    ka, kb = _tkey(a), _tkey(b); return bool(ka and kb and (ka.startswith(kb[:20]) or kb.startswith(ka[:20])))
def live_prices():
    try:
        d = json.load(open(LIVE_PRICES_P, encoding="utf-8"))
        return d.get("items", []) if time.time() - float(d.get("at", 0)) < 5 * 60 else []   # extension re-reads every 2 min; older = not shown
    except Exception: return []
_MEDIA = {"t": 0.0, "list": []}; SHOWN_PRICE = {}
def media_for(name):
    if time.time() - _MEDIA["t"] > 30:
        lst = []
        for m in glob.glob(os.path.join(MEDIA_DIR, "*", "meta.json")):
            try: lst.append((json.load(open(m, encoding="utf-8")).get("title", ""), os.path.dirname(m)))
            except Exception: pass
        _MEDIA.update(t=time.time(), list=lst)
    for title, d in _MEDIA["list"]:
        if same_title(title, name): return sorted(glob.glob(os.path.join(d, "*.jpg")))
    return []
def products_state():
    ps = sales.products(); rp = raw_prices(); out = [product_view(p, i, len(ps), rp) for i, p in enumerate(ps)]
    lp = live_prices()
    for o in out: o["live_price"] = next((x.get("price") for x in lp if x.get("price") and same_title(x.get("title"), o["name"])), "")
    # audit: every change of a price shown on screen, with the basket row it came from (bridge.log has the full row text)
    for o in out:
        if SHOWN_PRICE.get(o["name"]) != o["live_price"]:
            SHOWN_PRICE[o["name"]] = o["live_price"]
            src = next((x.get("title", "") for x in lp if x.get("price") == o["live_price"] and same_title(x.get("title"), o["name"])), "")
            log("price on screen: %s -> %s (basket row: %s)" % (o["short"] or o["name"][:30], o["live_price"] or "hidden (ดูราคาในตะกร้า)", src[:60]))
    spot = None
    s = CACHE.get("engine_spot")   # the engine's own spotlight (what Praew is talking about), refreshed in the background
    if s: spot = next((o["i"] for o in out if o["name"] == s), None)
    pin = None
    # 2026-12-01 (screen said Vegame while Praew talked about DR.NAME): a pin older than 45 min is not the cart any more (same
    # rule as sales.pinned()); and what Praew is talking about (the engine's spotlight) always wins, so the screen matches her.
    try:
        if os.path.exists(PIN_P) and time.time() - os.path.getmtime(PIN_P) < 45 * 60: pin = json.load(open(PIN_P, encoding="utf-8")).get("name")
    except Exception: pass
    if pin is not None and spot is None:
        spot = next((o["i"] for o in out if same_title(o["name"], pin)), spot)
    return {"products": out, "spot": spot if spot is not None else (0 if out else None), "pinned": pin,
            "ai_label": sales.cfg().get("ai_label", ""), "cart": sales.cfg().get("cart", "")}
CACHE = {"status": {"supervisor": False, "parts": {}, "engine": {}}, "engine_spot": None}
def commit_free_gb():   # free commit memory (RAM + pagefile) — when it runs out Windows freezes (2026-11-28)
    import ctypes
    class M(ctypes.Structure):
        _fields_ = [("l", ctypes.c_ulong), ("load", ctypes.c_ulong), ("tp", ctypes.c_ulonglong), ("ap", ctypes.c_ulonglong), ("tf", ctypes.c_ulonglong),
                    ("af", ctypes.c_ulonglong), ("tv", ctypes.c_ulonglong), ("av", ctypes.c_ulonglong), ("ae", ctypes.c_ulonglong)]
    m = M(); m.l = ctypes.sizeof(M); ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m)); return round(m.af / 2**30, 1)
MEM = {"free_gb": None, "warned": 0.0}
def refresher():   # slow local calls (refused ports take ~1-2 s on Windows) never block the page or the launcher
    while True:
        st = status(); CACHE["status"] = st
        try: FLIP[0] = bool(settings().get("flip_for_studio")); LAYOUT[0] = str(settings().get("layout") or "clean"); CAM[0] = settings().get("camera_motion", True) is not False; FSCALE[0] = float(settings().get("frame_scale", 1.0) or 1.0)
        except Exception: pass
        if LAYOUT[0] == "v2": v2_product_sync()
        try:
            MEM["free_gb"] = commit_free_gb()
            if MEM["free_gb"] < 3 and time.time() - MEM["warned"] > 60:
                MEM["warned"] = time.time(); log("WARNING free commit memory only", MEM["free_gb"], "GB - close other programs (Chrome tabs, ChatGPT, LINE) or the PC may freeze")
        except Exception: pass
        if st.get("parts", {}).get("engine") == "running" and (st.get("engine") or {}).get("overlay"):
            try: http(SUP + "/api/control", {"action": "overlay_off"}, timeout=3); log("engine comment overlay switched off (the app draws its own)")
            except Exception: pass
        if st.get("parts", {}).get("engine") == "running":
            try: CACHE["engine_spot"] = (http("http://127.0.0.1:%d/state" % int(sales.cfg().get("overlay_port", 8781)), timeout=2).get("product") or {}).get("name")
            except Exception: pass
        else: CACHE["engine_spot"] = None
        time.sleep(1)
# 2026-11-28: TikTok warned the 27/11 live for "no audio detected" (she was silent for long stretches: quiet_after_s was 20 s and
# the comment feed never connected). Guard: keep her unmuted and chatting, say a stock line if she has been silent > 10 s, and show
# the level + a red alarm in the app when nothing is going out.
AUDIO = {"level": 0.0, "voice_age_s": None, "sound_age_s": None, "alarm": "", "music": False, "device": "", "kicks": 0}
STOCK = ["ใครเพิ่งเข้ามา สวัสดีค่ะ ยินดีต้อนรับเข้าไลฟ์แพรวนะคะ", "อยากรู้อะไรเกี่ยวกับสินค้า พิมพ์ถามแพรวได้เลยนะคะ แพรวตอบให้ค่ะ",
         "ใครสนใจตัวไหน กดตะกร้าด้านล่างดูรายละเอียดได้เลยค่ะ", "กดติดตามแพรวไว้ จะได้ไม่พลาดโปรดีๆ นะคะ",
         "พิมพ์บอกแพรวหน่อยค่ะ ว่าอยากให้แนะนำตัวไหนก่อน", "ใครกดหัวใจให้แพรว ขอบคุณมากๆ เลยนะคะ"]
def audio_guard():
    last_kick = 0.0; k = 0
    while True:
        time.sleep(1)
        try:
            st = CACHE.get("status") or {}; eng = st.get("engine") or {}; ao = eng.get("audio_out") or {}
            running = st.get("parts", {}).get("engine") == "running"
            AUDIO.update(level=ao.get("level", 0.0), voice_age_s=ao.get("voice_age_s"), sound_age_s=ao.get("sound_age_s"), music=bool(ao.get("music")),
                         device=eng.get("audio_device", ""))
            if not running: AUDIO["alarm"] = ""; continue
            if eng.get("muted"): http(SUP + "/api/control", {"action": "unmute"}, timeout=3); log("audio guard: engine was muted - unmuted")
            if eng.get("chatter") is False: http(SUP + "/api/control", {"action": "chatter_on"}, timeout=3); log("audio guard: chatter was off - on")
            sa, va = ao.get("sound_age_s"), ao.get("voice_age_s")
            if ao.get("no_device"): AUDIO["alarm"] = "ไม่มีอุปกรณ์เสียง: เสียงแพรวไม่ออก"
            elif sa is None or sa > 10: AUDIO["alarm"] = "ไม่มีเสียงออกเกิน 10 วินาที"
            elif va is not None and va > 30: AUDIO["alarm"] = "แพรวไม่ได้พูดเกิน 30 วินาที (มีแต่เพลง)"
            else: AUDIO["alarm"] = ""
            if (va is None or va > 10) and not eng.get("busy") and not eng.get("answers_pending") and time.time() - last_kick > 12:
                last_kick = time.time(); k += 1; AUDIO["kicks"] += 1
                http(SUP + "/api/control", {"action": "say", "text": STOCK[k % len(STOCK)]}, timeout=3); log("audio guard: silent", va, "s - stock line")
        except Exception as e:
            AUDIO["alarm"] = AUDIO["alarm"] or ""
def pin_product(i):
    ps = sales.products()
    if i is None or i < 0:
        if os.path.exists(PIN_P): os.replace(PIN_P, PIN_P + ".off")
        return None
    p = ps[i]; tmp = PIN_P + ".tmp"
    json.dump({"name": p["name"], "price": "", "image": p.get("image_url", ""), "at": time.time(), "by": "one-window app"}, open(tmp, "w", encoding="utf-8"), ensure_ascii=False)
    os.replace(tmp, PIN_P); return p["name"]
def pin_refresher():   # sales.py drops a pin older than 45 min: keep the app's choice fresh
    while True:
        time.sleep(600)
        try:
            d = json.load(open(PIN_P, encoding="utf-8"))
            if d.get("by") == "one-window app": d["at"] = time.time(); json.dump(d, open(PIN_P, "w", encoding="utf-8"), ensure_ascii=False)
        except Exception: pass

# ---------------------------------------------------------------- window heartbeat: close the window -> stop everything
hb = {"last": 0.0, "seen": False}
def shutdown_all(why):
    log("shutdown:", why)
    try: http(SUP + "/api/shutdown", {}, timeout=30)
    except Exception: pass
    for _ in range(90):   # the supervisor stops its parts itself; give it time (the engine may mux a recording)
        if not up(SUP + "/api/status"): break
        time.sleep(1)
    for n, p in procs.items():
        if p.poll() is None: p.kill(); log("killed", n)
    subprocess.run(["taskkill", "/IM", "llama-server.exe", "/F"], capture_output=True)
    # 2026-11-27: a voice-6 server left behind kept ~6 GB of VRAM and made the next Wan job 30x slower: stop any Praew part still running
    try:
        r = subprocess.run(["wmic", "process", "where", "name='python.exe'", "get", "ProcessId,CommandLine", "/format:csv"], capture_output=True, text=True, timeout=10)
        for l in (r.stdout or "").splitlines():
            if any(k in l for k in ("voxcpm_server.py", "live_engine.py", "longlive.py", "tiktok_bridge.py", "vcam_feeder.py", "vachana_server.py", "ocr_reader.py")) and "presenter-lab" in l:
                pid = l.rsplit(",", 1)[1].strip()
                if pid.isdigit(): subprocess.run(["taskkill", "/PID", pid, "/F"], capture_output=True); log("stopped leftover", pid, l[:120])
    except Exception as e: log("leftover cleanup failed", e)
    # 2026-11-30: the ViralFlow website starts Praew through the web bridge. If this app had started the bridge, it was just
    # stopped with the app: hand it back to the "Praew Live Bridge" task (enabled by Lucky) so the website can start Praew again.
    try:
        q = subprocess.run(["schtasks", "/Query", "/TN", "Praew Live Bridge", "/FO", "CSV", "/NH"], capture_output=True, text=True, timeout=10)
        if q.returncode == 0 and "Disabled" not in (q.stdout or ""):
            subprocess.run(["schtasks", "/Run", "/TN", "Praew Live Bridge"], capture_output=True, timeout=10); log("web bridge handed back to the Praew Live Bridge task")
    except Exception as e: log("bridge task restart failed", e)
    os._exit(0)
def app_window_open():   # the Chrome app window (own profile on D:) is still running
    try:
        r = subprocess.run(["wmic", "process", "where", "name='chrome.exe'", "get", "CommandLine"], capture_output=True, text=True, timeout=8)
        return "one-window\\chrome-profile" in (r.stdout or "")
    except Exception: return True
LOWER_LLAMA = "--lower_llama" in sys.argv
def boost_window():   # the app window renders the camera picture: keep it ahead of llama-server (CPU-heavy with llama_ngl 12)
    import ctypes
    k = ctypes.windll.kernel32
    while True:
        try:
            r = subprocess.run(["wmic", "process", "where", "name='chrome.exe'", "get", "ProcessId,CommandLine", "/format:csv"], capture_output=True, text=True, timeout=10)
            for l in (r.stdout or "").splitlines():
                if "one-window\\chrome-profile" in l:
                    pid = int(l.rsplit(",", 1)[1]); h = k.OpenProcess(0x0200 | 0x0400, False, pid)   # SET_INFORMATION | QUERY_INFORMATION
                    if h: k.SetPriorityClass(h, 0x8000); k.CloseHandle(h)                          # ABOVE_NORMAL_PRIORITY_CLASS
            # the Praew engine (picture + lip-sync) and the camera feeder also go above llama so the picture never waits (2026-11-28 stutter)
            r = subprocess.run(["wmic", "process", "where", "name='python.exe'", "get", "ProcessId,CommandLine", "/format:csv"], capture_output=True, text=True, timeout=10)
            for l in (r.stdout or "").splitlines():
                if ("live_engine.py" in l or "vcam_feeder.py" in l) and l.rsplit(",", 1)[-1].strip().isdigit():
                    h = k.OpenProcess(0x0200 | 0x0400, False, int(l.rsplit(",", 1)[1]))
                    if h: k.SetPriorityClass(h, 0x8000); k.CloseHandle(h)
            r = subprocess.run(["wmic", "process", "where", "name='llama-server.exe'", "get", "ProcessId", "/format:csv"], capture_output=True, text=True, timeout=10)
            for l in (r.stdout or "").splitlines()[1:]:
                if l.strip() and l.rsplit(",", 1)[1].strip().isdigit():
                    h = k.OpenProcess(0x0200 | 0x0400, False, int(l.rsplit(",", 1)[1]));
                    if h: k.SetPriorityClass(h, 0x4000 if LOWER_LLAMA else 0x20); k.CloseHandle(h)   # BELOW_NORMAL only if asked: it made replies ~2x slower in the test
        except Exception: pass
        time.sleep(30)
CHROME = next((p for p in (r"C:\Program Files\Google\Chrome\Application\chrome.exe", r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe") if os.path.isfile(p)), None)
PROFILE = os.path.join(HERE, "chrome-profile")
def open_window():
    if not CHROME: return
    subprocess.Popen([CHROME, "--app=http://127.0.0.1:%d/" % PORT, f"--user-data-dir={PROFILE}", f"--disk-cache-dir={PROFILE}\\cache", "--window-position=0,0",
                      "--window-size=1560,1040", "--no-first-run", "--no-default-browser-check", "--disable-background-timer-throttling",
                      "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-features=CalculateNativeWinOcclusion,Translate"])
# 2026-11-30 (Lucky: "why so many steps"): once Praew is ready, do the rest of the setup myself - clear the test comments from the
# panel, open TikTok LIVE Studio (its launcher needs no admin prompt) and LIVE Manager in Lucky's own Chrome (last-used profile,
# the one with the ViralFlow extension that sends LIVE chat to Praew). Lucky only presses Go LIVE. Off: app_settings auto_open false.
FEED_EPOCH = [0]
LIVE_STUDIO = r"D:\TikTok LIVE Studio\TikTok LIVE Studio Launcher.exe"
LIVE_MANAGER = "https://shop.tiktok.com/streamer/live/product/dashboard?region=th"
def _running(exe):
    try: return exe.lower() in subprocess.run(["tasklist", "/FI", f"IMAGENAME eq {exe}", "/NH"], capture_output=True, text=True, timeout=8).stdout.lower()
    except Exception: return False
def _chrome_profile():
    # Lucky (2026-11-30): the live account is TikTok "lunarissie", signed in in Chrome profile 3 "Kkhunmingg" (its ViralFlow
    # extension loads from Downloads\Compressediralflow-chrome-extension). Checked on screen: the extension's status line ran there
    # after its copy was fixed. app_settings "live_manager_profile" names the profile folder.
    try:
        ls = json.load(open(os.path.join(os.environ.get("LOCALAPPDATA", ""), "Google", "Chrome", "User Data", "Local State"), encoding="utf-8"))["profile"]
        want = str(settings().get("live_manager_profile") or "Profile 3").lower()
        for d, info in (ls.get("info_cache") or {}).items():
            if want in str(info.get("name", "")).lower() or want == d.lower(): return d
        return ls.get("last_used") or "Default"
    except Exception: return "Default"
def _window_with(title_part):
    """True when a visible top-level window title contains this text (Chrome shows the active tab's title)."""
    try:
        import ctypes
        from ctypes import wintypes
        u = ctypes.windll.user32; found = []
        def cb(h, _):
            if u.IsWindowVisible(h):
                n = u.GetWindowTextLengthW(h)
                if n:
                    b = ctypes.create_unicode_buffer(n + 1); u.GetWindowTextW(h, b, n + 1)
                    if title_part in b.value: found.append(1)
            return True
        u.EnumWindows(ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)(cb), 0)
        return bool(found)
    except Exception: return False
def live_ready_helpers():
    done = False
    while True:
        time.sleep(3)
        st = CACHE.get("status") or {}
        up_now = (st.get("parts") or {}).get("engine") == "running" and bool((st.get("engine") or {}).get("alive"))
        if not up_now: done = False; continue
        if done: continue
        done = True
        with feed_lock:
            kept = [e for e in feed if e.get("type") != "test"]; feed.clear(); feed.extend(kept)
        FEED_EPOCH[0] += 1; log("Praew ready: test comments cleared from the panel")
        if settings().get("auto_open", True) is False: continue
        try:
            if os.path.isfile(LIVE_STUDIO) and not _running("TikTok LIVE Studio.exe"):
                subprocess.Popen([LIVE_STUDIO], cwd=os.path.dirname(LIVE_STUDIO)); log("opened TikTok LIVE Studio")
        except Exception as e: log("LIVE Studio open failed:", repr(e)[:100])
        try:
            if _window_with("TikTok Shop Streamer Desktop"):   # 2026-12-01: already open (its tab is in front): no duplicate
                log("LIVE Manager already open - not opening another")
            elif CHROME:
                prof = _chrome_profile()
                subprocess.Popen([CHROME, f"--profile-directory={prof}", LIVE_MANAGER]); log("opened LIVE Manager in Chrome profile", prof)
        except Exception as e: log("LIVE Manager open failed:", repr(e)[:100])
def frame_watch():
    if os.environ.get("PRAEW_NO_FRAME_WATCH"): return   # tests only
    # 2026-11-28: the page died once with "Aw, Snap! Out of Memory" (RAM was nearly full) and the camera froze: reopen it
    while True:
        time.sleep(5)
        # 2026-11-29: after a memory crunch the page kept sending plain frames but no graphics layer (stuck state, slow 10 fps camera):
        # if Praew is running and no graphics layer came for 45 s, reopen the window too
        stuck = (cv2 is not None and (CACHE.get("status") or {}).get("parts", {}).get("engine") == "running" and OVL["t"] > 0
                 and time.time() - OVL["t"] > 45 and time.time() - out_frame["t"] < 5)
        if (out_frame["n"] > 50 and time.time() - out_frame["t"] > 12 or stuck) and app_window_open():
            log("page stuck (no graphics layer for 45 s): reopening the window" if stuck else "no camera frames for 12 s although the window is open (page crashed?): reopening the window")
            OVL["t"] = time.time()   # give the reopened page time
            try:
                r = subprocess.run(["wmic", "process", "where", "name='chrome.exe'", "get", "ProcessId,CommandLine", "/format:csv"], capture_output=True, text=True, timeout=10)
                for l in (r.stdout or "").splitlines():
                    if "one-window\\chrome-profile" in l and "--type=" not in l:
                        subprocess.run(["taskkill", "/PID", l.rsplit(",", 1)[1].strip(), "/T", "/F"], capture_output=True)
                time.sleep(3)
                for f in ("SingletonLock", "SingletonCookie", "SingletonSocket"):
                    try: os.remove(os.path.join(PROFILE, f))
                    except OSError: pass
                hb["last"] = time.time(); open_window(); out_frame["t"] = time.time()   # give it time to load
            except Exception as e: log("window reopen failed", e)
            time.sleep(20)
def hb_watch():
    while True:
        time.sleep(5)
        if not hb["seen"] or app_window_open(): continue
        # 2026-12-01 (Lucky closed the window -> live picture went black): while Praew runs, a closed window is opened again
        # (the camera picture needs it); everything stops only with the app's own Stop / close-program buttons.
        eng = (CACHE.get("status") or {}).get("parts", {}).get("engine")
        if eng in ("running", "starting") and time.time() - hb["last"] > 8:
            log("app window closed while Praew runs: opening it again (stop Praew with the app's Stop button)")
            hb["last"] = time.time(); threading.Thread(target=open_window, daemon=True).start(); continue
        if time.time() - hb["last"] > 60: shutdown_all("window closed (no heartbeat 60 s, no app window)")

# ---------------------------------------------------------------- HTTP
class H(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"
    def _send(self, code, ctype, b, cache="no-store"):
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(b))); self.send_header("Cache-Control", cache)
        self.end_headers(); self.wfile.write(b)
    def _json(self, o, code=200): self._send(code, "application/json; charset=utf-8", json.dumps(o, ensure_ascii=False).encode())
    def do_GET(self):
        p = self.path.split("?")[0]
        try:
            if p in ("/", "/index.html"): return self._send(200, "text/html; charset=utf-8", open(os.path.join(HERE, "app.html"), "rb").read())
            if p == "/canvas": return self._send(200, "text/html; charset=utf-8", open(os.path.join(HERE, "app.html"), "rb").read())
            if p == "/api/state":
                hb["last"] = time.time(); hb["seen"] = True
                after = int((self.path.split("after=")[1:] or ["0"])[0].split("&")[0] or 0)
                with feed_lock: f = [e for e in feed if e["id"] > after]
                return self._json({"status": CACHE["status"], "feed": f, "stats": stats, "settings": settings(), **products_state(), "ver": int(os.path.getmtime(os.path.join(HERE, "app.html"))), "vcam": vcam_state(), "mem_free_gb": MEM["free_gb"], "audio": AUDIO, "out_n": out_frame["n"], "feed_epoch": FEED_EPOCH[0], "themes": sorted(x[:-4] for x in os.listdir(BG_DIR) if x.endswith(".png"))})
            if p.startswith("/bg/"):
                n = os.path.basename(p)[:-4] if p.endswith(".png") else ""
                f = os.path.join(BG_DIR, n + ".png")
                if re.fullmatch(r"[a-z]{2,20}", n) and os.path.isfile(f): return self._send(200, "image/png", open(f, "rb").read(), "max-age=3600")
                return self._send(404, "text/plain", b"no")
            if p == "/pimg":
                i = int(self.path.split("i=")[1].split("&")[0]); pr = sales.products()[i]
                if pr.get("image") and os.path.isfile(pr["image"]):
                    return self._send(200, mimetypes.guess_type(pr["image"])[0] or "image/jpeg", open(pr["image"], "rb").read(), "max-age=600")
                u = pr.get("image_url") or ""
                if u.startswith("https://"):   # TikTok CDN image, fetched here so the page canvas stays same-origin (camera output)
                    if u not in IMG_CACHE:
                        req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"})
                        with urllib.request.urlopen(req, timeout=10) as r: IMG_CACHE[u] = (r.headers.get("Content-Type") or "image/jpeg", r.read(8_000_000))
                    ct, b = IMG_CACHE[u]; return self._send(200, ct, b, "max-age=600")
                return self._send(404, "text/plain", b"no")
            if p == "/stream.mjpg": return self._mjpeg()
            if p == "/out.mjpg": return self._out()
            if p == "/api/framestats": return self._json(frame_stats())
            if p == "/praew.jpg":   # ?win=<id>: wait (max 120 ms) for the next engine frame this window has not drawn yet: each frame once, in order
                q = dict(x.split("=", 1) for x in (self.path.split("?", 1) + [""])[1].split("&") if "=" in x); win = q.get("win", "")
                with praew_cv:
                    praew_cv.wait_for(lambda: praew_frame["n"] > praew_served.get(win, -1), timeout=0.12)
                    b = praew_frame["jpg"] if time.time() - praew_frame["t"] < 3 else None; praew_served[win] = praew_frame["n"]
                return self._send(200, "image/jpeg", b) if b else self._send(204, "text/plain", b"")
            if p == "/out.jpg":
                with out_cv: b = out_frame["jpg"]
                return self._send(200, "image/jpeg", b) if b else self._send(503, "text/plain", b"no frame yet")
            if p == "/praew_still.jpg":   # what the canvas shows while the engine is off (first green frame)
                for f in (os.path.join(LAB, "praew", "avatar3b", "src", "00000.png"), os.path.join(LAB, "praew", "avatar3b_bg_green", "src", "00000.jpg")):
                    if os.path.isfile(f): return self._send(200, mimetypes.guess_type(f)[0] or "image/jpeg", open(f, "rb").read(), "max-age=60")
                return self._send(404, "text/plain", b"no")
            return self._send(404, "text/plain", b"not found")
        except (BrokenPipeError, ConnectionResetError): pass
        except Exception as e:
            try: self._send(500, "text/plain", repr(e).encode())
            except Exception: pass
    def _mjpeg(self):   # relay the engine's MJPEG byte for byte (same origin, so WebGL may read it)
        try: s = socket.create_connection(MJPEG, timeout=3)
        except OSError: return self._send(503, "text/plain", b"engine picture not running")
        s.sendall(b"GET /stream.mjpg HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n"); s.settimeout(10)
        buf = b""
        while b"\r\n\r\n" not in buf:
            d = s.recv(4096)
            if not d: return self._send(502, "text/plain", b"no stream")
            buf += d
        head, rest = buf.split(b"\r\n\r\n", 1)
        ctype = next((l.split(b":", 1)[1].strip().decode() for l in head.split(b"\r\n") if l.lower().startswith(b"content-type")), "multipart/x-mixed-replace; boundary=frame")
        self.send_response(200); self.send_header("Content-Type", ctype); self.send_header("Cache-Control", "no-store"); self.end_headers()
        try:
            if rest: self.wfile.write(rest)
            while True:
                d = s.recv(65536)
                if not d: break
                self.wfile.write(d)
        except Exception: pass
        finally: s.close()
    def _out(self):   # the composed 9:16 picture (what the window shows) for the virtual camera feeder
        self.send_response(200); self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame"); self.send_header("Cache-Control", "no-store"); self.end_headers()
        last = -1
        try:
            while True:
                with out_cv:
                    out_cv.wait_for(lambda: out_frame["n"] != last, timeout=2.0)
                    jpg, last = out_frame["jpg"], out_frame["n"]
                if jpg is None: continue
                self.wfile.write(b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: " + str(len(jpg)).encode() + b"\r\n\r\n" + jpg + b"\r\n")
        except Exception: pass
    def do_POST(self):
        og = self.headers.get("Origin") or ""
        if og and not re.match(r"^http://(127\.0\.0\.1|localhost):%d$" % PORT, og): return self._json({"ok": False, "error": "origin"}, 403)
        raw = self.rfile.read(min(int(self.headers.get("Content-Length", 0) or 0), 6_000_000))
        p = self.path
        if p == "/api/frame" and raw[:23] == b"data:image/jpeg;base64,":
            import base64; raw = base64.b64decode(raw[23:])
        if p == "/api/overlay":   # graphics layer for the server-side composer (see composer())
            win = self.headers.get("X-Win") or ""
            if OVL["win"] not in (None, win) and time.time() - OVL["t"] < 0.5: return self._json({"ok": False, "error": "another window feeds the camera"})
            i = raw.find(b";base64,")
            if raw[:11] == b"data:image/" and i > 0:
                import base64; raw = base64.b64decode(raw[i + 8:])
            try: ok = set_overlay(raw, win)
            except Exception as e: ok = False; log("overlay: %s" % e)
            return self._json({"ok": ok, "composing": composing()})
        if p == "/api/frame":
            win = self.headers.get("X-Win") or ""   # two open copies of the page: only one feeds the camera
            if composing(): return self._json({"ok": True, "composing": True})
            if out_frame.get("win") not in (None, win) and time.time() - out_frame["t"] < 0.3: return self._json({"ok": False, "error": "another window feeds the camera"})
            if raw[:2] == b"\xff\xd8" and FLIP[0] and cv2 is not None:   # same mirror fix for frames that come from the page
                _im = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
                if _im is not None: raw = cv2.imencode(".jpg", cv2.flip(_im, 1), [cv2.IMWRITE_JPEG_QUALITY, 85])[1].tobytes()
            if raw[:2] == b"\xff\xd8":
                with out_cv:
                    out_frame["win"] = win; out_frame["jpg"] = raw; out_frame["n"] += 1; out_frame["t"] = time.time(); out_cv.notify_all()
                FSTAT["out"].append((time.time(), max(praew_served.values(), default=0)))
            return self._json({"ok": True})
        try: body = json.loads(raw or b"{}")
        except Exception: body = {}
        try:
            if p == "/api/feed": add_feed(body); return self._json({"ok": True})
            if p == "/api/start":
                def go():
                    start_supervisor(); http(SUP + "/api/start", {}, timeout=5)
                threading.Thread(target=go, daemon=True).start(); return self._json({"ok": True})
            if p == "/api/stop": return self._json(http(SUP + "/api/stop", {}, timeout=5))
            if p == "/api/shutdown": threading.Thread(target=shutdown_all, args=("button",), daemon=True).start(); return self._json({"ok": True})
            if p == "/api/comment":
                text = str(body.get("text", "")).strip()[:200]
                if not text: return self._json({"ok": False, "error": "empty"}, 400)
                add_feed({"type": "test", "user": "บอส", "text": text})
                return self._json(http(SUP + "/api/comment", {"user": "บอส", "text": text}, timeout=5))
            if p == "/api/control": return self._json(http(SUP + "/api/control", body, timeout=5))
            if p == "/api/product": return self._json({"ok": True, "pinned": pin_product(body.get("i"))})
            if p == "/api/settings": return self._json({"ok": True, "settings": save_settings(body)})
            if p == "/api/reset_stats":
                for k in ("likes", "comments", "hands", "follows", "gifts", "shares"): stats[k] = 0
                stats["since"] = time.time(); return self._json({"ok": True})
            return self._json({"ok": False}, 404)
        except Exception as e:
            return self._json({"ok": False, "error": str(e)[:200]}, 503)
    def log_message(self, *a): pass

if __name__ == "__main__":
    try:
        if up("http://127.0.0.1:%d/api/state" % PORT): print("already running"); sys.exit(0)
    except Exception: pass
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), H); srv.daemon_threads = True
    log("praew one-window app on http://127.0.0.1:%d/" % PORT)
    threading.Thread(target=start_supervisor, daemon=True).start()
    if "--no_web_bridge" not in sys.argv: threading.Thread(target=start_web_bridge, daemon=True).start()
    for fn in (hb_watch, pin_refresher, vcam_watch, refresher, boost_window, frame_watch, praew_reader, composer, audio_guard, ocr_watch, live_ready_helpers): threading.Thread(target=fn, daemon=True).start()
    srv.serve_forever()
