"""ViralFlow phone: today's Shopee best sellers with their commission, read from the Shopee app (look only).

Goes into Shopee Video's post screen as far as "เพิ่มสินค้า", stays on the Affiliate tab, sorts by "สินค้าขายดี",
reads a few screens of rows (name, "ค่าคอมสูงสุด X%", price, "ขายแล้ว N ชิ้น"), then backs out and discards.
It never adds a product and never posts: every tap goes through SafeTaps, which refuses those buttons.
It runs only when no post is running or queued, and gives way (backs out) as soon as one is.

  .venv\\Scripts\\python shopee_offers.py [--device <serial>] [--screens 6] [--out D:\\vf-shopee-picks] [--top 15]

Writes <out>\\offers-YYYY-MM-DD.json: all rows read, plus "picks" ranked by estimated commission (up to) x sales.
Commission on this screen is the most a product can pay ("สูงสุด"), so it is called rateUpTo / commissionUpToBaht.
The picks still need their full name, photos and link from the web lookup before any clip is made.
Exit codes: 0 done, 4 gave way to a post (nothing saved), 5 phone busy before start, 2 could not reach the screen.
"""
from __future__ import annotations

import html
import json
import math
import re
import subprocess
import sys
import time
from datetime import date, datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import phone_agent as pa  # noqa: E402  (same folder: workers/phone-usb)
from shopee_pick import DEFAULTS, is_blocked, is_multi_pack, load_history  # noqa: E402

# ---------------------------------------------------------------- never add, never post
FORBIDDEN_EXACT = {"เพิ่ม", "Add", "เลือก", "โพสต์", "Post", "ยืนยัน", "Confirm", "เสร็จ", "Done", "แชร์", "Share", "เผยแพร่", "Publish"}
FORBIDDEN_START = ("เพิ่มสินค้า (", "โพสต์เลย", "Post now")


def forbidden(label: str) -> bool:
    t = (label or "").strip()
    return t in FORBIDDEN_EXACT or t.startswith(FORBIDDEN_START)


class Refused(Exception):
    pass


def _nodes(xml: str) -> list[dict]:
    out = []
    for m in re.finditer(r"<node ([^>]*)>", xml):
        a = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(1)))
        b = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", a.get("bounds", ""))
        if b:
            a["box"] = tuple(map(int, b.groups()))
            a["text"], a["content-desc"] = html.unescape(a.get("text", "")), html.unescape(a.get("content-desc", ""))
            out.append(a)
    return out


class _SafeSelector:
    def __init__(self, sel, kwargs):
        self._sel, self._kw = sel, kwargs

    def __getattr__(self, name):
        return getattr(self._sel, name)

    def _label(self) -> str:
        for k in ("text", "description", "textContains", "descriptionContains", "textMatches"):
            if k in self._kw:
                return str(self._kw[k])
        try:
            info = self._sel.info
            return info.get("text") or info.get("contentDescription") or ""
        except Exception:
            return ""

    def click(self, *a, **k):
        label = self._label()
        if forbidden(label):
            raise Refused(f"refused tap on '{label}'")
        return self._sel.click(*a, **k)

    def click_exists(self, *a, **k):
        if forbidden(self._label()):
            raise Refused(f"refused tap on '{self._label()}'")
        return self._sel.click_exists(*a, **k)

    def __getitem__(self, i):
        return _SafeSelector(self._sel[i], self._kw)


class SafeTaps:
    """Wraps a uiautomator2 device: any tap on, or inside the box of, a forbidden button raises Refused."""
    def __init__(self, d):
        self._d = d

    def __getattr__(self, name):
        return getattr(self._d, name)

    def __call__(self, **kwargs):
        return _SafeSelector(self._d(**kwargs), kwargs)

    def click(self, x, y):
        for n in _nodes(self._d.dump_hierarchy()):
            l, t, r, b = n["box"]
            if l <= x <= r and t <= y <= b and (forbidden(n["text"]) or forbidden(n["content-desc"])):
                raise Refused(f"refused tap at {x},{y}: '{n['text'] or n['content-desc']}' is there")
        return self._d.click(x, y)

    def long_click(self, x, y, *a, **k):
        raise Refused("long taps are not used here")


# ---------------------------------------------------------------- reading the rows
_MULT = {"พัน": 1_000, "หมื่น": 10_000, "แสน": 100_000, "ล้าน": 1_000_000, "k": 1_000, "K": 1_000, "m": 1_000_000, "M": 1_000_000}


def sold_count(text: str) -> int | None:
    m = re.search(r"ขายแล้ว\s*([\d.,]+)\s*(พัน|หมื่น|แสน|ล้าน|[kKmM])?", text or "")
    if not m:
        return None
    return int(float(m.group(1).replace(",", "")) * _MULT.get(m.group(2) or "", 1))


def parse_rows(xml: str, w: int, h: int) -> list[dict]:
    """One dict per product row on the screen: title (may be cut), rateUpTo, price, priceHigh, sold, soldText."""
    nodes = [n for n in _nodes(xml) if n.get("package") != "com.android.systemui"]
    rows = []
    for n in nodes:
        l, t, r, b = n["box"]
        if n.get("clickable") != "true" or r - l < w * 0.9 or not h * 0.06 < b - t < h * 0.3:
            continue
        texts = [x["text"].strip() for x in nodes if x["text"].strip() and x["box"][1] >= t - 2 and x["box"][3] <= b + 2]
        joined = " ".join(texts)
        rate = re.search(r"ค่าคอม(?:มิชชัน)?\s*(?:สูงสุด)?\s*([\d.]+)\s*%", joined)
        names = [x for x in texts if len(x) >= 8 and "฿" not in x and "ค่าคอม" not in x and "ขายแล้ว" not in x]
        prices = [float(c.replace(",", "")) for c in re.findall(r"฿\s*([\d,]+(?:\.\d+)?)", joined)]
        if not names or not rate or not prices:
            continue
        sold_txt = next((x for x in texts if "ขายแล้ว" in x), "")
        rows.append({"title": max(names, key=len), "rateUpTo": float(rate.group(1)) / 100, "price": prices[0],
                     "priceHigh": prices[-1] if len(prices) > 1 else None, "sold": sold_count(sold_txt), "soldText": sold_txt})
    return rows


def rank(rows: list[dict], cfg: dict, history: dict, today: date, top: int) -> list[dict]:
    seen, out = set(), []
    for r in rows:
        key = re.sub(r"\s+", "", r["title"].lower())[:40]
        if key in seen or not r["sold"] or r["sold"] < cfg["min_sold"]:
            continue
        seen.add(key)
        if is_blocked(r["title"], cfg["blocked_words"]) or is_multi_pack(r["title"]):
            continue
        if any(t.startswith(key[:30]) and (today - date.fromisoformat(d)).days < cfg["no_repeat_days"] for t, d in history.items()):
            continue
        baht = r["price"] * r["rateUpTo"]
        out.append({**r, "commissionUpToBaht": round(baht, 2), "score": round(baht * math.log10(1 + r["sold"]), 2)})
    out.sort(key=lambda p: p["score"], reverse=True)
    return out[:top]


# ---------------------------------------------------------------- giving way to posts
POST_COMMANDS = ("tiktok-post", "shopee-post", "fb-post", "ig-post", "yt-post", "shopee-delete", "post-as", "web-run", "meta-clip")


FROM_WEB = False  # 29 Dec 19:45: started by the web-run for its own job (that job and that run are not "busy")


def queued_jobs() -> int:
    try:
        jobs = json.loads(pa.WEB_STATE.read_text(encoding="utf-8")).get("jobs", [])
    except (FileNotFoundError, ValueError):
        return 0
    return len([j for j in jobs if not (FROM_WEB and "shopeeOffers" in (j.get("product") or {}))])


def running_posts() -> list[str]:
    """Other phone_agent runs that use the phone (Windows: read each python's command line)."""
    try:
        out = subprocess.run(["powershell", "-NoProfile", "-Command",
                              "Get-CimInstance Win32_Process -Filter \"Name like 'python%'\" | ForEach-Object { $_.CommandLine }"],
                             capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30).stdout
    except Exception:
        return []
    return [l.strip() for l in out.splitlines() if "phone_agent" in l and any(f" {c}" in l for c in POST_COMMANDS)
            and not (FROM_WEB and " web-run" in l)]


def phone_busy() -> str:
    if queued_jobs():
        return f"{queued_jobs()} งานโพสต์รอคิวอยู่"
    if running_posts():
        return "มีงานโพสต์กำลังทำอยู่"
    return ""


class GaveWay(Exception):
    pass


def check_way() -> None:
    why = phone_busy()
    if why:
        raise GaveWay(why)


# ---------------------------------------------------------------- the visit
def any_clip() -> Path | None:
    """A clip already on this PC to open the post screen with (it is never posted)."""
    for folder in (pa.CLIPS, pa.WEB_CLIPS):
        clips = sorted(folder.glob("*.mp4"), key=lambda p: p.stat().st_mtime, reverse=True) if folder.exists() else []
        if clips:
            return clips[0]
    return None


def open_add_products(d) -> None:
    """Shopee > Live & Video > (+) > gallery > first clip > ถัดไป > ถัดไป > แตะเพื่อเพิ่มสินค้า (as shopee-post does)."""
    w, h = d.window_size()
    d.app_start("com.shopee.th", stop=True); time.sleep(10)
    if not pa.tap_any(d, ["Live & Video"], timeout=15, desc=False):
        raise SystemExit(2)
    time.sleep(6); check_way()
    if not pa.shopee_open_gallery(d, w, h):  # create (+), permission questions, then the gallery button
        raise SystemExit(2)
    pa.human_pause("long")
    pa.allow_media(d) or pa.tap_exact(d, ["อนุญาต", "Allow"], timeout=3)
    pa.tap_any(d, ["วิดีโอ"], timeout=8, desc=False); pa.human_pause()
    tab = d(text="วิดีโอ")
    top = tab.info["bounds"]["bottom"] if tab.exists else int(h * 0.17)
    tile = pa.pick_clickable(d, lambda b: b[1] >= top - 5 and b[0] < w * 0.05, "RelativeLayout") \
        or pa.pick_clickable(d, lambda b: b[1] >= top - 5 and b[0] < w * 0.05 and 0.15 * w <= b[2] - b[0] <= 0.5 * w)
    if not tile:  # 31 Dec: no tap by a saved place
        pa.snap(d, "so-no-tile", picture=True); pa.log("Shopee offers: the gallery's first clip cannot be read")
        raise SystemExit(2)
    d.click(*tile); pa.human_pause()
    pa.tap_any(d, ["ตกลง"], timeout=3, desc=False)
    if not pa.tap_any(d, ["ถัดไป (1)", "ถัดไป"], timeout=10, desc=False):
        raise SystemExit(2)
    time.sleep(7); check_way()
    if not pa.tap_any(d, ["ถัดไป"], timeout=20, desc=False):
        raise SystemExit(2)
    pa.human_pause("long")
    row = d(resourceIdMatches=".*ll_add_product_symbol")
    if row.exists:
        row.click()
    elif not pa.tap_exact(d, ["แตะเพื่อเพิ่มสินค้า"], timeout=8):
        raise SystemExit(2)
    time.sleep(5)


def read_best_sellers(d, screens: int) -> list[dict]:
    w, h = d.window_size()
    pa._tap_exact(d, ["Affiliate"], 4); time.sleep(2)
    if not pa._tap_exact(d, ["สินค้าขายดี"], 6):
        pa.log("Shopee offers: no 'สินค้าขายดี' sort seen, reading the list as it is")
    time.sleep(4)
    rows, seen = [], set()
    for i in range(screens):
        check_way()
        for r in parse_rows(d.dump_hierarchy(), w, h):
            if r["title"] not in seen:
                seen.add(r["title"]); rows.append(r)
        if i == 0:
            pa.dump(d, "shopee-offers-first")  # one saved screen for checking the read
        d.swipe(w * 0.5, h * 0.8, w * 0.5, h * 0.35, duration=0.5); time.sleep(3)
    return rows


def main(argv: list[str]) -> int:
    opts, it = {}, iter(argv)
    for a in it:
        if a.startswith("--"):
            opts[a[2:]] = next(it, "")
    if "device" in opts:
        pa.SERIAL = opts["device"]
    global FROM_WEB
    FROM_WEB = "from-web" in opts
    out = Path(opts.get("out", r"D:\vf-shopee-picks")); out.mkdir(parents=True, exist_ok=True)
    cfg = dict(DEFAULTS)
    if (out / "config.json").exists():
        cfg.update(json.loads((out / "config.json").read_text(encoding="utf-8")))
    pa.require_phone_mode()
    why = phone_busy()
    if why:
        print(f"ไม่เริ่ม: {why}"); return 5
    clip = any_clip()
    if not clip:
        print("ไม่มีคลิปในเครื่องไว้เปิดหน้าโพสต์"); return 2
    d = SafeTaps(pa.connect())
    started = time.time()
    try:
        pa.push_to_gallery(clip)
        d.screen_on(); d.unlock()
        open_add_products(d)
        rows = read_best_sellers(d, int(opts.get("screens", 6)))
    except GaveWay as e:
        pa.log(f"Shopee offers: gave way ({e})")
        pa.back_out(d); pa.clear_gallery_now(pa.SERIAL); print(f"หยุดให้งานโพสต์ก่อน: {e}"); return 4
    except Refused as e:  # a bug, never a post: stop at once
        pa.log(f"Shopee offers: {e}")
        pa.back_out(d); pa.clear_gallery_now(pa.SERIAL); print(str(e)); return 2
    except SystemExit as e:
        pa.dump(d, "shopee-offers-stuck"); pa.back_out(d); pa.clear_gallery_now(pa.SERIAL)
        print("ไปไม่ถึงหน้าเลือกสินค้า"); return int(e.code or 2)
    pa.back_out(d); pa.clear_gallery_now(pa.SERIAL)
    today = date.today()
    hist_file = out / "offers-history.json"
    history = load_history(hist_file)
    picks = rank(rows, cfg, history, today, int(opts.get("top", 15)))
    result = {"made": datetime.now().isoformat(timespec="seconds"), "source": "shopee-app/เพิ่มสินค้า/Affiliate/สินค้าขายดี",
              "minutes": round((time.time() - started) / 60, 1), "rows": rows, "picks": picks,
              "note": "rateUpTo = ค่าคอมสูงสุด (the most it can pay); names may be cut; picks need the web lookup for full name, photos and link"}
    (out / f"offers-{today.isoformat()}.json").write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
    if FROM_WEB:  # to the web, which keeps it for PC Luck (owner/<owner>/shopee-offers/<date>.json)
        try:
            pa.web_call("phone-dump", {"name": f"shopee-offers {today.isoformat()}", "words": "; ".join(p["title"][:40] for p in picks)[:4000],
                                       "xml": json.dumps(result, ensure_ascii=False)[:120000]})
        except Exception as e:
            pa.log(f"Shopee offers: upload failed ({e}); the file stays on this computer")
    print(f"read {len(rows)} rows in {result['minutes']} min, picked {len(picks)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
