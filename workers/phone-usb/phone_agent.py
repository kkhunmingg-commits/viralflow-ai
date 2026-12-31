"""ViralFlow phone mode: drive one Android phone over USB (ADB + uiautomator2).

Everything runs on this PC. No cloud calls, no Vercel/Supabase usage.
All outputs, logs and the posting ledger stay in D:\\ViralFlowAI\\workers\\phone-usb\\.

Commands (run with .venv\\Scripts\\python phone_agent.py <command>):
  mode [pc|phone]          show or switch the work mode (PC mode = existing desktop flow)
  check                    is a phone connected, authorised and unlocked? which apps are installed?
  dump <name>              save a screenshot + UI tree of the current phone screen (for calibration)
  meta-clip "<prompt>"     make a clip in the Meta AI app and copy the newest video to out\\clips
  tiktok-post <video> "<caption>" [--live]
                           upload a video to TikTok. Without --live it stops before the final
                           Post button (dry run) so nothing is published.
  fb-post / shopee-post <video> "<caption>" [--live]   same idea for Facebook and Shopee Video
  devices                  one-time setup + inventory of every phone plugged in (out\\devices.json)
  all <command> ...        run a command on every phone, one after another
  --device <serial>        put before/after any command to pick one phone when several are plugged in
  status                   posts today, next allowed post time
"""
from __future__ import annotations

import html
import json
import random
import re
import subprocess
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path

# The revision of this file. The worker (farm.mjs) reports this number to the web, read from the copy that really runs;
# raise it together with PHONE_AGENT_REV there (a test compares the two).
AGENT_REV = 224

HERE = Path(__file__).resolve().parent
OUT = HERE / "out"
CLIPS = OUT / "clips"
DUMPS = OUT / "dumps"
LOGS = OUT / "logs"
SERIAL = ""  # set by --device, or auto (first phone)
ACCOUNT = ""  # set by --account: which platform account on the phone to post as
LEDGER = OUT / "post-ledger.json"  # one ledger for all phones; limits are per platform account
DEVICES_FILE = OUT / "devices.json"
CONFIG = HERE / "config.json"
# Shared switch {"mode": "pc"|"phone"}: beside the repo's workers on the dev PC; in its own folder where the ViralFlow
# clip maker installed phone mode by itself (15 Dec), where the web's "ทำงานด้วย มือถือ" choice is what matters.
MODE_FILE = HERE.parent / "work-mode.json" if HERE.name == "phone-usb" else HERE / "work-mode.json"

ADB_CANDIDATES = [
    HERE / "platform-tools" / "adb.exe",
    Path.home() / "AppData/Local/Android/Sdk/platform-tools/adb.exe",
]

TIKTOK_PACKAGES = ["com.ss.android.ugc.trill", "com.zhiliaoapp.musically"]
META_AI_PACKAGES = ["com.facebook.stella", "com.meta.ai", "com.facebook.metaai"]
PLACEHOLDER_ACCOUNT = "บัญชีในมือถือ"  # an app is logged in but its account name could not be read: posting still works
APP_PACKAGES = TIKTOK_PACKAGES + META_AI_PACKAGES + ["com.facebook.katana", "com.instagram.android",
                                                     "com.google.android.youtube", "com.shopee.th"]
_THAI_DONE: set[str] = set()


def force_thai_apps() -> None:
    """16 Dec (Lucky: a new phone must work without retraining): every step looks for Thai button names, so set the
    apps to Thai on any phone, whatever the phone's own language (Android 13+ per-app language; older phones need
    the phone itself in Thai)."""
    if SERIAL in _THAI_DONE:
        return
    _THAI_DONE.add(SERIAL)
    for pkg in APP_PACKAGES:
        try:
            adb("shell", "cmd", "locale", "set-app-locales", pkg, "--locales", "th-TH")
        except Exception:
            pass

for d in (CLIPS, DUMPS, LOGS):
    d.mkdir(parents=True, exist_ok=True)


# ---------------------------------------------------------------- helpers
def cfg() -> dict:
    base = {
        "max_posts_per_day": 2,
        "min_hours_between_posts": 4,
        "quiet_hours": [0, 8],
        "tap_delay_s": [1.2, 3.5],
        "type_delay_s": [0.06, 0.22],
        "meta_wait_max_s": 300,
    }
    if CONFIG.exists():
        base.update(json.loads(CONFIG.read_text(encoding="utf-8")))
    return base


def log(msg: str) -> None:
    line = f"[{datetime.now():%Y-%m-%d %H:%M:%S}] {msg}"
    print(line, flush=True)
    with (LOGS / f"{datetime.now():%Y-%m-%d}.log").open("a", encoding="utf-8") as f:
        f.write(line + "\n")


def adb_path() -> str:
    for p in ADB_CANDIDATES:
        if p.exists():
            return str(p)
    return "adb"


# 20 Dec (phone kept dropping with the cable in): uiautomator2 brings its own adb.exe and starts its own ADB server
# with it when it finds no adb on PATH. Two different adb programs on one computer keep killing each other's server,
# and the phone flips between offline and gone. Make uiautomator2 use the same adb as everything else.
if adb_path() != "adb":
    __import__("os").environ["ADBUTILS_ADB_PATH"] = adb_path()


FRONT_CHECK = None  # 27 Dec: set by guard_taps; every input the agent sends checks first that its app is in front


def adb(*args: str, check: bool = False) -> str:
    if FRONT_CHECK and "input" in args[:3]:
        FRONT_CHECK()
    pre = ["-s", SERIAL] if SERIAL and args and args[0] not in ("devices", "version") else []
    # 20 Dec: never wait forever on a phone that dropped mid-command (it held up every later check).
    try:
        r = subprocess.run([adb_path(), *pre, *args], capture_output=True, text=True, encoding="utf-8", errors="replace",
                           timeout=30 if args and args[0] in ("devices", "version") else 600)
    except subprocess.TimeoutExpired:
        if check:
            raise RuntimeError("adb ไม่ตอบ (มือถืออาจหลุด)")
        return ""
    if check and r.returncode != 0:
        raise RuntimeError(r.stderr.strip() or r.stdout.strip())
    return (r.stdout or "") + (r.stderr or "")


def human_pause(kind: str = "tap") -> None:
    lo, hi = cfg()["tap_delay_s"]
    if kind == "long":
        lo, hi = lo * 2, hi * 2.5
    time.sleep(random.uniform(lo, hi))


def get_mode() -> str:
    if MODE_FILE.exists():
        return json.loads(MODE_FILE.read_text(encoding="utf-8")).get("mode", "pc")
    return "pc"


def require_phone_mode() -> None:
    if get_mode() != "phone":
        sys.exit("ตอนนี้อยู่โหมดคอม (pc) - สลับด้วย: phone_agent.py mode phone")


def connect():
    import uiautomator2 as u2

    global SERIAL
    devs = list_serials()
    if not devs:
        sys.exit("ไม่พบมือถือ: เสียบสาย USB, เปิด USB debugging แล้วกด 'อนุญาต' บนหน้าจอมือถือ")
    if SERIAL and SERIAL not in devs:
        sys.exit(f"ไม่พบมือถือ {SERIAL} (ที่เสียบอยู่: {', '.join(devs)})")
    if not SERIAL:
        if len(devs) > 1:
            sys.exit("เสียบมือถือหลายเครื่อง: ระบุ --device <serial> หรือใช้คำสั่ง all ... (ดู devices)")
        SERIAL = devs[0]
    # 14 Dec: a phone left alone sleeps; every UI step then sees a black screen and hangs. Wake it and drop the
    # swipe lock first (phones used here must have no PIN/pattern lock).
    if "Asleep" in adb("shell", "dumpsys", "power") or "Dozing" in adb("shell", "dumpsys", "power"):
        adb("shell", "input", "keyevent", "KEYCODE_WAKEUP")
        time.sleep(1.5)
    adb("shell", "wm", "dismiss-keyguard")
    time.sleep(1)
    force_thai_apps()
    d = u2.connect(SERIAL)
    d.implicitly_wait(8)
    clear_phone_screen(d)
    guard_taps(d)
    _LAST_DEVICE["d"] = d
    return d


_LAST_DEVICE: dict = {}
_POST_COMMANDS = ("tiktok-post", "fb-post", "shopee-post", "ig-post", "yt-post", "post-as", "tiktok-check", "tiktok-delete",
                  "shopee-delete", "web-run")


def end_on_home() -> None:
    """31 Dec 14:47 (YouTube post b5902787): YouTube stayed open on its home feed, and the next job waited every minute on
    "มีคนใช้มือถืออยู่ (แอป com.google.android.youtube)". Every job ends on the home screen once its editor is closed,
    a stop included: Home only, nothing else, and only when one of our own posting apps is in front (never when someone
    is using the phone)."""
    d = _LAST_DEVICE.get("d")
    if d is None or _ACCT["in_use"]:
        return
    try:
        front = d.app_current().get("package", "")
    except Exception:
        return
    ours = {p for p in POST_APPS.values() if p} | set(TIKTOK_PACKAGES)
    if front in ours:
        try:
            d.press("home")
            log(f"job end: {front} left on the home screen")
        except BaseException:
            pass


def is_home_screen(package: str) -> bool:
    """The phone's home screen, or a camera app opened from it: no post ever taps there (every brand names its own)."""
    p = (package or "").lower()
    return "launcher" in p or p.endswith((".home", ".miuihome", ".camera", ".camera2", ".cameraapp")) or "gcam" in p


def allow_media(d) -> tuple | None:
    """25 Dec (TECNO, newer Android): the phone asks once per app whether it may see photos and videos. The clip can only
    be picked when all are allowed ("limited access" shows none). Answers that question only; every other permission is
    left to the step that needs it. Returns the bounds of the button it tapped, else None."""
    for sel in (d(resourceIdMatches=r".*permissioncontroller:id/permission_allow_all_button"), d(text="อนุญาตทั้งหมด"), d(text="Allow all")):
        try:
            if sel.exists:
                b = sel.info["bounds"]
                adb("shell", "input", "tap", str((b["left"] + b["right"]) // 2), str((b["top"] + b["bottom"]) // 2))
                log("allowed the app to see photos and videos"); time.sleep(2.5)
                return b["left"], b["top"], b["right"], b["bottom"]
        except Exception:
            pass
    return None


# 28 Dec 03:40 (a7db7028, dump 10122): a TikTok message banner ("… ส่งข้อความใหม่ถึงคุณแล้ว", "ตอบกลับ") lay over the
# product search box; a tap there can open a chat, where the product name would be typed and sent to a real person.
BANNER_WORDS = ("ส่งข้อความใหม่ถึงคุณ", "ส่งข้อความถึงคุณ", "sent you a new message", "sent you a message")
CHAT_HINTS = ("ส่งข้อความ", "send a message", "message...", "พิมพ์ข้อความ", "type a message", "ข้อความ...", "แชท")
TYPING_APPS = ("com.zhiliaoapp.musically", "com.ss.android.ugc.trill", "com.shopee.th")


def _banner(d, h: int):
    """The box of a message banner at the top of the screen (its text, widened to the "ตอบกลับ" under it), or None."""
    try:
        for sel in (d(textMatches="(?s).*(" + "|".join(BANNER_WORDS) + ").*"),):
            if sel.exists:
                b = sel.info["bounds"]
                if b["top"] < h * 0.35:
                    bottom = b["bottom"] + int(0.12 * h)
                    reply = d(text="ตอบกลับ")
                    if reply.exists and reply.info["bounds"]["top"] < h * 0.4:
                        bottom = max(bottom, reply.info["bounds"]["bottom"])
                    return 0, 0, 10_000, bottom
    except Exception:
        return None
    return None


def edit_boxes(xml: str, pkg: str) -> list[dict]:
    """28 Dec (1f0cd8bf: the first focused element was a keyboard key, a FrameLayout): the app's own edit boxes, never the
    keyboard's window: class, text (an empty box shows its hint), whether focused, bounds."""
    out = []
    for m in re.finditer(r"<node ([^>]*)>", xml or ""):
        a = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(1)))
        b = re.match(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]", a.get("bounds", ""))
        if b and "EditText" in a.get("class", "") and (not pkg or a.get("package") == pkg):
            out.append({"text": html.unescape(a.get("text", "")), "focused": a.get("focused") == "true", "box": tuple(int(x) for x in b.groups())})
    return out


def typing_box(xml: str, pkg: str, tapped: tuple | None, keyboard: bool) -> dict | None:
    """The box typing would go into: the app's focused edit box; else, with the keyboard open, the edit box just tapped."""
    boxes = edit_boxes(xml, pkg)
    focused = [b for b in boxes if b["focused"]]
    if focused:
        return focused[0]
    if keyboard and tapped:
        x, y = tapped
        return next((b for b in boxes if b["box"][0] <= x <= b["box"][2] and b["box"][1] <= y <= b["box"][3]), None)
    return None


def chat_box(box: dict | None) -> bool:
    """An empty box shows its hint as its text ("ส่งข้อความ..."); a long text is what was typed (a caption may say "แชท")."""
    text = (box or {}).get("text", "").lower()
    return bool(box) and len(text.strip()) <= 25 and any(c in text for c in CHAT_HINTS)


# 30 Dec 01:30 (lunarissie, Madame Fin 15 ml: the product opened as a buyer's page, no affiliate panel, and the showcase
# step's fixed tap at the bottom landed on the red "ซื้อเลย ฿1,770"; only the app's own guard stopped it): the agent
# never taps a button that buys, orders or pays, by place or by text, in any app.
_BUY = re.compile(r"ซื้อเลย|ซื้อตอนนี้|ซื้อทันที|ซื้อด้วย|สั่งซื้อ|ชำระเงิน|ชำระ|จ่ายเงิน|จ่ายเลย|ใส่รถเข็น|ลงรถเข็น|ไปยังรถเข็น|เข้ารถเข็น|"
                  r"buy\s*now|buy\s*with|\bbuy\b|add\s*to\s*cart|check\s*out|place\s*order|pay\s*now|order\s*now|\bpay\b", re.I)
# A checkout or payment page: nothing on it is tapped (its "ยืนยัน" would place the order).
_CHECKOUT = re.compile(r"ที่อยู่ในการจัดส่ง|ที่อยู่จัดส่ง|วิธีการชำระเงิน|วิธีชำระเงิน|ยอดชำระ|ยืนยันการสั่งซื้อ|ยืนยันคำสั่งซื้อ|สรุปคำสั่งซื้อ|"
                       r"payment method|shipping address|place order|order summary|checkout", re.I)


class BuyTapRefused(Exception):
    """A tap that would buy, order or pay (or one on a shop page that cannot be read) was left out."""


def _tap_nodes(xml: str) -> list[dict]:
    out = []
    for m in re.finditer(r"<node ([^>]*)>", xml or ""):
        a = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(1)))
        b = re.match(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]", a.get("bounds", ""))
        if not b:
            continue
        pkg = a.get("package", "")
        if "inputmethod" in pkg or "keyboard" in pkg:
            continue
        out.append({"label": f"{html.unescape(a.get('text', ''))} {html.unescape(a.get('content-desc', ''))}".strip(),
                    "tap": a.get("clickable") == "true", "edit": "EditText" in a.get("class", ""), "box": tuple(int(v) for v in b.groups())})
    return out


def buy_at(xml: str, x: float, y: float) -> str:
    """The buy, order or pay words of what a tap at (x, y) would press: the smallest tappable element there (else the
    smallest element) with everything inside it. Typed text boxes are not read (our caption may say "สั่งซื้อ")."""
    nodes = [n for n in _tap_nodes(xml) if n["box"][0] <= x <= n["box"][2] and n["box"][1] <= y <= n["box"][3]]
    if not nodes:
        return ""
    area = lambda n: max(1, (n["box"][2] - n["box"][0]) * (n["box"][3] - n["box"][1]))
    taps = [n for n in nodes if n["tap"]]
    hit = min(taps or nodes, key=area)
    l, t, r, b = hit["box"]
    inside = [n for n in _tap_nodes(xml) if l <= n["box"][0] and t <= n["box"][1] and n["box"][2] <= r and n["box"][3] <= b]
    words = " ".join(n["label"] for n in [hit] + inside + nodes if n["label"] and not n["edit"] and (n is hit or n in inside or area(n) <= area(hit)))
    m = _BUY.search(words)
    if not m and pickoo_shown(xml):
        m = _PICKOO_GO.search(words)  # 31 Dec: Shopee's Pickoo sheet offers an account: its "ดำเนินการต่อ" is never pressed
    return words[max(0, m.start() - 10): m.end() + 20].strip() if m else ""


_PICKOO_GO = re.compile(r"ดำเนินการต่อ|\bContinue\b|สร้างบัญชี|Create account|สมัคร|Sign up", re.I)


def pickoo_shown(xml: str) -> bool:
    """31 Dec: Shopee's new "Pickoo" AI tab (second in its bottom bar) and its sheet that offers a Pickoo account."""
    return bool(re.search(r"pickoo", xml or "", re.I)) and any(
        re.search(r"pickoo", n["label"], re.I) and n["box"][1] < 0.85 * max([m["box"][3] for m in _tap_nodes(xml)] or [1])
        for n in _tap_nodes(xml))


def shopee_leave_pickoo(d) -> bool:
    """The Pickoo sheet is left with Back (up to 2), never its buttons. True when one was open."""
    seen = False
    for _ in range(2):
        try:
            xml = d.dump_hierarchy()
        except Exception:
            return seen
        if not pickoo_shown(xml):
            return seen
        seen = True
        log("Shopee: the Pickoo sheet is open: Back, nothing in it pressed")
        d.press("back"); time.sleep(2)
    return seen


def checkout_shown(xml: str) -> str:
    """The words of a checkout or payment page on screen ("" for none)."""
    m = _CHECKOUT.search(" ".join(n["label"] for n in _tap_nodes(xml) if not n["edit"]))
    return m.group(0) if m else ""


def readable_at(xml: str, x: float, y: float) -> bool:
    """Something with words is at (x, y): a tap there can be judged."""
    return any(n["label"] and n["box"][0] <= x <= n["box"][2] and n["box"][1] <= y <= n["box"][3] for n in _tap_nodes(xml))


# While the showcase step is on a TikTok Shop product page: a tap there must be readable, never a guess by place.
_SHOP_PAGE = {"on": False}


def guard_taps(d) -> None:
    """25 Dec (TECNO, first run): TikTok had left the screen, a tap meant for its Profile tab landed on the home screen
    and opened the camera. Before every tap, on any phone: if the app being used is no longer in front, bring it back
    and leave that tap out; the step then looks for its button again."""
    # 31 Dec (the phone app runs every job in ONE process): a device already guarded keeps its own first methods, so a
    # second call never wraps the first job's wrappers (whose checks know only the first job's app).
    real_of = d.__dict__.setdefault("_vf_real", {})
    for n in ("app_start", "click", "swipe", "swipe_ext", "press", "send_keys", "long_click", "double_click", "drag"):
        if n not in real_of and getattr(d, n, None) is not None:
            real_of[n] = getattr(d, n)
    start, click, used = real_of["app_start"], real_of["click"], {"pkg": ""}

    def app_start(package_name, *args, **kw):
        """30 Dec (Instagram restarted for the Story stayed on the home screen: "no create button"): the app must be in
        front afterwards; it is started again up to 3 times (our own restart's home screen is never someone's use)."""
        used["pkg"] = package_name
        out = start(package_name, *args, **kw)
        for k in range(4):
            for _ in range(5):
                try:
                    if d.app_current().get("package", "") == package_name:
                        return out
                except Exception:
                    return out
                time.sleep(2)
            if k < 3:
                log(f"{package_name} is not in front after its start: starting it again ({k + 1})")
                start(package_name)
        log(f"{package_name} still not in front after 4 starts")
        return out

    w_h = {}

    def clear_banner() -> bool:
        """A message banner is never tapped: swiped up (a heads-up notification goes away so), then waited out (~20 s).
        True when the top of the screen is clear."""
        h = w_h.get("h") or w_h.setdefault("h", d.window_size()[1])
        for k in range(8):
            box = _banner(d, h)
            if box is None:
                return True
            if k < 2:
                log("a message banner is over the top of the screen: swiped up, not tapped")
                swipe_real(d.window_size()[0] * 0.5, max(20, box[3] - int(0.1 * h)), d.window_size()[0] * 0.5, 5, 0.15)
            time.sleep(2.5)
        return _banner(d, h) is None

    def keyboard_open() -> bool:
        try:
            out = d.shell("dumpsys input_method").output
            return "mInputShown=true" in out or "mIsInputViewShown=true" in out
        except Exception:
            return False

    def current_box() -> dict | None:
        try:
            xml = d.dump_hierarchy()
        except Exception:
            return None
        return typing_box(xml, used["pkg"], last_tap.get("at"), keyboard_open())

    def in_chat(box: dict | None = None) -> bool:
        try:
            act = (d.app_current().get("activity") or "").lower()
        except Exception:
            act = ""
        if re.search(r"chat|\.im\.|conversation", act):
            return True
        if box is None:
            box = current_box()
        if chat_box(box):
            return True
        # Any focused box of any app on screen that reads like a chat.
        try:
            return any(chat_box(b) for b in edit_boxes(d.dump_hierarchy(), "") if b["focused"])
        except Exception:
            return False

    def leave_chat():
        snap(d, "chat-opened", picture=True)
        log("a chat page is open: nothing typed, left it")
        for _ in range(2):
            press_real("back"); time.sleep(1.5)
        print("CHAT_OPENED", flush=True)
        raise SystemExit("มีหน้าแชทเปิดขึ้นมาโดยไม่ได้ตั้งใจ ไม่ได้พิมพ์หรือส่งอะไร ออกจากหน้าแชทแล้ว (อาจเพราะแถบข้อความเด้งทับ)")

    typed_ok = {"at": 0.0}
    last_tap: dict = {}

    def type_ok(focus: bool):
        """28 Dec: right before text is typed or Enter pressed: no banner, no chat page, and (TikTok, Shopee) an edit box has
        the focus. Otherwise nothing is typed and the job stops. Checked again at most every 4 s while typing goes on."""
        if time.time() - typed_ok["at"] < 4:
            return
        if not clear_banner():
            raise SystemExit("แถบข้อความเด้งทับหน้าจอไม่หายไป ไม่ได้พิมพ์อะไร")
        box = current_box()
        if in_chat(box):
            leave_chat()
        if focus and used["pkg"] in TYPING_APPS and box is None:
            snap(d, "type-nofocus", picture=True)
            raise SystemExit("ช่องที่จะพิมพ์ไม่ได้อยู่ในโฟกัส (ไม่เจอช่องพิมพ์ของแอป) ไม่ได้พิมพ์หรือกด Enter")
        typed_ok["at"] = time.time()

    def buy_guard(x, y, what="tap"):
        """30 Dec 01:30: never a tap that buys, orders or pays; on a checkout page nothing; on a shop page that cannot be
        read at that place, no tap by position."""
        try:
            xml = d.dump_hierarchy()
        except Exception:
            xml = ""
        bad = buy_at(xml, x, y) if xml else ""
        page = checkout_shown(xml) if xml else ""
        blind = _SHOP_PAGE["on"] and (not xml or not readable_at(xml, x, y))
        if bad or page or blind:
            why = (f"ปุ่มซื้อ/สั่งซื้อ/ชำระเงิน ({bad[:40]})" if bad else f"หน้าชำระเงิน ({page})" if page else "หน้าสินค้าที่อ่านไม่ได้ตรงจุดที่จะแตะ")
            log(f"{what} at ({int(x)}, {int(y)}) left out: {why}")
            try:
                snap(d, "buy-guard", picture=True)
            except Exception:
                pass
            raise BuyTapRefused(f"ไม่แตะ{why} ระบบไม่กดซื้อ สั่งซื้อ หรือชำระเงินเด็ดขาด")

    def guarded(x, y, **kw):
        buy_guard(x, y)
        typed_ok["at"] = 0.0  # any tap can change the page: the next typing is checked afresh
        last_tap["at"] = (int(x), int(y))
        h = w_h.get("h") or w_h.setdefault("h", d.window_size()[1])
        if y < h * 0.45 and _banner(d, h) is not None and not clear_banner():
            log("a message banner stays over the top of the screen: tap left out")
            return None
        if used["pkg"]:
            try:
                front = d.app_current().get("package", "")
            except Exception:
                front = ""
            if is_home_screen(front):
                log(f"{used['pkg']} was not on screen ({front} was): opened it again, tap left out")
                start(used["pkg"]); time.sleep(5)
                return None
            if "permissioncontroller" in front:
                box = allow_media(d)
                if box and box[0] <= x <= box[2] and box[1] <= y <= box[3]:
                    return None  # this tap was for the button just answered
        front_ok()
        return click(x, y, **kw)
    d.app_start, d.click = app_start, guarded

    # 27 Dec (18:00: Instagram was in front, Lucky was using the phone, and the Shopee search text went into a private
    # chat): before every tap, swipe, key and typed text, the job's own app must be in front. Another app in front means
    # someone is using the phone: nothing is sent, nothing is saved from the screen, and the job goes back to the queue.
    def front_ok():
        if not used["pkg"] or _JOB["end"]:
            return
        for _ in range(4):  # a dialog of the system or a keyboard comes and goes: look again for up to ~12 s
            try:
                front = d.app_current().get("package", "")
            except Exception:
                return
            if front_allowed(front, used["pkg"]):
                return
            time.sleep(3)
        log(f"{front} is in front, not {used['pkg']}: someone is using the phone, nothing more is sent")
        _ACCT["in_use"] = True  # nothing is put back on a phone someone is using
        print(f"PHONE_IN_USE {front}", flush=True)
        raise SystemExit("มีคนใช้มือถืออยู่ (แอปอื่นอยู่หน้าจอ) ไม่ได้พิมพ์หรือแตะอะไรต่อ งานกลับเข้าคิว")

    real_swipe, real_press = real_of["swipe"], real_of["press"]

    def swipe_real(x1, y1, x2, y2, duration):
        return real_swipe(x1, y1, x2, y2, duration=duration)

    def press_real(key):
        return real_press(key)

    def wrap(name):
        real = real_of.get(name)
        if real is None:
            return
        def inner(*a, **kw):
            front_ok()
            # A long or double tap is a tap; a swipe or drag that starts on a buy button could be read as one.
            if name in ("long_click", "double_click") and len(a) >= 2:
                buy_guard(a[0], a[1], name)
            elif name in ("swipe", "drag") and _SHOP_PAGE["on"] and len(a) >= 2 and isinstance(a[0], (int, float)):
                buy_guard(a[0], a[1], name)  # on a shop page only: the feed's browsing swipes pass over ads
            if name == "send_keys":
                type_ok(True)
            elif name == "press" and a and a[0] in ("enter", 66, 279):
                type_ok(True)
            return real(*a, **kw)
        setattr(d, name, inner)
    for name in ("swipe", "swipe_ext", "press", "send_keys", "long_click", "double_click", "drag"):
        wrap(name)
    try:  # a selector's own set_text / click / long_click go past d.click
        from uiautomator2 import UiObject
        # 31 Dec (Facebook after Shopee in the phone app: "com.facebook.katana is in front, not com.shopee.th"): the class is
        # patched once per process, so its methods look up the CURRENT job's checks here on every call.
        def selector_check(obj, name):
            """Before a selector's own click / long_click / set_text / send_keys: this job's checks."""
            front_ok()
            if name in ("click", "long_click"):
                # 30 Dec 01:30: an element found by its words is never one that buys, orders or pays.
                try:
                    info = obj.info
                    own = f"{info.get('text') or ''} {info.get('contentDescription') or ''}"
                except Exception:
                    info, own = {}, ""
                if _PICKOO_GO.search(own) and "EditText" not in str(info.get("className", "")):
                    try:
                        pick = pickoo_shown(d.dump_hierarchy())
                    except Exception:
                        pick = False
                    if pick:
                        log(f"selector {name} left out: '{own.strip()[:40]}' on the Pickoo sheet")
                        raise BuyTapRefused(f"ไม่แตะ '{own.strip()[:30]}' บนหน้า Pickoo ของ Shopee (ไม่สร้างบัญชีใดๆ)")
                if _BUY.search(own) and "EditText" not in str(info.get("className", "")):
                    log(f"selector {name} left out: it reads '{own.strip()[:40]}'")
                    raise BuyTapRefused(f"ไม่แตะปุ่มซื้อ/สั่งซื้อ/ชำระเงิน ({own.strip()[:40]}) ระบบไม่กดซื้อ สั่งซื้อ หรือชำระเงินเด็ดขาด")
            if name in ("set_text", "send_keys"):
                type_ok(False)
                try:
                    own = ((obj.info.get("text") or "") + " " + (obj.info.get("contentDescription") or "")).lower()
                except Exception:
                    own = ""
                if len(own.strip()) <= 25 and any(c in own for c in CHAT_HINTS):
                    leave_chat()
        UiObject._vf_check = staticmethod(selector_check)
        for name in ("set_text", "clear_text", "send_keys", "long_click", "click"):
            real = getattr(UiObject, name, None)
            if real and not getattr(real, "_front", False):
                def make(real, name=name):
                    def inner(self, *a, **kw):
                        UiObject._vf_check(self, name)   # the check of the job that is running now
                        return real(self, *a, **kw)
                    inner._front = True
                    return inner
                setattr(UiObject, name, make(real))
    except Exception as e:
        log(f"front check on selectors not set: {e}")
    global FRONT_CHECK, SNAP_ALLOWED
    FRONT_CHECK = front_ok
    SNAP_ALLOWED = lambda: not used["pkg"] or front_allowed(d.app_current().get("package", ""), used["pkg"])


# Windows that may sit over the job's app: the system, its dialogs and pickers (never another app someone uses).
_SYSTEM_FRONT = ("com.android.systemui", "android", "com.android.permissioncontroller", "com.google.android.permissioncontroller",
                 "com.android.packageinstaller", "com.google.android.packageinstaller", "com.android.documentsui",
                 "com.google.android.documentsui", "com.github.uiautomator")


def front_allowed(front: str, pkg: str) -> bool:
    if not front or front == pkg or front in _SYSTEM_FRONT or is_home_screen(front):
        return True  # the home screen: the tap guard opens the app again
    same = next((g for g in (TIKTOK_PACKAGES, META_AI_PACKAGES) if pkg in g), [])
    return front in same


SNAP_ALLOWED = None


# Never switched off: the system itself, keyboards, launchers and the apps the agent posts to.
_KEEP_OVERLAY = ("com.android.systemui", "android", "com.zhiliaoapp.musically", "com.ss.android.ugc.trill", "com.instagram.android",
                 "com.facebook.katana", "com.google.android.youtube", "com.shopee.th", "com.github.uiautomator")


def close_pip() -> None:
    """24 Dec 03:27 (Lucky: a small shrunk screen stayed on the phone): leaving TikTok's product page with the home key
    shrinks its video into a picture-in-picture window that floats over everything. TikTok may no longer make one
    (appops PICTURE_IN_PICTURE ignore; undo with "allow"), and one that is already there is closed."""
    for pkg in ("com.ss.android.ugc.trill", "com.zhiliaoapp.musically"):
        try:
            adb("shell", "appops", "set", pkg, "PICTURE_IN_PICTURE", "ignore")
        except Exception:
            pass
    try:
        out = adb("shell", "dumpsys", "activity", "activities")
        pinned = set()
        for block in re.split(r"\n\s*\* Task\{|\n\s*Task id #", out):
            if "mode=pinned" in block or "windowingMode=pinned" in block or "WINDOWING_MODE_PINNED" in block:
                m = re.search(r"(?:A=|affinity=|cmp=|ActivityRecord\{\S+ \S+ )([\w.]+)", block)
                if m:
                    pinned.add(m.group(1).split("/")[0])
        for pkg in pinned:
            log(f"screen: closing the shrunk picture-in-picture window of {pkg}")
            adb("shell", "am", "force-stop", pkg)
    except Exception as e:
        log(f"screen: picture-in-picture check failed: {e}")


def clear_phone_screen(d) -> None:
    """22 Dec (Lucky: "จัดการอะไรก็แล้วแต่ที่จะมาบังทิ้งทั้งหมดก่อนเริ่มงาน"): before every job, clear what can cover the
    apps: the notification shade, system dialogs, uiautomator's own floating window, and any other app's floating layer
    (tonight one sat over the bottom-right Next/Post buttons). Such an app loses its "display over other apps"
    permission on this phone (appops SYSTEM_ALERT_WINDOW ignore); undo with appops set <pkg> SYSTEM_ALERT_WINDOW allow."""
    for cmd in (("shell", "cmd", "statusbar", "collapse"),
                ("shell", "am", "broadcast", "-a", "android.intent.action.CLOSE_SYSTEM_DIALOGS")):
        try:
            adb(*cmd)
        except Exception:
            pass
    try:
        if hasattr(d, "show_float_window"):
            d.show_float_window(False)
    except Exception:
        pass
    close_pip()
    try:
        fg = (d.app_current() or {}).get("package", "")
        w, h = d.window_size()
        found = {}
        for m in re.finditer(r'<node [^>]*?package="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', d.dump_hierarchy()):
            pkg = m.group(1)
            l, t, r, b = map(int, m.groups()[1:])
            if not pkg or pkg == fg or pkg in _KEEP_OVERLAY or pkg in APP_PACKAGES or pkg.startswith(("com.android.", "com.google.android.gms")) \
                    or any(k in pkg for k in ("launcher", "inputmethod", "keyboard", "honeyboard", "permission", "packageinstaller")):
                continue
            if b - t < 40 or r - l < 40 or (r - l >= w * 0.95 and b - t >= h * 0.9):
                continue  # specks, or a whole-screen window of an app that is simply open
            found.setdefault(pkg, (l, t, r, b))
        for pkg, box in found.items():
            log(f"screen: floating layer of {pkg} at {list(box)}: switching off its 'display over other apps'")
            try:
                adb("shell", "appops", "set", pkg, "SYSTEM_ALERT_WINDOW", "ignore")
                adb("shell", "am", "force-stop", pkg)
            except Exception as e:
                log(f"screen: could not switch off {pkg}: {e}")
            try:
                web_call("phone-dump", {"name": f"overlay-off {pkg}"[:80], "words": f"ปิดหน้าต่างลอยของ {pkg} ที่ {list(box)}", "xml": ""})
            except Exception:
                pass
    except Exception as e:
        log(f"screen: overlay check failed: {e}")


LEAVE_ALONE_FILE = HERE / "leave-alone.json"


def left_alone(serial: str) -> bool:
    """31 Dec (Lucky, a second phone plugged in: "ห้ามยุ่งกับมือถือ คนละเครื่องกัน"): the phones this computer must not touch,
    ["serial", ...] in leave-alone.json beside this file. Take the serial out to use the phone again. A file that cannot be
    read leaves every phone alone."""
    if not LEAVE_ALONE_FILE.exists():
        return False
    try:
        alone = json.loads(LEAVE_ALONE_FILE.read_text(encoding="utf-8-sig"))
        return not isinstance(alone, list) or serial in [str(s) for s in alone]
    except Exception:
        return True


PHONES_USE_FILE = HERE / "phones-use.json"


def may_use(serial: str) -> bool:
    """31 Dec (Lucky: "ให้ถามก่อน"): a new phone gets no command until the owner presses "ใช้เครื่องนี้" on the web. The worker writes
    the answers here before it starts this program (farm.mjs phonesUse), so only a phone answered yes is there for us.
    Without the file (the phone app, or a run by hand on a computer without the worker) nothing changes."""
    if left_alone(serial):
        return False
    if not PHONES_USE_FILE.exists():
        return True
    try:
        return json.loads(PHONES_USE_FILE.read_text(encoding="utf-8-sig"))["use"].get(serial) is True
    except Exception:
        return False


def list_serials() -> list[str]:
    return [s for s in (l.split()[0] for l in adb("devices").splitlines()[1:] if l.strip().endswith("device")) if may_use(s)]


def ledger_file() -> Path:
    return LEDGER


def registry() -> dict:
    return json.loads(DEVICES_FILE.read_text(encoding="utf-8")) if DEVICES_FILE.exists() else {}


def save_registry(reg: dict) -> None:
    DEVICES_FILE.write_text(json.dumps(reg, ensure_ascii=False, indent=1), encoding="utf-8")


def phone_accounts(serial: str, platform: str) -> list[str]:
    return registry().get(serial, {}).get("accounts", {}).get(platform, [])


def account_for(platform: str) -> str:
    """--account if given, else the phone's only/first registered account for the platform."""
    if ACCOUNT:
        known = phone_accounts(SERIAL, platform)
        if known and ACCOUNT not in known:
            sys.exit(f"บัญชี {ACCOUNT} ไม่ได้ผูกกับ {platform} ในมือถือ {SERIAL} (ที่ผูกไว้: {', '.join(known)})")
        return ACCOUNT
    known = phone_accounts(SERIAL, platform)
    return known[0] if known else ""


# 30 Dec (Facebook practice: back_out's 7 Backs closed Facebook, another app came to the front, and the in-use check put
# the finished job back in the queue): once a job reaches its end point (the final button is next or pressed, or it is
# backing out), no in-use check can stop it or put it back. cmd_web_run sees "JOB_END" and never queues it again.
_JOB = {"end": False, "tapped": False}


def reset_job_state() -> None:
    """31 Dec: the phone app runs every job in one process: each job starts with no state from the job before it."""
    _JOB.clear(); _JOB.update(end=False, tapped=False)
    _ACCT.clear(); _ACCT.update(platform="", was="", was_all=[], want="", in_use=False, switched=False, toast="")
    _SHOP_PAGE["on"] = False


def post_tapped(platform: str) -> None:
    """Right before the final button: from here on nothing is pressed that could post again or remove the post, and the
    job is never queued again (cmd_web_run sees POST_TAPPED)."""
    job_end("final button pressed")
    _JOB["tapped"] = True
    print(f"POST_TAPPED: {platform}", flush=True)


POST_APPS = {"tiktok": None, "instagram": "com.instagram.android", "facebook": "com.facebook.katana",
             "youtube": "com.google.android.youtube", "shopee": "com.shopee.th"}


def leave_post(d, platform: str) -> bool:
    """The same back-out and discard as a normal stop, for each app (never a draft kept)."""
    if platform == "youtube":
        return yt_leave(d)
    if platform == "instagram":
        return back_out(d, discard=IG_DISCARD)
    if platform == "tiktok":
        dismiss_tiktok_box(d)
        try:
            front = d.app_current().get("package", "")
        except Exception:
            front = ""
        ok = back_out(d)
        tiktok_home(d, front if front in TIKTOK_PACKAGES else None)
        return ok
    return back_out(d)


def after_crash(platform: str, e: BaseException) -> None:
    """30 Dec (Shopee was left on its filled-in page, "โพสต์" one tap away, after an error): a post command that ends in an
    unexpected error backs out like a normal stop, unless the final button was already pressed (then nothing is pressed:
    it could post again or remove the post), the app is not in front (someone may be using the phone), or it is already
    backing out."""
    if _JOB["tapped"] or _JOB.get("why") == "posted" or _ACCT["in_use"]:
        return
    try:
        d = connect()
        front = d.app_current().get("package", "")
        pkg = POST_APPS.get(platform)
        if not (front == pkg or (platform == "tiktok" and front in TIKTOK_PACKAGES)):
            log(f"after the error {front or '?'} is in front, not {platform}: nothing pressed")
            return
        dump(d, f"{platform}-crash")
        leave_post(d, platform)
        d.press("home")
    except BaseException as again:
        log(f"backing out after the error failed: {str(again)[:80]}")


def post_command(platform: str):
    """30 Dec: every way a post command ends goes through the same back-out (after_crash) and the account put-back."""
    def wrap(cmd):
        def run(args):
            try:
                return cmd(args)
            except SystemExit:
                after_crash(platform, SystemExit())
                raise
            except BaseException as e:
                log(f"{platform}: unexpected error: {e!r}"[:200])
                after_crash(platform, e)
                if _JOB["tapped"]:
                    raise SystemExit(f"เกิดข้อผิดพลาดหลังกดโพสต์ ({str(e)[:80]}) ไม่ได้กดอะไรต่อ")
                raise SystemExit(f"เกิดข้อผิดพลาดก่อนกดโพสต์ ({str(e)[:80]}) ถอยออกและทิ้งโพสต์แล้ว ไม่ได้โพสต์")
            finally:
                put_account_back()
        run.__name__ = cmd.__name__
        return run
    return wrap


restores_account = post_command("")  # kept for older callers


def job_end(why: str) -> None:
    if not _JOB["end"]:
        _JOB["end"], _JOB["why"] = True, why
        print(f"JOB_END: {why}", flush=True)


def posted_before(platform: str, account: str, video: Path) -> bool:
    """30 Dec (17-18 Dec: one YouTube clip went out four times): this phone already posted this clip to this account."""
    return any(e.get("live") and e.get("platform") == platform and e.get("account") == account and e.get("video") == video.name
               and e.get("serial") == SERIAL for e in ledger())


def no_second_post(platform: str, account: str, video: Path, live: bool) -> None:
    if live and posted_before(platform, account, video):
        sys.exit(f"คลิปนี้เคยลง {platform} บัญชี {account} จากมือถือนี้แล้ว ไม่ลงซ้ำ")


def record_post(platform: str, account: str, video: Path) -> None:
    job_end("posted")
    entries = ledger() + [{"at": datetime.now().isoformat(), "platform": platform, "account": account,
                           "serial": SERIAL, "owner": registry().get(SERIAL, {}).get("owner", ""),
                           "video": video.name, "live": True}]
    LEDGER.write_text(json.dumps(entries, ensure_ascii=False, indent=1), encoding="utf-8")


_GALLERY_BANNER = ("ฟีเจอร์พิเศษ", "อัปโหลดวิดีโอความยาว", "Special feature", "Upload videos up to")
_CLOSE_LABELS = ("ปิด", "Close", "X", "x", "×", "✕", "ยกเลิก", "Dismiss")


def _all_nodes(xml: str) -> list[dict]:
    """Every element with text, description, id, class, box and whether it can be tapped."""
    out = []
    for m in re.finditer(r"<node ([^>]*)>", xml or ""):
        a = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(1)))
        b = re.match(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]", a.get("bounds", ""))
        if b:
            out.append({"text": html.unescape(a.get("text", "")).strip(), "desc": html.unescape(a.get("content-desc", "")).strip(),
                        "rid": a.get("resource-id", ""), "cls": a.get("class", ""), "tap": a.get("clickable") == "true",
                        "box": tuple(int(x) for x in b.groups())})
    return out


def gallery_banner(nodes: list[dict], w: int, below: int = 0):
    """30 Dec 20:33: TikTok's floating banner over the gallery's first row: (its own box, the box of its words), or None.
    20:51 (2a96200e): another tv_title in the top bar ("✓ เลือก" sat at [830,96][1044,228]) made the words' box reach the
    top, and its switch was taken for the X. Only the banner's own phrases, and tv_title/tv_content beside them, count;
    nothing above `below` (the gallery's tabs) is ever part of it."""
    phrase = [n for n in nodes if any(t in (n["text"] or n["desc"]) for t in _GALLERY_BANNER) and n["box"][1] >= below]
    if not phrase:
        return None
    top, bot = min(n["box"][1] for n in phrase) - 150, max(n["box"][3] for n in phrase) + 150
    words = phrase + [n for n in nodes if re.search(r"(^|/)(tv_title|tv_content)$", n["rid"]) and n not in phrase
                      and top <= n["box"][1] and n["box"][3] <= bot and n["box"][1] >= below]
    l, t = min(n["box"][0] for n in words), min(n["box"][1] for n in words)
    r, b = max(n["box"][2] for n in words), max(n["box"][3] for n in words)
    holders = [n["box"] for n in nodes if n["box"][0] <= l and n["box"][1] <= t and n["box"][2] >= r and n["box"][3] >= b
               and n["box"][3] - n["box"][1] < 300 and n["box"][2] - n["box"][0] <= w and n["box"][1] >= max(below, t - 120)]
    whole = min(holders, key=lambda x: (x[2] - x[0]) * (x[3] - x[1])) if holders else (0, max(below, t - 40), w, b + 40)
    return whole, (l, t, r, b)


def banner_close_point(nodes: list[dict], banner):
    """The banner's X: a small element inside the banner's own box, right of its words, labelled as a close or tappable
    without words. Never one of its words (its offer), never anything outside the banner (the gallery's top bar)."""
    whole, (l, t, r, b) = banner
    cands = []
    for n in nodes:
        x1, y1, x2, y2 = n["box"]
        cx, cy = (x1 + x2) // 2, (y1 + y2) // 2
        label = n["text"] or n["desc"]
        if not (whole[0] <= x1 and x2 <= whole[2] and whole[1] <= y1 and y2 <= whole[3]):
            continue
        if x1 < r - 5 or x2 - x1 > 200 or y2 - y1 > 200 or "เลือก" in label or "Select" in label:
            continue
        if label in _CLOSE_LABELS or (n["tap"] and not label):
            cands.append((label in _CLOSE_LABELS, cx, cy))
    if not cands:
        return None
    _, cx, cy = max(cands)
    return cx, cy


def first_tile_box(nodes: list[dict], tabs_bottom: int, w: int):
    """The gallery's first tile (top-most, left-most clickable FrameLayout under the tabs, a quarter of the width or more)."""
    tiles = [n["box"] for n in nodes if n["tap"] and n["cls"].endswith("FrameLayout") and n["box"][1] >= tabs_bottom - 5
             and n["box"][0] < w * 0.05 and n["box"][2] - n["box"][0] > w * 0.25]
    return min(tiles, key=lambda b: (b[1], b[0])) if tiles else None


def tile_point(tile, banner_box):
    """A point on the tile that the banner does not cover (its middle when nothing covers it); None when all is covered."""
    l, t, r, b = tile
    cx = (l + r) // 2
    if not banner_box or banner_box[3] <= t or banner_box[1] >= b or banner_box[2] <= l or banner_box[0] >= r:
        return cx, (t + b) // 2
    below = max(t, banner_box[3] + 15)
    if b - below >= 60:
        return cx, (below + b) // 2
    above = min(b, banner_box[1] - 15)
    if above - t >= 60:
        return cx, (t + above) // 2
    return None


def mp4_seconds(path) -> float | None:
    """A video file's length from its mvhd box (no other program needed); None when it cannot be read."""
    import struct
    try:
        data = pathlib_read(path)
        i = data.find(b"mvhd")
        if i < 4:
            return None
        ver = data[i + 4]
        if ver == 1:
            scale, dur = struct.unpack(">IQ", data[i + 24:i + 36])
        else:
            scale, dur = struct.unpack(">II", data[i + 16:i + 24])
        return dur / scale if scale else None
    except Exception:
        return None


def pathlib_read(path) -> bytes:
    with open(path, "rb") as f:
        head = f.read(4 << 20)
        if b"mvhd" in head:
            return head
        f.seek(0, 2); size = f.tell(); f.seek(max(0, size - (4 << 20)))
        return f.read()


def tile_seconds(nodes: list[dict], tile) -> float | None:
    """The length a gallery tile shows ("00:15", "1:02"); None when it shows none."""
    for n in nodes:
        x, y = (n["box"][0] + n["box"][2]) // 2, (n["box"][1] + n["box"][3]) // 2
        m = re.fullmatch(r"(\d{1,2}):(\d{2})", (n["text"] or n["desc"]).strip())
        if m and tile[0] <= x <= tile[2] and tile[1] <= y <= tile[3]:
            return int(m.group(1)) * 60 + int(m.group(2))
    return None


def pick_first_clip(d, w: int, h: int, tabs_bottom: int, fail, want_secs: float | None = None) -> None:
    """Pick the gallery's first tile (the clip just pushed), never another: close a floating banner by its X, tap a part of
    the tile nothing covers, and check that ถัดไป came; once more if not. Still not: stop before anything is posted.
    30 Dec: a tile whose shown length is not our clip's (±1.5 s) is never picked."""
    for attempt in range(2):
        if attempt and d(text="ถัดไป").exists:
            return
        try:
            nodes = _all_nodes(d.dump_hierarchy())
        except Exception:
            nodes = []
        banner = gallery_banner(nodes, w, tabs_bottom)
        if banner:
            x = banner_close_point(nodes, banner)
            if x:
                human_pause(); d.click(*x); log(f"TikTok: closed the gallery's floating banner by its X at {x}"); time.sleep(1.5)
                try:
                    nodes = _all_nodes(d.dump_hierarchy())
                except Exception:
                    pass
                banner = gallery_banner(nodes, w, tabs_bottom)
            else:
                log("TikTok: the gallery's floating banner has no X that can be told apart; it is not tapped")
        tile = first_tile_box(nodes, tabs_bottom, w)
        shown = tile_seconds(nodes, tile) if tile else None
        if want_secs and shown is not None and abs(shown - want_secs) > 1.5:
            snap(d, "tt-pick-not-ours", picture=True)
            fail("pick-not-ours", f"คลิปแรกในแกลเลอรียาว {shown:.0f} วิ ไม่ใช่คลิปของเรา ({want_secs:.0f} วิ) ไม่เลือก ไม่โพสต์ (ลองใหม่ได้)")
        if shown is not None and want_secs:
            log(f"TikTok: the first tile is {shown:.0f} s long, our clip {want_secs:.1f} s")
        covered_by = banner[0] if banner else None
        at = tile_point(tile, covered_by) if tile else tile_point((0, int(h * 0.29) - 40, int(w * 0.33), int(h * 0.29) + 40), covered_by)
        if at is None:
            snap(d, "tt-pick-covered", picture=True)
            fail("pick-covered", "ช่องคลิปแรกในแกลเลอรีถูกป้ายของ TikTok บังทั้งช่อง ไม่ได้เลือกคลิป (ยังไม่ได้โพสต์ ลองใหม่ได้)")
        human_pause(); d.click(*at); human_pause()
        if d(text="ถัดไป").wait(timeout=10):
            if attempt:
                log("TikTok: the first clip picked on the second try")
            return
        if reader_blind(d):
            restart_reader(d)
            if d(text="ถัดไป").wait(timeout=5):
                return
        snap(d, f"tt-pick-try{attempt + 1}", picture=True)
        log(f"TikTok: no ถัดไป after tapping the first clip at {at}{' (a banner was over the row)' if banner else ''}")
    fail("pick", "เลือกวิดีโอแล้วไม่เจอปุ่มถัดไป (ยังไม่ได้โพสต์ ลองใหม่ได้)")


def pick_clickable(d, test, cls: str = ""):
    """Centre of the top-most, left-most clickable element whose bounds (l,t,r,b) pass test."""
    import re as _re
    best = None
    for m in _re.finditer(r'<node [^>]*?class="([^"]*)"[^>]*?clickable="true"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', d.dump_hierarchy()):
        if cls and not m.group(1).endswith(cls):
            continue
        b = tuple(int(x) for x in m.groups()[1:])
        if test(b) and (best is None or (b[1], b[0]) < (best[1], best[0])):
            best = b
    return ((best[0] + best[2]) // 2, (best[1] + best[3]) // 2) if best else None


def _centre(box) -> tuple[int, int]:
    return (int((box[0] + box[2]) / 2), int((box[1] + box[3]) / 2))


# 31 Dec (Lucky: every phone must work without teaching, 1,000 users): no tap by a saved place. Each one is a node found
# on the screen, or placed relative to one; where neither can be read the job stops with its screen kept.
def bottom_bar_last_tab(xml: str, w: int, h: int):
    """TikTok's bottom bar, found by its "หน้าหลัก"/"Home" or "+" ("สร้าง"/"Create") tab: its right-most tab (Profile)."""
    nodes = _tap_nodes(xml)
    anchors = [n for n in nodes if n["label"] in ("หน้าหลัก", "Home", "สร้าง", "Create") and _centre(n["box"])[1] > 0.75 * h]
    if not anchors:
        return None
    a = max(anchors, key=lambda n: n["box"][3])
    ay, ah = _centre(a["box"])[1], a["box"][3] - a["box"][1]
    row = [n for n in nodes if n["tap"] and abs(_centre(n["box"])[1] - ay) <= max(ah * 0.6, 0.025 * h)
           and 0 < n["box"][2] - n["box"][0] < 0.4 * w and n["box"][2] <= w]
    return _centre(max(row, key=lambda n: n["box"][2])["box"]) if row else None


def bottom_left_tile(xml: str, w: int, h: int):
    """A camera page's gallery tile: the left-most clickable, roughly square element in the lower quarter, at the left."""
    tiles = []
    for n in _tap_nodes(xml):
        l, t, r, b = n["box"]
        bw, bh = r - l, b - t
        cx, cy = _centre(n["box"])
        if n["tap"] and cx < 0.3 * w and cy > 0.75 * h and 0.05 * w <= bw <= 0.3 * w and bh > 0 and 0.5 <= bw / bh <= 2:
            tiles.append(n)
    return _centre(min(tiles, key=lambda n: (n["box"][0], -n["box"][1]))["box"]) if tiles else None


def right_of_row(xml: str, box, w: int):
    """The clickable element at the right end of the row of box (l, t, r, b): a send arrow beside its text box."""
    l, t, r, b = box
    cy = (t + b) / 2
    hits = [n for n in _tap_nodes(xml) if n["tap"] and not n["edit"] and n["box"][0] >= r - 10
            and n["box"][1] - 40 <= cy <= n["box"][3] + 40 and n["box"][2] - n["box"][0] < 0.3 * w]
    return _centre(max(hits, key=lambda n: n["box"][2])["box"]) if hits else None


def video_area_point(xml: str):
    """A point on a playing video's picture (its upper third): the largest video/texture/surface view on screen."""
    best = None
    for m in re.finditer(r"<node ([^>]*)>", xml or ""):
        a = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(1)))
        bx = re.match(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]", a.get("bounds", ""))
        if not bx or not re.search(r"Texture|Surface|Video|Player", a.get("class", "") + " " + a.get("resource-id", ""), re.I):
            continue
        l, t, r, b = (int(v) for v in bx.groups())
        if best is None or (r - l) * (b - t) > (best[2] - best[0]) * (best[3] - best[1]):
            best = (l, t, r, b)
    if not best or best[2] - best[0] < 100 or best[3] - best[1] < 100:
        return None
    return (int((best[0] + best[2]) / 2), int(best[1] + (best[3] - best[1]) * 0.3))


def keyboard_top(xml: str) -> int | None:
    """The top of the on-screen keyboard in a screen read: its keys and key holder (key_pos_*, keyboard_holder).
    30 Dec (tt-confirm.xml): the keyboard window's outer containers cover the whole screen from y=96, so the package
    alone would put the keyboard over everything; its keys start at 1443."""
    tops = []
    for m in re.finditer(r"<node ([^>]*)>", xml or ""):
        a = m.group(1)
        rid = (re.search(r'resource-id="([^"]*)"', a) or [None, ""])[1]
        if re.search(r"(^|/)(key_pos_|keyboard_holder$)", rid):
            b = re.search(r'bounds="\[\d+,(\d+)\]\[\d+,(\d+)\]"', a)
            if b and int(b.group(2)) - int(b.group(1)) > 20:
                tops.append(int(b.group(1)))
    return min(tops) if tops else None


def keyboard_up(d, xml: str | None = None) -> bool:
    """30 Dec 16:0x (916f69fe): the keyboard's own state (dumpsys), else its window in the screen read."""
    for ask in (lambda: d.shell("dumpsys input_method").output, lambda: adb("shell", "dumpsys", "input_method")):
        try:
            out = ask() or ""
        except Exception:
            continue
        if "mInputShown=true" in out or "mIsInputViewShown=true" in out:
            return True
        if "mInputShown=false" in out:
            break
    if xml is None:
        try:
            xml = d.dump_hierarchy()
        except Exception:
            return False
    return keyboard_top(xml) is not None


def keyboard_down(d, tries: int = 2) -> bool:
    """Hide the keyboard: Back only while it is really up (a Back without it leaves the page). True once it is down."""
    for _ in range(tries):
        if not keyboard_up(d):
            return True
        d.press("back"); time.sleep(1.5)
    return not keyboard_up(d)


def hide_keyboard(d) -> None:
    keyboard_down(d, 1)


def covered(d, sel) -> bool:
    """30 Dec 16:0x (916f69fe, TikTok's name page): the found button lay under the keyboard, visible-to-user="false",
    and a tap at its centre went to the keyboard. True when its node reads so or the keyboard lies over it."""
    try:
        b = sel.info["bounds"]
        xml = d.dump_hierarchy()
    except Exception:
        return False
    key = f'bounds="[{b["left"]},{b["top"]}][{b["right"]},{b["bottom"]}]"'
    if any(key in m.group(1) and 'visible-to-user="false"' in m.group(1) for m in re.finditer(r"<node ([^>]*)>", xml)):
        return True
    top = keyboard_top(xml)
    return top is not None and b["bottom"] > top


def clear_to_tap(d, sel, tries: int = 3) -> str:
    """Before a bottom button is tapped after typing: hide the keyboard when it is up, read the button again, and only
    when it is visible to the user and not under the keyboard is it tapped ("" then). Otherwise the Thai reason:
    covered, or (30 Dec 16:49: not readable is never called something else) the screen could not be read, after one
    restart of the reader."""
    restarted = False
    for i in range(tries):
        keyboard_down(d)
        try:
            there = sel.exists
        except Exception:
            there = False
        if there and not covered(d, sel):
            return ""
        if not there and not restarted and reader_blind(d):
            restart_reader(d); restarted = True; continue
        time.sleep(1.5)
    try:
        there = sel.exists
    except Exception:
        there = False
    return "ถูกคีย์บอร์ดบังหรือมองไม่เห็น" if there else "อ่านปุ่มบนจอไม่ได้ (ยืนยันไม่ได้ว่ากดได้)"


def first_installed(d, packages: list[str]) -> str | None:
    have = set(d.app_list())
    return next((p for p in packages if p in have), None)


def find_color_button(d, rgb: tuple, box: tuple, tol: int = 40, min_px: int = 400):
    """The centre of the biggest patch of colour rgb inside box (fractions x0, y0, x1, y1 of the screen), from a
    screenshot; None when there is none. For buttons the screen read cannot see."""
    try:
        img = d.screenshot().convert("RGB")
    except Exception:
        return None
    W, H = img.size
    x0, y0, x1, y1 = int(box[0] * W), int(box[1] * H), int(box[2] * W), int(box[3] * H)
    px = img.load()
    xs, ys = [], []
    for y in range(y0, y1, 3):
        for x in range(x0, x1, 3):
            r, g, b = px[x, y]
            if abs(r - rgb[0]) < tol and abs(g - rgb[1]) < tol and abs(b - rgb[2]) < tol:
                xs.append(x); ys.append(y)
    if len(xs) * 9 < min_px:
        return None
    xs.sort(); ys.sort()
    cx, cy = xs[len(xs) // 2], ys[len(ys) // 2]
    w, h = d.window_size()
    return int(cx * w / W), int(cy * h / H)


def reader_blind(d) -> bool:
    """17 Dec (seen many times after the phone was plugged in again): the screen reader sometimes returns only the
    status and navigation bars, so no button can be found. True when a read holds nothing of the app."""
    import re as _re
    try:
        xml = d.dump_hierarchy()
        h = d.window_size()[1]
    except Exception:
        return True
    for m in _re.finditer(r'bounds="\[\d+,(\d+)\]\[\d+,(\d+)\]"', xml):
        top, bottom = int(m.group(1)), int(m.group(2))
        if top > h * 0.06 and bottom < h * 0.92 and bottom - top > 10:
            return False
    return True


def restart_reader(d) -> None:
    """Restart the phone's screen reader (uiautomator) when it went blind; best effort."""
    log("screen reader blind: restarting it")
    try:
        if hasattr(d, "reset_uiautomator"):
            d.reset_uiautomator()
        else:
            d.uiautomator.stop(); time.sleep(2); d.uiautomator.start()
    except Exception as e:
        log(f"reader restart failed: {e}")
    time.sleep(4)


def clear_point(d, b: dict) -> tuple[int, int]:
    """A point on the button with bounds b that nothing else clickable lies over.

    22 Dec (00:33 TikTok gallery, 02:27-02:50 TikTok editor, 02:39 Instagram editor): a clickable floating layer
    [708,1584][1032,2160] from another app sat over the bottom-right buttons, so taps in their middle never reached them.
    Search the button (or its clickable parent row) for a spot outside such layers."""
    nodes = []
    try:
        for m in re.finditer(r'<node [^>]*?package="([^"]*)"[^>]*?clickable="(true|false)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', d.dump_hierarchy()):
            if m.group(2) == "true":
                nodes.append((m.group(1), *map(int, m.groups()[2:])))
    except Exception:
        pass
    L, T, R, B = b["left"], b["top"], b["right"], b["bottom"]
    area = max(1, (R - L) * (B - T))
    # the smallest clickable row that holds the button (a text label inside a clickable row)
    best = None
    for _, l, t, r, btm in nodes:
        if l <= L and t <= T and r >= R and btm >= B and (r - l) * (btm - t) <= area * 8:
            if best is None or (r - l) * (btm - t) < (best[2] - best[0]) * (best[3] - best[1]):
                best = (l, t, r, btm)
    if best:
        L, T, R, B = best
    covers = []
    for pkg, l, t, r, btm in nodes:
        if l <= L and t <= T and r >= R and btm >= B:
            continue  # a parent
        if l >= L and t >= T and r <= R and btm <= B:
            continue  # inside the button
        if r > L and l < R and btm > T and t < B:
            covers.append((l, t, r, btm)); log(f"tap: a layer of {pkg or '?'} at [{l},{t}][{r},{btm}] lies over the button")
    for fy in (0.5, 0.85, 0.15, 0.95):
        for fx in (0.5, 0.25, 0.75, 0.1, 0.9, 0.97, 0.03):
            x, y = int(L + (R - L) * fx), int(T + (B - T) * fy)
            if not any(l <= x <= r and t <= y <= btm for l, t, r, btm in covers):
                return x, y
    return (L + R) // 2, (T + B) // 2


def click_clear(d, sel) -> None:
    """Click a found element at a spot no floating layer covers (see clear_point)."""
    try:
        d.click(*clear_point(d, sel.info["bounds"]))
    except Exception:
        sel.click()


_BLOCKER_WORDS = ("เพิ่มการเข้าถึง", "เข้าถึงผู้คน", "เข้าถึงคนได้มากขึ้น", "บูสต์", "โปรโมท", "โฆษณาโพสต์", "Boost", "boost",
                  "Promote", "Reach more", "reach more", "Increase your reach", "ให้คะแนน", "Rate this app", "แอปเวอร์ชันใหม่",
                  "อัปเดตแอป", "Update the app", "เปิดการแจ้งเตือน", "Turn on notifications", "ลองใช้ Premium", "Try Premium",
                  "YouTube Premium", "ซิงค์รายชื่อ", "Sync contacts", "ค้นหาเพื่อน", "Find friends", "ฟีเจอร์ใหม่", "What's new")
_BLOCKER_NO = ["ไม่ใช่ตอนนี้", "Not now", "ไว้ทีหลัง", "ไว้คราวหน้า", "ภายหลัง", "Later", "Maybe later", "ไม่เป็นไร", "ไม่ ขอบคุณ",
               "ไม่, ขอบคุณ", "No thanks", "No, thanks", "ข้าม", "Skip", "ปฏิเสธ", "ไม่อนุญาต", "Don't allow", "Dismiss",
               "ปิด", "Close", "เข้าใจแล้ว", "Got it", "ตกลง", "OK"]


def dismiss_blockers(d, back: bool = False) -> bool:
    """23 Dec (Lucky: the phone stayed on Facebook's "เพิ่มการเข้าถึงของคุณ" page; close every page that gets in the way).

    Only acts when a known pop-up title is on screen (boost/promote, rate us, update, notifications, Premium, find
    friends...), so it never closes a composer by mistake: tap its decline or close button, else (back=True) go back.
    True when something was closed."""
    closed = allow_media(d) is not None
    for _ in range(4):
        try:
            seen = next((t for t in _BLOCKER_WORDS if d(textContains=t).exists or d(descriptionContains=t).exists), None)
        except Exception:
            seen = None
        if not seen:
            break
        if not _tap_exact(d, _BLOCKER_NO, 2):
            if not back:
                break
            d.press("back")
        closed = True
        log(f"closed a pop-up: '{seen}'"); time.sleep(2)
    if closed:
        snap(d, "popup-closed", picture=True)
    return closed


def after_post(d, app: str) -> None:
    """After a post: close any page the app puts up (boost your reach, share to story...) and leave the app, so the
    phone is not left sitting on it until the next job."""
    try:
        time.sleep(2)
        dismiss_blockers(d, back=True)
        snap(d, f"{app}-after-post", picture=True)
        d.press("home")
    except Exception as e:
        log(f"after-post cleanup: {e}")


def tap_any(d, texts: list[str], timeout: float = 10, desc: bool = True, _again: bool = True) -> bool:
    """Tap the first element whose text or content-description matches one of texts (Thai or English)."""
    if _tap_any(d, texts, timeout, desc):
        return True
    if _again and dismiss_blockers(d):
        if _tap_any(d, texts, max(timeout, 6), desc):
            return True
    if _again and reader_blind(d):
        restart_reader(d)
        return _tap_any(d, texts, max(timeout, 6), desc)
    return False


def _tap_any(d, texts: list[str], timeout: float, desc: bool) -> bool:
    end = time.time() + timeout
    while time.time() < end:
        for t in texts:
            for sel in ([d(text=t), d(textContains=t)] + ([d(description=t), d(descriptionContains=t)] if desc else [])):
                if sel.exists:
                    human_pause()
                    try:
                        sel.click()
                    except Exception:  # 16 Dec: a pop-up that closed between seeing and tapping it
                        continue
                    log(f"tap '{t}'")
                    return True
        time.sleep(0.8)
    return False


def type_human(d, text: str) -> None:
    """Type in small chunks with jitter so it doesn't look like a paste bot.

    14 Dec: hashtags and line breaks are pasted instead. Typed after a '#', TikTok's hashtag suggestions swallow and
    reorder characters (a web test turned "#ของดีบอกต่อ" into "องดีบอกต่อ ikTokShop..."); people paste tag sets anyway.
    """
    lo, hi = cfg()["type_delay_s"]
    cut = min([i for i in (text.find("#"), text.find("\n")) if i >= 0], default=len(text))
    head, tail = text[:cut], text[cut:]
    i = 0
    while i < len(head):
        n = random.randint(2, 5)
        d.send_keys(head[i:i + n], clear=False)  # works for Thai too (uiautomator2 input method)
        i += n
        time.sleep(random.uniform(lo, hi) * 3)
    if tail.strip():
        time.sleep(random.uniform(0.8, 2.0))
        d.set_clipboard(tail.rstrip())
        d.press(279)  # KEYCODE_PASTE into the focused field
        time.sleep(random.uniform(0.8, 1.6))
    if tail.endswith(" "):
        d.send_keys(" ", clear=False)


def limit_hashtags(caption: str, most: int) -> str:
    """TikTok keeps at most 5 hashtags and silently drops the rest: send only the first 5 (each once)."""
    import re
    kept: list[str] = []

    def keep(m):
        tag = m.group(0)
        if tag.lower() in (t.lower() for t in kept) or len(kept) >= most:
            return ""
        kept.append(tag); return tag
    out = re.sub(r"#[^\s#]+", keep, caption)
    return "\n".join(" ".join(line.split()) if "#" in line or not line.strip() else line for line in out.split("\n")).strip()


def _units(text: str) -> int:
    """Length as the apps count it (UTF-16: an emoji such as 🥤 is 2)."""
    return len(text.encode("utf-16-le")) // 2


def short_caption(caption: str, most: int) -> str:
    """The caption's text lines (no hashtags), cut at a word so that it is at most `most` characters as the app counts
    them. 27 Dec: Shopee's box counted an emoji as 2 and stopped at 150/150 before the typed caption ended."""
    body = " ".join(l.strip() for l in caption.splitlines() if l.strip() and not l.strip().startswith("#"))
    if _units(body) <= most:
        return body
    cut = body
    while _units(cut) > most:
        cut = cut[:-1]
    return (cut[:cut.rfind(" ")] if cut.rfind(" ") > len(cut) // 2 else cut).strip()


def caption_matches(d, caption: str) -> bool:
    """The field holds the caption (spaces and line breaks ignored); some editors show it only after typing ends."""
    try:
        got = d(className="android.widget.EditText").get_text() or ""
    except Exception:
        return True  # cannot read it on this screen: do not block the run on that
    norm = lambda t: "".join(t.split())
    return norm(caption) in norm(got)


def screen_words(d, limit: int = 150) -> str:
    """16 Dec: the labels on screen, for a failure note the web can show (the screenshot stays on the PC)."""
    import re
    try:
        xml = d.dump_hierarchy()
    except Exception:
        return ""
    words: list[str] = []
    # 30 Dec 15:45 (c801815d): the keyboard's keys filled the note ("Open features menu, Settings, … q, 1, w"): only the
    # app's own words count.
    for node in re.finditer(r"<node ([^>]*)>", xml):
        pkg = (re.search(r'package="([^"]*)"', node.group(1)) or [None, ""])[1]
        if "inputmethod" in pkg or "keyboard" in pkg or pkg == "com.android.systemui":
            continue
        for m in re.finditer(r'(?:text|content-desc)="([^"]{1,40})"', node.group(1)):
            w = m.group(1).strip()
            if w and w not in words:
                words.append(w)
    out = ", ".join(words)
    return f" · บนจอเห็น: {out[:limit]}" if out else ""


def compact_layout(xml: str) -> str:
    """One line per element that has a label or can be tapped: class | text | description | id | clickable | bounds."""
    import re
    out = []
    for m in re.finditer(r"<node ([^>]*)>", xml):
        a = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(1)))
        text, desc, rid = a.get("text", ""), a.get("content-desc", ""), a.get("resource-id", "").split("/")[-1]
        clk, foc = a.get("clickable") == "true", a.get("focused") == "true"
        if not (text or desc or clk or foc):
            continue
        # 28 Dec: "F" marks a focused element (the box typing goes into).
        out.append("|".join([a.get("class", "").split(".")[-1], text[:60], desc[:60], rid[:30], ("C" if clk else "") + ("F" if foc else ""), a.get("bounds", "")]))
    return "\n".join(out)


def upload_screen(name: str, xml: str) -> None:
    """16 Dec: send what the phone shows to the web (only for jobs from the web), so screens can be read without the PC."""
    import os
    if not os.environ.get("VF_PORTAL"):
        return
    try:
        layout = compact_layout(xml)
        words = ", ".join(dict.fromkeys(l.split("|")[1] or l.split("|")[2] for l in layout.splitlines() if (l.split("|")[1] or l.split("|")[2])))
        web_call("phone-dump", {"name": name[:80], "words": words[:4000], "xml": layout[:120000]})
    except Exception as e:
        log(f"web: screen upload failed: {e}")


def _showcase_ticked(d) -> bool:
    """True when the basket icon at the top right of TikTok's unfolded promotion panel carries its green tick."""
    try:
        img = d.screenshot().convert("RGB")
        W, H = img.size
        box = img.crop((int(W * 0.78), int(H * 0.12), int(W * 0.95), int(H * 0.23))).resize((60, 40))
        green = sum(1 for r, g, b in box.getdata() if g > 140 and g - r > 50 and g - b > 20)
        return green >= 6
    except Exception as e:
        log(f"TikTok: could not read the showcase tick ({e})")
        return True


def snap(d, name: str, picture: bool = False) -> None:
    """A screen at one step, sent to the web for calibration (no screenshot file kept). A screen with no labels
    (TikTok's web-like pages) goes as a small picture instead, so it can still be read."""
    try:
        if SNAP_ALLOWED and not SNAP_ALLOWED():
            log(f"snap {name}: another app is in front, nothing saved")
            return
        xml = d.dump_hierarchy()
        lines = compact_layout(xml).splitlines()
        # 17 Dec: a read that holds only the status bar (nothing below the top 8 % of the screen) also goes as a picture.
        hh = d.window_size()[1]
        low = [ln for ln in lines if (m := re.search(r"\[\d+,(\d+)\]\[\d+,(\d+)\]", ln)) and int(m.group(2)) > hh * 0.08 and int(m.group(1)) < hh * 0.92]
        if picture or len(lines) <= 6 or not low:
            import base64, io
            img = d.screenshot()
            img = img.convert("RGB").resize((360, int(360 * img.height / img.width)))
            buf = io.BytesIO(); img.save(buf, "JPEG", quality=50)
            data = base64.b64encode(buf.getvalue()).decode()
            if len(data) < 119990:
                web_call("phone-dump", {"name": (name + " (ภาพ)")[:80], "words": "(ภาพหน้าจอ)", "xml": "IMG:" + data})
        upload_screen(name, xml)
    except Exception as e:
        log(f"snap {name} failed: {e}")


def job_product() -> dict:
    """The clip's product, from the web job (VF_PRODUCT): tiktokId, title, query, shopeeItemId, shopeeTitle, shopeeLink, shopeePrice."""
    import os
    try:
        return json.loads(os.environ.get("VF_PRODUCT") or "{}") or {}
    except ValueError:
        return {}


def tap_exact(d, texts: list[str], timeout: float = 8) -> bool:
    """Tap an element whose text or description is exactly one of texts (no partial matches)."""
    if _tap_exact(d, texts, timeout):
        return True
    if not set(texts) & set(_BLOCKER_NO) and dismiss_blockers(d) and _tap_exact(d, texts, max(timeout, 6)):
        return True
    if reader_blind(d):
        restart_reader(d)
        return _tap_exact(d, texts, max(timeout, 6))
    return False


def _tap_exact(d, texts: list[str], timeout: float) -> bool:
    end = time.time() + timeout
    while time.time() < end:
        for t in texts:
            for sel in (d(text=t), d(description=t)):
                if sel.exists:
                    human_pause()
                    try:
                        sel.click()
                    except Exception:
                        continue
                    log(f"tap '{t}'")
                    return True
        time.sleep(0.8)
    return False


def _focused_edit(d) -> dict | None:
    try:
        pkg = d.app_current().get("package") or ""
        return next((b for b in edit_boxes(d.dump_hierarchy(), pkg) if b["focused"]), None)
    except Exception:
        return None


def search_box_holds(d, q: str) -> bool:
    """The focused search box holds what was typed (its first word at least; a box that cannot be read is let pass)."""
    b = _focused_edit(d)
    if b is None:
        return False
    head = _norm_title(q.split()[0] if q.split() else q)
    return not head or head in _norm_title(b["text"])


def focus_search_box(d, box, tries: int = 3) -> bool:
    """28 Dec 15:17 (9c0cddb1): a banner over the top is swiped up or waited out, never tapped, and nothing is typed or
    entered meanwhile. Then the search box is tapped (its X first when it holds another search's word) until it has the
    focus, a few times. False when it never did: the typing guard then stops the job as before."""
    w, h = d.window_size()
    for k in range(10):
        if _banner(d, h) is None:
            break
        if k < 2:
            log("search: a message banner is over the box: swiped up, not tapped")
            d.swipe(w * 0.5, int(0.12 * h), w * 0.5, 5, duration=0.15)
        time.sleep(2.5)
    for k in range(tries):
        b = _focused_edit(d)
        if b is not None:
            return True
        try:
            info = box.info
            text, bounds = (info.get("text") or "").strip(), info["bounds"]
        except Exception:
            text, bounds = "", None
        if k and text and bounds:  # another search's word stays in the box: its X (right end of the box) clears it
            for sel in (d(descriptionMatches="(?i).*(clear|ล้าง).*"), d(resourceIdMatches="(?i).*(clear|delete).*")):
                if sel.exists:
                    try:
                        sb = sel.info["bounds"]
                        if abs((sb["top"] + sb["bottom"]) / 2 - (bounds["top"] + bounds["bottom"]) / 2) < 80:
                            sel[0].click(); log("search: cleared another search's word with X"); time.sleep(1.5); break
                    except Exception:
                        pass
        try:
            box.click()
        except Exception:
            pass
        human_pause(); time.sleep(1)
    return _focused_edit(d) is not None


def search_and_pick(d, query: str, add_words: list[str], tag: str, fail, scopes: list[str] | None = None) -> None:
    """Type the product name in the screen's search box, then tap the first result's add button."""
    def got_it():  # 16 Dec: TikTok sometimes lays a one-time tips sheet ("เข้าใจแล้ว") over the product list
        for t in ("เข้าใจแล้ว", "Got it"):
            for sel in (d(description=t), d(text=t), d(descriptionContains=" " + t)):
                if sel.exists:
                    sel[0].click(); log(f"closed tips '{t}'"); time.sleep(1.5); return
    got_it()
    words = query.split()
    # 25 Dec: a cut at 40 letters broke the brand in two ("Arboleaf" -> "Arbol"); cut between words only.
    head = query if len(query) <= 60 else (query[:60].rsplit(" ", 1)[0] or query[:60])
    tries = [head] + [" ".join(words[:n]) for n in (3, 2) if len(words) > n]
    # 17 Dec (seen live: "Thames โซฟาเบด" finds nothing, "Thames BEDDY" does): brand + model words, then the model alone.
    model = [w for w in words[1:] if (any(c.isdigit() for c in w) and any(c.isalpha() for c in w)) or (len(w) >= 3 and w.isascii() and w.isupper())]
    if words and model:
        tries += [" ".join([words[0]] + model[:2]), " ".join(model[:2])]
    tries = [t for i, t in enumerate(tries) if t and t not in tries[:i]]
    found = False
    # 17 Dec (seen live, Shopee): a search can find nothing in the list tab that is open; try the other list tabs too.
    for scope in (scopes or [None]):
        if scope is not None and not tap_exact(d, [scope], timeout=4):
            continue
        if scope:
            log(f"list tab '{scope}'"); time.sleep(2)
        for q in tries:  # 16 Dec (Shopee): the long name finds nothing, a shorter one does
            box = d(className="android.widget.EditText")
            if box.wait(timeout=8):
                # 28 Dec 15:17 (9c0cddb1: a message banner lay over the box, then the page showed another search's results,
                # "Jeep EW119", with no focus): the banner is waited out, the box focused and checked before the word goes in.
                focus_search_box(d, box)
                d.send_keys(q, clear=True); human_pause()
                if not search_box_holds(d, q):
                    log("the search box does not hold the word typed: cleared and typed once more")
                    focus_search_box(d, box); d.send_keys(q, clear=True); human_pause()
                d.press("enter"); time.sleep(random.uniform(4, 6))
            if not (d(textContains="ไม่พบผลการค้นหา").exists or d(textContains="No results").exists):
                found = True; break
            log(f"no results for '{q}', trying shorter")
        if found:
            break
    got_it()
    # 22 Dec 01:31: TikTok's product search answered with an error and a "ลองอีกครั้ง" (try again) button
    # 26 Dec 00:19 (@rosierachel._): that button's words sit in its description, with a space in front (" ลองอีกครั้ง"),
    # so an exact text match never saw it and the page was never loaded again.
    again = ["ลองอีกครั้ง", "Try again", "Retry"]

    def retry_button():
        for t in again:
            for sel in (d(text=t), d(description=t), d(descriptionContains=t)):
                if sel.exists:
                    return sel
        return None

    def failed_to_load() -> bool:
        return retry_button() is not None

    def tap_retry() -> None:
        sel = retry_button()
        if sel is not None:
            try:
                human_pause(); sel[0].click(); log("tap 'try again'")
            except Exception:
                pass
    for _ in range(3):
        if not failed_to_load():
            break
        time.sleep(random.uniform(4, 8)); tap_retry(); time.sleep(random.uniform(4, 6))
    snap(d, f"{tag}-results", picture=tag.startswith("sp-"))
    # 25 Dec (@rosierachel._): the error page came up only after the check above, so it was never tapped. Look for it again
    # each time no result is there; the shorter name is typed on the later tries.
    for attempt in range(5):
        for t in add_words:
            for sel in (d(description=t), d(text=t)):  # TikTok's add buttons carry only a description ("button_add_product")
                if sel.wait(timeout=3 if attempt == 0 and t == add_words[0] else 0.5):
                    human_pause(); sel[0].click(); log(f"tap first '{t}'"); human_pause("long")
                    return
        if failed_to_load():
            log(f"search page did not load, try again ({attempt + 1})")
            time.sleep(random.uniform(5, 10) * (attempt + 1))
            box = d(className="android.widget.EditText")
            if attempt >= 1 and len(tries) > 1 and box.exists:
                box.click(); human_pause()
                d.send_keys(tries[min(attempt, len(tries) - 1)], clear=True); human_pause(); d.press("enter")
            else:
                tap_retry()
            time.sleep(random.uniform(5, 8)); continue
        if attempt >= 3:
            break
        if attempt >= 1:  # 26 Dec: the list stayed empty with no error shown: type the same search again
            box = d(className="android.widget.EditText")
            if not box.exists:
                restart_reader(d); time.sleep(2)
            if box.exists:
                log(f"no results on screen, search again ({attempt + 1})")
                box.click(); human_pause()
                d.send_keys(tries[0], clear=True); human_pause(); d.press("enter")
            time.sleep(random.uniform(6, 9)); continue
        if attempt == 0:  # 22 Dec 00:56: the results came back blind (status bar only): restart the reader, look again
            restart_reader(d); time.sleep(2)
    fail(f"{tag}-add", "หาปุ่มเพิ่มสินค้าในผลค้นหาไม่เจอ")


def _add_dialog_shown(d) -> bool:
    """A centred white box over a dimmed page (the box is drawn in a web view the screen reader cannot see)."""
    try:
        img = d.screenshot().convert("L")
    except Exception:
        return False
    w, h = img.size
    px = lambda fx, fy: img.getpixel((int(w * fx), int(h * fy)))
    # 21 Dec (@vjraseee): the box spans ~11-89 % across and ~35-65 % down; sample its side margins, not the middle,
    # where the title and the two button labels are dark text.
    box = [px(0.15, 0.40), px(0.85, 0.40), px(0.15, 0.5), px(0.85, 0.5), px(0.15, 0.6), px(0.85, 0.6)]
    dim = [px(0.03, 0.12), px(0.97, 0.12), px(0.03, 0.80), px(0.97, 0.80), px(0.5, 0.88)]
    return min(box) > 225 and max(dim) < 200


def box_dividers(xml: str, width: int | None = None):
    """30 Dec 12:01 (OPPO 1080x2340, TikTok's boxes with no readable words): the centred box and its full-width 1 px
    dividers, from the screen read's shapes. The question "เพิ่มสินค้าหรือไม่" has three (เพิ่ม / ยกเลิก / ไม่ต้องแสดงอีก),
    the refusal "สินค้าไม่พร้อมจำหน่าย" one (รับทราบ). Returns (box, [divider y ...]) or (None, [])."""
    nodes = _tt_nodes(xml)
    width = width or (max(n["box"][2] for n in nodes) if nodes else 0)
    boxes = [n for n in nodes if n["box"][2] - n["box"][0] >= width * 0.6 and n["box"][0] > 0 and n["box"][2] < width
             and n["box"][3] - n["box"][1] >= 300 and abs((n["box"][0] + n["box"][2]) - width) <= width * 0.05]
    if not boxes:
        return None, []
    box = min(boxes, key=lambda n: (n["box"][2] - n["box"][0]) * (n["box"][3] - n["box"][1]))
    l, t, r, b = box["box"]
    lines = sorted({n["box"][1] for n in nodes if n["box"][3] - n["box"][1] <= 3 and n["box"][2] - n["box"][0] >= (r - l) * 0.9
                    and l - 5 <= n["box"][0] and n["box"][2] <= r + 5 and t < n["box"][1] < b})
    return box, lines


def _box_button(box, lines, which: str):
    """The centre of the box's button: "first" (between the first and second divider, the question's เพิ่ม), "second"
    (the question's ยกเลิก) or "last" (below the only divider, the refusal's รับทราบ)."""
    l, t, r, b = box["box"]
    if which == "first" and len(lines) >= 2:
        return (l + r) // 2, (lines[0] + lines[1]) // 2
    if which == "second" and len(lines) >= 3:
        return (l + r) // 2, (lines[1] + lines[2]) // 2
    if which == "last" and lines:
        return (l + r) // 2, (lines[-1] + b) // 2
    return None


def dismiss_tiktok_box(d) -> None:
    """30 Dec: Back does nothing while one of TikTok's boxes is open. Close it with its own button first: รับทราบ on the
    refusal, ยกเลิก on the question (by word, else from the dividers); never เพิ่ม."""
    try:
        if tap_exact(d, ["รับทราบ", "ยกเลิก", "OK", "Cancel"], timeout=1):
            time.sleep(1.5); return
        box, lines = box_dividers(d.dump_hierarchy(), d.window_size()[0])
        if box is None:
            return
        at = _box_button(box, lines, "second") if len(lines) == 3 else _box_button(box, lines, "last") if len(lines) == 1 else None
        if at:
            d.click(*at); log(f"TikTok: closed the box with its own button ({len(lines)} dividers)"); time.sleep(1.5)
    except Exception:
        pass


def confirm_add_product_dialog(d) -> None:
    """21 Dec (seen on @rosierachel._, first product on that account): TikTok asks "เพิ่มสินค้าหรือไม่" (follow the
    guidelines?) with "เพิ่ม" / "ยกเลิก" / "ไม่ต้องแสดงอีก"; nothing went on until it was answered.
    30 Dec: the words first. Without words (12:01 HAN RIVER, 11:13 Anchi): the box's full-width dividers tell the two boxes
    apart: three are the question (เพิ่ม is between the first and second), one is the refusal "สินค้าไม่พร้อมจำหน่าย".
    Any other box without words is taken as a refusal and never tapped."""
    for _ in range(4):
        if d(text="เพิ่มสินค้าหรือไม่").exists or d(textContains="Add product?").exists:
            if tap_exact(d, ["เพิ่ม", "Add"], timeout=3):
                log("TikTok: confirmed 'add product?' dialog"); human_pause("long"); return
        refused = refusal_shown(d, wait=0)
        if refused:
            raise TikTokUnavailable(refused)
        try:
            raw = d.dump_hierarchy()
        except Exception:
            raw = ""
        marked = 'vf-no-words="1"' in raw or 'resource-id="vf:no-words"' in raw or 'class="vf.NoWords"' in raw
        try:
            screen_w = d.window_size()[0]
        except Exception:
            screen_w = None
        box, lines = box_dividers(raw, screen_w)
        # 30 Dec (coordinator): the clock and navigation bar count as words in a whole-screen read, so the box itself is
        # asked: no word inside it, and 1 or 3 dividers, is clear from its shape alone (the picture check not needed).
        inside_wordless = box is not None and not any((n["text"] or n["desc"]) for n in _tt_nodes(raw)
                                                       if box["box"][0] <= n["box"][0] and n["box"][2] <= box["box"][2] and box["box"][1] <= n["box"][1] and n["box"][3] <= box["box"][3])
        if box is not None and ((inside_wordless and len(lines) in (1, 3)) or marked or not _screen_words(d).strip() or _add_dialog_shown(d)):
            snap(d, f"tt-prod-box-{len(lines)}", picture=True)
            if len(lines) == 3:
                x, y = _box_button(box, lines, "first")
                d.click(x, y); log(f"TikTok: confirmed 'add product?' dialog (no words: three dividers, เพิ่ม at {x},{y})")
                human_pause("long"); return
            if len(lines) == 1:
                raise TikTokUnavailable("สินค้าไม่พร้อมจำหน่าย (กล่องปุ่มเดียว อ่านคำไม่ได้)")
            raise TikTokUnavailable(f"กล่องข้อความอ่านไม่ได้ (เส้นแบ่ง {len(lines)} เส้น)")
        if box is None and _add_dialog_shown(d):
            snap(d, "tt-prod-box-unread", picture=True)
            raise TikTokUnavailable("กล่องข้อความอ่านไม่ได้ (ไม่พบรูปกล่อง)")
        time.sleep(1.5)


_CONFIRM_WORDS = ("ยืนยัน", "ตกลง", "Confirm", "OK")


def showcase_confirm(d) -> bool:
    """30 Dec 00:19 (picture: the promotion panel scrolled down to a grid of other sellers' products, each with a red
    "เพิ่ม"): after the showcase add, only a confirmation box's own button is pressed: "ยืนยัน" / "ตกลง" (never "เพิ่ม",
    which is on every tile of that grid), and only when exactly one such button is on screen."""
    try:
        nodes = _tap_nodes(d.dump_hierarchy())
    except Exception:
        return False
    hits = [n for n in nodes if n["label"] in _CONFIRM_WORDS and not n["edit"]]
    if len(hits) != 1:
        if hits:
            log(f"TikTok: {len(hits)} confirm buttons on screen: none pressed")
        return False
    l, t, r, b = hits[0]["box"]
    d.click((l + r) / 2, (t + b) / 2)
    return True


class ShowcaseNoPanel(Exception):
    """30 Dec 01:30: the product page has no affiliate panel on this account (a buyer's page): nothing is added or tapped."""


# The affiliate panel's own words on a TikTok Shop product page (an account that may sell it).
_PANEL = ("เพิ่มในโชว์เคส", "เพิ่มลงในโชว์เคส", "เพิ่มลงโชว์เคส", "ข้อมูลโปรโมชั่น", "ข้อมูลโปรโมชัน", "สร้างตอนนี้เลย", "ค่าคอมมิชชัน",
          "คอมมิชชั่น", "ค่าคอม", "ต่อชิ้น", "อยู่ในโชว์เคส", "Add to showcase", "Commission", "Earn")


def _dump(d) -> str:
    try:
        return d.dump_hierarchy()
    except Exception:
        return ""


def panel_handle(xml: str, w: int, h: int):
    """31 Dec 13:04 / 15:36: the folded panel's "^" ("เพิ่มขึ้น", 40-60 % across, 70-85 % down) on a product page (its
    "ซื้อเลย" is on screen): the centre to tap, else None. (rosierachel._ has no "ปิด" on that row, lunarissie has.)"""
    nodes = _tap_nodes(xml)
    if not any(re.search(r"ซื้อเลย|Buy now", m["label"]) for m in nodes):
        return None
    for n in nodes:
        if n["label"] not in ("เพิ่มขึ้น", "Expand", "Show more"):
            continue
        x, y = (n["box"][0] + n["box"][2]) / 2, (n["box"][1] + n["box"][3]) / 2
        if 0.4 * w <= x <= 0.6 * w and 0.7 * h <= y <= 0.85 * h:
            return (int(x), int(y))
    return None


def tiktok_close_shop_promo(d) -> bool:
    """31 Dec 15:36 (rosierachel._): TikTok Shop opened under a full-screen promotion ("ปีแห่งการช้อปปิ้งของคุณ" /
    "เริ่มเลย") with an unlabelled round X below it. Closed by that X (up to 2), never "เริ่มเลย"; no X: Back once."""
    closed = False
    for _ in range(2):
        xml = _dump(d)
        labels = " ".join(n["label"] for n in _tap_nodes(xml))
        if not re.search(r"ปีแห่งการช้อปปิ้ง|เริ่มเลย", labels):
            return closed
        w, h = d.window_size()
        x = promo_close_x(xml, w, h)
        snap(d, "tt-shop-promo", picture=True)
        if x is None:
            log("TikTok Shop: a promotion covers the page and its X cannot be read: Back once")
            d.press("back"); time.sleep(2)
            return True
        log(f"TikTok Shop: a promotion covers the page: its X at {x} tapped (never เริ่มเลย)")
        d.click(*x); time.sleep(2); closed = True
    return closed


def panel_unfolded(xml: str) -> bool:
    """The panel is open: its "ลดลง" (v) shows, or its named add button."""
    labels = [n["label"] for n in _tap_nodes(xml)]
    return any(l == "ลดลง" or "เพิ่มในโชว์เคส" in l or "สร้างตอนนี้เลย" in l or "สำรวจสินค้าสำหรับคุณ" in l for l in labels)


def showcase_add_button(xml: str):
    """The panel's own add button, by its name only ("เพิ่มในโชว์เคส", the wide one): (label, centre, already added),
    or None. "เพิ่ม,button" of other sellers' products is never it."""
    hits = [n for n in _tap_nodes(xml) if "เพิ่มในโชว์เคส" in n["label"] or "เพิ่มลงในโชว์เคส" in n["label"] or "เพิ่มลงโชว์เคส" in n["label"]]
    if not hits:
        # 23 Dec note, seen again 31 Dec (lunarissie): once the product is in the showcase the bar reads "สร้างตอนนี้เลย"
        # 31 Dec (rosierachel._, right after the add): "สำรวจสินค้าสำหรับคุณ →" (leads to other products: never pressed)
        made = [n for n in _tap_nodes(xml) if any(t in n["label"] for t in ("สร้างตอนนี้เลย", "Create now", "สำรวจสินค้าสำหรับคุณ"))]
        if made:
            n = made[0]; l, t, r, b = n["box"]
            return n["label"], (int((l + r) / 2), int((t + b) / 2)), True
        return None
    n = max(hits, key=lambda n: n["box"][2] - n["box"][0])
    l, t, r, b = n["box"]
    return n["label"], (int((l + r) / 2), int((t + b) / 2)), ("แล้ว" in n["label"] or "disabled" in n["label"].lower())


def affiliate_panel(d) -> bool:
    """The product page shows the affiliate panel: its words are on screen, or (folded, 31 Dec 13:04: no words) its "^"."""
    xml = _dump(d)
    if not xml:
        return False
    words = " ".join(n["label"] for n in _tap_nodes(xml))
    if any(p in words for p in _PANEL):
        return True
    w, h = d.window_size()
    return panel_handle(xml, w, h) is not None


class ShowcaseNoMatch(Exception):
    """30 Dec: the product's TikTok Shop search showed only other products; nothing is added to the showcase."""


def showcase_name_ok(product: dict, name: str) -> bool:
    """30 Dec 15:38 (lunarissie, Arboleaf body-fat scale: the first search result was the brand's food scale, its green
    tick was trusted): a product opened from the showcase search is the clip's product only by the same rules as the
    basket check (name_box_passes, then the twin check)."""
    title = product.get("title") or product.get("query") or ""
    shared = True if product.get("sharedStart") else (product.get("otherStarts") or [])
    return bool(title) and name_box_passes(title, name, shared) and twin_verdict(title, name, product.get("twins") or []) in ("", "own-ok")


def result_rows(xml: str) -> list[tuple[str, str]]:
    """The showcase search's result rows (one per "button_add_product", top to bottom): the longest name-like text and
    the price ("" when not readable) lying in each row's band. 24 Dec: the names were often unreadable here."""
    nodes = _tt_nodes(xml)
    adds = sorted((n for n in nodes if n["desc"] == "button_add_product"), key=lambda n: n["box"][1])
    mids = [(n["box"][1] + n["box"][3]) / 2 for n in adds]
    out = []
    for k, mid in enumerate(mids):
        lo = (mids[k - 1] + mid) / 2 if k else mid - 400
        hi = (mids[k + 1] + mid) / 2 if k + 1 < len(mids) else mid + 400
        band = [n for n in nodes if lo <= (n["box"][1] + n["box"][3]) / 2 < hi and "EditText" not in n["cls"] and n["desc"] != "button_add_product"]
        names = [n["text"] or n["desc"] for n in band if (n["text"] or n["desc"]) and "฿" not in (n["text"] or n["desc"]) and len(_norm_title(n["text"] or n["desc"])) >= 6]
        prices = [n["text"] or n["desc"] for n in band if "฿" in (n["text"] or n["desc"])]
        out.append((max(names, key=len) if names else "", prices[0] if prices else ""))
    return out


_TT_SEARCH_HEAD = ("ค้นหา", "Search", "ปิด", "Close", "ล้าง", "Clear", "ย้อนกลับ", "Back")
_TT_FILTERS = ("ตัวกรอง", "กรอง", "เกี่ยวข้อง", "ยอดขาย", "ขายดี", "ราคา", "ล่าสุด", "ใหม่", "Filter", "Relevance", "Sales", "Price", "Latest")


def search_head_bottom(nodes: list[dict], h: int) -> int:
    """The bottom of the search sheet's head: its search box, icons and filter row, read from the page (every phone).
    30 Dec 16:49 (918f92d4): the search box's own words "หม้ออบลมร้อนไฟฟ้า" at [252,690][1008,744] were taken as a product."""
    head = [n for n in nodes if n["box"][1] < h * 0.6 and (
        "EditText" in n["cls"] or n["text"] in _TT_SEARCH_HEAD or n["desc"] in _TT_SEARCH_HEAD
        or (len(n["text"] or n["desc"]) <= 14 and any(f in (n["text"] or n["desc"]) for f in _TT_FILTERS)))]
    # the search text sits on the same row as the search icon or box
    rows = [n["box"] for n in head]
    for n in nodes:
        mid = (n["box"][1] + n["box"][3]) / 2
        if any(r[1] <= mid <= r[3] for r in rows):
            rows.append(n["box"])
    return max((r[3] for r in rows), default=0)


def showcase_cards(xml: str, w: int, h: int) -> list[dict]:
    """The readable result cards of TikTok Shop's search sheet: each product name, the price shown under it and a point
    on the name to open it, top to bottom, left to right. 30 Dec 16:49: a card lies below the search box and filter row
    and has a price; the search box's or the filter row's words never count, nor typed text."""
    nodes = [n for n in _tt_nodes(xml) if n["desc"] != "แผ่นล่าง"]
    head = search_head_bottom(nodes, h)
    out = []
    for n in nodes:
        t = n["text"] or n["desc"]
        l, top, r, b = n["box"]
        if not t or "EditText" in n["cls"] or "฿" in t or len(_norm_title(t)) < 8 or top < head or b > h * 0.94:
            continue
        prices = [m for m in nodes if "฿" in (m["text"] or m["desc"]) and m["box"][0] < r and m["box"][2] > l
                  and b - 10 <= m["box"][1] <= b + 400]
        if not prices:
            continue
        price = min(prices, key=lambda m: m["box"][1])
        out.append({"name": t, "price": (price["text"] or price["desc"]).strip(), "at": ((l + r) // 2, (top + b) // 2)})
    out.sort(key=lambda c: (c["at"][1] // 200, c["at"][0]))
    return out


def _seen(name: str, price: str) -> str:
    return f"'{name[:60]}' {price or '(ราคาอ่านไม่ได้)'}"


def pdp_titles(xml: str, h: int) -> list[tuple[str, str]]:
    """Product titles on an opened product page that have a price within 400 px above or below them: (title, price)."""
    nodes = _tt_nodes(xml)
    out = []
    for n in nodes:
        t = n["text"] or n["desc"]
        if not t or "EditText" in n["cls"] or "฿" in t or len(_norm_title(t)) < 12 or n["box"][1] < h * 0.05:
            continue
        near = [m for m in nodes if "฿" in (m["text"] or m["desc"]) and abs(m["box"][1] - n["box"][1]) <= 400]
        if near:
            m = min(near, key=lambda m: abs(m["box"][1] - n["box"][1]))
            out.append((t, (m["text"] or m["desc"]).strip()))
    return out


def pdp_names(texts: list[str]) -> list[str]:
    """Product-like names read on an opened product page (long labels without a price)."""
    return [t for t in texts if "฿" not in t and len(_norm_title(t)) >= 12]


def tiktok_add_to_showcase(d, pkg: str, product: dict) -> None:
    """Open the product's TikTok Shop page in TikTok (signed in as the posting account) and press its "add to showcase"
    button when the product is not in this account's showcase yet. The basket check still guards the post.
    30 Dec 15:38 (lunarissie): the first search result was another product (the brand's food scale) and its green tick
    was taken as the clip's. Now the opened product must be the clip's product by the basket check's rules before a tick
    is trusted or anything is added; other results are tried; when only other products show, the post stops (Thai note
    names the product); when the product cannot be read, nothing is added (never a wrong product in the showcase)."""
    pid, url = product.get("tiktokId"), product.get("tiktokUrl")
    if not (pid or url):
        return
    title = product.get("title") or product.get("query") or ""
    # 23 Dec 17:57 (seen live): the showcase's "shop.tiktok.com/th/pdp/<id>" link opened TikTok Shop's search, not the
    # product. The product links TikTok itself shares ("/view/product/<id>") open the product page in the app.
    pdp = ["อยู่ในโชว์เคส", "โชว์เคส", "Showcase", "showcase", "ซื้อเลย", "Buy now", "เพิ่มลงรถเข็น", "Add to cart"]
    links = ([f"https://www.tiktok.com/view/product/{pid}", f"https://shop.tiktok.com/view/product/{pid}?region=TH&locale=th-TH"] if pid else []) + ([url] if url else [])
    # 23 Dec 19:12 (seen live): every product link opens TikTok Shop's search sheet with the product's name typed in;
    # the product is the first result card (top left). Open it from there.
    w, h = d.window_size()
    confirmed, others = None, []   # None: the opened product could not be read
    def opened_verdict() -> bool | None:
        """True: the page names the clip's product. False: it names another product (a title with its price beside it).
        None: nothing that can be told apart (30 Dec 16:49: not readable is never "another product")."""
        try:
            xml = d.dump_hierarchy()
        except Exception:
            return None
        names = pdp_names(_screen_texts(d))
        if any(showcase_name_ok(product, t) for t in names):
            return True
        titled = pdp_titles(xml, h)
        if not titled:
            return None
        others.append(_seen(*titled[0]))
        return False
    for i, link in enumerate(links[:1] + links[-1:] if len(links) > 1 else links):
        adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", link, "-p", pkg)
        time.sleep(random.uniform(8, 11))
        _dismiss_tiktok_prompts(d, pages=False)
        tiktok_close_shop_promo(d)
        snap(d, f"tt-sc-0-page{i}", picture=True)
        if d(description="แผ่นล่าง").exists or d(text="ค้นหา").exists or d(description="ค้นหา").exists:
            dump(d, "tiktok-sc-search")   # kept on the phone, to read the result cards later
            try:
                cards = showcase_cards(d.dump_hierarchy(), w, h)
            except Exception:
                cards = []
            if cards:
                good = [c for c in cards if showcase_name_ok(product, c["name"])]
                for c in cards[:6]:
                    if c not in good:
                        others.append(_seen(c["name"], c["price"])); log(f"TikTok: search result is another product: {_seen(c['name'], c['price'])}")
                if not good:
                    d.app_start(pkg, stop=True); time.sleep(random.uniform(6, 9)); _tiktok_clear_screen(d)
                    raise ShowcaseNoMatch(f"ค้นสินค้าใน TikTok Shop แล้วไม่เจอ '{title[:60]}' เจอแต่สินค้าอื่น ({'; '.join(others[:3])}) "
                                          "ไม่เพิ่มเข้าโชว์เคสและไม่โพสต์")
                points = [c["at"] for c in good[:2]]
            else:
                # the cards cannot be read: the first two (top row) are opened in turn and read on their own page
                points = [(w * 0.24, h * 0.56), (w * 0.74, h * 0.56)]
            for k, at in enumerate(points):
                if k:
                    d.press("back"); time.sleep(random.uniform(2, 3))
                human_pause(); d.click(*at); log(f"TikTok: opened search result {k + 1}")
                time.sleep(random.uniform(6, 9))
                snap(d, f"tt-sc-0b-pdp{i}{k}", picture=True)
                verdict = opened_verdict()
                if verdict is None and cards:
                    verdict = True   # opened from a card whose name is the clip's product
                if verdict is not False:
                    confirmed = verdict; break
                log(f"TikTok: opened result {k + 1} is another product: {others[-1]}")
                confirmed = False
            if confirmed is False:
                d.app_start(pkg, stop=True); time.sleep(random.uniform(6, 9)); _tiktok_clear_screen(d)
                raise ShowcaseNoMatch(f"ค้นสินค้าใน TikTok Shop แล้วไม่เจอ '{title[:60]}' เจอแต่สินค้าอื่น ({'; '.join(others[:3])}) "
                                      "ไม่เพิ่มเข้าโชว์เคสและไม่โพสต์")
            if confirmed is None:
                log("TikTok: the opened product cannot be read, so its tick is not trusted and nothing is added "
                    "(the basket check still decides)")
                break
            # 23 Dec 19:45 (seen live, picture): the product page opens, unreadable to the screen reader; the
            # affiliate panel ("ขายดีที่สุด #… รับ ฿… ต่อชิ้น") sits folded at the bottom with a ^ handle. Unfold it.
            # 23 Dec 21:41 (picture): the ^ handle sits at 46 % across, 77 % down; drag the panel up from it too.
            # 30 Dec 01:30 (lunarissie, Madame Fin): on an account TikTok shows the buyer's page to (no affiliate panel, the
            # red "ซื้อเลย" at the bottom) nothing is unfolded or tapped by place: the step stops with the reason.
            # 31 Dec 13:04 (lunarissie, read by hand): the folded panel has no words; only its "^" ("เพิ่มขึ้น", mid-screen,
            # beside "ปิด") is readable. It is unfolded by tapping that node, never by place, then the add is done by the
            # named "เพิ่มในโชว์เคส" button only (never the place 0.5w, 0.893h: with the panel folded that is "ซื้อเลย").
            if not affiliate_panel(d):
                snap(d, "tt-sc-no-panel", picture=True)
                dump(d, "tt-sc-no-panel")  # 31 Dec (rosierachel._): the page's read too, kept with its picture
                raise ShowcaseNoPanel(f"บัญชีนี้เปิด '{title[:50]}' เป็นหน้าผู้ซื้อ ไม่มีแผงนายหน้า (เพิ่มในโชว์เคส) "
                                      "ไม่ได้เพิ่มเข้าโชว์เคส ไม่ได้แตะอะไรบนหน้านั้น")
            if not panel_unfolded(_dump(d)):
                handle = panel_handle(_dump(d), w, h)
                if handle is None:
                    snap(d, "tt-sc-no-handle", picture=True)
                    dump(d, "tt-sc-no-handle")
                    raise ShowcaseNoPanel(f"หน้าสินค้า '{title[:50]}' มีแผงนายหน้าแต่หาปุ่มกางแผง (^) ไม่เจอ ไม่ได้แตะอะไร")
                human_pause(); d.click(*handle); log(f"TikTok: unfolded the affiliate panel by its ^ at {handle}")
                end_at = time.time() + 8
                while time.time() < end_at and not panel_unfolded(_dump(d)):
                    time.sleep(1)
                if not panel_unfolded(_dump(d)):
                    snap(d, "tt-sc-not-unfolded", picture=True)
                    dump(d, "tt-sc-not-unfolded")
                    raise ShowcaseNoPanel(f"กดกางแผงนายหน้าของ '{title[:50]}' แล้วแผงไม่กางออก ไม่ได้เพิ่มเข้าโชว์เคส")
            snap(d, "tt-sc-0c-panel", picture=True)
            add = showcase_add_button(_dump(d))
            if add is None:
                seen = [n["label"] for n in _tap_nodes(_dump(d)) if n["label"]][:12]
                log(f"TikTok: no named add-to-showcase button; read: {seen}")
                raise ShowcaseNoPanel(f"แผงนายหน้าของ '{title[:50]}' ไม่มีปุ่ม 'เพิ่มในโชว์เคส' ให้อ่าน ไม่ได้แตะอะไร")
            label, at, done = add
            log(f"TikTok: add-to-showcase button reads '{label[:60]}'")
            if done:
                log("TikTok: the clip's product is already in this account's showcase (its button says so)")
            else:
                human_pause(); d.click(*at); time.sleep(random.uniform(3, 5))
                refused_now = refusal_shown(d, wait=6)
                if refused_now:
                    snap(d, "tt-sc-refused-box", picture=True)
                    d.app_start(pkg, stop=True); time.sleep(random.uniform(6, 9))
                    _tiktok_clear_screen(d)
                    raise TikTokUnavailable(refused_now)
                if d(textContains="ส่งไปยัง").exists or d(descriptionContains="ส่งไปยัง").exists:
                    d.press("back"); time.sleep(1.5)
                showcase_confirm(d)
                time.sleep(2)
                snap(d, "tt-sc-0d-tapped", picture=True)
                after = showcase_add_button(_dump(d))
                log("TikTok: add-to-showcase pressed; " + (f"now reads '{after[0][:40]}'" if after else "its button is gone"))
            break
        if any(d(textContains=t).exists or d(descriptionContains=t).exists for t in pdp):
            # the page of the product's own id; when its name can be read it must be the clip's product too
            confirmed = opened_verdict()
            confirmed = True if confirmed is None else confirmed
            log(f"TikTok: product page open ({link.split('/')[2]})"); break
        if any(d(textContains=t).exists or d(descriptionContains=t).exists for t in ["ซื้อเลย", "Buy now", "เพิ่มลงรถเข็น", "หยิบใส่รถเข็น"]):
            confirmed = True
            break
        d.press("back"); time.sleep(1.5)
    if confirmed is False:
        d.app_start(pkg, stop=True); time.sleep(random.uniform(6, 9)); _tiktok_clear_screen(d)
        raise ShowcaseNoMatch(f"หน้าสินค้าที่เปิดไม่ใช่ '{title[:60]}' (เจอ {'; '.join(others[:3])}) ไม่เพิ่มเข้าโชว์เคสและไม่โพสต์")
    added = ["อยู่ในโชว์เคสแล้ว", "ในโชว์เคสแล้ว", "เพิ่มในโชว์เคสแล้ว", "เพิ่มลงโชว์เคสแล้ว", "Added to showcase", "In showcase"]
    if not confirmed:
        pass
    elif any(d(textContains=t).exists or d(descriptionContains=t).exists for t in added):
        log("TikTok: the clip's product is already in this account's showcase")
    else:
        buttons = ["เพิ่มลงในโชว์เคส", "เพิ่มลงโชว์เคส", "เพิ่มไปยังโชว์เคส", "เพิ่มในโชว์เคส", "เพิ่มเข้าโชว์เคส", "Add to showcase", "Add to Showcase"]
        hit = None
        for _ in range(2):
            for t in buttons:
                for sel in (d(text=t), d(description=t), d(textContains=t), d(descriptionContains=t)):
                    if sel.exists:
                        hit = sel; break
                if hit is not None:
                    break
            if hit is not None or not reader_blind(d):
                break
            restart_reader(d); time.sleep(2)
        if hit is None:
            log("TikTok: no add-to-showcase button on the product page")
        else:
            human_pause(); hit[0].click(); log("TikTok: added the product to this account's showcase")
            # 29 Dec 20:41 (Lunio pillow bef71963/eff7d5ac: "สินค้าไม่พร้อมจำหน่าย · สินค้านี้มีข้อจำกัดโปรโมชั่นแบบชั่วคราว …"
            # with "รับทราบ"): the refusal box is read right after the tap, before anything else is tapped.
            refused_now = refusal_shown(d, wait=6)
            if refused_now:
                snap(d, "tt-sc-refused-box", picture=True)
                d.app_start(pkg, stop=True); time.sleep(random.uniform(6, 9))
                _tiktok_clear_screen(d)
                raise TikTokUnavailable(refused_now)
            # a confirmation sheet may follow
            showcase_confirm(d)
            time.sleep(2)
        snap(d, "tt-sc-1-after", picture=True)
    # 27 Dec (ECOgarden table: "สินค้าไม่พร้อมจำหน่าย: ไม่สามารถเพิ่มสินค้านี้ได้ …", "ไม่มีสิทธิ์ในการรับค่าคอมมิชชั่น"): TikTok
    # will not let this account sell it; the post then found another shop's table by name. Such a product is not posted.
    refused = refusal_shown(d, wait=0)
    d.app_start(pkg, stop=True); time.sleep(random.uniform(6, 9))
    _tiktok_clear_screen(d)
    if refused:
        raise TikTokUnavailable(refused)


_TT_REFUSED = ("ไม่สามารถเพิ่มสินค้านี้ได้", "สินค้าไม่พร้อมจำหน่าย", "ไม่มีสิทธิ์ในการรับค่าคอมมิชชั่น", "ไม่มีสิทธิ์รับค่าคอมมิชชั่น", "can't be added", "not eligible for commission",
               "ข้อจำกัดโปรโมชั่น", "ข้อจำกัดโปรโมชัน", "เพื่อเลือกสินค้าอื่น", "promotion restriction", "temporarily restricted")


def refusal_shown(d, wait: float = 6) -> str:
    """29 Dec 20:41: TikTok's refusal box after "เพิ่มในโชว์เคส", read for up to `wait` seconds from the screen's own
    words (text and descriptions). Says which words were seen ("" for none)."""
    end = time.time() + wait
    while True:
        try:
            words = " ".join(n["text"] + " " + n["desc"] for n in _nodes(d.dump_hierarchy()))
        except Exception:
            words = ""
        hit = next((t for t in _TT_REFUSED if t in words), "")
        if hit:
            limit = "ข้อจำกัดโปรโมชั่น" in words or "ข้อจำกัดโปรโมชัน" in words
            return f"{hit}{' · มีข้อจำกัดโปรโมชั่นชั่วคราว' if limit and hit not in ('ข้อจำกัดโปรโมชั่น', 'ข้อจำกัดโปรโมชัน') else ''}"
        if time.time() >= end:
            return ""
        time.sleep(1.5)


class TikTokUnavailable(Exception):
    """TikTok refused the product for this account (not for sale here, or no commission)."""


# 30 Dec 10:39 (Lunio pillow on lunarissie, app 0.22): after the refusal box the product's shop page opened; its name was
# read as the clip's and "product added as basket" was logged. A shop page is never the post screen.
_TT_SHOP_PAGE = ("ซื้อเลย", "Buy now", "เพิ่มลงรถเข็น", "Add to cart", "แฟลชเซลในร้านค้า", "จัดส่งวันถัดไป")


def _screen_words(d) -> str:
    """The screen's own words, without what is typed in a text box (our caption may say "ซื้อเลย")."""
    try:
        return " ".join(n["text"] + " " + n["desc"] for n in _tt_nodes(d.dump_hierarchy()) if "EditText" not in n["cls"])
    except Exception:
        return ""


def tiktok_shop_page(d, words: str | None = None) -> bool:
    """True when a product's shop page (with its buy button) is showing."""
    words = _screen_words(d) if words is None else words
    return any(t in words for t in _TT_SHOP_PAGE)


def tiktok_post_screen(d, words: str | None = None) -> bool:
    """30 Dec: TikTok's post screen, read from its own words: the caption box or "เพิ่มลิงก์" with the Post button, and no
    buy button anywhere. An unreadable screen is not the post screen."""
    words = _screen_words(d) if words is None else words
    if not words.strip() or tiktok_shop_page(d, words):
        return False
    has_post = d(text="โพสต์", className="android.widget.Button").exists or d(text="Post", className="android.widget.Button").exists
    return has_post and (d(className="android.widget.EditText").exists or "เพิ่มลิงก์" in words or "Add link" in words)


def tiktok_add_product(d, product: dict, fail) -> None:
    """16 Dec (Lucky): pin the clip's product as the basket: Add link → Products → search the showcase → Add → confirm."""
    if not (product.get("tiktokId") or product.get("title")):
        return
    w, h = d.window_size()
    snap(d, "tt-prod-0-post")
    if not tap_exact(d, ["เพิ่มลิงก์", "Add link", "เพิ่มสินค้า", "Add product", "ลิงก์", "Link"], timeout=6):
        d.swipe(w * 0.5, h * 0.7, w * 0.5, h * 0.4, duration=0.3); time.sleep(1)
        if not tap_exact(d, ["เพิ่มลิงก์", "Add link", "เพิ่มสินค้า", "Add product", "ลิงก์", "Link"], timeout=6):
            fail("prod-link", "หาปุ่มเพิ่มลิงก์ (ปักตะกร้า) ไม่เจอ")
    human_pause("long"); snap(d, "tt-prod-1-link")
    tap_exact(d, ["สินค้า", "Products", "Product", "โชว์เคส", "Showcase"], timeout=6)
    human_pause("long"); snap(d, "tt-prod-2-products")
    title = product.get("title") or product.get("query") or ""
    # 24 Dec 01:27 (seen: wanted "Duchess CM5810B เครื่องชงกาแฟ", got "Duchess - เครื่องชงกาแฟสด รุ่น"): the showcase search
    # can list a look-alike of the same brand first, and the result names cannot be read. When the picked product is
    # another one, go back to the results and try the next one (up to the third) before giving up.
    class _Other(Exception):
        def __init__(self, name, msg):
            super().__init__(msg); self.name = name
    def other(name, msg):
        raise _Other(name, msg)
    shared, twins = (True if product.get("sharedStart") else (product.get("otherStarts") or [])), product.get("twins") or []
    seen_rows: dict[int, tuple[str, str]] = {}   # result number -> (name, price) read on the results list
    def choose(pick):
        for _ in range(3):
            if d(description="button_add_product").exists:
                break
            d.press("back"); time.sleep(2)
        try:
            for j, row in enumerate(result_rows(d.dump_hierarchy())):
                seen_rows.setdefault(j, row)
        except Exception:
            pass
        adds = d(description="button_add_product")
        rows = sorted((adds[i] for i in range(adds.count)), key=lambda e: e.info["bounds"]["top"])
        if len(rows) <= pick:
            return False
        human_pause(); rows[pick].click(); log(f"TikTok: trying result {pick + 1}"); human_pause("long")
        return True
    # 28 Dec 17:40: the shop's other listing of the very same product (same size, count and model) is taken only when
    # the clip's own listing is not among the first three results.
    verified, last, twin_pick, done = False, "", None, False
    refused_seen: list[tuple[int, str]] = []   # (result number, name read on its name page)
    for pick in range(3):
        if pick == 0:
            search_and_pick(d, product.get("query") or title, ["button_add_product", " เพิ่ม", "เพิ่ม", "Add"], "tt-prod-3", fail)
        elif not choose(pick):
            break
        confirm_add_product_dialog(d)
        time.sleep(random.uniform(3, 5)); snap(d, f"tt-prod-4-name{pick}")
        # 30 Dec 10:24 / 10:39 (Anchi bicycle, Lunio pillow): TikTok's refusal box ("สินค้าไม่พร้อมจำหน่าย …") and, behind
        # it, the shop page's "no commission" line: a refusal, never a pick.
        refused = refusal_shown(d, wait=3)
        if refused:
            snap(d, "tt-prod-refused", picture=True)
            raise TikTokUnavailable(refused)
        if tiktok_shop_page(d):
            # 30 Dec 11:13: the shop page opens when TikTok's refusal box was tapped: the same refusal.
            snap(d, "tt-prod-shop-page", picture=True)
            raise TikTokUnavailable("กดเพิ่มสินค้าแล้วเปิดหน้าร้านค้าแทนหน้าโพสต์")
        try:
            verified = verify_tiktok_product(d, title, other, shared, twins); done = True
            break
        except _Other as e:
            # 30 Dec (c801815d): each refused result's name and price are logged, not only the last one's.
            seen = next(iter(_screen_texts(d)), "")
            refused_seen.append((pick, seen))
            row = seen_rows.get(pick, ("", ""))
            last = str(e); log(f"TikTok: result {pick + 1} is another product: {_seen(seen or row[0], row[1])}")
            snap(d, f"tt-prod-wrong{pick}", picture=True)
            if e.name == "prod-twin-ok" and twin_pick is None:
                twin_pick = pick
    if not done and twin_pick is not None and choose(twin_pick):
        confirm_add_product_dialog(d)
        time.sleep(random.uniform(3, 5)); snap(d, "tt-prod-4-twin")
        verified, done = verify_tiktok_product(d, title, fail, shared, twins, accept_twin=True), True
    if not done:
        if refused_seen:
            told = "; ".join(f"{k + 1} {_seen(nm or seen_rows.get(k, ('', ''))[0], seen_rows.get(k, ('', ''))[1])}" for k, nm in refused_seen)
            log(f"TikTok: refused results: {told}")
            last = f"{last} · ผลที่ดูแล้ว: {told}"
        fail("prod-wrong", last)
    typed = ""
    # 16 Dec (seen on the phone): a name screen opens with the keyboard up; its "เพิ่ม" button
    # (description "edit_anchor_add_button") sits at the bottom, under the keyboard.
    def name_box():
        for sel in (d(descriptionContains="edit_anchor_name_input"), d(resourceIdMatches=".*edit_anchor_name_input"), d(className="android.widget.EditText")):
            if sel.exists:
                return sel
        return None
    def name_now() -> str:
        box = name_box()
        try:
            return (box.get_text() or "").strip() if box is not None else ""
        except Exception:
            return ""
    named = name_now()   # the name read and checked above (verify_tiktok_product)
    addb = d(descriptionContains="edit_anchor_add_button")
    # 30 Dec 16:0x (916f69fe): the button existed under the keyboard (visible-to-user="false") and the tap hit the space
    # bar. The keyboard is hidden whenever it is up (Back only then), and the button read again.
    keyboard_down(d)
    # 22 Dec 21:56 / 22:53 (seen live: "SOARFLY คูปอง 350฿ ลู่วิ่ง ลูว", its "เพิ่ม" greyed out "disabled"): TikTok refuses
    # some prefilled names (symbols such as ฿, words such as คูปอง, too long). Type a plain short name, then add.
    # 30 Dec (Cheerlux practice): the name shown on the video is always ours, the brand and model
    # (tiktok_video_name), never TikTok's prefill (the listing's first 30 letters, promo tag and a cut model).
    disabled = addb.wait(timeout=5) and "disabled" in (addb.info.get("contentDescription") or "")
    want_name = tiktok_video_name(title) or (tiktok_anchor_name(title) if disabled else "")
    if want_name and (disabled or _norm_title(want_name) != _norm_title(named)):
        box = name_box()
        if box is not None:
            typed = want_name
            box.click(); human_pause(); d.send_keys(typed, clear=True); human_pause()
            log(f"TikTok: product name shortened to '{typed}'"); snap(d, "tt-prod-4b-name")
            keyboard_down(d)
    still_open = lambda: d(descriptionContains="button_add_product").exists or d(descriptionContains="edit_anchor_name_input").exists \
        or d(resourceIdMatches=".*edit_anchor_name_input").exists or d(descriptionContains="edit_anchor_add_button").exists
    if addb.wait(timeout=5):
        why = clear_to_tap(d, addb)
        if why:
            snap(d, "tt-prod-5-covered", picture=True)
            fail("prod-confirm", f"ปุ่มเพิ่มบนหน้าเปลี่ยนชื่อสินค้า{why} ไม่ได้กด ไม่โพสต์")
        # the name must still be the one checked (or the one typed): a stray tap or key may have changed it
        want, now = typed or named, name_now()
        if want and now and _norm_title(now) != _norm_title(want):
            snap(d, "tt-prod-5-name-changed", picture=True)
            fail("prod-name-changed", f"ชื่อสินค้าในช่องเปลี่ยนไปเป็น '{now[:40]}' (ควรเป็น '{want[:40]}') ไม่กดยืนยัน ไม่โพสต์")
        human_pause(); addb.click()
    else:
        keyboard_down(d)
        tap_exact(d, ["เพิ่ม", "Add", "เสร็จ", "Done", "ยืนยัน", "Confirm", "บันทึก", "Save"], timeout=6)
    end = time.time() + random.uniform(6, 8)
    while still_open() and time.time() < end:
        time.sleep(1.5)
    snap(d, "tt-prod-5-after")
    if not still_open() and reader_blind(d):
        restart_reader(d)   # 30 Dec 16:49: a blind read is not a closed page
    if still_open():
        fail("prod-confirm", "ยืนยันสินค้าไม่สำเร็จ ยังค้างหน้าเลือกสินค้า")
    if reader_blind(d):
        log("TikTok: the screen cannot be read after the add tap; the basket is checked on the post screen")
        verified = False
    else:
        log("TikTok: product name confirmed (the name page closed)")
    snap(d, "tt-prod-6-post")
    refused = refusal_shown(d, wait=0)
    if refused:
        raise TikTokUnavailable(refused)
    if not verified:
        tiktok_anchor_check(d, [title] + ([typed] if typed else []), fail)
    # 30 Dec: "added" only on the post screen with the basket showing (a shop page's name is not a basket).
    for attempt in range(3):
        if attempt:
            time.sleep(2); restart_reader(d)
        if tiktok_shop_page(d):
            fail("prod-shop-page", "หน้าจอเป็นหน้าร้านค้า ไม่ใช่หน้าโพสต์ ไม่โพสต์")
        if tiktok_post_screen(d) and tiktok_anchor_labels(d, [title] + ([typed] if typed else [])):
            break
    else:
        fail("prod-unseen", "ไม่เห็นตะกร้าสินค้าบนหน้าโพสต์ ไม่โพสต์เพื่อกันโพสต์โดยไม่มีตะกร้า")
    log("TikTok: product added as basket")


def _tt_nodes(xml: str) -> list[dict]:
    """Every element with its text, description, class, id and box (left, top, right, bottom)."""
    out = []
    for m in re.finditer(r"<node ([^>]*)>", xml):
        a = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(1)))
        b = re.match(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]", a.get("bounds", ""))
        if b:
            out.append({"text": html.unescape(a.get("text", "")).strip(), "desc": html.unescape(a.get("content-desc", "")).strip(),
                        "cls": a.get("class", ""), "rid": a.get("resource-id", ""), "box": tuple(int(x) for x in b.groups())})
    return out


_TT_CHIP_CLOSE = ("ปิด", "Close", "ลบ", "Remove")


# 30 Dec (14 Dec dumps of the older layout): rows under "เพิ่มลิงก์" that are never a basket.
_TT_NOT_BASKET = ("ทุกคนสามารถดูโพสต์นี้ได้", "ตัวเลือกเพิ่มเติม", "การเผยแพร่เนื้อหาและโฆษณา", "แชร์", "เพิ่มเติม", "ตำแหน่งที่ตั้ง",
                  "ความเป็นส่วนตัว", "ใครดูได้บ้าง", "อนุญาตให้แสดงความคิดเห็น", "ร่าง", "โพสต์", "ลิงก์", "เพิ่มลิงก์")


def anchor_labels_from(xml: str, names: list[str] | None = None) -> list[str]:
    """The basket product's label on the post screen, never the caption.
    Older TikTok: the texts under the "เพิ่มลิงก์" row (or an id ending in /col).
    30 Dec (TikTok 48.4.2 on the OPPO, practice 0.24, Madame Fin): the row reads "ลิงก์" and the basket is a chip right
    under it with its own close (x) icon on the same line. Only such a chip counts: the rows further down ("การเผยแพร่
    เนื้อหาและโฆษณา", "แชร์") have no close icon, so a post screen without a basket gives nothing."""
    out = []
    try:
        nodes = _tt_nodes(xml)
        closes = [n for n in nodes if n["desc"] in _TT_CHIP_CLOSE or n["text"] in _TT_CHIP_CLOSE]
        def has_close(n):
            l, t, r, b = n["box"]; mid = (t + b) / 2
            return any(c["box"][0] >= r - 10 and c["box"][1] <= mid <= c["box"][3] and c["box"][0] - r <= 120 for c in closes)
        old = next((n for n in nodes if "เพิ่มลิงก์" in (n["text"], n["desc"])), None)
        if old is not None or any(n["rid"].endswith("/col") for n in nodes):
            # 30 Dec (older layout): only a text that names the picked product or carries the close icon is a basket;
            # known rows, keyboard keys and short scraps never count. Anything else reads as no basket (the post stops).
            for n in nodes:
                t = n["text"]
                if not t or "EditText" in n["cls"] or t in _TT_NOT_BASKET or len(re.sub(r"[\W\d_]+", "", t)) < 4:
                    continue
                top = n["box"][1]
                if not (n["rid"].endswith("/col") or (old is not None and old["box"][3] <= top <= old["box"][3] + 320)):
                    continue
                if has_close(n) or any(nm and titles_match(nm, t) for nm in (names or [])):
                    out.append(t)
            return out
        row = next((n for n in nodes if "ลิงก์" in (n["text"], n["desc"])), None)
        if row is None:
            return []
        for n in nodes:
            if not n["text"] or "EditText" in n["cls"] or n is row or n["text"] in _TT_CHIP_CLOSE:
                continue
            l, t, r, b = n["box"]
            if not (row["box"][3] <= t <= row["box"][3] + 120):
                continue
            if has_close(n):
                out.append(n["text"])
    except Exception:
        pass
    return out


def tiktok_anchor_labels(d, names: list[str] | None = None) -> list[str]:
    """The basket product's label on the post screen (see anchor_labels_from)."""
    try:
        return anchor_labels_from(d.dump_hierarchy(), names)
    except Exception:
        return []


def tiktok_anchor_check(d, names: list[str], fail) -> None:
    """22 Dec: when the name screen could not be read, check the added product on the post screen before posting."""
    labels = []
    for attempt in range(3):
        if attempt:
            time.sleep(2); restart_reader(d)
        labels = tiktok_anchor_labels(d, names)
        if any(titles_match(n, l) and pin_confirmed(names[0], l) != "wrong" and (n != names[0] or pin_confirmed(n, l) == "right") for n in names if n for l in labels):
            log("TikTok: the basket on the post screen is the clip's product"); return
        if labels:
            break
    if not labels:
        fail("prod-unread", "อ่านชื่อสินค้าในตะกร้าไม่ได้ ไม่โพสต์เพื่อกันปักตะกร้าผิด ลองใหม่อีกครั้ง")
    fail("prod-wrong", f"สินค้าที่ได้จากโชว์เคสไม่ตรงกับคลิป ไม่โพสต์ (ต้องการ '{names[0][:40]}' แต่เจอ '{labels[0][:40]}'; "
                       f"สินค้านี้อาจไม่มีในโชว์เคสของบัญชีนี้)")


def tiktok_anchor_name(title: str, limit: int = 25) -> str:
    """A basket name TikTok accepts: letters, digits and spaces only, no coupon or price words, at most `limit` characters."""
    t = re.sub(r"[【\[(（].*?[】\])）]", " ", title)
    t = re.sub(r"คูปอง\s*\S*|ส่วนลด\s*\S*|ขายดีอันดับ\s*\d*|ของแท้\s*\d*%?|\d+\s*฿|฿\s*\d+", " ", t)
    t = re.sub(r"[^\w\s\u0E00-\u0E7F-]", " ", t)
    words, out = t.split(), ""
    for w in words:
        nxt = f"{out} {w}".strip()
        if len(nxt) > limit:
            break
        out = nxt
    return out or (words[0][:limit] if words else "")


# Latin words in a Thai title that name what it is or does, not its line ("Organic", "Bluetooth").
_LINE_NOT = set("organic bluetooth power bank hair dryer speed high body scale cleaner vacuum dynamic microphone front open laptop webcam auto focus projector "
                "full massage foot smart eye massager electric toothbrush spray parfum perfume twisting board aroma reed diffuser wifi type".split())
_VARIANT = {"pro", "max", "plus", "ultra", "mini", "lite", "se", "air", "neo", "prime", "s", "x"}


# 30 Dec (Madame Fin practice: the video said "NEW Package Madame"): sales words before the name, never part of it.
_LEAD_PROMO = re.compile(r"^(?:\s*(?:\*[^*]{0,12}\*|new\s+package|new|hot|package|ของแท้\S*|พร้อมส่ง\S*|ส่งด่วน\S*|ส่งฟรี|ส่ง\s*\d+(?:\s*มค\.?\s*\d+)?"
                         r"|สินค้าใหม่\S*|ใหม่|สีใหม่|รุ่นใหม่ล่าสุด|อัปเกรด|โปร\S*|ซื้อ\s*\d+\s*แถม\s*\d+|\d+\s*แถม\s*\d+|\d+(?:[.,]\d+)?\s*(?:g|ml|kg)|[\d.]+(?=\s))(?![A-Za-z0-9])[\s!.,:|-]*)+", re.I)
# Words that are no product name: amounts with units, materials ("PP100%"), standards ("GB/T20808"), camera specs.
_NOT_VIDEO_NAME = re.compile(r"(?<![A-Za-z0-9])(?:\w+%|gb\s*/\s*t\s*\d+|hd\d+mp|\d+(?:[.,]\d+)?\s*(?:ml|l|g|kg|mah|w|oz)(?:\s*/\s*\d+(?:[.,]\d+)?\s*(?:ml|l|g|kg)?)?)(?![A-Za-z0-9])", re.I)


def video_name_source(title: str) -> str:
    """The listing's name with formatting marks ("**"), shop tags in 《》 and leading sales words taken away, and a
    word's apostrophe kept inside it ("MAPLE'S" → "MAPLES")."""
    t = re.sub(r"《[^》]*》", " ", title or "")
    t = re.sub(r"[*_`~#]+", " ", t) if t.count("*") >= 2 or "**" in t else t
    t = re.sub(r"(?<=[A-Za-z])['’](?=[A-Za-z])", "", t)
    t = re.sub(r"[【\[(（][^】\])）]*[】\])）]", " ", t)
    t = re.sub(r"(?<=[\u0E00-\u0E7F])(?=[A-Za-z])|(?<=[A-Za-z])(?=[\u0E00-\u0E7F])", " ", t)
    t = re.sub(r"โปรโมชั่น\S*", " ", t)
    return _LEAD_PROMO.sub("", t.strip()).strip()


def _brand_run(clean: str) -> list[str]:
    """The Latin words the name starts with ("Madame Fin", "PUMA Caven Mix"), whole, at most 30 letters."""
    run: list[str] = []
    for w in clean.split():
        number = len(run) >= 2 and re.fullmatch(r"\d{1,2}", w)  # "MX Master 4", "Soundcore Space 2"
        if not (re.fullmatch(r"[A-Za-z][A-Za-z0-9&.+-]*", w) or number) or len(" ".join(run + [w])) > 30:
            break
        run.append(w)
        if number:
            break
    return run


def tiktok_video_name(title: str, limit: int = 20) -> str:
    """30 Dec (Cheerlux practice: the video showed "[12.12 ดีลสุดพิเศษ]Cheerlux C1", 30 of 30 letters, an ended deal and
    a cut model): the product name shown on the video is the brand and model ("Cheerlux C10NE Pro"), never a promo tag
    in brackets and never cut inside a word. Without a brand and model: the cleaned title, cut at a whole word (TikTok
    suggests about 20 letters, it takes 30).
    30 Dec (Madame Fin: "NEW Package Madame"): sales words before the name go, and a brand of more than one word is never
    cut ("Madame Fin"); with no model, a line name in Latin letters soon after it is added ("Madame Fin Glam",
    "KULTHIRA Clover")."""
    source = video_name_source(title)
    clean = tiktok_anchor_name(_NOT_VIDEO_NAME.sub(" ", source), 200)
    brand, models = _brand_whole(clean), _models_of(clean)
    if brand and models:
        words, model = clean.split(), models[0]
        at = next((i for i, w in enumerate(words) if w.strip(".+-") == model), -1)
        name = f"{brand} {model}"
        if at >= 0:
            for w in words[at + 1:]:
                if w.lower() not in _VARIANT or len(f"{name} {w}") > 30:
                    break
                name = f"{name} {w}"
        if model.lower() in brand.lower():
            name = brand
        if len(name) <= 30:
            return name
    run = _brand_run(clean)
    if run and not models:
        words = clean.split()
        rest = words[len(run):]
        if len(run) <= 2 and rest and re.search(r"[\u0E00-\u0E7F]", rest[0]):
            head, n = [], 0
            for w in rest:
                n += len(w) + 1
                if n > 41:
                    break
                head.append(w)
            line = next((w for w in head if (re.fullmatch(r"[A-Z][a-z]{2,}", w) or re.fullmatch(r"[A-Z]{4,}", w))
                         and w.lower() not in _COMMON_WORDS and w.lower() not in _LINE_NOT), None)
            if line and len(f"{' '.join(run)} {line}") <= 30:
                run = run + [line]
        # More than the brand alone ("HAN RIVER" alone says less than the old name with what it is).
        if len(run) >= 2 and " ".join(run) != _brand_whole(clean):
            return " ".join(run)
    clean = tiktok_anchor_name(source, 200)  # what it is, with its size, as before
    out = tiktok_anchor_name(clean, limit)
    return out if len(out) >= 12 else tiktok_anchor_name(clean, 30)


def _norm_title(t: str) -> str:
    import unicodedata
    return "".join(c for c in unicodedata.normalize("NFKC", t).lower() if c.isalnum())


def titles_match(expected: str, shown: str) -> bool:
    """True when a product title shown on the phone (often cut short) is the expected product."""
    from difflib import SequenceMatcher
    a, b = _norm_title(expected), _norm_title(shown)
    n = min(len(a), len(b), 30)
    if n < 8:
        return False
    return a[:n] == b[:n] or SequenceMatcher(None, a[:n], b[:n]).ratio() >= 0.8


def _screen_texts(d) -> list[str]:
    """Readable labels of the app itself: not the status bar, the navigation bar or the keyboard."""
    out = []
    try:
        h = d.window_size()[1]
        for m in re.finditer(r'<node [^>]*?text="([^"]*)"[^>]*?resource-id="([^"]*)"[^>]*?package="([^"]*)"[^>]*?content-desc="([^"]*)"[^>]*?bounds="\[\d+,(\d+)\]', d.dump_hierarchy()):
            top, pkg = int(m.group(5)), m.group(3)
            if top < h * 0.05 or top >= h * 0.94 or "inputmethod" in pkg or "keyboard" in pkg or pkg == "com.android.systemui":
                continue
            for t in (m.group(1), m.group(4)):
                t = html.unescape(t).strip()
                if len(t) >= 8:
                    out.append(t)
    except Exception:
        pass
    return out


def _raw(t: str) -> str:
    import unicodedata
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", t or "")).strip()


def raw_cut(title: str, shown: str, shared=False) -> bool:
    """28 Dec 15:59 (ff93a834, ปิ๊งปิ๊ง: the box showed "[ 1 ห่อ 30 ซอง ] ปิ๊งปิ๊ง กรีน", the clip's own title cut at 30
    letters, but without marks and brackets only 15 letters were left to compare): the box's own text, 25 letters or
    more, that the clip's title starts with exactly. Not when another showcase product's name starts the same way
    (shared: True when the web could not tell, else the starts of other showcase names that begin like this one)."""
    box = _raw(shown).rstrip("…. ")
    if shared is True or len(box) < 25 or not _raw(title).startswith(box):
        return False
    return not any(_raw(o).startswith(box) for o in (shared or []))


_AMOUNT_UNITS = (("kg", r"kg|กก\.?|กิโลกรัม|กิโล"), ("g", r"g|กรัม|gram"), ("ml", r"ml|มล\.?|มิลลิลิตร"), ("l", r"l|ลิตร|litre|liter"),
                 ("pc", r"ชิ้น|pcs?|pieces?"), ("bag", r"ถุง|ห่อ|ซอง|sachets?|bags?"), ("pack", r"แพ็ค|แพค|packs?|กล่อง|box(?:es)?"),
                 ("bottle", r"ขวด|กระปุก|bottles?|jars?|หลอด|tubes?"), ("tab", r"เม็ด|แคปซูล|capsules?|tablets?"), ("in", r"นิ้ว|inch(?:es)?|in"),
                 ("cm", r"cm|ซม\.?|เซนติเมตร|เซน"), ("mm", r"mm|มม\.?"), ("w", r"w|วัตต์|watts?"), ("mah", r"mah"), ("roll", r"ม้วน|rolls?"),
                 ("pair", r"คู่|pairs?"), ("btu", r"btu"), ("q", r"คิว|q"))


def _amounts(t: str) -> set:
    """28 Dec 17:40: sizes, weights and counts a name states ("4.5/5.5 kg" is 4.5 kg and 5.5 kg, "2 ถุง", "x2"), as
    (number, unit) pairs. Used only to tell a shop's listings of one product apart (another size or pack count).
    28 Dec 18:00 (the phone thread's check of 1,995 names): "7,000 g" is 7000 g but "20,25,31 นิ้ว" is three sizes;
    "2 In 1" is no size; a count of 1 ("1ชิ้น") is what a name without a count means too (KATHY LIP DUO); "Gen 2" counts."""
    import unicodedata
    text = unicodedata.normalize("NFKC", t or "").lower()
    text = re.sub(r"(?<=\d),(?=\d{3}(?!\d))", "", text)
    text = re.sub(r"(?<=\d)\s*,\s*(?=\d)", "/", text)
    text = re.sub(r"(?<![a-z0-9])\d+\s*in\s*\d+(?![0-9])", " ", text)
    out = set()
    for key, units in _AMOUNT_UNITS:
        for m in re.finditer(r"(\d+(?:\.\d+)?(?:\s*/\s*\d+(?:\.\d+)?)*)\s*(?:" + units + r")(?![a-z0-9])", text):
            for n in re.split(r"\s*/\s*", m.group(1)):
                out.add((float(n), key))
    for m in re.finditer(r"(?<![a-z0-9])(?:x|×)\s*(\d{1,2})(?![0-9.])|(?<![0-9.])(\d{1,2})\s*(?:x|×)(?![a-z0-9])|แพ็คคู่|แพคคู่|(?:pack|แพ็ค)\s*(\d{1,2})", text):
        out.add((float(m.group(1) or m.group(2) or m.group(3) or 2), "times"))
    for m in re.finditer(r"(?<![a-z])gen(?:eration)?\s*-?\s*(\d{1,2})(?![0-9])", text):
        out.add((float(m.group(1)), "gen"))
    # 18:20 (JOSE body oil "2 แถม 1" / "1 แถม 1", tea "(โปร 4+1 )"): a deal's counts.
    for m in re.finditer(r"(?<![0-9.])(\d{1,2})\s*(?:แถม|free|\+)\s*(\d{1,2})(?![0-9.])", text):
        out.add((float(m.group(1)), "buy")); out.add((float(m.group(2)), "free"))
    return {a for a in out if not (a[0] == 1 and a[1] in ("pc", "bag", "pack", "bottle", "times"))}


def _bare_numbers(t: str) -> set:
    """28 Dec 18:20 (Minx Toby palette 1 / palette 2, ชาเขียวสูตร 2): numbers a name states outside brackets that are no
    size, count, deal, percent or part of a code: another number is another version."""
    import unicodedata
    text = unicodedata.normalize("NFKC", t or "").lower()
    text = re.sub(r"[\[【(（{][^\]】)）}]{0,40}[\]】)）}]", " ", text)
    text = re.sub(r"(?<=\d),(?=\d{3}(?!\d))", "", text)
    text = re.sub(r"(?<![a-z0-9])\d+\s*in\s*\d+(?![0-9])", " ", text)
    text = re.sub(r"(?<![0-9.])\d{1,2}\s*(?:แถม|free|\+)\s*\d{1,2}(?![0-9.])", " ", text)
    for _, units in _AMOUNT_UNITS:
        text = re.sub(r"\d+(?:\.\d+)?(?:\s*[/,]\s*\d+(?:\.\d+)?)*\s*(?:" + units + r")(?![a-z0-9])", " ", text)
    return set(re.findall(r"(?<![a-z0-9.])\d+(?:\.\d+)?(?![a-z0-9.%])", text))


def _dice(a: str, b: str) -> float:
    """Letter-pair likeness of two names without marks and spaces (box-twins.ts uses the same)."""
    from collections import Counter
    x, y = _norm_title(a), _norm_title(b)
    pa_, pb_ = Counter(x[i:i + 2] for i in range(len(x) - 1)), Counter(y[i:i + 2] for i in range(len(y) - 1))
    return 2 * sum((pa_ & pb_).values()) / max(1, sum(pa_.values()) + sum(pb_.values()))


def _tail_words(t: str, skip: int = 30) -> set:
    words = re.findall(r"[a-z0-9]{2,}|[\u0e00-\u0e7f]{2,}", _raw(t)[skip:].lower())
    return {w for w in words if w not in _COMMON_WORDS}


def same_product_listing(a: str, b: str) -> bool:
    """Two listings' full names name the same size, count, model and tier (only then may one stand for the other).
    28 Dec 18:00: and the same product: a Latin name word on each side that the other lacks (LUNAVE Poppy Love / Unlock
    Me, GRAHAM / GAIA) or names that share little past their first 30 letters (a shop's slogan in front of a lip
    treatment and of a juice) are other products. The same name twice is the same product (two prices)."""
    if _norm_title(a) == _norm_title(b):
        return True
    keys = lambda t: {_code_key(c) for c in _models_of(t)}
    if keys(a) != keys(b) or _amounts(a) != _amounts(b) or tier_off(a, b) or tier_off(b, a):
        return False
    latin = lambda t: {w for w in re.findall(r"[a-z]{4,}", (t or "").lower()) if w not in _COMMON_WORDS}
    la, lb = latin(a), latin(b)
    if la - lb and lb - la:
        return False
    ta, tb = _tail_words(a), _tail_words(b)
    if ta and tb and len(ta & tb) / min(len(ta), len(tb)) < 0.5:
        return False
    # 18:20 (Llamito matcha / beetroot 250 g, both "ออร์แกนิค"): names that differ in more than a word or two.
    return _bare_numbers(a) == _bare_numbers(b) and _dice(a, b) >= 0.85


def _box_starts(name: str, shown: str) -> bool:
    """The box's text (cut or not) is how `name` begins, letter for letter (raw, or without marks and spaces)."""
    box = _raw(shown).rstrip("…. ")
    nb = _norm_title(box)
    return len(nb) >= 10 and (_raw(name).startswith(box) or _norm_title(name).startswith(nb))


def twin_verdict(title: str, shown: str, twins) -> str:
    """28 Dec 17:40 (Q RUSS 4ef9ac73: the clip is "LIVE Q RUSS […]", the pin went to the shop's other listing "Q RUSS
    [แบรนด์คิวรัสส์] กาแฟคิ…"): `twins` are the other showcase listings whose names begin alike once slogan words are
    left out (sent by the web). "" when the box is none of them; "own-ok" when it begins like the clip's own name and
    every twin it also fits is the same size, count and model; "own-bad" when such a twin differs (the box cannot tell
    them apart); "twin-ok" / "twin-bad" when it begins like a twin and not like the clip's own name."""
    fits = [t for t in (twins or []) if _box_starts(t, shown)]
    if not fits:
        return ""
    agree = all(same_product_listing(title, t) for t in fits)
    if _box_starts(title, shown):
        return "own-ok" if agree else "own-bad"
    return "twin-ok" if agree else "twin-bad"


def name_box_passes(title: str, t: str, shared=False) -> bool:
    """The name screen's text `t` proves the clip's product (before the twin check): titles_match, and pin_confirmed
    "right", the clip's own title cut short (own_cut), or the raw cut (raw_cut). A "wrong" wins, unless the clip's own
    full name starts with exactly the box's text (28 Dec 18:10: the 30-letter cut splits "AWH1501" to "AWH150" or drops
    "15000PA", and 55 right products were refused)."""
    own_cut = len(_norm_title(t)) >= 18 and _norm_title(title).startswith(_norm_title(t).rstrip("…."))
    box = _raw(t).rstrip("…. ")
    exact = len(box) >= 12 and _raw(title).startswith(box)
    verdict = pin_confirmed(title, t)
    return titles_match(title, t) and (verdict != "wrong" or exact) and (verdict == "right" or own_cut or raw_cut(title, t, shared)) \
        and amounts_fit(title, t)


def amounts_fit(title: str, shown: str) -> bool:
    """30 Dec 16:49 (918f92d4: HAN RIVER หม้อทอดไร้น้ำมัน 12L, the 10L beside it read "right"): a size, weight or count the
    shown name states must be one the clip's title states too (a name cut before its size states none)."""
    return not (_amounts(shown) - _amounts(title))


_NAME_PAGE_LABELS = ("เปลี่ยนชื่อสินค้า", "ชื่อสินค้า", "ลบตัวอักษร", "Edit product name", "Product name", "Remove invalid")


def name_page_label(t: str) -> bool:
    """30 Dec 16:49: the name page's own words (its heading, the counter, the warning) are never a product's name: a page
    showing only them is not readable, never "another product"."""
    t = (t or "").strip()
    return any(t.startswith(x) for x in _NAME_PAGE_LABELS) or bool(re.fullmatch(r"\d+\s*/\s*\d+", t))


def verify_tiktok_product(d, title: str, fail, shared=False, twins=None, accept_twin=False) -> bool:
    """22 Dec (Lucky: wrong baskets on several posts of the multi-account run): each account has its own showcase, and
    when the clip's product was not in the posting account's showcase, the shorter fallback searches found another
    product and its add button was tapped. The name screen after "เพิ่ม" shows the chosen product's title: post only
    when it is the clip's product; otherwise stop before anything is published.
    22 Dec 21:21: the name screen can come up blank for a few seconds (only the navigation bar was read, and a product
    that was there was taken for a missing one): wait and read again before deciding; a screen that stays unreadable
    stops the post without saying the product is missing."""
    if not title:
        return True
    texts: list[str] = []
    for attempt in range(4):
        if attempt:
            time.sleep(3)
            # 30 Dec 15:42 (c801815d): the name page was read each time ("เครื่องชั่งอาหาร Arboleaf – เค"), only it was another
            # product, and the reader was restarted twice per result for nothing (about 18 s). Restart only a blank read.
            if attempt >= 2 and not texts:
                restart_reader(d)
        texts = [t for t in _screen_texts(d) if not name_page_label(t)]
        # 27 Dec (another shop's table was accepted by its words): the same proof as Shopee's pin check, never words alone.
        # 27 Dec (PLAYBOY 3076: TikTok's name box holds only the first 30 letters, before "รุ่น 3076"): the box's text being
        # the clip's own title cut short is the clip's product too; another shop's look-alike never starts the same way.
        # 28 Dec 18:00 (SOZE MS-3647BT took MS-3648BT by its cut name): a "wrong" from pin_confirmed wins, unless the
        # clip's own full name starts with exactly the box's text (18:10: the 30-letter cut splits "AWH1501" to "AWH150"
        # or drops "15000PA", and 55 right products were refused). The twin check below still runs.
        passed = [t for t in texts if name_box_passes(title, t, shared)]
        if passed:
            # 28 Dec 17:40: a shop's other listing of the same name (another size or pack, or the same one) is told apart.
            # A label naming only the clip's own listing (a longer one that shows the size) settles it.
            verdicts = [twin_verdict(title, t, twins) for t in passed]
            verdict = "own-ok" if any(v in ("", "own-ok") for v in verdicts) else "twin-ok" if all(v == "twin-ok" for v in verdicts) else "bad"
            if verdict == "own-ok" or (verdict == "twin-ok" and accept_twin):
                log(f"TikTok: the picked product is the clip's product{' (the shop' + chr(39) + 's other listing of it)' if verdict == 'twin-ok' else ''}"); return True
            fail("prod-twin-ok" if verdict == "twin-ok" else "prod-wrong",
                 "สินค้าที่ได้เป็นอีกรายการของร้านที่ชื่อคล้ายกัน" + (" (สินค้าเดียวกัน)" if verdict == "twin-ok" else " ขนาดหรือจำนวนต่างจากคลิป ไม่โพสต์")
                 + f" ('{passed[0][:40]}')")
            return False
        # 22 Dec 22:00: the name screen fills in a moment after it opens (first read: only the keyboard's clipboard
        # line): a mismatch is read again too, and only a mismatch on every read stops the post.
    if not texts:
        # 22 Dec 22:40 (vjraseee): this screen can stay unreadable for good; the post screen shows the added product
        # as a plain label, so the check is made there instead (tiktok_anchor_check), still before anything is posted.
        log("TikTok: name screen unreadable, the product is checked on the post screen"); return False
    fail("prod-wrong", f"สินค้าที่ได้จากโชว์เคสไม่ตรงกับคลิป ไม่โพสต์ (ต้องการ '{title[:40]}' แต่เจอ '{texts[0][:40]}'; "
                       f"สินค้านี้อาจไม่มีในโชว์เคสของบัญชีนี้)")


_COMMON_WORDS = set("sofa bed with for the and pro max mini plus new set auto smart machine coffee portable wireless bluetooth original official store shop free gift size color black white pink blue green premium style home edition series model version ip hd usb led lcd type-c hdmi ios android".split())


_COMMON_WORDS |= {"hot", "sale", "live", "flash", "flashsale", "promo", "bestseller"}  # 28 Dec: "【HOT】" is no brand


def _latin_words(t: str) -> list[str]:
    return [w for w in re.findall(r"[A-Za-z0-9][A-Za-z0-9.+-]*", t or "") if len(w) >= 3]


def _brand_of(title: str) -> str:
    return next((w for w in _latin_words(title) if not any(c.isdigit() for c in w) and w.lower() not in _COMMON_WORDS), "")


def _brand_whole(title: str) -> str:
    """27 Dec (HAN RIVER air fryer searched as "HAN", found motorbike hand guards): a two-word brand in capitals stays
    whole ("HAN RIVER", "CAMEL CROWN", "VIVA LIFE", "AGE FREE")."""
    first = _brand_of(title)
    if not first:
        return ""
    m = re.search(r"(?<![A-Za-z0-9])" + re.escape(first) + r"\s+([A-Za-z]{3,})(?![A-Za-z0-9])", title or "")
    if m and first.isupper() and m.group(1).isupper() and (m.group(1).lower() not in _COMMON_WORDS or m.group(1) == "FREE"):
        return f"{first} {m.group(1)}"
    return first


# 28 Dec 03:46 (usmile P10 pinned as Y1S: "P10" was too short to count, "IPX7" was taken as the model): ratings,
# versions, resolutions and amounts are never a model; the web's shopee-match.ts modelCodesOf reads names the same way.
_SPEC = re.compile(r"(?<![A-Za-z0-9])(ipx?\s*-?\d+|wi-?\s?fi\s*-?\d|bluetooth\s*v?\d(\.\d)?|bt\s*v?\d(\.\d)?|v\d\.\d|\d+\s*\+\s*\d+\s*gb"
                   r"|\d[\d,.]*\s*(cvia|ansi|lumens?|lm|lux|nits?|dpi|fps|ppi|db|cc)"
                   r"|(usb|type|gen|ddr|lte|hdmi|mp)\s*-?\d+|(pd|qc)\s*\d(\.\d)?|(480|720|1080|1440|2160)p|[2-8]k|[345]g)(?![A-Za-z0-9])", re.I)
_UNIT_TAIL = r"(w|v|mah|wh|gb|tb|mb|hz|khz|mm|cm|m|km|kg|g|l|ml|k|h|x|s|d|in|inch|pcs|pc|th|nd|rd|st|db|lm|mp|kw|btu|rpm|a|ah|ft|oz|lb)"


def _models_of(title: str) -> list[str]:
    """Model codes, in the order named: letters and digits together ("CS10P", "CP2200", "WF-253RNACL01"), short ones too
    with a letter before the digits ("P10", "L6", "Y1S", "E29") or a letter after 2-4 digits ("100P"); never sizes, watts,
    ratings, versions or resolutions ("120W", "IPX7", "Wi-Fi 6", "1080P", "4K", "2+32GB")."""
    t = _SPEC.sub(" ", title or "")
    out = []
    for w in re.findall(r"[A-Za-z0-9][A-Za-z0-9.+-]*", t):
        w = w.strip(".+-")
        if not (re.search(r"[A-Za-z]", w) and re.search(r"\d", w)):
            continue
        if re.fullmatch(r"[\d.]+" + _UNIT_TAIL + r"(/[A-Za-z])?|[\d.]+-(inch|in|point|way|pack|piece|pcs|step|speed)(-\d+)?|\d+x\d+[a-z]*|\d+-?in-?\d+", w, re.I):
            continue
        if len(w) >= 4 or re.fullmatch(r"[A-Za-z]{1,3}\d{1,3}[A-Za-z]{0,2}|\d{2,4}[A-Za-z]{1,2}", w):
            if w not in out:
                out.append(w)
    return out


def _code_key(code: str) -> str:
    return re.sub(r"[^a-z0-9]", "", code.lower())


def saved_item_fits(product: dict, shown: str) -> bool:
    """28 Dec (coordinator, after usmile Y1S was pinned for P10): the item tagged must be the item the web saved itself:
    its name practically the saved one (allowing for a cut-off end), the same tier, and every model code of the clip and
    of the saved name in it. No saved item: nothing fits."""
    saved = product.get("shopeeTitle") or ""
    title = product.get("title") or product.get("query") or ""
    if not saved or not shown:
        return False
    keys = {_code_key(w) for w in re.findall(r"[A-Za-z0-9][A-Za-z0-9.+-]*", _SPEC.sub(" ", shown))}
    if any(_code_key(c) not in keys for c in _models_of(saved) + _models_of(title)):
        return False
    if tier_off(saved, shown) or tier_off(title, shown):
        return False
    mine, theirs = _grams(saved), _grams(shown)
    return len(mine & theirs) / max(1, len(theirs)) >= 0.8


def _line_of(title: str, brand: str) -> str:
    """28 Dec (ONKE "Faymar รุ่นที่ 3" searched only by long names, "not on Shopee"; Lucky: brand plus model): the model or
    line name a shop gives with no digits: Latin words after "รุ่น" ("รุ่น Cozy Blossom Collection"), or before
    "รุ่นที่ N", "Collection" or a small number ("Faymar รุ่นที่ 3", "Space 2", "mini 2")."""
    t = re.sub(r"[【】\[\]()（）]", " ", title or "")
    skip = {w.lower() for w in brand.split()} | {"collection", "series", "edition", "new", "the", "and", "with", "for", "official", "store", "shop"}
    m = re.search(r"รุ่น(?!ที่)\s*((?:[A-Za-z][A-Za-z0-9.+-]*\s*)+)", t)
    if m:
        words = [w for w in m.group(1).split() if w.lower() not in skip]
        if words:
            return " ".join(words[:3])
    m = re.search(r"((?:[A-Za-z][A-Za-z-]{2,}\s+){0,2}[A-Za-z][A-Za-z-]{2,})(?=\s*(?:Collection|Series|Edition)\b|\s*รุ่นที่\s*\d|\s+\d{1,2}(?![\d.,]))", t)
    if m:
        words = [w for w in m.group(1).split() if w.lower() not in skip]
        num = re.match(r"\s+(\d{1,2})(?![\d.,])", t[m.end():])
        if words:
            return " ".join(words) + (f" {num.group(1)}" if num else "")
    return ""


def _word_cut(text: str, n: int) -> str:
    """At most n letters, cut at a space, never inside a word."""
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= n:
        return text
    cut = text[:n].rsplit(" ", 1)[0]
    return cut if len(cut) >= 8 else ""


def shopee_searches(product: dict) -> list[str]:
    """What to type, best first. 28 Dec (Lucky: brand plus model): the brand with the model or line name the confirmed
    Shopee item's own name carries ("ONKE Faymar"), then with a model code, then the name itself without brackets, cut
    only between words; then the brand with what the product is. Never the brand alone, never half a word."""
    main = _no_offer(product.get("shopeeTitle") or product.get("query") or product.get("title") or "")
    full = _no_offer(product.get("title") or main)
    plain_main = re.sub(r"[【】\[\]]", " ", main)
    words = plain_main.split()
    head = _word_cut(plain_main, 60)
    brand = _search_brand(main, full)
    # 28 Dec 15:45: in a "|" name, the part that holds the brand is the name ("Carry On Backpack | Tpartner Navis …").
    seg = next((x for x in main.split("|") if brand and brand in x), "") if "|" in main else ""
    if seg.strip():
        head = _word_cut(re.sub(r"[【】\[\]]", " ", seg).strip(), 60)
    models = _search_models(main) or _search_models(full)
    line = _search_line(main, brand) or _search_line(full, brand) if brand else ""
    out = []
    # 28 Dec 15:55 (the phone thread: "Lyo Hair", "JisuLife handheld", "Hanky House" alone found broader lists): with a model
    # code, the brand with it goes before the brand with a line word.
    if brand and models:
        out.append(f"{brand} {models[0]}")
    if brand and line:
        out.append(f"{brand} {line}")
    out.append(head)
    if brand:  # "RIFOAM เครื่องสั่น": the brand with what it is (27 Dec: never the brand alone, it finds other products)
        # The whole Thai word that says what it is, never a piece of one ("เครื่องดูดฝ").
        kind = next((w for w in re.findall(r"[\u0E00-\u0E7F]{4,}", full) if w.startswith("เครื่อง")), "") or _kind_of(full)
        if kind and len(kind) <= 20 and kind in full:
            out.append(f"{brand} {kind}")
    else:
        out += [" ".join(words[:n]) for n in (3, 2) if len(words) > n]
        # 27 Dec (Lucky: a shorter search when the name is long): "เครื่องเขย่าออกกำลังกายทั้งตัว" found nothing as one
        # phrase: what it is ("เครื่องเขย่า"), and its first word cut before the words every product shares.
        first = next((w for w in re.findall(r"[\u0E00-\u0E7F]{6,}", main)), "")
        cut = re.split(_GENERIC.pattern, first)[0] if first else ""
        machine = _machine_of(full)
        if len(cut) >= 4 and cut != first:
            out.append(cut)
        elif machine and machine in main and len(machine) >= 6:
            out.append(machine)
    if models:
        out.append(models[0])
    # 28 Dec 15:26 (cf1d2533, ปิ๊งปิ๊ง green tea vinegar: the item was confirmed, but "Foundercolly ปิ๊งปิ๊ง" lists the
    # brand's every product and the name led with "1 ห่อ แถมแก้ว"): with a confirmed item, after the brand with its line
    # or model, its own name's first words, the words the web's search ahead found it with, and (no line, no model) the
    # brand with the word that tells the variant; then the rest. At most five searches.
    if product.get("shopeeItemId") and product.get("shopeeTitle"):
        lead = [q for q in out if (line and q == f"{brand} {line}") or (models and q == f"{brand} {models[0]}")]
        # The part of a "|" name that holds the brand ("Carry On Backpack | Tpartner Navis …").
        parts = [x for x in main.split("|") if x.strip()]
        tell = _telling_words(next((x for x in parts if brand and brand in x), parts[0] if parts else main))
        ahead = re.sub(r"\s+", " ", _no_offer(product.get("query") or "")).strip()
        more = [re.sub(r"\s*(ขนาด|รุ่นที่|รุ่น|สี|แบบ|ปริมาณ|size)$", "", " ".join(tell[:4]), flags=re.I) if len(tell) >= 2 else "", ahead]
        rest = [w for w in tell if w.lower() not in {b.lower() for b in brand.split()}]
        if brand and not line and not models and len(rest) >= 2 and len(rest[1]) >= 3 and not re.match(r"(รุ่น|สี|ขนาด|แบบ|กลิ่น|รส)", rest[1]):
            more.append(f"{brand} {rest[1]}")
            # The brand with its brand-wide name lists all its products ("Foundercolly ปิ๊งปิ๊ง"): left out then.
            out = [q for q in out if q != f"{brand} {rest[0]}"]
        return list(dict.fromkeys(q for q in lead + more + out if len(q) >= 3))[:5]
    return list(dict.fromkeys(q for q in out if len(q) >= 3))


# 28 Dec 15:45 (the phone thread, over 59 saved Shopee names): words that lead a name without being its brand or line
# ("Carry On Backpack | Tpartner Navis", "Super Professional Premium Cupicute", "Orsen by Eloop"), connectors that are no
# line ("Type-C 4"), and materials with a share ("PP100%", "PC100%") that are no model. For the searches only: the pick
# check reads names as before.
_LEAD_WORDS = {"carry", "on", "backpack", "notebook", "baggage", "luggage", "super", "professional", "by", "best", "seller",
                                "quality", "high", "code", "pc", "pp", "abs", "pvc", "micro", "lightning", "c", "a", "in", "of", "to"}
_SEARCH_SKIP = _COMMON_WORDS | _LEAD_WORDS
_CONNECTOR = re.compile(r"^(type-?[ac]|usb|micro|lightning|hdmi|pd|qc)\b", re.I)
_MATERIAL = re.compile(r"^(pp|pc|pu|pe|abs|pvc|tpu|tpe|eva)\d{2,3}$", re.I)


def _search_words(title: str) -> list[str]:
    return [w for w in _latin_words(title) if not any(c.isdigit() for c in w) and w.lower() not in _SEARCH_SKIP and len(w) >= 3]


def _search_brand(main: str, full: str) -> str:
    """The brand to search by: one both names carry (the Shopee name and the clip's), else the first one after a "|"
    (the part before it is a slogan or the kind of product), else the first of the Shopee name, else the clip's."""
    mine, theirs = _search_words(main), {w.lower() for w in _search_words(full)}
    after = _search_words(main.split("|", 1)[1]) if "|" in main else []
    first = next((w for w in mine if w.lower() in theirs), "") or (after[0] if after else "") or (mine[0] if mine else "") or next(iter(_search_words(full)), "")
    if not first:
        return ""
    m = re.search(r"(?<![A-Za-z0-9])" + re.escape(first) + r"\s+([A-Za-z]{3,})(?![A-Za-z0-9])", main if first in main else full)
    if m and first.isupper() and m.group(1).isupper() and (m.group(1).lower() not in _COMMON_WORDS or m.group(1) == "FREE"):
        return f"{first} {m.group(1)}"
    return first


def _search_line(title: str, brand: str) -> str:
    """The line _line_of reads, unless it holds a lead, praise or connector word ("Carry Notebook 17", "mAh Type-C 4");
    else the word right after the brand ("Tpartner Navis")."""
    if not brand or brand not in (title or ""):
        return ""
    bad = lambda w: w.lower() in _LEAD_WORDS or _CONNECTOR.match(w) or re.fullmatch(_UNIT_TAIL, w, re.I)
    line = _line_of(title, brand)
    if line and not any(bad(w) for w in line.split() if not w.isdigit()):
        return line
    bad = lambda w: w.lower() in _SEARCH_SKIP or _CONNECTOR.match(w) or re.fullmatch(_UNIT_TAIL, w, re.I)
    m = re.search(re.escape(brand) + r"\s+([A-Za-z][A-Za-z-]{2,})(?![A-Za-z0-9])", title)
    # A code's letters ("Cupicute JMF-ET 9932") are no line: the model search has them whole.
    if m and not bad(m.group(1)) and not re.match(re.escape(m.group(1)) + r"\s*\d", title[m.start(1):]):
        return m.group(1)
    return ""


def _search_models(title: str) -> list[str]:
    """Model codes to search by: no material share ("PP100%"), and a code split by a space kept whole ("JMF-ET 9932")."""
    t = title or ""
    out = [c for c in _models_of(t) if not _MATERIAL.match(c) and not re.search(re.escape(c) + r"\s*%", t)]
    m = re.search(r"(?<![A-Za-z0-9])([A-Z]{2,5}-[A-Z]{1,4})\s+(\d{3,5})(?![\d.,])", t)
    if m:
        out = [f"{m.group(1)} {m.group(2)}"] + [c for c in out if c not in (m.group(1), m.group(2))]
    return out


# 28 Dec 15:45: shop words that lead a name ("มีส่งทันที", "พร้อมส่ง") say nothing about the product.
_SHOP_WORDS = re.compile(r"มีส่งทันที|ส่งเร็ว\S*|พร้อมส่ง\S*|สร้างได้ด้วยตัวเรา|ขายดีอันดับ\s*\d*|ส่งไว\S*|ส่งฟรี\S*")


# 28 Dec 15:26: bracketed offer text ("[ 1 ห่อ แถมแก้ว ]", "[1 แถม 1]", "【HOT】") says nothing about the product.
_OFFER_BRACKET = re.compile(r"[【\[(（][^】\])）]{0,40}?(?:แถม|ห่อ|ฟรี|โปร|ลดราคา|ส่วนลด|ส่งไว|ส่งฟรี|พร้อมส่ง|คูปอง|ขายดี|ของแท้|\bsale\b|\bhot\b|\bnew\b|\blive\b)[^】\])）]{0,40}[】\])）]", re.I)


def _no_offer(title: str) -> str:
    t = _SHOP_WORDS.sub(" ", _OFFER_BRACKET.sub(" ", title or ""))
    t = re.sub(r"^[\s|/,:-]+", "", re.sub(r"\|\s*\|", "|", t))  # a "|" left in front, or two in a row
    return re.sub(r"\s+", " ", t).strip()


def _telling_words(name: str) -> list[str]:
    """The words of a name that say which product it is: no offer brackets, no "|" text, no pack counts or amounts."""
    t = re.sub(r"[【】\[\]()（）]", " ", _no_offer(name).split("|")[0])
    t = re.sub(r"(?<![\w])\d+(?:[.,]\d+)?\s*(?:ห่อ|ซอง|ชิ้น|กล่อง|ขวด|แพ็ค|pcs|ml|มล\.?|g|กรัม|kg|ลิตร)(?![A-Za-z])", " ", t, flags=re.I)
    out = []
    for w in t.split():
        if re.fullmatch(r"[^\w\u0E00-\u0E7F]+", w):
            continue
        out.append(w)
    return out


def _grams(t: str) -> set[str]:
    n = _norm_title(t)
    return {n[i:i + 3] for i in range(len(n) - 2)}


# Words many different products share: they never say what a product is.
_GENERIC = re.compile("(ออกกำลังกาย|กำลังกาย|อัจฉริยะ|ไฟฟ้า|อัตโนมัติ|พกพา|ในบ้าน|ไร้สาย|ราคาถูก|พร้อมส่ง|ส่งฟรี|ของแท้|คูปอง|โปรโมชั่น|สินค้า|รุ่น|แบรนด์|ใหม่ล่าสุด|ใหม่)")


def _thai(t: str) -> str:
    """Lower case, one spelling of "ำ", tone marks kept, no spaces, no generic words."""
    import unicodedata
    t = unicodedata.normalize("NFKC", t or "").lower().replace("ํา", "ำ").replace("ำ", "ำ")
    t = unicodedata.normalize("NFKC", t).replace("ํา", "ำ")
    return _GENERIC.sub(" ", re.sub(r"[\u200b-\u200f\ufeff]", "", t))


def _machine_of(title: str) -> str:
    """ "เครื่องสั่น", "เครื่องชั่ง", "เครื่องพิมพ์": the machine a name speaks of (its first 4 letters after "เครื่อง"), else ""."""
    m = re.search(r"เครื่อง([\u0E00-\u0E7F]{3,})", _thai(title))
    return "เครื่อง" + m.group(1)[:4] if m else ""


def _kind_of(title: str) -> str:
    """The words that say what the product is: the first Thai phrase of its name, without generic words."""
    for part in re.findall(r"[\u0E00-\u0E7F]{4,}", _thai(title)):
        part = re.sub(r"^(เครื่อง|ชุด|อุปกรณ์)", "", part)
        if len(part) >= 4:
            return part
    return ""


def same_kind(title: str, shown: str) -> bool:
    """The Shopee name speaks of the same kind of product as the clip's name."""
    there = re.sub(r"\s+", "", _thai(shown))
    there_words = _thai(shown)
    mine, theirs = _machine_of(title), _machine_of(shown)
    if mine:  # "เครื่องสั่น…" must be a "เครื่องสั่น…" there too
        return mine in there or (bool(theirs) and theirs == mine)
    # A shop that names the product in English: "Portable Monitor" is a "จอมอนิเตอร์".
    for thai, english in (("มอนิเตอร์", "monitor"), ("กล้อง", "camera"), ("ลู่วิ่ง", "treadmill"), ("หูฟัง", "(?:ear|head)phone"), ("ลำโพง", "speaker"), ("รองเท้า", "shoes"), ("นาฬิกา", "watch"), ("กระเป๋า", "bag")):
        if thai in _thai(title) and re.search(rf"\b\w*{english}s?\b", there_words):
            return True
    kind = _kind_of(title)
    pieces = {kind[i:i + 3] for i in range(len(kind) - 2)}
    # 26 Dec: "กระเป๋าเดินทางล้อลาก" and "กระเป๋าเดินทาง" are one kind (0.6 threw the right LUKA suitcase out).
    return bool(pieces) and sum(x in there for x in pieces) / len(pieces) >= 0.5


def _specs(t: str) -> dict:
    """Numbers that tell two versions of a product apart, when a name says them: camera pixels, screen inches, generation."""
    raw, t, out = (t or "").lower(), _thai(t), {}
    for unit, words in (("mp", r"mp\b|ล้านพิกเซล"), ("inch", r"-?\s*(?:นิ้ว|inch)")):
        m = re.search(rf"(\d+(?:\.\d+)?)\s*(?:{words})", t)
        if m:
            out[unit] = float(m.group(1))
    # 26 Dec: "20 24 28 นิ้ว" is one suitcase sold in three sizes, not a 28 inch one: several sizes tell nothing apart.
    if re.search(r"(?<![\w.])\d{1,2}(?:\.\d+)?\s*(?:นิ้ว|inch)?\s*(?:,|/|และ|\s)\s*(?:และ\s*)?\d+(?:\.\d+)?\s*(?:นิ้ว|inch)", t):
        out.pop("inch", None)
    m = re.search(r"(?:รุ่นที่|\bgen(?:eration)?\.?)\s*(\d+)", raw)
    if m:
        out["gen"] = float(m.group(1))
    return out


def price_ratio(want, low, high=None):
    """How close the clip's price is to a Shopee price or price range (1 = inside it)."""
    if not want or not low:
        return None
    high = high or low
    return 1.0 if low <= want <= high else min(want, low) / max(want, low) if want < low else high / want


# Words after "รุ่น" that are shop talk or a fabric, not the name of a model.
_NOT_NAME = re.compile(r"^(ที่|ขายดี|ใหม่|ล่าสุด|ยอดนิยม|พิเศษ|อัพเกรด|อัปเกรด|ฮิต|ให้|hot|top|best|new)", re.I)
_FABRIC = re.compile(r"ผ้าแพร|ผ้าปูที่นอน|ผ้าปู|ผ้านวม|ผ้าฝ้าย|ผ้า|คอตตอน|ชุดเครื่องนอน|cotton|silk|satin|tencel|premium|collection|series|edition", re.I)


def _name_of(title: str) -> str:
    """The model's own name: "Elegance" in "KULTHIRA รุ่น Elegance Collection", "Elite13" in "Elite รุ่นที่ 13", else ""."""
    import unicodedata
    t = unicodedata.normalize("NFKC", title or "")
    m = re.search(r"([A-Za-z][A-Za-z'-]*)?\s*รุ่นที่\s*(\d+)", t)
    if m:
        return _norm_title((m.group(1) or "") + m.group(2))
    for m in re.finditer(r"รุ่น\s*([^\s|,，/()【】\[\]!]+)((?:\s+[A-Za-z][A-Za-z'-]*)*)", t):
        if not _NOT_NAME.match(m.group(1)):
            name = _norm_title(_FABRIC.sub("", m.group(1) + m.group(2)))
            if len(name) >= 3:
                return name
    return ""


def name_says(title: str, shown: str) -> str:
    """Whether two names speak of one model: "same", "other", "silent" (only one of them says it) or "none" (neither).
    26 Dec: ONKE "Elite 13" was tagged as "Gehoo 11", KULTHIRA "Elegance" as "Mellow Line": one shop words all its
    products alike, so only the model's own name tells them apart."""
    mine, theirs = _name_of(title), _name_of(shown)
    if mine and theirs:
        if mine == theirs:
            return "same"
        if mine in _norm_title(shown) or theirs in _norm_title(title) or mine.startswith(theirs) or theirs.startswith(mine):
            return "silent"
        return "other"
    if mine:
        return "same" if len(mine) >= 5 and mine in _norm_title(shown) else "silent"
    if theirs:
        return "same" if len(theirs) >= 5 and theirs in _norm_title(title) else "silent"
    return "none"


_BOILER = re.compile(r"มอก\.?\s*[\d-]+|รับประกัน\S*|สำหรับมืออาชีพ|มืออาชีพ|\bcode\s*\d+\b|ของแท้|ส่งฟรี|พร้อมส่ง|ขายดี", re.I)
_CODE = re.compile(r"(?<![^\W_])([a-z]{0,4}\d{3,6}[a-z]{0,3})(?![\d.,])\s*(%|w\b|mah|นิ้ว|inch|mm|cm|ml|g\b|kg|บาท|฿|ปี|ชิ้น|เส้น|วัตต์|ลิตร|l\b|gb|tb|mbps|rpm|hz|v\b|btu|ซอง|แผ่น|เม็ด|กิโลกรัม|กิโล|กรัม|กก|มิลลิลิตร|มล|แคปซูล|ขวด|กล่อง|ถุง|แพ็ค|ม\.)?", re.I)


def model_codes(title: str) -> set:
    """27 Dec (straightener 9920 pinned as 9928): a name's model numbers, never a size, unit, amount, price or year, and
    never shop boilerplate ("มอก. 1985-2549", "CODE 1")."""
    import unicodedata
    t = _SPEC.sub(" ", _BOILER.sub(" ", unicodedata.normalize("NFKC", title or ""))).lower()
    t = re.sub(r"฿\s*[\d,]+", " ", t)
    out = set()
    for m in _CODE.finditer(t):
        code = m.group(1)
        if m.group(2) or re.fullmatch(r"(19|20|25)\d{2}", code) or re.fullmatch(r"\d+(w|v|l|g|mm|cm|ml|kg|btu|mah|gb|tb|hz)", code):
            continue
        out.add(re.sub(r"^[a-z]+", "", code) or code)
    return out


def _alnum_codes(title: str) -> set:
    """Letter-and-digit model codes, hyphens dropped ("ZNPAC-12A" -> "znpac12a", "WF-253RNACL01")."""
    t = _SPEC.sub(" ", _BOILER.sub(" ", title or ""))
    return {re.sub(r"[^a-z0-9]", "", m.lower()) for m in re.findall(r"[A-Za-z][A-Za-z0-9-]*\d[A-Za-z0-9-]*", t) if len(re.sub(r"[^A-Za-z0-9]", "", m)) >= 5}


def _code_like(x: str, y: str) -> bool:
    return x == y or (min(len(x), len(y)) >= 5 and (x.startswith(y) or y.startswith(x)) and abs(len(x) - len(y)) <= 2)


_PROMO_BRACKET = re.compile(r"[【\[(（]\s*(?:hot|new|sale|live|flash\s*sale|best\s*seller|ของแท้\S*|พร้อมส่ง\S*|ส่งฟรี|ส่งไว|ขายดี\S*|โปร\S*[^】\])）]{0,20})\s*[】\])）]", re.I)
_KEEP_PART = re.compile(r"\d+(?:[.,]\d+)?\s*(?:ml|มล|g|กรัม|kg|กก|l|ลิตร|oz|cm|ซม|mm|นิ้ว|inch)(?![A-Za-z])|กลิ่น|รส(?!ชาติ)|สี(?!สัน)|รุ่น|shade|scent|flavou?r", re.I)


def product_name(title: str) -> str:
    """28 Dec 13:42 (TIME PHORIA Lunara Frost: "unsure" on the full TikTok title, "right" on its name alone): the
    clip's name without bracketed promo words ("【HOT】") and without the sales text after "|", unless that part names a
    model, a size, a scent, a colour or a flavour (then it stays)."""
    t = _PROMO_BRACKET.sub(" ", title or "")
    parts = [x.strip() for x in t.split("|")]
    kept = [parts[0]] + [x for x in parts[1:] if _models_of(x) or _KEEP_PART.search(x)]
    return re.sub(r"\s+", " ", " | ".join(k for k in kept if k)).strip(" -|") or (title or "")


def pin_confirmed_named(title: str, shown: str) -> str:
    """pin_confirmed on the full name and on product_name: "wrong" when either says so, "right" when either proves it."""
    full, name = pin_confirmed(title, shown), pin_confirmed(product_name(title), shown)
    if "wrong" in (full, name):
        return "wrong"
    return "right" if "right" in (full, name) else "unsure"


def pin_confirmed(title: str, shown: str) -> str:
    """27 Dec (the coordinator: an "unknown" pin went out and was another model): "right" only on positive proof, "wrong"
    for another model, else "unsure". Proof: the same model name or number, the clip's own name, or (when neither name
    states any model) the same brand worded almost the same."""
    if name_says(title, shown) == "other":
        return "wrong"
    # 28 Dec (usmile P10 called right for Y1S): the model list every check uses (_models_of): a lettered code of the clip
    # that the shown name lacks while it names another is another model.
    la, lb = {_code_key(c) for c in _models_of(title)}, {_code_key(c) for c in _models_of(shown)}
    if la and lb and la - lb:
        return "wrong"
    # 27 Dec (KULTHIRA ผ้าแพร 3D 600 เส้นด้าย matched to "… Forest … 500 เส้นด้าย"): another thread count is another product.
    thread = lambda t: (re.search(r"(\d{3,4})\s*เส้นด้าย", t or "") or [None, ""])[1]
    if thread(title) and thread(shown) and thread(title) != thread(shown):
        return "wrong"
    nums_a, nums_b = model_codes(title), model_codes(shown)
    al_a, al_b = _alnum_codes(title), _alnum_codes(shown)
    pairs = [(n, n) for n in nums_a & nums_b] + [(x, y) for x in al_a for y in al_b if _code_like(x, y)]
    # 27 Dec (the coordinator: "Orsen E29" vs a listing of "E29 / E29 Ultra / E73"): the same code with another tier word after
    # it ("E29 Ultra" for "E29") is another model; a listing that also names the plain code still has it.
    tiered = [p for p in pairs if _tiers(title, p[0]) & _tiers(shown, p[1])]
    if pairs and not tiered:
        return "unsure"
    if tiered or name_says(title, shown) == "same":
        return "right"
    has_a, has_b = bool(nums_a or al_a), bool(nums_b or al_b)
    if nums_a and nums_b:
        return "wrong"  # each names a model number, and they differ
    if has_a or has_b or name_says(title, shown) != "none" or "รุ่น" in shown:
        return "unsure"  # a number on one side only, codes that cannot be compared, or a model cut short ("รุ่น D")
    # 27 Dec: "Space 2" vs "Space 2 Pro", "E29" vs "E29 Ultra": a tier word on one side only is another model, or a
    # listing of several where the right option cannot be told.
    if tier_off(title, shown):
        return "unsure"
    brand = _brand_of(title).lower()
    if not brand:
        # 27 Dec (an unbranded stainless table): with no brand or model, only the same wording AND the same size prove it;
        # any shop sells "โต๊ะสแตนเลส โต๊ะครัว".
        size = lambda t: sorted(re.sub(r"\s+", "", x).lower() for x in re.findall(r"\d+(?:[.,x×/]\d+)*\s*(?:ซม\.?|cm|มม\.?|mm|นิ้ว|inch|ลิตร|l\b|ml|มล\.?|กก\.?|kg|กรัม|g\b|w\b|วัตต์)", t or "", re.I))
        return "right" if same_words(title, shown) and size(title) and set(size(title)) <= set(size(shown)) else "unsure"
    # 28 Dec 13:42 (TIME PHORIA Lunara Frost vs Eclipse Spark were "right"): each name has a Latin name word the other
    # lacks: another shade, scent or line of the brand, unless shown also lists every word of the clip's name.
    latin = lambda t: {w for w in re.findall(r"[a-z]{4,}", (t or "").lower()) if w not in _COMMON_WORDS}
    cut = bool(re.search(r"(…|\.\.\.)\s*$", shown or ""))
    whole = re.sub(r"\S*\s*(…|\.\.\.)\s*$", "", shown or "") if cut else shown  # a cut word is no word
    la_, lb_ = latin(product_name(title)), latin(whole)
    if la_ - lb_ and lb_ - la_:
        return "unsure"
    if same_words(title, shown):
        return "right"
    words = lambda t: {w for w in re.findall(r"[a-z]{3,}|[\u0e00-\u0e7f]{3,}", _BOILER.sub(" ", t.lower()))}
    mine, theirs = words(title), words(shown)
    overlap = len(mine & theirs) / max(1, min(len(mine), len(theirs)))
    # A name the screen cut (about 55+ letters) never proves a match by its words: what was cut may be the model.
    return "right" if brand and brand in shown.lower() and overlap >= 0.6 and not (re.search(r"(…|\.\.\.)\s*$", shown) or 55 <= len(shown.strip()) <= 62) else "unsure"


_TIER = r"ultra|pro|max|plus|mini|lite|air|neo|prime|se"
# 28 Dec 13:49 (Zinney ZNPAC-12A "Portable air conditioner" refused as another tier): "air" that names the machine's kind
# (portable air, air conditioner / cooler / purifier / fryer…, beside แอร์) is no tier; "iPad Air", "Buds Air" still are.
_AIR_NOT_TIER = re.compile(r"(?i)(?<=portable)(\s+)air(?![A-Za-z])|(?<![A-Za-z])air(?=\s*(?:-\s*)?(?:conditioner|conditioning|cooler|cooling|purifier|fryer|pump|filter|cushion|mattress|bed|flow|freshener|humidifier|compressor|duster|blower|cond)\b)|(?<![A-Za-z])air(?=\s*แอร์)|(?<=แอร์)(\s*)air(?![A-Za-z])")


def _tier_text(t: str) -> str:
    return _AIR_NOT_TIER.sub(lambda m: (m.group(1) or m.group(2) or "") + "_", t or "")


def tier_off(title: str, shown: str) -> bool:
    """27 Dec: "Space 2" vs "Space 2 Pro", "E29" vs "E29 Ultra": a tier word on one side only is another model. A listing of
    several ("E29 / E29 Ultra / E73") still has the clip's model when it names the clip's code with the clip's own tier
    (plain "E29" there). The web's check-ahead (extension.mjs tierOff) uses the same rule."""
    words = lambda t: set(w.lower() for w in re.findall(r"(?<![A-Za-z])(" + _TIER + r")(?![A-Za-z])", _tier_text(_BOILER.sub(" ", t or "")), re.I))
    if words(title) == words(shown):
        return False
    codes = set(re.findall(r"(?<![A-Za-z0-9])([A-Za-z]{1,4}-?\d{1,5}[A-Za-z]?)(?![A-Za-z0-9])", title or ""))
    return not any(_tiers(title, c) & _tiers(shown, c) for c in codes if re.search(r"(?<![A-Za-z0-9])" + re.escape(c) + r"(?![0-9])", shown or "", re.I))


def _tiers(text: str, code: str) -> set:
    """The tier word right after each place `code` is named ("" for none): {"", "ultra"} for "E29 / E29 Ultra"."""
    body = r"[\s-]?".join(re.escape(ch) for ch in re.sub(r"[\s-]+", "", str(code)))
    if not body:
        return {""}
    found = [(m.group(1) or "").lower() + ("+" if m.group(2) else "")
             for m in re.finditer(r"(?<![A-Za-z0-9])" + body + r"(?![0-9])(?:[\s-]*(" + _TIER + r")(?![A-Za-z]))?(\+)?", _tier_text(text), re.I)]
    return set(found) or {""}


def same_words(expected: str, shown: str) -> bool:
    """The same name letter for letter, as far as the shorter one goes (Shopee cuts long names)."""
    a, b = _norm_title(expected), _norm_title(shown)
    n = min(len(a), len(b))
    return n >= 20 and a[:n] == b[:n]


_BAG_KINDS = (("backpack", r"เป้|backpack|laptop|แล็ปท็อป|โน้ตบุ๊ก|โน๊ตบุ๊ค|notebook"), ("organiser", r"จัดระเบียบ|เครื่องสำอาง|cosmetic|toiletry|makeup|ห้องน้ำ"),
              ("luggage", r"ล้อลาก|luggage|suitcase|กระเป๋าเดินทาง"), ("wallet", r"สตางค์|wallet|ใส่บัตร"))


def bag_kinds(title: str) -> set:
    """27 Dec: the kind of bag a name says (one brand sells backpacks, organisers, luggage...)."""
    import unicodedata
    t = unicodedata.normalize("NFKC", title or "")
    if not re.search(r"กระเป๋า|bag|backpack|wallet|luggage|suitcase", t, re.I):
        return set()
    return {k for k, rx in _BAG_KINDS if re.search(rx, t, re.I)}


def shopee_same_product(product: dict, shown: str, price: float | None, high: float | None = None) -> float:
    """How surely a Shopee result is the clip's product (0 = no). The shop words its names differently, so: the same
    name, or the same brand and model code, or the same brand, the same KIND of product and a close price.
    26 Dec 02:42: a RIFOAM vibration plate (1,192 baht) was posted with a RIFOAM stepper (603 baht): the brand plus the
    generic "exercise machine" words were enough. Brand and general words never are now."""
    match = product.get("shopeeTitle") or ""
    title = product.get("title") or product.get("query") or ""
    mine_bag, their_bag = bag_kinds(title), bag_kinds(shown)
    if mine_bag and their_bag and not (mine_bag & their_bag):
        return 0.0  # 27 Dec: a BAGSMART backpack is not a BAGSMART cosmetics organiser
    says = name_says(title, shown)
    if says == "other" or (match and name_says(match, shown) == "other"):
        return 0.0
    if tier_off(title, shown):
        return 0.0  # 27 Dec: "E29 Ultra" for "E29"; the gate after adding would refuse it
    if match and same_words(match, shown) and says in ("same", "none") and name_says(match, shown) in ("same", "none"):
        return 4.0
    ratio = price_ratio(product.get("price"), price, high)
    if ratio is not None and ratio < 0.6:
        return 0.0
    mine, theirs = {m.lower() for m in _models_of(title)}, {m.lower() for m in _models_of(shown)}
    # 28 Dec: the same code, not one that starts like it ("100P" is not "100", "EW140" is not "EW119").
    same_model = bool({_code_key(x) for x in mine} & {_code_key(y) for y in theirs})
    if mine and theirs and {_code_key(x) for x in mine} - {_code_key(y) for y in theirs}:
        return 0.0  # another model
    brand = _brand_of(title).lower()
    if brand and brand not in shown.lower():
        return 0.0
    if not same_model and _specs(title) and _specs(shown) and any(_specs(shown).get(u, v) != v for u, v in _specs(title).items()):
        return 0.0  # an 8MP camera is not the shop's 5MP one
    kind = same_kind(title, shown)
    whole, there = _grams(title), _grams(shown)
    name = len(whole & there) / max(1, min(len(whole), len(there)))
    sure = name + (ratio or 0)
    if same_model and (brand or name >= 0.3):
        return 3.0 + sure / 10
    if not kind:
        return 0.0
    size = _specs(title).get("inch")
    if mine and not theirs and size and _specs(shown).get("inch") != size:
        return 0.0  # 26 Dec: "GOOJODOQ 15.6 Ultra-thin Touch Monitor" was picked for the 14 inch one: the size must be said and be the same
    if mine and not theirs:  # the shop does not say the model: only the same kind at nearly the same price
        return 1.0 + sure / 10 if brand and ratio is not None and ratio >= 0.8 else 0.0
    if brand and says == "same":
        return 3.0 + sure / 10
    if brand or titles_match(title, shown):
        return 2.0 + sure / 10
    return 0.0


def photo_of(product: dict):
    """The clip's product photo (TikTok Shop's), to tell apart products whose names do not say which one they are."""
    url = str(product.get("image") or "")
    if not url.startswith("https://"):
        return None
    try:
        import io, urllib.request
        from PIL import Image
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=20) as r:
            return Image.open(io.BytesIO(r.read(8_000_000))).convert("RGB")
    except Exception as e:
        log(f"product photo not read ({type(e).__name__})")
        return None


def photo_likeness(photo, shot, box: tuple) -> float:
    """How alike the product photo and the small picture at box are (1 = the same picture). The box may be a little off."""
    def small(im):
        return list(im.resize((24, 24), 2).tobytes())

    def corr(a, b):
        ma, mb = sum(a) / len(a), sum(b) / len(b)
        top = sum((p - ma) * (q - mb) for p, q in zip(a, b))
        low = (sum((p - ma) ** 2 for p in a) * sum((q - mb) ** 2 for q in b)) ** 0.5
        return top / low if low else 0.0
    ref, (l, t, r, b), best = small(photo), box, 0.0
    for k in (0.94, 1.0, 1.06):
        half = (r - l) * k / 2
        for dx in range(-4, 5, 2):
            for dy in range(-12, 13, 3):
                cx, cy = (l + r) / 2 + dx * (r - l) / 100, (t + b) / 2 + dy * (r - l) / 100
                best = max(best, corr(ref, small(shot.crop((int(cx - half), int(cy - half), int(cx + half), int(cy + half))))))
    return best


def saved_row(product: dict, rows: list[dict]):
    """28 Dec 19:44 (ZENTIA Linea 3cd74ec0, dump 11818: the saved "ZENTIA ชุดผ้าปู + ผ้านวม รุ่น LINEA Cotton Microtex
    Soft-Touch…" at ฿1,139 and 18.98% was on screen as "… Soft-Tou", ฿1,139 - ฿1,800, 18.98%, and was refused: the clip's
    own words "Linea Collection" scored it 0): the row whose name starts letter for letter like the saved item's, whose
    price range starts at the saved price, and whose commission is the saved one (when both are known), is that item.
    Only one such row counts (two would be a guess)."""
    saved, price, rate = product.get("shopeeTitle") or "", product.get("shopeePrice"), product.get("shopeeRate")
    if not saved or not price:
        return None
    fits = [r for r in rows if same_words(saved, r["title"]) and r.get("price") is not None and abs(r["price"] - float(price)) <= 0.5
            and (rate is None or r.get("rate") is None or abs(float(r["rate"]) - float(rate)) < 0.01)]
    return fits[0] if len(fits) == 1 else None


def shopee_choose(product: dict, rows: list[dict], photo, shot, unsure: dict):
    """The row that is surely the clip's product. 26 Dec 13:36: a LUKA suitcase "Denver" was tagged as the "Victor", because
    neither name says the model and the wrong one was worded more alike. A row that only shares brand and kind now counts
    when its picture is the product's own photo; else it is kept in "unsure"."""
    if product.get("shopeeTitle") and not product.get("testProducts"):
        rows = [r for r in rows if saved_item_fits(product, r["title"])]  # 28 Dec: only the saved item itself
        saved = saved_row(product, rows)
        if saved:
            return saved, "the saved item (its name, price and commission)"
    scored = sorted(((shopee_same_product(product, r["title"], r["price"], r.get("high")), -i, r) for i, r in enumerate(rows)), key=lambda x: x[:2], reverse=True)
    scored = [x for x in scored if x[0] > 0]
    if scored and scored[0][0] >= 3:
        # 27 Dec (Orsen E29: five shops list "E29 / E29 Ultra / E73"; the web confirmed the one at ฿1,109, the phone added
        # another): among the sure rows, the one whose price range holds the confirmed item's price is that item.
        want = product.get("shopeePrice")
        if want:
            sure = [r for v, _, r in scored if v >= 3]
            fits = [r for r in sure if r["price"] is not None and r["price"] - 0.5 <= float(want) <= (r.get("high") or r["price"]) + 0.5]
            if fits:
                best = min(fits, key=lambda r: abs(r["price"] - float(want)))
                return best, f"score {scored[0][0]:.2f}, price {want} of the confirmed item"
        return scored[0][2], f"score {scored[0][0]:.2f}"
    # The same photo also finds the product under a name the words above did not recognise: same brand, a price that fits.
    title = product.get("title") or product.get("query") or ""
    brand = _brand_of(title).lower()
    near = [r for r in rows if brand and brand in r["title"].lower() and (price_ratio(product.get("price"), r["price"], r.get("high")) or 1) >= 0.6
            and name_says(title, r["title"]) != "other"
            and not (_models_of(title) and _models_of(r["title"])) and all(_specs(r["title"]).get(u, v) == v for u, v in _specs(title).items() if u != "inch")]
    near += [r for _, _, r in scored if r not in near]
    if photo is not None and shot is not None and near:
        like = max(((photo_likeness(photo, shot, r["pic"]), i, r) for i, r in enumerate(near)), key=lambda x: x[0])
        if like[0] >= 0.92:
            return like[2], f"photo {like[0]:.2f}"
    for _, _, r in scored:
        unsure.setdefault(re.sub(r"\s+", "", r["title"].lower()), r["title"])
    return None, ""


def shopee_rows(d) -> list[dict]:
    """The product rows of Shopee's list: title, lowest price, and where its "เพิ่ม" button is."""
    try:
        nodes = [dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(1))) for m in re.finditer(r"<node ([^>]*)>", d.dump_hierarchy())]
    except Exception:
        return []
    w, h = d.window_size()
    items = []
    for n in nodes:
        b = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", n.get("bounds", ""))
        if b and n.get("package") != "com.android.systemui":
            items.append((html.unescape(n.get("text", "")).strip(), n.get("clickable") == "true", tuple(map(int, b.groups()))))
    rows = []
    for _, click, (l, t, r, btm) in items:
        if not click or r - l < w * 0.9 or not h * 0.06 < btm - t < h * 0.3:
            continue
        inside = [(x, bb) for x, _, bb in items if x and bb[1] >= t - 2 and bb[3] <= btm + 2]
        add = next((bb for x, bb in inside if x in ("เพิ่ม", "Add", "เลือก")), None)
        names = [x for x, _ in inside if len(x) >= 8 and "฿" not in x and "ค่าคอม" not in x and "ขายแล้ว" not in x and "Commission" not in x]
        cost = [float(c.replace(",", "")) for c in re.findall(r"฿\s*([\d,]+(?:\.\d+)?)", next((x for x, _ in inside if "฿" in x), "")) if c.strip(",")]
        if add and names:
            # The product picture: the square at the row's left (its own box when the screen says it, else where it always is).
            pics = [bb for x, _, bb in items if not x and bb[1] >= t - 2 and bb[3] <= btm + 2 and bb[0] < w * 0.1
                    and w * 0.17 < bb[2] - bb[0] < w * 0.32 and abs((bb[2] - bb[0]) - (bb[3] - bb[1])) < w * 0.02]
            mid = (t + btm) // 2
            pic = pics[0] if pics else (int(w * 0.032), mid - int(w * 0.119), int(w * 0.27), mid + int(w * 0.119))
            # 28 Dec 19:50: the commission the row shows ("ค่าคอม 18.98%"), to know the saved item.
            rate = next((float(m.group(1)) for x, _ in inside for m in [re.search(r"(\d+(?:\.\d+)?)\s*%", x)] if m and ("ค่าคอม" in x or "Commission" in x or x.strip().endswith("%"))), None)
            rows.append({"pic": pic, "title": max(names, key=len), "price": cost[0] if cost else None, "high": cost[-1] if cost else None,
                         "rate": rate, "tap": ((add[0] + add[2]) // 2, (add[1] + add[3]) // 2)})
    return rows


def shopee_find(d, product: dict) -> tuple:
    """Search the clip's product in Shopee's list: (the row that is the same product or None, the search that found it, all seen)."""
    searches, seen = shopee_searches(product), {}
    w, h = d.window_size()
    photo, unsure, where, every = photo_of(product), {}, {}, []

    def choose(rows: list[dict]):
        shot = None
        if photo is not None and rows:
            try:
                shot = d.screenshot().convert("RGB")
            except Exception as e:
                log(f"screen picture failed ({type(e).__name__})")
        return shopee_choose(product, rows, photo, shot, unsure)
    restarted = False
    stop_at = time.time() + 6 * 60
    for scope in (None, "ทั้งหมด"):  # the page opens on "Affiliate" (products that pay a commission)
        if scope is not None:
            if not _tap_exact(d, [scope], 4):
                continue
            log(f"list tab '{scope}'"); time.sleep(2)
        for q in searches:
            if time.time() > stop_at:
                break
            box = d(className="android.widget.EditText")
            if not box.wait(timeout=8):
                restart_reader(d); restarted = True
                if not box.wait(timeout=6):
                    continue
            box.click(); human_pause()
            d.send_keys(q, clear=True); human_pause()
            d.press("enter"); time.sleep(random.uniform(4, 6))
            rows = shopee_rows(d)
            empty = d(textContains="ไม่พบผลการค้นหา").exists or d(textContains="No results").exists
            if empty:
                rows = []  # 28 Dec (dump 9751): what is on screen then is Shopee's suggestions, not results
            if not rows and not empty:  # still loading, a load error, or a blind read
                if d(descriptionContains="ลองอีกครั้ง").exists or d(textContains="ลองอีกครั้ง").exists:
                    tap_exact_once(d, ["ลองอีกครั้ง"])
                elif not restarted:
                    restart_reader(d); restarted = True
                time.sleep(5); rows = shopee_rows(d)
            pages = 4 if q == _brand_of(product.get("title") or "") else 2  # a brand alone lists many products
            for page in range(pages):
                row, why = choose(rows); every += rows
                for title in unsure.values():
                    where.setdefault(title, (scope, q, page))
                for r in rows:
                    seen.setdefault(r["title"][:60], r["price"])
                if row:
                    log(f"Shopee: found '{row['title'][:60]}' (search '{q}', {why})")
                    return row, q, seen
                if page == pages - 1 or len(rows) < 3:
                    break
                d.swipe(w * 0.5, h * 0.8, w * 0.5, h * 0.35, duration=0.4); time.sleep(2.5); rows = shopee_rows(d)
            log(f"Shopee: '{q}' gave {len(rows)} result(s), none is the clip's product")
    # Only one product of this brand and kind in every search: that is it. Several: nobody can say which, so none is tagged.
    only = next(iter(unsure.values())) if len(unsure) == 1 else ""
    close = price_ratio(product.get("price"), *next(((r["price"], r.get("high")) for r in every if r["title"] == only), (None, None)))
    says = name_says(product.get("title") or product.get("query") or "", only) if only else ""
    # A clip whose name says "รุ่น ..." needs that very model (or its photo, above), never just the only one left.
    if only and (says == "same" or says == "none" and "รุ่น" not in (product.get("title") or "")) and (close or 0) >= 0.8 and time.time() < stop_at + 60:
        title = only; scope, q, page = where[title]
        _tap_exact(d, [scope or "Affiliate"], 4); time.sleep(2)
        box = d(className="android.widget.EditText")
        if box.wait(timeout=8):
            box.click(); human_pause(); d.send_keys(q, clear=True); human_pause()
            d.press("enter"); time.sleep(random.uniform(4, 6))
            for _ in range(page):
                d.swipe(w * 0.5, h * 0.8, w * 0.5, h * 0.35, duration=0.4); time.sleep(2.5)
            row = next((r for r in shopee_rows(d) if r["title"] == title), None)
            if row:
                log(f"Shopee: found '{title[:60]}' (search '{q}', the only one of its kind)")
                return row, q, seen
    # 27 Dec (T-shirts and a bag were called "6 look-alike models"): only rows of the clip's own brand are look-alikes.
    brand = _brand_of(product.get("title") or product.get("query") or "").lower()
    unsure = {k: v for k, v in unsure.items() if brand and brand in v.lower()}
    if unsure:
        log(f"Shopee: {len(unsure)} products of this brand look alike and none has the clip's photo: " + "; ".join(t[:40] for t in list(unsure.values())[:5]))
        product["unsure"] = len(unsure)
    return None, "", seen


def shopee_check_picked(d, row: dict, product: dict, fail) -> None:
    """26 Dec: read the product's name on the next screen ("แก้ไขข้อมูลสินค้า", seen 23:19 with the full name) before
    anything is posted. Lucky ("ต้องทำระบบตรวจสอบใหม่"): the post goes out only when that name is read and is the
    chosen one of the clip's model; an unread name stops it too (the web then posts another clip). The name read is
    printed as "PINNED:" so the job's record says what was really tagged, not what the web had matched."""
    title = product.get("title") or product.get("query") or ""
    brand = _brand_of(title).lower()
    for attempt in range(4):
        texts = _screen_texts(d)
        shown = next((t for t in texts if same_words(row["title"], t)), "")
        if shown:
            says = pin_confirmed_named(title, shown)
            # 28 Dec 13:42: the item the web confirmed for this clip (its saved Shopee name) proves it too, when the
            # tagged name is that item (saved_item_fits) and neither name of the clip calls it another model.
            saved = product.get("shopeeTitle") or ""
            if says == "unsure" and saved and saved_item_fits(product, shown) and pin_confirmed(saved, shown) == "right" and pin_confirmed_named(saved, title) != "wrong":
                says = "right"
            if bag_kinds(title) and bag_kinds(shown) and not (bag_kinds(title) & bag_kinds(shown)):
                says = "wrong"
            print(f"PINNED: {shown[:200]}", flush=True)
            if product.get("shopeeTitle") and not saved_item_fits(product, shown):
                says = "wrong"  # 28 Dec: not the saved item (another model code, another tier, or another name)
            if says == "wrong":
                fail("prod-wrong", f"ค้น Shopee แล้วสินค้าที่เพิ่มเป็นคนละรุ่นกับคลิป จึงไม่โพสต์ (ได้ '{shown[:40]}')")
            # 27 Dec: only a pin proven to be the clip's model is posted; "can't tell" is not posted (another clip goes).
            if says != "right":
                fail("prod-unsure", f"ค้น Shopee แล้วยืนยันไม่ได้ว่าสินค้าที่เพิ่มเป็นรุ่นเดียวกับคลิป จึงไม่โพสต์ (ได้ '{shown[:40]}')")
            log("Shopee: the added product is the one that was chosen")
            return
        wrong = next((t for t in texts if brand and brand in t.lower() and len(t) >= 20 and name_says(title, t) == "other"), "")
        if wrong:
            fail("prod-wrong", f"ค้น Shopee แล้วสินค้าที่เพิ่มไม่ตรงกับคลิป จึงไม่โพสต์ (ได้ '{wrong[:40]}')")
        time.sleep(2)
    snap(d, "sp-prod-unread", picture=True)
    fail("prod-unread", "ค้น Shopee แล้วอ่านชื่อสินค้าที่เพิ่มบนจอไม่ได้ ยืนยันไม่ได้ว่าตรงคลิป จึงไม่โพสต์")


def shopee_pick(d, product: dict, fail) -> None:
    """Add the result that is the clip's product (never just the first one)."""
    row, _, seen = shopee_find(d, product)
    snap(d, "sp-prod-2-results", picture=True)
    if row:
        human_pause(); d.click(*row["tap"]); human_pause("long")
        shopee_check_picked(d, row, product, fail)
        return
    if product.get("unsure"):
        fail("sp-prod-2-none", f"ค้น Shopee แล้วเจอหลายรุ่นคล้ายกัน {product['unsure']} ตัว แยกไม่ออกว่าตัวไหนตรงกับคลิป จึงไม่ปัก")
    near = "; ".join(f"{t[:35]} ฿{p:g}" if p else t[:35] for t, p in list(seen.items())[:3])
    fail("sp-prod-2-none", f"ค้น Shopee {len(shopee_searches(product))} แบบแล้วไม่เจอสินค้าตัวเดียวกัน" + (f" (ที่เจอ: {near})" if near else " (ไม่มีผลเลย)"))


def shopee_products_opened(d) -> bool:
    """28 Dec 23:00 (Deerma T30W XT a9d4bcc4, dumps 12157-12160: the caption page with "แตะเพื่อเพิ่มสินค้า" still on it):
    the tap on the add-product row did not take. While the caption page is still there, the row is tapped by its own
    name again, up to three times, before the post stops."""
    for again in range(4):
        if not d(resourceIdMatches=".*et_caption").exists:
            return True
        if again == 3:
            return False
        if not tap_exact_once(d, ["แตะเพื่อเพิ่มสินค้า", "Add products", "Add product"]):
            row = d(resourceIdMatches=".*ll_add_product_symbol")
            if not row.exists:
                return False
            row.click()
        log(f"Shopee: add-product page not open, row tapped again ({again + 1})")
        time.sleep(random.uniform(4, 6))
    return False


SHOPEE_NO_ADD_ROW_NOTE = "หน้าแคปชัน Shopee ไม่มีแถวเพิ่มสินค้า"


def shopee_add_row(d, wait_s: float = 25):
    """The caption page's add-product row (its symbol, else its own words), waited for up to wait_s seconds."""
    end = time.time() + wait_s
    while True:
        row = d(resourceIdMatches=".*ll_add_product_symbol")
        if row.exists:
            return row
        for t in ("แตะเพื่อเพิ่มสินค้า", "Add products", "Add product"):
            if d(text=t).exists:
                return d(text=t)
        if time.time() >= end:
            return None
        time.sleep(2)


def shopee_add_product(d, product: dict, fail, reopen=None) -> None:
    """16 Dec (Lucky): tag the Shopee product on the Shopee Video post (search by its Shopee name, else the TikTok name)."""
    query = product.get("shopeeTitle") or product.get("query") or product.get("title")
    if not query:
        return
    # 27 Dec (Lucky: "หาสินค้ามาไม่ตรง"; RIFOAM vibration plate posted with the RIFOAM bike, found by name on the phone):
    # a Shopee post goes out only for the item the web confirmed for this clip; without one nothing is searched or posted.
    if not product.get("shopeeTitle") and not product.get("testProducts"):
        fail("sp-no-match", "ค้น Shopee แล้วยังไม่มีสินค้าที่ยืนยันว่าเป็นตัวเดียวกับคลิป จึงไม่โพสต์ Shopee (TikTok ยังโพสต์ตามปกติ)")
    snap(d, "sp-prod-0-post")
    # 16 Dec (seen on the phone): the tappable part is the "แตะเพื่อเพิ่มสินค้า ›" row, not the "เพิ่มสินค้า" title.
    # 29 Dec 22:15 (PUMA 62321dcf: no add-product row at all, twice in a minute; it was there at 19:46 and 21:07): the row
    # is waited for longer, then the page is left and opened again once; still none: the screen is saved and the post
    # stops (never posted without the item). Two of these in a row pause Shopee like two not-confirmed posts.
    row = shopee_add_row(d, 25)
    if row is None and reopen is not None:
        snap(d, "shopee-no-add-row-1", picture=True)
        log("Shopee: no add-product row, leaving the caption page and opening it again once")
        row = shopee_add_row(d, 25) if reopen() else None
    if row is None:
        snap(d, "shopee-no-add-row", picture=True)
        fail("prod-add", f"{SHOPEE_NO_ADD_ROW_NOTE} (รอแล้วและเปิดหน้าใหม่แล้ว) จึงไม่โพสต์")
    human_pause(); row.click()
    time.sleep(random.uniform(4, 6)); snap(d, "sp-prod-1", picture=True)
    if not shopee_products_opened(d):
        fail("prod-open", "กดเพิ่มสินค้าแล้วหน้าเลือกสินค้าไม่เปิด")
    if product.get("testProducts"):  # 26 Dec: search check only. Nothing is added and nothing is posted.
        out, started = [], time.time()
        for i, one in enumerate(product["testProducts"][:10]):
            if time.time() - started > 6 * 60:  # the job is stopped at 15 minutes: keep what was found
                out.append(f"{i + 1}) not reached"); continue
            _tap_exact(d, ["Affiliate"], 4)
            row, q, seen = shopee_find(d, one)
            snap(d, f"sp-test-{i + 1}", picture=True)
            out.append(f"{i + 1}) {(one.get('title') or '')[:40]} {one.get('price')} -> " + (f"FOUND [{q}] {row['title'][:90]} {row['price']}-{row['high']}" if row else "NONE seen: " + "; ".join(f"{t[:40]} {c}" for t, c in list(seen.items())[:8])))
        web_call("phone-dump", {"name": "sp-search-test", "words": "\n".join(out)[:4000], "xml": ""})
        back_out(d); sys.exit(0)
    shopee_pick(d, product, fail)
    snap(d, "sp-prod-3")
    tap_any(d, ["ยืนยัน", "เสร็จ", "Done", "Confirm", "เพิ่มสินค้า ("], timeout=8, desc=False)
    human_pause("long"); snap(d, "sp-prod-4-post")
    log("Shopee: product tagged")


def dump(d, name: str) -> Path:
    """The screen's picture and read, kept on the PC. 30 Dec (Shopee: a failed picture crashed the job with the post one
    tap away): a picture or read that fails is logged and the job goes on, as snap() does."""
    stamp = f"{datetime.now():%Y%m%d-%H%M%S}-{name}"
    try:
        d.screenshot(str(DUMPS / f"{stamp}.png"))
    except Exception as e:
        log(f"dump {name}: no picture ({str(e)[:60]})")
    try:
        xml = d.dump_hierarchy()
        (DUMPS / f"{stamp}.xml").write_text(xml, encoding="utf-8")
        upload_screen(name, xml)
    except Exception as e:
        log(f"dump {name}: no screen read ({str(e)[:60]})")
    log(f"dump saved: {DUMPS / stamp}.png/.xml")
    return DUMPS / stamp


# ---------------------------------------------------------------- ledger / pacing
def ledger() -> list[dict]:
    f = ledger_file()
    return json.loads(f.read_text(encoding="utf-8")) if f.exists() else []


def next_allowed(platform: str = "", account: str = "") -> tuple[bool, str]:
    """Pacing is per platform account (each account has its own 2/day and 4 h gap). TikTok only: 16 Dec, Lucky lifted
    the limits on Facebook, YouTube and Shopee (only a link is posted there)."""
    if not cfg().get("pace_limits", False):  # 16 Dec, Lucky: "จะจำกัดเท่าไร ฉันจัดการเอง ระบบไม่ต้องยุ่ง"
        return True, "โพสต์ได้"
    c = cfg()
    now = datetime.now()
    posts = [datetime.fromisoformat(p["at"]) for p in ledger() if p.get("live")
             and (not platform or p.get("platform") == platform)
             and (not account or p.get("account", "") == account)]
    today = [p for p in posts if p.date() == now.date()]
    q0, q1 = c["quiet_hours"]
    if q0 <= now.hour < q1:
        return False, f"ช่วงพัก {q0:02d}:00-{q1:02d}:00 ไม่โพสต์"
    if len(today) >= c["max_posts_per_day"]:
        return False, f"วันนี้โพสต์ครบ {c['max_posts_per_day']} คลิปแล้ว"
    if posts:
        gap = max(posts) + timedelta(hours=c["min_hours_between_posts"])
        if now < gap:
            return False, f"ต้องเว้นระยะ โพสต์ได้อีกครั้งหลัง {gap:%H:%M}"
    return True, "โพสต์ได้"


# ---------------------------------------------------------------- commands
def cmd_mode(args: list[str]) -> None:
    if args:
        if args[0] not in ("pc", "phone"):
            sys.exit("ใช้ได้แค่ pc หรือ phone")
        MODE_FILE.write_text(json.dumps({"mode": args[0], "changed": datetime.now().isoformat()}), encoding="utf-8")
    print("โหมดตอนนี้:", "มือถือ (phone)" if get_mode() == "phone" else "คอม (pc)")


def cmd_check(_: list[str]) -> None:
    print(adb("devices", "-l"))
    d = connect()
    info = d.info
    print("จอ:", "เปิด" if info.get("screenOn") else "ดับ", "| ขนาด", info.get("displayWidth"), "x", info.get("displayHeight"))
    print("TikTok:", first_installed(d, TIKTOK_PACKAGES) or "ไม่พบ")
    print("Meta AI:", first_installed(d, META_AI_PACKAGES) or "ไม่พบ")
    cands = [p for p in d.app_list() if "meta" in p or "stella" in p or "facebook" in p]
    print("แอปที่เกี่ยวกับ Meta:", ", ".join(cands) or "-")
    print("โหมดงาน:", get_mode())


def cmd_dump(args: list[str]) -> None:
    dump(connect(), args[0] if args else "screen")


def newest_phone_video(since_epoch: int) -> str | None:
    q = ("for d in /sdcard/Download /sdcard/DCIM /sdcard/Movies /sdcard/Pictures; do "
         "find $d -type f \\( -iname '*.mp4' -o -iname '*.mov' \\) -newermt @%d 2>/dev/null; done" % since_epoch)
    files = [f.strip() for f in adb("shell", q).splitlines() if f.strip().startswith("/sdcard")]
    if not files:
        return None
    stamps = {f: int((adb("shell", f"stat -c %Y '{f}'").strip() or "0").split()[0]) for f in files}
    return max(stamps, key=stamps.get)


def cmd_meta_clip(args: list[str]) -> None:
    """Make a 10 s vertical clip in the Meta AI app (free) and copy it to out/clips. Calibrated 2026-12-14."""
    require_phone_mode()
    if not args:
        sys.exit('ใส่คำสั่งสร้างคลิป เช่น meta-clip "Create a vertical video: ..."')
    prompt = args[0]
    d = connect()
    pkg = first_installed(d, META_AI_PACKAGES)
    if not pkg:
        sys.exit("ไม่พบแอป Meta AI บนมือถือ")
    w, h = d.window_size()

    def fail(name, msg):
        words = screen_words(d); dump(d, f"meta-{name}"); d.press("home"); sys.exit(f"{msg}{words}")

    started = int(time.time()) - 5
    d.screen_on(); d.unlock()
    d.app_start(pkg, stop=True); time.sleep(random.uniform(8, 12))
    if d(text="เข้าสู่ระบบ").exists:
        fail("login", "แอป Meta AI ยังไม่ได้ล็อกอิน")
    if d(description="แชทใหม่").exists:
        d(description="แชทใหม่").click(); human_pause()
    box = d(className="android.widget.EditText")
    if not box.wait(timeout=15):
        fail("no-input", "หาช่องพิมพ์ไม่เจอ")
    box.click(); human_pause()
    if not prompt.lower().startswith(("create", "make", "สร้าง")):
        prompt = "Create a vertical video: " + prompt
    type_human(d, prompt); human_pause()
    if not tap_any(d, ["ส่ง", "Send"], timeout=6):
        fail("send", "หาปุ่มส่งไม่เจอ")
    log(f"meta-ai prompt sent: {prompt}")
    time.sleep(2); hide_keyboard(d)
    # wait for the clip: a duration label like 0:10 shows on the result
    end = time.time() + cfg()["meta_wait_max_s"]
    found = False
    while time.time() < end:
        time.sleep(random.uniform(6, 10))
        hide_keyboard(d)  # the app keeps re-opening it, and it covers the result
        if d(textMatches=r"^\d:\d\d$").exists:
            found = True; break
    if not found:
        fail("timeout", "รอนานแล้วยังไม่ได้วิดีโอ (Meta AI อาจตอบเป็นรูปภาพหรือข้อความ)")
    human_pause("long")
    hide_keyboard(d)
    label = d(textMatches=r"^\d:\d\d$").info["bounds"]
    # the clip card sits just above/left of its duration label: tap its upper part
    d.click(max(int(w * 0.2), label["left"] - int(w * 0.25)), max(int(h * 0.3), label["top"] - int(h * 0.35)))
    human_pause("long")
    if not tap_any(d, ["บันทึก", "Save", "ดาวน์โหลด", "Download"], timeout=10):
        fail("save", "เปิดวิดีโอแล้วหาปุ่มบันทึกไม่เจอ")
    time.sleep(6)
    path = newest_phone_video(started)
    if not path:
        fail("no-file", "บันทึกแล้วแต่ไม่พบไฟล์วิดีโอใหม่ในมือถือ")
    dest = CLIPS / f"meta-{SERIAL}-{datetime.now():%Y%m%d-%H%M%S}{Path(path).suffix}"
    adb("pull", path, str(dest), check=True)
    tap_any(d, ["ปิดสื่อ"], timeout=3)
    d.press("home")
    log(f"clip saved: {dest}")


def _dismiss_tiktok_prompts(d, pages: bool = True) -> bool:
    """Close TikTok's one-time screens that cover the app. True when one was closed.

    21 Dec (vjraseee): a freshly added account asks for contacts access ("อนุญาตให้เข้าถึงรายชื่อติดต่อ...").
    22 Dec (Lucky saw it on the phone): after an account switch a "follow new friends" page pops up. Decline / skip /
    close these; never tap a follow button."""
    asks = ["อนุญาต", "Allow", "ไม่ใช่ตอนนี้", "Not now", "ข้าม", "Skip", "เพื่อน", "friends", "Friends", "รายชื่อติดต่อ", "contacts",
            "SMS", "sms", "ข้อความ SMS", "อัปเดต", "อัพเดท"]
    no = ["ไม่อนุญาต", "Don't allow", "Don\u2019t allow", "ไม่ใช่ตอนนี้", "Not now", "ข้าม", "Skip", "ภายหลัง", "Later", "ยกเลิก", "Cancel",
          "ไม่ ขอบคุณ", "ไม่, ขอบคุณ", "ไม่ล่ะ ขอบคุณ", "ไม่ ขอบคุณค่ะ", "ไม่รับ", "ไม่", "ปฏิเสธ", "No thanks", "No, thanks", "Decline", "No"]
    closed = False
    # 22 Dec 22:15 (seen live): a post cut off half way (the computer restarted) leaves "แก้ไขโพสต์นี้ต่อหรือไม่" (continue
    # editing this post?) over the app. Throw the old edit away (its clip is posted again from the queue), else keep it
    # as a draft; never continue it.
    for _ in range(2):
        if not any(d(textContains=t).exists for t in ("แก้ไขโพสต์นี้ต่อ", "Continue editing", "continue editing")):
            break
        if not tap_exact(d, ["ทิ้ง", "ละทิ้ง", "Discard", "บันทึกแบบร่าง", "Save draft"], timeout=2):
            d.press("back")
        closed = True; log("TikTok: closed the continue-editing question"); time.sleep(2)
    for _ in range(4):
        if not any(d(textContains=t).exists or d(descriptionContains=t).exists for t in asks):
            break
        if tap_exact(d, no, timeout=2):
            closed = True; log("TikTok: closed a pop-up"); time.sleep(1.5); continue
        # 22 Dec 00:46 (Lucky saw it): a sheet "receive updates by SMS?" covering the lower half: decline, else go back
        if any(d(textContains=t).exists for t in ("SMS", "sms")) and any(
                d(textContains=t).exists for t in ("อัปเดต", "อัพเดท", "update", "Update", "รับ")):
            for sel in (d(description="ปิด"), d(description="Close")):
                if sel.exists:
                    sel.click(); break
            else:
                d.press("back")
            closed = True; log("TikTok: closed the SMS sheet"); time.sleep(2); continue
        friends = any(d(textContains=t).exists for t in ("เพื่อน", "friends", "Friends"))
        bar = d(text="โปรไฟล์").exists or d(text="Profile").exists
        if pages and friends and not bar:  # a full page of friend suggestions: close it (X) or go back
            for sel in (d(description="ปิด"), d(description="Close"), d(text="ปิด"), d(text="Close")):
                if sel.exists:
                    sel.click(); break
            else:
                d.press("back")
            closed = True; log("TikTok: closed the friends page"); time.sleep(2); continue
        break
    return closed


def _tiktok_clear_screen(d) -> None:
    """Make sure the app's own bottom bar is reachable: wake a blind reader, then close pop-ups."""
    if reader_blind(d):
        restart_reader(d)
    _dismiss_tiktok_prompts(d)


TIKTOK_ACCOUNT_LIST = ("เพิ่มบัญชี", "Add account")
TIKTOK_SIGN_IN = ("เข้าสู่ระบบ TikTok", "Log in to TikTok", "สมัครใช้งาน TikTok", "Sign up for TikTok",
                  "ใช้โทรศัพท์/อีเมล/ชื่อผู้ใช้", "Use phone / email / username", "ดำเนินการต่อด้วย Google", "Continue with Google",
                  # 29 Dec (3ff73307's last screen): "เพิ่มบัญชีอื่น" on it holds "เพิ่มบัญชี", so this is looked for first
                  "ยินดีต้อนรับกลับมา", "Welcome back", "สร้างบัญชี", "Create account")


def _on_screen(d, words) -> bool:
    return any(d(textContains=t).exists or d(descriptionContains=t).exists for t in words)


def _tiktok_stop_if_sign_in(d) -> None:
    """29 Dec 16:19 (Kera deletion 3ff73307 ended on TikTok's sign-in page): the sign-in or add-account page is never
    gone through; the run backs out and stops, nothing else is tapped."""
    if _on_screen(d, TIKTOK_SIGN_IN):
        snap(d, "tt-sign-in", picture=True); d.press("back"); time.sleep(1); d.press("home")
        sys.exit("TikTok เปิดหน้าเข้าสู่ระบบ/เพิ่มบัญชี ระบบหยุดไว้ก่อน ไม่ได้กดอะไรต่อ")


def _tiktok_close_account_list(d) -> None:
    """The account list (it carries "เพิ่มบัญชี") is closed with Back before anything at the bottom is tapped; one that
    stays open stops the run (the bottom right of the list is "เพิ่มบัญชี", never the Profile tab)."""
    _tiktok_stop_if_sign_in(d)
    for _ in range(2):
        if not _on_screen(d, TIKTOK_ACCOUNT_LIST):
            return
        log("TikTok: account list still open, closing it"); d.press("back"); time.sleep(2)
    if _on_screen(d, TIKTOK_ACCOUNT_LIST):
        snap(d, "tt-list-open", picture=True); d.press("home")
        sys.exit("รายการสลับบัญชี TikTok ปิดไม่ได้ ระบบหยุดไว้ก่อน ไม่ได้กดอะไรต่อ")


def _tiktok_profile_tab(d) -> None:
    """Tap TikTok's bottom Profile tab: by its label's position when the reader sees it, else by where the tab sits
    (bottom right). 21 Dec: right after an account switch a plain tap on the label left the Home feed on screen.
    29 Dec (3ff73307): never while the account list is open, and a sign-in page after it stops the run."""
    _tiktok_stop_if_sign_in(d)
    _tiktok_close_account_list(d)
    w, h = d.window_size()
    for sel in (d(text="โปรไฟล์"), d(text="Profile"), d(description="โปรไฟล์"), d(description="Profile")):
        if sel.exists:
            try:
                b = sel.info["bounds"]
                x, y = (b["left"] + b["right"]) // 2, (b["top"] + b["bottom"]) // 2
                if y > h * 0.8:
                    human_pause(); d.click(x, y); log("tap Profile tab"); return
            except Exception:
                pass
    tab = bottom_bar_last_tab(d.dump_hierarchy(), w, h)
    if tab is None:
        snap(d, "tt-no-profile-tab", picture=True); dump(d, "tt-no-profile-tab")
        sys.exit("หาแท็บโปรไฟล์ของ TikTok ไม่เจอ (อ่านแถบล่างไม่ได้) ไม่ได้แตะตามตำแหน่ง จึงหยุดไว้ก่อน")
    human_pause(); d.click(*tab); log(f"tap Profile tab (the bottom bar's last tab at {tab})")
    time.sleep(1.5); _tiktok_stop_if_sign_in(d)


def _tiktok_profile_is(d, username: str) -> bool:
    """On the Profile tab: the shown @name (or, on TikTok versions that hide it, a label carrying the name) is username.

    21 Dec: after a switch TikTok reloads and lands on the Home feed, and the first taps can be lost while it reloads, so
    wait for the bottom bar, tap the Profile tab by position, and try a few times before giving up."""
    def shown() -> bool:
        return bool(d(text=f"@{username}").exists or d(textContains=f"@{username}").exists
                    or d(descriptionContains=username).exists or d(text=username).exists)
    end = time.time() + 25  # let the app finish reloading after the switch
    while time.time() < end and not (d(text="โปรไฟล์").exists or d(text="Profile").exists or d(description="โปรไฟล์").exists):
        time.sleep(1.5)
    if reader_blind(d):
        restart_reader(d)
    for i in range(4):
        if d(text=f"@{username}").wait(timeout=4 if i else 2) or shown():
            return True
        _dismiss_tiktok_prompts(d)
        _tiktok_profile_tab(d)
        time.sleep(random.uniform(4, 6))
        if d(text=f"@{username}").wait(timeout=10) or shown():
            return True
        if reader_blind(d):
            restart_reader(d)
            if shown():
                return True
        if i == 1:
            w, h = d.window_size()
            d.swipe(w * 0.5, h * 0.3, w * 0.5, h * 0.85, duration=0.25); time.sleep(1.5)
    other = d(textStartsWith="@")
    if other.exists:
        try:
            log(f"TikTok profile shows {other.info.get('text')} instead of @{username}")
        except Exception:
            pass
    snap(d, "tt-switched-profile", picture=True)
    return shown()


def _tiktok_switch_via_settings(d, username: str):
    """22 Dec 01:13 (@rosierachel._): on the profile a clickable layer covered the top of the screen (a holiday banner),
    so tapping the name never opened the account list. Second way in: menu > Settings and privacy > Switch account."""
    log("TikTok: opening the account list from Settings")
    d.press("back"); time.sleep(1.5)
    if not (d(text="โปรไฟล์").exists or d(text="Profile").exists):
        d.press("back"); time.sleep(1.5)
    _tiktok_profile_tab(d); time.sleep(3)
    if not tap_exact(d, ["เมนูโปรไฟล์", "Profile menu", "เมนู", "Menu"], timeout=6):
        return None
    human_pause("long")
    if not tap_any(d, ["การตั้งค่าและความเป็นส่วนตัว", "Settings and privacy"], timeout=8):
        d.press("back"); return None
    human_pause("long")
    w, h = d.window_size()
    for _ in range(8):
        if tap_exact(d, ["สลับบัญชี", "Switch account"], timeout=2):
            human_pause("long")
            for sel in (d(description=username, className="android.widget.Button"), d(text=username), d(descriptionContains=username),
                        d(textContains=username)):
                if sel.wait(timeout=6):
                    return sel
            return None
        d.swipe(w * 0.5, h * 0.8, w * 0.5, h * 0.3, duration=0.3); time.sleep(1.2)
    return None


def _row_ticked(row) -> bool:
    """An account row the list marks as the current one (checked or selected)."""
    try:
        info = row.info
    except Exception:
        return False
    return bool(info.get("checked") or info.get("selected"))


def ensure_tiktok_account(d, username: str) -> None:
    """Switch TikTok to @username via Profile > name > สลับบัญชี (each account logged in once on the phone)."""
    if not username or username == PLACEHOLDER_ACCOUNT:  # name not known: post as whoever is logged in
        return
    _tiktok_clear_screen(d)
    if not tap_any(d, ["โปรไฟล์", "Profile"], timeout=10):
        if _dismiss_tiktok_prompts(d) and tap_any(d, ["โปรไฟล์", "Profile"], timeout=10):
            pass
        else:
            dump(d, "tt-profile"); sys.exit("เปิดหน้าโปรไฟล์ TikTok ไม่ได้")
    human_pause("long")
    if d(text=f"@{username}").exists:
        log(f"TikTok already @{username}"); tap_any(d, ["หน้าหลัก", "Home"], timeout=5); human_pause(); return
    handle = d(textStartsWith="@")
    if not handle.wait(timeout=12):  # 16 Dec: the profile can load slowly, or open scrolled down past the @name
        w, h = d.window_size()
        for _ in range(3):
            d.swipe(w * 0.5, h * 0.3, w * 0.5, h * 0.85, duration=0.25); time.sleep(1)
        if d(text=f"@{username}").exists:
            log(f"TikTok already @{username}"); tap_any(d, ["หน้าหลัก", "Home"], timeout=5); human_pause(); return
    if not handle.wait(timeout=12) and reader_blind(d):
        # 21 Dec 23:40 (@rosierachel._): the screen reader saw only the status bar on the profile; restart it, look again
        restart_reader(d); _tiktok_profile_tab(d); time.sleep(4)
        if d(text=f"@{username}").exists:
            log(f"TikTok already @{username}"); tap_any(d, ["หน้าหลัก", "Home"], timeout=5); human_pause(); return
        handle = d(textStartsWith="@")
    if not handle.wait(timeout=12) and _dismiss_tiktok_prompts(d):
        # 23 Dec 16:50 (@rosierachel._): a dialog ("ตกลง" / "ไม่อนุญาต") came up over the profile: closed, look again
        _tiktok_profile_tab(d); time.sleep(4)
        if d(text=f"@{username}").exists:
            log(f"TikTok already @{username}"); tap_any(d, ["หน้าหลัก", "Home"], timeout=5); human_pause(); return
        handle = d(textStartsWith="@")
    if not handle.wait(timeout=12):
        if len(phone_accounts(SERIAL, "tiktok")) <= 1:  # 16 Dec: newer TikTok hides the @name; one account = nothing to switch
            log(f"TikTok: @name not shown, the phone has one TikTok account: going on as @{username}")
            tap_any(d, ["หน้าหลัก", "Home"], timeout=5); human_pause(); return
        words = screen_words(d); dump(d, "tt-handle"); sys.exit(f"หาชื่อบัญชี TikTok ไม่เจอ{words}")
    b = handle.info["bounds"]
    d.click((b["left"] + b["right"]) // 2, b["top"] - (b["bottom"] - b["top"]))  # display name above @handle opens the switcher
    human_pause("long")
    acct = d(description=username, className="android.widget.Button")
    if not acct.wait(timeout=8):
        # 21 Dec: the switcher sometimes did not open on the first tap (the profile was still on screen): tap the
        # display name itself (the button just above the @name) once more and wait longer; the list may show plain text.
        top = d(className="android.widget.Button", textMatches=r"^[^@].*")
        name_btn = next((el for el in (top[i] for i in range(min(top.count, 6))) if el.info["bounds"]["bottom"] <= b["top"] + 4
                         and el.info["bounds"]["top"] >= b["top"] - 3 * (b["bottom"] - b["top"])), None)
        if name_btn is not None:
            name_btn.click()
        else:
            d.click((b["left"] + b["right"]) // 2, b["top"] - (b["bottom"] - b["top"]))
        human_pause("long")
        for sel in (d(description=username, className="android.widget.Button"), d(text=username), d(descriptionContains=username)):
            if sel.wait(timeout=6):
                acct = sel; break
        if not acct.exists and reader_blind(d):
            # 22 Dec 00:03 / 00:47 (@rosierachel._): the account list came back blind (only the system bars): restart
            # the reader and look again, the list stays open meanwhile
            restart_reader(d)
            for sel in (d(description=username, className="android.widget.Button"), d(text=username), d(descriptionContains=username)):
                if sel.wait(timeout=6):
                    acct = sel; break
    if not acct.exists:
        acct = _tiktok_switch_via_settings(d, username) or acct
    if not acct.exists:
        # 22 Dec 01:41 (seen in the list): the list names an account by its display name ("Khunming Pawichaya") instead
        # of its @name. Try each account the list shows that is not one of the phone's other known @names, and keep it
        # only if its profile then shows @username.
        known = {a.lower().lstrip("@") for a in phone_accounts(SERIAL, "tiktok")} - {username.lower()}
        rows = d(className="android.widget.Button", descriptionMatches=r".+")
        names = []
        for i in range(min(rows.count, 10)):
            try:
                info = rows[i].info
            except Exception:
                continue
            desc = (info.get("contentDescription") or "").strip()
            if desc and desc.lower() not in known and desc not in ("เพิ่มบัญชี", "Add account", "ปิด", "Close") \
                    and info["bounds"]["top"] > d.window_size()[1] * 0.3:
                names.append(desc)
        dump(d, "tt-switch")
        for name in names:
            sel = d(description=name, className="android.widget.Button")
            if not sel.exists:
                break
            log(f"TikTok: @{username} not listed by name; trying the account shown as '{name}'")
            sel.click(); time.sleep(random.uniform(6, 10)); _tiktok_clear_screen(d)
            if _tiktok_profile_is(d, username):
                log(f"TikTok switched to @{username} (listed as '{name}')")
                tap_any(d, ["หน้าหลัก", "Home"], timeout=5); human_pause(); return
            words = screen_words(d); dump(d, "tt-switched-other")
            sys.exit(f"ในรายการสลับบัญชีไม่มี @{username} มีแต่ '{name}' ซึ่งไม่ใช่ @{username} (ล็อกอิน @{username} ใน TikTok ของมือถืออีกครั้ง){words}")
    if not acct.exists:
        d.press("back")
        sys.exit(f"บัญชี @{username} ยังไม่ได้ล็อกอินใน TikTok ของมือถือนี้ (กด 'เพิ่มบัญชี' ในแอปครั้งแรกครั้งเดียว)")
    snap(d, "tt-switch-list")
    if _row_ticked(acct):
        # 29 Dec 16:18 (3ff73307): the list opened with @username already ticked; tapping it left the list open.
        log(f"TikTok: @{username} already ticked in the list, closing it")
    else:
        acct.click(); time.sleep(random.uniform(6, 10))
    snap(d, "tt-switch-after")
    _tiktok_stop_if_sign_in(d)
    _tiktok_close_account_list(d)
    # 25 Dec (TECNO): on a phone it does not know, TikTok asks the account owner to verify by e-mail or SMS. Only the
    # owner may do that: stop here and say so.
    if any(d(textContains=t).exists for t in ("ตรวจสอบยืนยันว่าเป็นคุณ", "วิธีการตรวจสอบยืนยัน", "Verify it", "Verify your identity")):
        d.press("home")
        sys.exit(f"TikTok ให้ยืนยันตัวตนของ @{username} บนมือถือเครื่องนี้ เปิดแอป TikTok สลับไป @{username} แล้วยืนยันเองครั้งเดียว จากนั้นสั่งโพสต์ใหม่")
    _tiktok_clear_screen(d)
    # 21 Dec (Lucky's 3-account run): after the switch TikTok opens the Home feed, not the profile, so the @name was never
    # on screen and every switch was reported as failed. Open the profile again and look for the new account there.
    if not _tiktok_profile_is(d, username):
        dump(d, "tt-switched"); sys.exit(f"สลับไป @{username} ไม่สำเร็จ")
    log(f"TikTok switched to @{username}")
    tap_any(d, ["หน้าหลัก", "Home"], timeout=5); human_pause()


@post_command("tiktok")
def cmd_tiktok_post(args: list[str]) -> None:
    require_phone_mode()
    live = "--live" in args
    args = [a for a in args if a != "--live"]
    if len(args) < 2:
        sys.exit('ใช้: tiktok-post <ไฟล์วิดีโอ> "<แคปชัน>" [--live]')
    video, caption = Path(args[0]), args[1]
    if not video.exists():
        sys.exit(f"ไม่พบไฟล์ {video}")
    if live:
        ok, why = next_allowed("tiktok", ACCOUNT)
        if not ok:
            sys.exit(f"ยังไม่โพสต์: {why}")
    d = connect()
    account = account_for("tiktok")
    pkg = first_installed(d, TIKTOK_PACKAGES)
    if not pkg:
        sys.exit("ไม่พบแอป TikTok บนมือถือ")
    # push the clip into the phone gallery
    remote = f"/sdcard/DCIM/ViralFlow/{gallery_name(video)}"
    adb("shell", "mkdir -p /sdcard/DCIM/ViralFlow")
    try:
        clear_old_gallery()
    except Exception:
        pass
    adb("push", str(video), remote, check=True)
    # 17 Dec (seen): adb push keeps the clip's own (older) date, so the gallery sorted it below newer files and
    # YouTube's picker could not see it. Date it now so it is always the first tile.
    adb("shell", "touch", remote)
    adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", f"file://{remote}")
    log(f"pushed {video.name} -> {remote}")
    d.screen_on(); d.unlock()
    d.app_start(pkg, stop=True); time.sleep(random.uniform(6, 10))
    w, h = d.window_size()
    if account:
        ensure_tiktok_account(d, account)
        # 23 Dec (Lucky: "ให้ระบบปักตะกร้าโชว์เคสใหม่เองเลย ไม่มีก็ให้ระบบทำเพิ่มมาเลย"): put the clip's product in this
        # account's showcase first, so the basket can always be pinned on every account.
        try:
            _SHOP_PAGE["on"] = True
            tiktok_add_to_showcase(d, pkg, job_product())
        except TikTokUnavailable as e:
            snap(d, "tt-sc-refused", picture=True)
            sys.exit(f"TikTok ไม่ให้ปักสินค้านี้ ({e}) ไม่โพสต์ ให้ลงสินค้าอื่นแทน")
        except ShowcaseNoMatch as e:
            snap(d, "tt-sc-no-match", picture=True); _SHOP_PAGE["on"] = False; tiktok_home(d, pkg)
            sys.exit(str(e))
        except (ShowcaseNoPanel, BuyTapRefused) as e:
            # 30 Dec 01:30: the step stops with its reason; TikTok goes back to its feed before "+" is looked for.
            print(f"SHOWCASE_STOPPED: {e}", flush=True); log(f"TikTok showcase step stopped: {e}")
            _SHOP_PAGE["on"] = False
            if not tiktok_home(d, pkg, stay=True):
                sys.exit(f"{e} · เปิด TikTok กลับไปหน้าฟีดไม่ได้ จึงไม่โพสต์ต่อ")
        except Exception as e:
            # 30 Dec 01:30 (the job then failed on "หาปุ่มสร้าง (+) ไม่เจอ", still on the product page): back to the feed.
            log(f"TikTok showcase add skipped: {e}")
            _SHOP_PAGE["on"] = False
            if not tiktok_home(d, pkg, stay=True):
                sys.exit(f"ขั้นเพิ่มสินค้าเข้าโชว์เคสไม่สำเร็จ ({str(e)[:80]}) และเปิด TikTok กลับไปหน้าฟีดไม่ได้ จึงไม่โพสต์ต่อ")
        finally:
            _SHOP_PAGE["on"] = False
    # browse a little first, like a person
    for _ in range(random.randint(1, 3)):
        d.swipe(w * 0.5, h * 0.75, w * 0.5, h * 0.25, duration=random.uniform(0.2, 0.45))
        time.sleep(random.uniform(3, 9))
    def fail(name: str, msg: str):
        # 30 Dec: back out of the composer, discarding (never "save draft"), so no filled caption is left open.
        words = screen_words(d); dump(d, f"tiktok-{name}"); dismiss_tiktok_box(d); back_out(d); time.sleep(1); close_pip()
        # 30 Dec 11:13: the composer stayed open after backing out; closing TikTok leaves nothing open (no draft is saved).
        # 15:45 (c801815d): TikTok then reopened on its camera page: it is reopened here and brought to its feed.
        tiktok_home(d, pkg)
        sys.exit(f"{msg}{words}")

    # 1. "สร้าง" (+) in the bottom bar (calibrated on OPPO CPH1969, TikTok Thai UI, 2026-12-14)
    # 31 Dec 13:52 (lunarissie, dump tiktok-camera): after the feed browsing the camera opened with the effects strip and
    # a sound already on ("Lunaris - เสียงต้นฉบับ"), mode tabs 60 วินาที / 15 วินาที / รูปภาพ / ข้อความ and no "กล้อง". Only
    # the bottom bar's "+" is pressed; a camera page with a sound or effects on is left by its X, and + pressed again
    # (at most twice): that sound could be laid over our clip.
    _tiktok_clear_screen(d)
    for attempt in range(3):
        plus = bottom_create(_dump(d), w, h)
        if plus is None:
            fail("create", "หาปุ่มสร้าง (+) ไม่เจอ")
        human_pause(); d.click(*plus); human_pause("long")
        # 2. camera/mic permission prompts: allow only this time
        for _ in range(3):
            if not tap_any(d, ["เฉพาะครั้งนี้", "Only this time", "While using the app"], timeout=3, desc=False):
                break
            human_pause()
        end_at = time.time() + 10
        while time.time() < end_at and not camera_page(_dump(d)):
            time.sleep(1)
        xml = _dump(d)
        if not camera_page(xml):
            fail("camera", "ไม่เข้าหน้ากล้อง")
        extra = camera_extras(xml)
        if not extra:
            break
        log(f"TikTok: the camera page opened with {extra}: left by its X, + pressed again ({attempt + 1})")
        snap(d, "tt-camera-extra", picture=True)
        if attempt == 2:
            fail("camera", f"หน้ากล้อง TikTok เปิดมาพร้อม{extra} 3 ครั้ง จึงไม่โพสต์ (เสียงนั้นอาจทับคลิปของเรา)")
        # 31 Dec 13:52 dump: the page's own X is the top-left one (desc '@2131823691'); the two "ปิด" close the sound
        # and the effects strip only and do not leave the page.
        x = camera_page_x(xml, w, h)
        if x:
            d.click(*x)
        else:
            d.press("back")
        time.sleep(2)
        if not tiktok_home(d, pkg, stay=True):
            fail("camera", f"หน้ากล้อง TikTok มี{extra} และกลับหน้าฟีดไม่ได้ จึงไม่โพสต์")
    # 3. gallery thumbnail at the bottom-left of the camera screen
    thumb = pick_clickable(d, lambda b: b[0] < w * 0.05 and b[1] > h * 0.8 and b[2] < w * 0.4, "FrameLayout") \
        or bottom_left_tile(_dump(d), w, h)
    if not thumb:
        fail("gallery", "หารูปคลังภาพมุมล่างซ้ายของหน้ากล้องไม่เจอ ไม่ได้แตะตามตำแหน่ง")
    d.click(*thumb)
    human_pause("long")
    # 4. Videos tab, then the newest video (the one just pushed) = first tile
    tap_any(d, ["วิดีโอ", "Videos"], timeout=8, desc=False); human_pause()
    tabs_bottom = d(text="วิดีโอ").info["bounds"]["bottom"] if d(text="วิดีโอ").exists else int(h * 0.155)
    # 30 Dec 20:33 (c444077e): a floating banner ("ฟีเจอร์พิเศษ / อัปโหลดวิดีโอความยาวสูงสุด 3 นาที", X on its right) lay
    # over the first row; the tap at the first tile's middle hit its lower edge and no clip was picked. The banner is
    # closed by its X (never its offer), the tile tapped where nothing covers it, and the pick checked by ถัดไป.
    pick_first_clip(d, w, h, tabs_bottom, fail, mp4_seconds(video))
    # 5. Next (gallery) -> Next (editor). Never tap "สตอรี่ของคุณ" (that posts a story).
    # 22 Dec 00:00 (three posts in a row): a plain click on "ถัดไป" left the gallery open (the clip ticked, its own
    # "ถัดไป" button at the bottom), so the editor and the caption never came. Tap the visible button by its centre,
    # check the gallery closed, and tap again if not.
    def tap_next() -> None:
        best = None
        sel = d(text="ถัดไป")
        for i in range(min(sel.count, 6)):
            try:
                b = sel[i].info["bounds"]
            except Exception:
                continue
            if b["right"] - b["left"] < 20 or b["bottom"] - b["top"] < 20 or b["top"] < 0 or b["bottom"] > h:
                continue
            if best is None or b["bottom"] > best["bottom"]:
                best = b
        human_pause()
        if best:
            d.click(*clear_point(d, best))
        else:
            sel.click()

    def in_gallery() -> bool:
        return bool(d(text="ใช้เลย์เอาต์").exists or d(text="การบันทึก LIVE").exists or d(text="ล่าสุด").exists)

    def tiktok_page() -> str:
        """30 Dec 20:52 (2a96200e): with the gallery's multi-select off, a tile opens the editor (or the post page) straight
        away. Which page is open, from its own words: "post" (caption box with โพสต์/ร่าง), "editor" (สตอรี่ของคุณ with
        ถัดไป), "gallery", or "" (cannot tell)."""
        words = _screen_words(d)
        if d(className="android.widget.EditText").exists and (d(text="โพสต์").exists or d(text="ร่าง").exists or "เพิ่มคำอธิบาย" in words):
            return "post"
        if in_gallery():
            return "gallery"
        if d(text="ถัดไป").exists and (d(text="สตอรี่ของคุณ").exists or "สตอรี่ของคุณ" in words):
            return "editor"
        return ""

    seen_pages, blind = [], False
    for step in range(8):
        page = tiktok_page()
        if not page:
            time.sleep(3); page = tiktok_page()
        if not page and not blind and reader_blind(d):
            restart_reader(d); blind = True; page = tiktok_page()
        seen_pages.append(page or "?")
        if page == "post":
            break
        if page in ("gallery", "editor") and d(text="ถัดไป").exists:
            # nothing in the bottom row is pressed while deciding; only the page's own ถัดไป is
            if page == "gallery" and seen_pages.count("gallery") > 3:
                fail("pick-next", "กดถัดไปในแกลเลอรีแล้วไม่ไปต่อ")
            if page == "editor" and seen_pages.count("editor") > 3:
                fail("editor", "กดถัดไปในหน้าแก้ไขแล้วไม่ไปต่อ")
            tap_next(); human_pause("long"); time.sleep(4 if page == "gallery" else 2)
            continue
        if page == "gallery":
            fail("pick", "เลือกวิดีโอแล้วไม่เจอปุ่มถัดไป (ยังไม่ได้โพสต์ ลองใหม่ได้)")
        time.sleep(4)
    log(f"TikTok: pages after the pick: {' > '.join(seen_pages)}")
    if seen_pages[-1] != "post":
        snap(d, "tiktok-page-unknown", picture=True)
        fail("editor", f"หน้าโพสต์ไม่ขึ้น (เห็น: {' > '.join(seen_pages)}) ยังไม่ได้โพสต์ ลองใหม่ได้")
    # 6. caption
    _dismiss_tiktok_prompts(d, pages=False)  # 22 Dec: e.g. the "updates by SMS?" sheet over the lower half
    box = d(className="android.widget.EditText")
    # 22 Dec 02:27-02:50 (four posts): the editor's "ถัดไป" tap was ignored (the clip was still being prepared), so the
    # editor stayed on screen. Wait, and tap it again while the editor ("สตอรี่ของคุณ" beside it) is still showing.
    for _ in range(3):
        if box.wait(timeout=10):
            break
        if not (d(text="สตอรี่ของคุณ").exists and d(text="ถัดไป").exists):
            break
        log("TikTok: still on the editor after Next: tapping it again"); time.sleep(random.uniform(3, 5)); tap_next(); human_pause("long")
    if not box.wait(timeout=15):
        fail("caption", "หาช่องคำอธิบายไม่เจอ")
    box.click(); human_pause()
    caption = limit_hashtags(caption, 5)
    type_human(d, caption + " ")  # trailing space closes the hashtag suggestion list
    if not caption_matches(d, caption):
        dump(d, "tiktok-caption-mismatch"); back_out(d)
        sys.exit("คำบรรยายในช่องไม่ตรงกับที่ส่งไป (แอปแก้ข้อความระหว่างพิมพ์) ไม่ไปต่อ")
    human_pause(); keyboard_down(d); human_pause()   # 30 Dec: Back only while the keyboard is up
    try:
        tiktok_add_product(d, job_product(), fail)
    except TikTokUnavailable as e:
        dump(d, "tiktok-prod-refused"); dismiss_tiktok_box(d); back_out(d); close_pip()
        try:
            d.app_stop(pkg)
        except Exception:
            pass
        sys.exit(f"TikTok ไม่ให้ปักสินค้านี้ ({e}) ไม่โพสต์ ให้ลงสินค้าอื่นแทน")
    # 27 Dec: TikTok's own AI-generated label, like Facebook's and Shopee's. Not found: posted anyway, and flagged.
    why = tiktok_ai_label(d)
    print("AILABEL: on" if not why else f"AILABEL: missing {why}", flush=True)
    if why:
        log(f"TikTok: AI label not on ({why}), posting without it")
    # 17 Dec (seen live): back on the post screen TikTok's preview video keeps playing and a screen read can come back
    # with only the status bar for a while; one instant look then missed the Post button. Look again for up to 20 s.
    post_btn = d(text="โพสต์", className="android.widget.Button")
    end = time.time() + 20
    restarted = False
    while time.time() < end:
        for t in ("โพสต์", "Post"):
            sel = d(text=t, className="android.widget.Button")
            if sel.exists:
                post_btn = sel; break
        else:
            if not restarted and time.time() > end - 12 and reader_blind(d):
                restart_reader(d); restarted = True; end += 10
            time.sleep(1.5); continue
        break
    dump(d, "tiktok-before-post")
    red = None
    if not post_btn.exists and _dismiss_tiktok_prompts(d, pages=False):
        for t in ("โพสต์", "Post"):
            sel = d(text=t, className="android.widget.Button")
            if sel.wait(timeout=4):
                post_btn = sel; break
    if not post_btn.exists:
        # 18 Dec (seen again): the screen read stayed blind even after a restart. TikTok's Post button is the red
        # button at the bottom right: find it in a screenshot instead (screenshots do not depend on the screen read).
        # 30 Dec: on a shop page the red button there is "ซื้อเลย". A live post presses by colour only when the screen's
        # own words show the post screen (caption box or "เพิ่มลิงก์", no buy button); otherwise it stops.
        words = _screen_words(d)
        if tiktok_shop_page(d, words) or (live and not (words.strip() and (d(className="android.widget.EditText").exists or "เพิ่มลิงก์" in words or "Add link" in words))):
            snap(d, "tiktok-err-post", picture=True)
            fail("post-btn", "หาปุ่มโพสต์ไม่เจอ และยืนยันไม่ได้ว่าอยู่หน้าโพสต์ ไม่กดปุ่มสีแดง")
        red = find_color_button(d, (254, 44, 85), (0.5, 0.8, 1.0, 1.0))
        if not red:
            snap(d, "tiktok-err-post", picture=True)
            fail("post-btn", "หาปุ่มโพสต์ไม่เจอ")
        log(f"TikTok: Post button found by colour at {red}")
    if not live:
        # back out without posting or saving a draft
        for _ in range(6):
            d.press("back"); time.sleep(1.5)
            tap_any(d, ["ละทิ้ง", "ทิ้ง", "Discard"], timeout=1, desc=False)
        if camera_page(_dump(d)):
            x = camera_page_x(_dump(d), w, h)
            d.click(*x) if x else d.press("back")  # the camera page's own X, found by its place among the nodes
        d.press("home")
        tiktok_home(d, pkg)
        log("DRY RUN ok: reached the Post button with caption typed; nothing published.")
        return
    held_before_post(d)
    human_pause()
    if tiktok_shop_page(d):
        fail("post-shop-page", "หน้าจอเป็นหน้าร้านค้า ไม่ใช่หน้าโพสต์ ไม่กดโพสต์")
    why = "" if red else clear_to_tap(d, post_btn)
    if why:
        fail("post-covered", f"ปุ่มโพสต์{why} ไม่ได้กด")
    post_tapped("tiktok")
    if red:
        d.click(*red)
    else:
        click_clear(d, post_btn)
    log("tap 'โพสต์'")
    time.sleep(random.uniform(10, 20))
    record_post("tiktok", account, video)
    log(f"POSTED to TikTok: {video.name}")
    after_post(d, "tiktok")


_RUN_TAG = time.strftime("%H%M%S")


def gallery_name(video: Path) -> str:
    """16 Dec: a plain name in the gallery (Thai, spaces and "·" in the file name kept YouTube from finding the tile).
    17 Dec (seen): the same clip pushed again for another app kept its first gallery entry and date, so YouTube's
    picker did not list it first: each run pushes a fresh copy under its own name."""
    import hashlib
    return f"vf_{hashlib.sha1(video.name.encode('utf-8')).hexdigest()[:12]}_{_RUN_TAG}.mp4"


def clear_old_gallery() -> None:
    """Remove our earlier copies (older than 2 hours) so the gallery stays small."""
    adb("shell", "find /sdcard/DCIM/ViralFlow -name 'vf_*.mp4' -mmin +120 -delete")


def clear_gallery_now(serial: str) -> None:
    """18 Dec (Lucky: "โพสแล้วให้ลบคลิปที่โพสเองด้วย"): after each job our copy leaves the phone's gallery straight away
    (the gallery's own index first, so no grey tile stays behind, then the file)."""
    for args in (["content", "delete", "--uri", "content://media/external/file", "--where", "\"_data LIKE '%/DCIM/ViralFlow/vf_%'\""],
                 ["rm", "-f", "/sdcard/DCIM/ViralFlow/vf_*.mp4"]):
        try:
            subprocess.run([adb_path(), "-s", serial, "shell", *args], capture_output=True, timeout=20)
        except Exception:
            pass
    # Apps can keep their own copy of what they posted (Instagram, Facebook, CapCut...): list the clips still on the
    # phone from the last 3 days, so the web shows where they are before anything else is deleted.
    try:
        r = subprocess.run([adb_path(), "-s", serial, "shell", "find /sdcard -path /sdcard/Android -prune -o -name '*.mp4' -mtime -3 -print"],
                           capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=40)
        web_call("phone-dump", {"name": "gallery-left", "words": (r.stdout or "(none)")[:4000], "xml": ""})
    except Exception:
        pass


def push_to_gallery(video: Path) -> str:
    remote = f"/sdcard/DCIM/ViralFlow/{gallery_name(video)}"
    adb("shell", "mkdir -p /sdcard/DCIM/ViralFlow")
    try:
        clear_old_gallery()
    except Exception:
        pass
    adb("push", str(video), remote, check=True)
    # 17 Dec (seen): adb push keeps the clip's own (older) date, so the gallery sorted it below newer files and
    # YouTube's picker could not see it. Date it now so it is always the first tile.
    adb("shell", "touch", remote)
    adb("shell", "am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", f"file://{remote}")
    log(f"pushed {video.name} -> {remote}")
    return remote


_HOME_FEED = ("สำหรับคุณ", "For You", "คุณคิดอะไรอยู่", "คุณกำลังคิดอะไรอยู่", "What's on your mind")


# 30 Dec (YouTube practice): the editor's sheet "ทิ้งการแก้ไข" (close_bottom_sheet_reshoot) throws the clip away; its
# neighbour close_bottom_sheet_exit ("บันทึกเป็นฉบับร่าง") keeps a draft and is never tapped.
YT_DISCARD = ("ทิ้งการแก้ไข", "ทิ้ง", "ทิ้งฉบับร่าง", "ยกเลิกการอัปโหลด", "Discard edits", "Discard")
_DISCARD_IDS = ("close_bottom_sheet_reshoot",)
_FEED_IDS = ("pivot_bar", "feed_tab", "sp_bottom_tab_layout")


def leave_tap(d, tap) -> None:
    """A tap while leaving a post. 30 Dec (YouTube: the cover check blocked the way out and the editor stayed open): a tap
    that is refused falls back to the Back key and leaving goes on (a tap left out quietly is seen on the next read);
    someone using the phone still stops it."""
    try:
        tap(); return
    except BaseException as e:
        if _ACCT["in_use"]:
            raise
        log(f"leaving: a tap was refused ({str(e)[:60]}), pressing Back instead")
    try:
        d.press("back")
    except BaseException:
        if _ACCT["in_use"]:
            raise


def back_out(d, discard=("ทิ้งโพสต์", "ละทิ้งโพสต์", "ทิ้ง", "ละทิ้ง", "Discard", "ไม่บันทึก")) -> bool:
    """Back out of a post, discarding it (never a draft). 30 Dec: stops as soon as the app is no longer in front or its home
    feed shows (more Backs closed Facebook and brought another app forward), and from here on no in-use check applies.
    True only when the editor really closed (the app left the front or its feed shows): only then is it "discarded"."""
    job_end("backing out")
    try:
        pkg = d.app_current().get("package", "")
    except Exception:
        pkg = ""
    closed = False
    for _ in range(7):
        d.press("back"); time.sleep(1.8)
        hit = False
        for t in discard:
            if d(text=t).exists:
                leave_tap(d, lambda t=t: d(text=t).click() or True); time.sleep(1.5); hit = True
        for rid in _DISCARD_IDS:
            sel = d(resourceIdMatches=f"(.*:id/)?{rid}")
            if sel.exists:
                leave_tap(d, lambda sel=sel: sel.click() or True); time.sleep(1.5); hit = True
        if hit:
            continue
        try:
            front = d.app_current().get("package", "")
        except Exception:
            front = pkg
        if pkg and front != pkg:
            closed = True; break
        try:
            nodes = [n for n in _tt_nodes(d.dump_hierarchy()) if "EditText" not in n["cls"]]
        except Exception:
            nodes = []
        if feed_shown(nodes, discard):
            closed = True; break
    if not closed:
        log("back out: the editor did not close after 7 Backs")
    d.press("home")
    return closed


def feed_shown(nodes: list[dict], discard=()) -> bool:
    """An app's home feed (its words or bottom-bar ids), with no discard question on screen."""
    words = " ".join(n["text"] + " " + n["desc"] for n in nodes)
    feed = any(w in words for w in _HOME_FEED) or any(re.search(rf"(^|:id/){i}$", n["rid"]) for n in nodes for i in _FEED_IDS)
    return feed and not any(t in words for t in discard)


TT_CLOSE = ("ปิด", "Close")
_CAMERA_TABS = ("60 วินาที", "15 วินาที", "10 นาที", "3 นาที", "รูปภาพ", "ข้อความ", "60s", "15s", "Photo", "Text")


def bottom_create(xml: str, w: int, h: int):
    """31 Dec: TikTok's "+" ("สร้าง"/"Create") only when its centre is in the bottom bar (40-60 % across, below 88 %)."""
    for n in _tt_nodes(xml):
        if n["desc"] in ("สร้าง", "Create") or n["text"] in ("สร้าง", "Create"):
            l, t, r, b = n["box"]
            cx, cy = (l + r) / 2, (t + b) / 2
            if 0.4 * w <= cx <= 0.6 * w and cy > 0.88 * h:
                return (int(cx), int(cy))
    return None


def camera_page(xml: str) -> bool:
    """TikTok's camera page: "กล้อง"/"Camera", or its mode tabs (id tab_item_text or two of their words), or พลิก + แฟลช."""
    nodes = _tt_nodes(xml)
    labels = {x for n in nodes for x in (n["text"], n["desc"]) if x}
    if labels & {"กล้อง", "Camera"}:
        return True
    if any(n["rid"].endswith("tab_item_text") for n in nodes) or len(labels & set(_CAMERA_TABS)) >= 2:
        return True
    return bool(labels & {"พลิก", "Flip"}) and bool(labels & {"แฟลช", "Flash"})


def camera_extras(xml: str) -> str:
    """What the camera page already carries that must not reach our clip: a sound (its pill at the top reads "เสียง: …"
    or "… - เสียงต้นฉบับ"), or the effects strip open. "" when neither ("เพิ่มเสียง" is the empty pill)."""
    nodes = _tt_nodes(xml)
    h = max([n["box"][3] for n in nodes] or [1])
    for n in nodes:
        for x in (n["text"], n["desc"]):
            if not x or n["box"][3] > 0.25 * h:
                continue
            if re.match(r"\s*(เสียง|Sound)\s*[:：]", x) or re.search(r"เสียงต้นฉบับ|original sound", x, re.I):
                return f"เสียงติดมา ({x[:40]})"
    if any(x.strip() in ("ทุกเอฟเฟกต์", "All effects") for n in nodes for x in (n["text"], n["desc"]) if x):
        return "แถบเอฟเฟกต์เปิดอยู่"
    return ""


def camera_page_x(xml: str, w: int, h: int):
    """The camera page's own X: the top-left square (centre < 18 % across, < 15 % down, 60-200 px), labelled "ปิด"/
    "Close", unlabelled or with a bare resource number ('@2131823691'). Never the "ปิด" of the sound or effects."""
    for n in _tt_nodes(xml):
        l, t, r, b = n["box"]
        cx, cy, bw, bh = (l + r) / 2, (t + b) / 2, r - l, b - t
        if not (cx < 0.18 * w and cy < 0.15 * h and 0.05 * w <= bw <= 0.19 * w and 0.05 * w <= bh <= 0.19 * w):
            continue
        label = (n["desc"] or n["text"]).strip()
        if not label or label in TT_CLOSE or re.fullmatch(r"@\d+", label):
            return (int(cx), int(cy))
    return None


def tiktok_home(d, pkg: str | None = None, stay: bool = False) -> bool:
    """30 Dec 15:45 (c801815d): the way out ended with "the editor did not close after 7 Backs" and TikTok later reopened
    on its camera page. TikTok is started afresh and any camera or editor page is closed (a discard word, else its X,
    else Back; never a draft) until its feed shows, then Home. Nothing is pressed while someone uses the phone.
    31 Dec 13:01 (4888243a: after a stopped showcase step the post went on from the launcher and found no "+"): `stay`
    leaves TikTok on its feed, in front, for a post that carries on."""
    pkg = pkg or TIKTOK_PACKAGES[0]
    discard = ("ทิ้งโพสต์", "ละทิ้งโพสต์", "ทิ้ง", "ละทิ้ง", "Discard", "ไม่บันทึก")
    if _ACCT["in_use"]:
        return False
    try:
        d.app_stop(pkg)
        d.app_start(pkg); time.sleep(random.uniform(6, 9))
    except Exception as e:
        log(f"TikTok: could not reopen it ({str(e)[:60]})"); return False
    for _ in range(6):
        try:
            front = d.app_current().get("package", "")
        except Exception:
            front = pkg
        if front != pkg:
            log(f"TikTok: {front or '?'} came to the front while closing TikTok's pages, nothing more pressed"); return False
        dismiss_tiktok_box(d)
        try:
            nodes = [n for n in _tt_nodes(d.dump_hierarchy()) if "EditText" not in n["cls"]]
        except Exception:
            nodes = []
        if feed_shown(nodes, discard):
            log("TikTok: back on its feed")
            if not stay:
                d.press("home")
            return True
        hit = next((t for t in discard if d(text=t).exists), None)
        close = next((t for t in TT_CLOSE if d(description=t).exists), None)
        xml_now = _dump(d)
        camera = camera_page(xml_now)
        if hit:
            leave_tap(d, lambda: d(text=hit).click())
        elif close:
            leave_tap(d, lambda: d(description=close).click()); log("TikTok: closed a page with its X")
        elif camera:
            # the camera page's X (top left) carries no label: the top-left square among its nodes (never a place)
            w, h = d.window_size()
            x = camera_page_x(xml_now, w, h)
            if x:
                leave_tap(d, lambda: d.click(*x)); log("TikTok: closed the camera page with its X")
            else:
                d.press("back")
        else:
            d.press("back")
        time.sleep(2)
    log("TikTok: its feed did not show after reopening it")
    d.press("home")
    return False


@post_command("facebook")
def cmd_fb_post(args: list[str]) -> None:
    """Facebook video post (short vertical videos show as Reels). Calibrated 2026-12-14, Thai UI."""
    require_phone_mode()
    live = "--live" in args
    args = [a for a in args if a != "--live"]
    if len(args) < 2:
        sys.exit('ใช้: fb-post <ไฟล์วิดีโอ> "<แคปชัน>" [--live]')
    video, caption = Path(args[0]), args[1]
    if not video.exists():
        sys.exit(f"ไม่พบไฟล์ {video}")
    if live:
        ok, why = next_allowed("facebook", ACCOUNT)
        if not ok:
            sys.exit(f"ยังไม่โพสต์: {why}")
    d = connect()
    account = account_for("facebook")
    no_second_post("facebook", account, video, live)
    push_to_gallery(video)
    d.screen_on(); d.unlock()
    global _FB_LINK
    _FB_LINK = shopee_link_for_job(d)  # before Facebook opens: getting it may visit the Shopee app
    d.app_start("com.facebook.katana", stop=True); time.sleep(random.uniform(8, 12))
    w, h = d.window_size()

    def fail(name, msg):
        words = screen_words(d); dump(d, f"fb-{name}"); back_out(d); sys.exit(f"{msg}{words}")

    ensure_app_account(d, "facebook", account)
    fb_feed(d)

    for _ in range(random.randint(1, 2)):  # scroll the feed a bit first
        d.swipe(w * 0.5, h * 0.7, w * 0.5, h * 0.35, duration=random.uniform(0.25, 0.5)); time.sleep(random.uniform(3, 7))
    for _ in range(4):  # back to the top of the feed, where the composer is
        d.swipe(w * 0.5, h * 0.3, w * 0.5, h * 0.85, duration=0.15); time.sleep(0.6)
    time.sleep(2)
    pick = d(description=FB_PICKER)
    if not pick.wait(timeout=10):
        fail("picker", "หาปุ่มเลือกรูป/วิดีโอไม่เจอ")
    human_pause(); pick.click(); human_pause("long")
    snap(d, "fb-1-gallery")
    tile = d(descriptionStartsWith="วิดีโอ, รายการที่ 1")
    if not tile.wait(timeout=10):
        fail("gallery", "ไม่เจอวิดีโอล่าสุดในแกลเลอรี")
    tile.click(); human_pause("long")
    snap(d, "fb-2-composer")
    check_post_account(d, "facebook", account, fail)
    box = d(className="android.widget.EditText")
    if not box.wait(timeout=10):
        fail("caption", "หาช่องข้อความไม่เจอ")
    box.click(); human_pause()
    type_human(d, caption + " ")
    if not caption_matches(d, caption):
        dump(d, "caption-mismatch"); back_out(d)
        sys.exit("คำบรรยายในช่องไม่ตรงกับที่ส่งไป (แอปแก้ข้อความระหว่างพิมพ์) ไม่ไปต่อ")
    human_pause()
    if d(text="เรียบร้อย").exists:
        d(text="เรียบร้อย").click(); human_pause()
    snap(d, "fb-3-typed")
    if not tap_any(d, ["ถัดไป"], timeout=10):
        fail("next", "หาปุ่มถัดไปไม่เจอ")
    human_pause("long")
    snap(d, "fb-4-after-next")
    fb_add_link(d, fail)
    fb_ai_label(d)
    post = None
    end = time.time() + 12
    while post is None and time.time() < end:  # 16 Dec: "โพสต์" or "แชร์", as a description or as text
        for sel in (d(description="แชร์เลย"), d(text="แชร์เลย"), d(description="โพสต์", className="android.widget.Button"), d(text="โพสต์", className="android.widget.Button"), d(description="โพสต์"),
                    d(text="โพสต์"), d(text="แชร์", className="android.widget.Button"), d(description="แชร์", className="android.widget.Button"),
                    d(text="แชร์ตอนนี้"), d(text="Post"), d(text="Share"), d(description="Share now")):
            if sel.exists:
                post = sel
                break
        else:
            time.sleep(1)
    dump(d, "fb-before-post")
    if post is None:
        fail("post-btn", "หาปุ่มโพสต์ไม่เจอ")
    check_post_account(d, "facebook", account, fail)
    if not live:
        if not back_out(d):
            sys.exit("ซ้อมถึงปุ่มโพสต์ Facebook แล้ว แต่ปิดหน้าแก้ไขไม่ได้ (ยังค้างในแอป ไม่ได้โพสต์)")
        log("FB DRY RUN ok: reached the Post button with caption typed; draft discarded.")
        return
    why = clear_to_tap(d, post)
    if why:
        fail("post-covered", f"ปุ่มแชร์{why} ไม่ได้กด")
    human_pause(); post_tapped("facebook")
    post.click(); time.sleep(random.uniform(10, 20))
    record_post("facebook", account, video)
    log(f"POSTED to Facebook: {video.name}")
    after_post(d, "facebook")


_FB_LINK = ""


def shopee_link_for_job(d) -> str:
    """16 Dec (Lucky): the Shopee commission link for this clip: the one the web matched, else a Shopee link
    copied on the phone."""
    link = (job_product().get("shopeeLink") or "").strip()
    if link:
        return link
    try:
        clip = (d.clipboard or "").strip()
    except Exception:
        clip = ""
    import re
    m = re.search(r"https?://(?:s\.shopee\.co\.th|shp\.ee|shope\.ee)/\S+", clip)
    return m.group(0) if m else ""


def shopee_copy_link(d) -> str:
    """16 Dec (Lucky: the commission link comes from Shopee itself): open the clip's product in the Shopee app and
    take its share link (the app gives an affiliate's own s.shopee.co.th link). Comes back to the app it left."""
    import re
    product = job_product()
    query = product.get("shopeeTitle") or product.get("query") or product.get("title") or ""
    if not query:
        return ""
    back_pkg = d.app_current().get("package")
    link = ""
    try:
        d.app_start("com.shopee.th", stop=True); time.sleep(random.uniform(9, 12))
        tap_any(d, ["ปิด", "Close"], timeout=2, desc=True)
        snap(d, "sl-0-home")
        bar = d(resourceIdMatches=".*search_prefill_click")
        if not bar.exists:
            bar = d(resourceIdMatches=".*search.*")
        if not bar.exists:
            raise RuntimeError("no Shopee search bar")
        bar[0].click(); time.sleep(3)
        snap(d, "sl-0b-search")
        words = query.split()
        q = " ".join(words[:5]) if len(words) > 5 else query
        box = d(classNameMatches=".*EditText.*")
        if box.wait(timeout=6):
            box[0].click(); time.sleep(0.5)
        d.send_keys(q[:60], clear=True); human_pause(); d.press("enter"); time.sleep(random.uniform(6, 8))
        snap(d, "sl-1-results", picture=True)
        w, h = d.window_size()
        prices = [p for p in d(textStartsWith="฿") if p.info["bounds"]["top"] > h * 0.25]
        if not prices:
            raise RuntimeError("no Shopee results")
        b = prices[0].info["bounds"]
        # 31 Dec: the result card that holds the price (its own clickable box), not a fixed distance above it
        px, py = (b["left"] + b["right"]) // 2, (b["top"] + b["bottom"]) // 2
        cards = [n for n in _tap_nodes(d.dump_hierarchy()) if n["tap"] and n["box"][0] <= px <= n["box"][2]
                 and n["box"][1] <= py <= n["box"][3] and n["box"][3] - n["box"][1] > 2 * (b["bottom"] - b["top"])]
        if cards:
            card = min(cards, key=lambda n: (n["box"][2] - n["box"][0]) * (n["box"][3] - n["box"][1]))["box"]
            d.click((card[0] + card[2]) // 2, card[1] + (py - card[1]) // 2)
        else:
            d.click(px, py)  # the price itself opens its product
        time.sleep(random.uniform(6, 8))
        snap(d, "sl-2-product", picture=True)
        if d(className="android.widget.SeekBar").exists:
            # 16 Dec (seen): the first result is often a Shopee video; its product strip opens the product page
            strip = [p for p in d(textStartsWith="฿") if p.info["bounds"]["top"] > h * 0.55]
            if not strip:
                snap(d, "sl-2b-nostrip", picture=True)
                raise RuntimeError("Shopee video: its product strip (price) cannot be read")
            b2 = strip[0].info["bounds"]
            d.click((b2["left"] + b2["right"]) // 2, (b2["top"] + b2["bottom"]) // 2); time.sleep(random.uniform(6, 8))
            snap(d, "sl-2b-product", picture=True)
        if not tap_exact(d, ["แชร์", "Share"], timeout=4):
            for sel in (d(descriptionContains="แชร์"), d(descriptionContains="share"), d(resourceIdMatches=".*share.*")):
                if sel.exists:
                    sel[0].click(); break
            else:
                snap(d, "sl-3-noshare", picture=True)
                raise RuntimeError("Shopee: the product page's share button cannot be read")
        time.sleep(3); snap(d, "sl-3-share", picture=True)
        if tap_any(d, ["คัดลอกลิงก์", "Copy link", "คัดลอก"], timeout=6):
            time.sleep(2)
            m = re.search(r"https?://(?:s\.shopee\.co\.th|shp\.ee|shope\.ee)/\S+", d.clipboard or "")
            link = m.group(0) if m else ""
        snap(d, "sl-4-done")
        log(f"Shopee link from the app: {link or 'none'}")
    except Exception as e:
        log(f"Shopee link failed: {e}")
        snap(d, f"sl-err {str(e)[:60]}")
    if back_pkg:
        d.app_start(back_pkg); time.sleep(3)
    return link


def _blue_in(d, box: tuple) -> bool:
    """Facebook's blue (switch on) inside box = fractions (x0, y0, x1, y1) of the screen, from a screenshot."""
    try:
        img = d.screenshot().convert("RGB")
    except Exception:
        return False
    W, H = img.size
    px, n = img.load(), 0
    for y in range(int(box[1] * H), int(box[3] * H), 3):
        for x in range(int(box[0] * W), int(box[2] * W), 3):
            r, g, b = px[x, y]
            if b > 180 and r < 90 and 70 < g < 160:
                n += 1
    return n * 9 > 300


def fb_ai_label(d) -> None:
    """20 Dec (Lucky, with screenshots): on the last Reels screen turn on "เพิ่มป้าย AI" (bottom of the list, a switch on
    the right) before "แชร์เลย". Already on: left alone. Not found: posted anyway, and the log says so."""
    app_ai_label(d, "fb")


def ig_ai_label(d) -> None:
    """30 Dec (coordinator: on, as on TikTok, Facebook and Shopee): Instagram's Reel page has the switch "เพิ่มป้าย AI" in
    newer versions. Turned on and read back; an older version without it goes on (AILABEL says which)."""
    on = app_ai_label(d, "ig")
    print("AILABEL: on" if on else f"AILABEL: missing {'ไม่มีสวิตช์ในแอปเวอร์ชันนี้' if on is None else 'เปิดสวิตช์ไม่ได้'}", flush=True)


def app_ai_label(d, tag: str) -> bool | None:
    """Turn on the "เพิ่มป้าย AI" switch of a Reels page: True on, False could not, None no switch on the page."""
    w, h = d.window_size()
    label = None
    for _ in range(6):
        for sel in (d(textContains="เพิ่มป้าย AI"), d(descriptionContains="เพิ่มป้าย AI"), d(textContains="AI label"), d(descriptionContains="AI label")):
            if sel.exists:
                label = sel; break
        if label is not None:
            break
        d.swipe(w * 0.5, h * 0.72, w * 0.5, h * 0.35, duration=0.3); time.sleep(1.2)
    if label is None:
        snap(d, f"{tag}-ai-missing", picture=True)
        log(f"{tag.upper()}: AI label switch not found, posting without it")
        return None
    b = label.info["bounds"]
    if b["bottom"] > h * 0.85:  # keep the row clear of the share button
        d.swipe(w * 0.5, h * 0.7, w * 0.5, h * 0.45, duration=0.3); time.sleep(1.2)
        b = label.info["bounds"]
    top, bottom = b["top"], max(b["bottom"], b["top"] + int(h * 0.06))
    switch = None
    for sel in (d(className="android.widget.Switch"), d(checkable=True)):
        for i in range(sel.count if sel.exists else 0):
            sb = sel[i].info["bounds"]
            cy = (sb["top"] + sb["bottom"]) / 2
            if top - 60 <= cy <= bottom + 120 and sb["left"] > w * 0.6:
                switch = sel[i]; break
        if switch is not None:
            break
    box = (0.78, top / h - 0.01, 1.0, top / h + 0.06)  # not down to the blue share button
    on = bool(switch.info.get("checked")) if switch is not None else _blue_in(d, box)
    if not on:
        if switch is not None:
            switch.click()
        else:
            d.click(int(w * 0.9), int(top + (bottom - top) * 0.45))
        time.sleep(1.5)
        on = bool(switch.info.get("checked")) if switch is not None else _blue_in(d, box)
    snap(d, f"{tag}-ai-label", picture=True)
    log(f"{tag.upper()}: AI label {'on' if on else 'NOT on (could not switch it)'}")
    return on


def fb_add_link(d, fail) -> None:
    """16 Dec (Lucky's screens): Reels > เพิ่มสินค้า > สร้างลิงก์ที่กำหนดเอง > URL (+ name) > บันทึก."""
    link = _FB_LINK
    if not link:
        log("FB: no Shopee link for this clip, posting without a product link")
        return
    w, h = d.window_size()
    found = False
    for _ in range(4):
        # 18 Dec (seen): Facebook renamed the row "เพิ่มลิงก์แอฟฟิลิเอต" (under การสร้างรายได้)
        if tap_exact(d, ["เพิ่มสินค้า", "Add products", "Add product", "เพิ่มลิงก์แอฟฟิลิเอต", "Add affiliate link"], timeout=3):
            found = True; break
        d.swipe(w * 0.5, h * 0.75, w * 0.5, h * 0.4, duration=0.3); time.sleep(1)
    if not found:
        fail("fb-prod", "หาปุ่มเพิ่มสินค้าในหน้า Reels ไม่เจอ")
    time.sleep(random.uniform(3, 5)); snap(d, "fb-link-1", picture=True)
    if not d(className="android.widget.EditText").exists:  # the new affiliate-link row can open the URL form directly
        if not tap_exact(d, ["สร้างลิงก์ที่กำหนดเอง", "Create custom link", "เพิ่มลิงก์", "Add link"], timeout=8):
            fail("fb-custom", "หาเมนูสร้างลิงก์ที่กำหนดเองไม่เจอ")
    time.sleep(random.uniform(2, 4)); snap(d, "fb-link-2", picture=True)
    boxes = d(className="android.widget.EditText")
    if not boxes.wait(timeout=8):
        fail("fb-url", "หาช่อง URL ไม่เจอ")
    boxes[0].click(); human_pause(); d.send_keys(link, clear=True); human_pause()
    name = (job_product().get("shopeeTitle") or job_product().get("title") or "")[:40].strip()
    if name and boxes.count > 1:
        boxes[1].click(); human_pause(); d.send_keys(name, clear=True); human_pause()
    snap(d, "fb-link-3", picture=True)
    if d(descriptionContains="ข้อผิดพลาด").exists or d(textContains="โดเมนที่ได้รับการอนุมัติ").exists:
        # Facebook takes only links of its approved affiliate domains: leave the link out rather than lose the post
        log(f"FB: link refused by Facebook ({link}), posting without it")
        for _ in range(3):
            if d(text="แชร์เลย").exists or d(description="แชร์เลย").exists:
                break
            d.press("back"); time.sleep(2)
        return
    for _ in range(2):  # "บันทึก" on the link form, then on the product-link list
        if not tap_exact(d, ["บันทึก", "Save", "เสร็จ", "Done"], timeout=5):
            break
        time.sleep(random.uniform(3, 4))
        if d(text="แชร์เลย").exists or d(description="แชร์เลย").exists:
            break
    snap(d, "fb-link-4")
    if not (d(text="แชร์เลย").exists or d(description="แชร์เลย").exists):
        d.press("back"); time.sleep(2)
    log("FB: Shopee link added to the Reel")


def _switch_look(d, box: tuple[int, int, int, int]) -> tuple[bool, tuple[int, int] | None]:
    """What the picture shows inside box (l, t, r, b in screen pixels): (a coloured, switched-on switch?, centre of the
    switch or None). A switch that is off is grey on a white page; one that is on is filled with a colour."""
    img = d.screenshot().convert("RGB")
    W, H = d.window_size()
    fx, fy = img.width / W, img.height / H
    px = img.load()
    seen, colour = [], 0
    for y in range(int(box[1] * fy), min(int(box[3] * fy), img.height), 3):
        for x in range(int(box[0] * fx), min(int(box[2] * fx), img.width), 3):
            p = px[x, y]
            if min(p) < 240:
                seen.append((x, y))
                if max(p) - min(p) > 60:
                    colour += 1
    if len(seen) < 60:
        return False, None
    xs, ys = sorted(x for x, _ in seen), sorted(y for _, y in seen)
    return colour * 9 > 1200 * fx * fy, (int(xs[len(xs) // 2] / fx), int(ys[len(ys) // 2] / fy))


def tiktok_ai_label(d) -> str:
    """27 Dec (the coordinator: TikTok had no AI-label step, Facebook and Shopee do): on the post screen open "More options"
    and turn on "AI-generated content". Taps only rows with those exact words and the switch in that row. Not found: the
    post goes on, both screens are kept for the web, and the job's note says so. Returns "" when the label is on."""
    w, h = d.window_size()
    MORE = ("เพิ่มเติม", "ตัวเลือกเพิ่มเติม", "More options")  # 27 Dec (seen): the last row, exactly "เพิ่มเติม"
    AI = ("เนื้อหาที่สร้างโดย AI", "AI-generated content", "ป้ายกำกับเนื้อหา AI", "เนื้อหาที่ AI สร้างขึ้น", "AIGC")

    def find(words, whole=False):
        for t in words:
            # whole text only for the menu row: "ข้อมูลเพิ่มเติม" is the location's info icon
            for sel in ((d(text=t), d(description=t)) if whole else (d(text=t), d(description=t), d(textStartsWith=t))):
                if sel.exists:
                    return sel[0]
        return None
    more = find(MORE, True)
    for _ in range(3):
        if more is not None and more.info["bounds"]["bottom"] < h * 0.85:
            break
        d.swipe(w * 0.5, h * 0.65, w * 0.5, h * 0.4, duration=0.3); time.sleep(1.2)
        more = find(MORE, True)
    if more is None:
        snap(d, "tt-ai-0-post-screen", picture=True)
        return "หาเมนูตัวเลือกเพิ่มเติมไม่เจอ"
    more.click(); human_pause()
    label = find(AI)
    for _ in range(3):
        if label is not None and label.info["bounds"]["bottom"] < h * 0.9:
            break
        d.swipe(w * 0.5, h * 0.7, w * 0.5, h * 0.4, duration=0.3); time.sleep(1.2)
        label = find(AI)
    snap(d, "tt-ai-1-options", picture=True)
    if label is None:
        d.press("back"); human_pause()
        return "หาสวิตช์เนื้อหาที่สร้างโดย AI ไม่เจอ"
    b = label.info["bounds"]

    def switch():
        for sel in (d(className="android.widget.Switch"), d(checkable=True)):
            for i in range(sel.count if sel.exists else 0):
                sb = sel[i].info["bounds"]
                if sb["left"] > w * 0.6 and b["top"] - 40 <= (sb["top"] + sb["bottom"]) / 2 <= b["bottom"] + 90:
                    return sel[i]
        return None
    sw = switch()
    if sw is None:
        d.press("back"); human_pause()
        return "หาสวิตช์ในแถวป้าย AI ไม่เจอ"
    if not sw.info.get("checked"):
        sw.click(); human_pause()
        for t in ("เปิด", "Turn on", "ตกลง", "OK"):  # a confirm box may ask once
            ok = d(text=t, className="android.widget.Button")
            if ok.exists:
                ok.click(); human_pause(); break
        sw = switch()
    on = bool(sw is not None and sw.info.get("checked"))
    snap(d, "tt-ai-2-after", picture=True)
    d.press("back"); human_pause()
    return "" if on else "กดสวิตช์ป้าย AI แล้วแต่ยังไม่เห็นว่าเปิด"


def shopee_ai_label(d) -> str:
    """26 Dec (Lucky: turn the AI label on for every Shopee post, and do not post when it cannot be turned on).
    The post screen has "ครีเอเตอร์เพิ่มป้ายกำกับ AI ไปยังเนื้อหานี้" with a switch at its right that the screen reader does
    not name. Only a switch SEEN going from off to on counts (or one the reader itself says is checked).
    Returns "" when the label is on, else why it is not."""
    w, h = d.window_size()

    def find():
        for sel in (d(resourceIdMatches=".*tv_ai_generated_title"), d(textContains="ป้ายกำกับ AI"), d(textContains="AI-generated")):
            if sel.exists:
                return sel[0]
        return None
    title = find()
    for _ in range(3):
        if title is not None and title.info["bounds"]["bottom"] < h * 0.85:
            break
        d.swipe(w * 0.5, h * 0.65, w * 0.5, h * 0.4, duration=0.3); time.sleep(1.5)
        title = find()
    if title is None:
        snap(d, "sp-ai-missing", picture=True)
        return "หาตัวเลือกป้าย AI ไม่เจอ"
    b = title.info["bounds"]
    desc = d(resourceIdMatches=".*tv_ai_generated_desc")
    bottom = desc[0].info["bounds"]["bottom"] if desc.exists else b["bottom"] + int(h * 0.08)
    box = (max(b["right"] + 5, int(w * 0.8)), b["top"] - 15, w - 5, min(bottom, int(h * 0.86)))

    def checked():
        """What the reader says of a switch in that spot: True / False, or None when it names none."""
        for sel in (d(className="android.widget.Switch"), d(checkable=True)):
            for i in range(sel.count if sel.exists else 0):
                info = sel[i].info; sb = info["bounds"]
                if sb["left"] >= box[0] - 20 and box[1] - 30 <= (sb["top"] + sb["bottom"]) / 2 <= box[3] + 30:
                    return bool(info.get("checked"))
        return None
    snap(d, "sp-ai-1-before", picture=True)
    was_off = False
    for _ in range(3):  # on already (Shopee may remember it): off and on again, so "on" is always seen changing
        said = checked()
        on, spot = _switch_look(d, box)
        if said is not None:
            on = said
        if on and (was_off or said is not None):
            snap(d, "sp-ai-2-on", picture=True)
            log("Shopee: AI label is on"); return ""
        if not on:
            was_off = True
        if spot is None:
            spot = (int(w * 0.93), (b["top"] + b["bottom"]) // 2)
        human_pause(); d.click(*spot); log(f"Shopee: tapped the AI label switch at {spot}"); time.sleep(2.5)
        if tap_exact_once(d, ["ตกลง", "ยืนยัน", "เข้าใจแล้ว", "OK", "Confirm"]):
            time.sleep(2)
        if find() is None:
            snap(d, "sp-ai-left", picture=True)
            return "กดป้าย AI แล้วหน้าโพสต์เปลี่ยนไป"
    said = checked(); on, _ = _switch_look(d, box)
    snap(d, "sp-ai-2-end", picture=True)
    if (said is True) or (said is None and on and was_off):
        log("Shopee: AI label is on"); return ""
    return "เปิดป้าย AI ไม่สำเร็จ"


def tap_exact_once(d, texts: list[str]) -> bool:
    """Tap one of texts if it is on the screen right now (no waiting, no pop-up clearing)."""
    for t in texts:
        sel = d(text=t)
        if sel.exists:
            try:
                sel[0].click(); log(f"tap '{t}'"); return True
            except Exception:
                pass
    return False


SHOPEE_CREATE = "click top right create icon"


def _shopee_create_icon(d):
    for sel in (d(description=SHOPEE_CREATE), d(descriptionContains="create icon")):
        if sel.exists:
            return sel
    return None


def shopee_open_gallery(d, w, h, clock=None) -> bool:
    """Tap Shopee Video's create (+) and wait for the Gallery button. 17 Dec (seen live): permission questions (camera,
    mic, ...) can come one after another, some a moment late: answer each ("only this time") for up to 30 s.
    28 Dec 22:35 (ce660bd9 at 20:46, 5da44b34 at 22:35, dumps 11920 and 12109: still the video feed, the create button
    on screen as "click top right create icon"): the tap at its usual spot did not take. The button itself is tapped
    when it can be read, and again, up to three more times, while it is still on the screen."""
    clock = clock or time.time
    icon = _shopee_create_icon(d)
    if icon is None:
        snap(d, "sh-no-create", picture=True); dump(d, "sh-no-create")
        log("Shopee: the create (+) button cannot be read: no tap by its place")
        return False
    icon.click(); log("Shopee: tap create (+)")
    human_pause("long")
    end, again, last = clock() + 30, 0, clock()
    while clock() < end:
        if tap_any(d, ["เฉพาะครั้งนี้", "Only this time", "ขณะใช้งานแอป", "While using the app"], timeout=2, desc=False):
            continue
        if tap_any(d, ["คลังภาพ", "Gallery"], timeout=2, desc=False):
            return True
        icon = _shopee_create_icon(d)
        if icon is not None and again < 3 and clock() - last >= 6:
            again += 1; last = clock()
            icon.click(); log(f"Shopee: create (+) still on screen, tapped again ({again})"); human_pause("long")
            end = max(end, clock() + 12)
    return False


@post_command("shopee")
def cmd_shopee_post(args: list[str]) -> None:
    """Shopee Video upload (Live & Video tab). Calibrated 2026-12-14, Thai UI."""
    require_phone_mode()
    live = "--live" in args
    args = [a for a in args if a != "--live"]
    if len(args) < 2:
        sys.exit('ใช้: shopee-post <ไฟล์วิดีโอ> "<แคปชัน>" [--live]')
    video, caption = Path(args[0]), short_caption(args[1], 145)  # 16 Dec: Shopee Video cuts long captions (150, with room for the closing space)
    if not video.exists():
        sys.exit(f"ไม่พบไฟล์ {video}")
    if live:
        ok, why = next_allowed("shopee", ACCOUNT)
        if not ok:
            sys.exit(f"ยังไม่โพสต์: {why}")
    d = connect()
    account = account_for("shopee")
    push_to_gallery(video)
    d.screen_on(); d.unlock()
    d.app_start("com.shopee.th", stop=True); time.sleep(random.uniform(8, 12))
    w, h = d.window_size()

    def fail(name, msg):
        # 25 Dec (TECNO): on a phone it does not know, Shopee asks the account owner to verify. Only the owner may do that.
        if d(text="ยืนยันตัวตน").exists or d(textContains="Verify").exists:
            msg = "Shopee ให้ยืนยันตัวตนบนมือถือเครื่องนี้ เปิดแอป Shopee > Live & Video แล้วยืนยันเองครั้งเดียว จากนั้นสั่งโพสต์ใหม่"
        words = screen_words(d); dump(d, f"shopee-{name}"); back_out(d); sys.exit(f"{msg}{words}")

    ensure_app_account(d, "shopee", account)
    shopee_close_boxes(d)
    shopee_leave_pickoo(d)
    if not tap_any(d, ["Live & Video"], timeout=10, desc=False):
        d.app_start("com.shopee.th"); time.sleep(random.uniform(10, 14))  # 16 Dec: the first start sometimes stays on the home screen
        ok = tap_any(d, ["Live & Video"], timeout=10, desc=False)
        if not ok:  # 26 Dec 00:13: the screen read stayed blind; start the app and the reader afresh once more
            d.app_start("com.shopee.th", stop=True); time.sleep(random.uniform(12, 16)); restart_reader(d)
            ok = tap_any(d, ["Live & Video"], timeout=15, desc=False)
        if not ok:
            fail("tab", "หาแท็บ Live & Video ไม่เจอ")
    time.sleep(random.uniform(6, 12))  # watch a moment like a person
    if not shopee_open_gallery(d, w, h):
        fail("gallery-btn", "หาปุ่มคลังภาพไม่เจอ")
    human_pause("long")
    allow_media(d) or tap_exact(d, ["อนุญาต", "Allow"], timeout=3)
    tap_any(d, ["วิดีโอ"], timeout=8, desc=False); human_pause()
    tab = d(text="วิดีโอ")
    top = tab.info["bounds"]["bottom"] if tab.exists else int(h * 0.17)
    tile = pick_clickable(d, lambda b: b[1] >= top - 5 and b[0] < w * 0.05, "RelativeLayout") \
        or pick_clickable(d, lambda b: b[1] >= top - 5 and b[0] < w * 0.05 and 0.15 * w <= b[2] - b[0] <= 0.5 * w)
    if not tile:
        fail("gallery-tile", "หาคลิปแรกในคลังภาพของ Shopee ไม่เจอ ไม่ได้แตะตามตำแหน่ง")
    d.click(*tile); human_pause()
    tap_any(d, ["ตกลง"], timeout=3, desc=False)  # upload-quality tip
    if not tap_any(d, ["ถัดไป (1)", "ถัดไป"], timeout=10, desc=False):
        fail("pick", "เลือกวิดีโอไม่ได้")
    time.sleep(random.uniform(6, 9))
    if not tap_any(d, ["ถัดไป"], timeout=20, desc=False):
        fail("editor", "หน้าแก้ไขไม่ขึ้น")
    human_pause("long")
    box = d(className="android.widget.EditText")
    if not box.wait(timeout=15):
        fail("caption", "หาช่องแคปชันไม่เจอ")
    box.click(); human_pause()
    type_human(d, caption + " ")
    if not caption_matches(d, caption):
        dump(d, "caption-mismatch"); back_out(d)
        sys.exit("คำบรรยายในช่องไม่ตรงกับที่ส่งไป (แอปแก้ข้อความระหว่างพิมพ์) ไม่ไปต่อ")
    human_pause()
    if d(text="ตกลง").exists:  # full-screen caption editor: confirm it
        d(text="ตกลง").click()
    else:
        keyboard_down(d)   # 30 Dec: Back only while the keyboard is up
    human_pause()

    def reopen() -> bool:
        """Back to the editor, then its ถัดไป again; the caption is typed again when the box came back empty."""
        d.press("back"); time.sleep(random.uniform(3, 5))
        if not tap_any(d, ["ถัดไป"], timeout=20, desc=False):
            return False
        human_pause("long")
        again = d(className="android.widget.EditText")
        if not again.wait(timeout=15):
            return False
        if not caption_matches(d, caption):
            if (again.get_text() or "").strip():
                return False  # another text in the box: not typed over
            again.click(); human_pause()
            type_human(d, caption + " ")
            if not caption_matches(d, caption):
                return False
            human_pause()
            if d(text="ตกลง").exists:
                d(text="ตกลง").click()
            else:
                keyboard_down(d)
            human_pause()
        return True
    shopee_add_product(d, job_product(), fail, reopen)
    post = d(text="โพสต์")
    if not post.wait(timeout=6):
        # 17 Dec (seen): the keyboard was still up over the Post button; hide it (or wake a blind reader) and look again
        if d(className="android.inputmethodservice.SoftInputWindow").exists or d(descriptionContains="แป้นพิมพ์").exists or d(textContains="คลิปบอร์ด").exists or d(descriptionContains="คลิปบอร์ด").exists:
            d.press("back"); time.sleep(2)
        if not post.wait(timeout=6) and reader_blind(d):
            restart_reader(d)
        post = d(text="โพสต์"); post.wait(timeout=8)
    if post.exists:
        try:
            why = shopee_ai_label(d)
        except Exception as e:
            why = f"เปิดป้าย AI ไม่สำเร็จ ({str(e)[:60]})"
        if why:
            fail("ai-label", f"{why} จึงไม่โพสต์ลง Shopee")
        post = d(text="โพสต์"); post.wait(timeout=6)
    dump(d, "shopee-before-post")
    if not post.exists:
        fail("post-btn", "หาปุ่มโพสต์ไม่เจอ")
    check_post_account(d, "shopee", account, fail)
    if not live:
        if not back_out(d):
            sys.exit("ซ้อมถึงปุ่มโพสต์ Shopee แล้ว แต่ปิดหน้าแก้ไขไม่ได้ (ยังค้างในแอป ไม่ได้โพสต์)")
        log("SHOPEE DRY RUN ok: reached the Post button with caption typed; discarded.")
        return
    held_before_post(d)
    human_pause()
    why = clear_to_tap(d, post)
    if why:
        fail("post-covered", f"ปุ่มโพสต์{why} ไม่ได้กด")
    post_tapped("shopee")  # from here on the job is never put back in the queue (cmd_web_run)
    post.click()
    # 29 Dec (coordinator: nine of 28 Dec's posts were still on the caption page 17-27 s after the tap and never showed
    # on the profile): POSTED only once the caption page has gone. Post is never tapped again.
    left = caption_page_left(d, SHOPEE_POST_WAIT)
    record_post("shopee", account, video)  # counted either way, so the account's daily pace stays on the safe side
    if not left:
        dump(d, "shopee-post-unconfirmed"); snap(d, "shopee-post-unconfirmed", picture=True)
        print(f"SHOPEE_UNCONFIRMED: {screen_words(d)[:400]}", flush=True)
        d.press("home")
        sys.exit(f"{SHOPEE_UNCONFIRMED_NOTE} (รอ {SHOPEE_POST_WAIT} วินาที)")
    log(f"POSTED to Shopee Video: {video.name}")
    after_post(d, "shopee")


SHOPEE_POST_WAIT = 120
# The same words as contracts.ts UNCONFIRMED_POST_NOTE: the server never posts such a job again or fills its place by itself.
SHOPEE_UNCONFIRMED_NOTE = "กดโพสต์แล้วแต่ยังค้างหน้าแคปชัน ยืนยันไม่ได้ว่าโพสต์ออกไป (ไม่กดซ้ำ ไม่ลงแทนเอง)"


def on_caption_page(d) -> bool:
    """Shopee's caption page: its Post button and the caption box are both on the screen."""
    return d(text="โพสต์").exists and d(className="android.widget.EditText").exists


def caption_page_left(d, wait: float) -> bool:
    """After the Post tap: True once the caption page has gone (read every 5 s, at least 15 s in), False if it is
    still there after `wait` seconds. A slow upload gets the whole wait."""
    start = time.time()
    time.sleep(15)
    while True:
        try:
            if not on_caption_page(d):
                time.sleep(3)  # one more read, so a screen half way through changing is not taken for gone
                if not on_caption_page(d):
                    return True
        except Exception as e:
            log(f"Shopee: could not read the screen after Post ({e})")
        if time.time() - start >= wait:
            return False
        time.sleep(5)


def _nodes(xml: str) -> list[dict]:
    """Every element with its whole label, its place and whether it can be tapped."""
    out = []
    for m in re.finditer(r"<node ([^>]*)>", xml):
        a = dict(re.findall(r'([\w-]+)="([^"]*)"', m.group(1)))
        b = re.match(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]", a.get("bounds", ""))
        if b:
            out.append({"text": html.unescape(a.get("text", "")), "desc": html.unescape(a.get("content-desc", "")),
                        "tap": a.get("clickable") == "true", "box": tuple(int(x) for x in b.groups())})
    return out


def video_is_the_one(shown: str, want: dict) -> bool:
    """The open video is the one to delete: every "has" phrase is on its page and no "hasNot" phrase is."""
    page, has, no = _norm_title(shown), want.get("has") or [], want.get("hasNot") or []
    return len(has) >= 2 and all(_norm_title(x) and _norm_title(x) in page for x in has) and not any(_norm_title(x) in page for x in no)


def shown_age_matches(words: str, posted_at: str, allow_days: bool = False) -> bool:
    """27 Dec: the video page says how long ago it was posted ("5 นาทีที่แล้ว", "3 ชั่วโมงที่แล้ว", "1 วันที่แล้ว"). A deletion
    goes ahead only when that age fits the post's own time, so an older post with the same caption is never deleted.
    No age on the page: False."""
    from datetime import timezone
    m = re.search(r"(\d+)\s*(วินาที|นาที|ชั่วโมง|วัน|สัปดาห์)\s*ที่แล้ว", words) or re.search(r"(เมื่อสักครู่|เมื่อกี้)", words)
    if not m:
        return False
    try:
        want = (datetime.now(timezone.utc) - datetime.fromisoformat(posted_at.replace("Z", "+00:00"))).total_seconds()
    except ValueError:
        return False
    if m.lastindex == 1 and not m.group(1).isdigit():
        return want < 600
    n, unit = int(m.group(1)), m.group(2)
    # Seen 27 Dec: Shopee rounds to the nearest hour (17:38 read at 00:17 = "7 ชั่วโมง"), and about 24 h shows "1 วัน".
    # Days and weeks are too rough to tell one post from another: never a deletion.
    if unit == "วัน" and allow_days:  # only a job made by hand asks for this (never the automatic check)
        return n in (int(want // 86400), round(want / 86400))
    if unit in ("วัน", "สัปดาห์"):
        return False
    if unit == "วินาที":
        return want < 600
    if unit == "นาที":
        return abs(want - n * 60) <= 600
    return abs(want - n * 3600) <= 3600


def shown_age_seconds(words: str):
    """29 Dec: the age a video page shows, in seconds (rough for days and weeks), or None when none is shown."""
    m = re.search(r"(\d+)\s*(วินาที|นาที|ชั่วโมง|วัน|สัปดาห์|เดือน)\s*ที่แล้ว", words)
    if not m:
        return 0 if re.search(r"(เมื่อสักครู่|เมื่อกี้)", words) else None
    return int(m.group(1)) * {"วินาที": 1, "นาที": 60, "ชั่วโมง": 3600, "วัน": 86400, "สัปดาห์": 604800, "เดือน": 2592000}[m.group(2)]


SHOPEE_AGE_REACH = 40


_CARD_CLOSE = ("close product panel",)


def close_product_card(d, tag: str = "") -> bool | None:
    """30 Dec 21:38 (9e71064a, MAPLE'S): Shopee showed a big product card ("… ซื้อเลย, close product panel") instead of
    the small strip. The card is closed by its "close product panel" button only, never ซื้อเลย or the card itself.
    None: no card; True: closed; False: still there after two taps."""
    def button():
        for n in _nodes(d.dump_hierarchy()):
            label = (n["desc"] or n["text"] or "").strip().lower()
            if label in _CARD_CLOSE:
                return n
        return None
    b = button()
    if b is None:
        return None
    for _ in range(2):
        x1, y1, x2, y2 = b["box"]
        d.click((x1 + x2) // 2, (y1 + y2) // 2); time.sleep(2.5)
        log(f"Shopee: closed the big product card by its close button{f' ({tag})' if tag else ''}")
        b = button()
        if b is None:
            return True
    return False


def past_post_age(age, posted_at: str) -> bool:
    """29 Dec 17:03 (Lefant f617ffb8: a batch of clips not in our records sat on top, so the counted place was short):
    a video older than the post by more than two days means the list went past where the post can be."""
    from datetime import timezone
    if age is None or not posted_at:
        return False
    try:
        want = (datetime.now(timezone.utc) - datetime.fromisoformat(posted_at.replace("Z", "+00:00"))).total_seconds()
    except ValueError:
        return False
    return age > want + 2 * 86400


def video_numbers(nodes: list[dict], grid: list[tuple]) -> dict:
    """29 Dec: the number Shopee gives each tile of the "me" list ("click video 48", 0 = newest), by tile; {} unless
    every tile on screen has one."""
    out = {}
    for box in grid:
        num = None
        for n in nodes:
            b = n["box"]
            m = re.search(r"video\s*(\d+)\b", n["desc"] or n["text"] or "", re.I)
            if m and box[0] <= (b[0] + b[2]) // 2 <= box[2] and box[1] <= (b[1] + b[3]) // 2 <= box[3]:
                num = int(m.group(1)); break
        if num is None:
            return {}
        out[num] = box
    return out


def open_by_number(d, w, h, first: int, most: int, limit: float, start: float, open_and_read, to_list, grid_of, age_past):
    """Open the videos numbered first, first + 1, ... (at most `most`): each is looked for by its own number, the list
    scrolled down or up until it shows; one that cannot be found stops the run safely (nothing deleted). Shared by the
    look-only survey (cmd_shopee_survey), whose open_and_read only reads.
    Says (found, its tile, how many were opened, past the post's age)."""
    opened = 0
    for want in range(first, first + most):
        if time.time() - start > limit:
            break
        box, step, way = None, 0.35, 0
        for _ in range(14):
            nums = video_numbers(_nodes(d.dump_hierarchy()), grid_of())
            if not nums:
                break
            if want in nums:
                box = nums[want]; break
            down = max(nums) < want  # further down; else above, or a gap: back up
            if way and (1 if down else -1) != way:
                step = max(0.08, step / 2)  # went past it: smaller swipes
            way = 1 if down else -1
            y1, y2 = (h * 0.8, h * (0.8 - step)) if down else (h * (0.8 - step), h * 0.8)
            d.swipe(w * 0.5, y1, w * 0.5, y2, duration=1.5)
            time.sleep(random.uniform(2.5, 3.5))
        if box is None:
            log(f"Shopee list: video {want} not found in the list; stopped")
            snap(d, f"sd-nonumber-{want}", picture=True)
            return False, None, opened, True
        if open_and_read(opened, box, f"sd-n{want}-"):
            return True, box, opened, False
        opened += 1
        past = age_past()
        if not to_list():
            return False, None, opened, True
        if past:
            log(f"Shopee list: video {want} is older than the post: past where it can be")
            return False, None, opened, True
    return False, None, opened, False


def survey_line(num: int, words: str) -> dict:
    """29 Dec 18:25: what the survey keeps of one video: its number, the age it shows, and its caption's first words."""
    age = re.search(r"\d+\s*(?:วินาที|นาที|ชั่วโมง|วัน|สัปดาห์|เดือน)\s*ที่แล้ว|เมื่อสักครู่|เมื่อกี้", words)
    parts = [p.strip() for p in words.split(" | ") if p.strip()]
    skip = re.compile(r"^(?:click |ดูเพิ่มเติม|แชร์|ความคิดเห็น|ถูกใจ|ติดตาม|\d[\d.,]*[KkMm]?$|฿)")
    caption = max((p for p in parts if not skip.search(p) and not (age and age.group(0) in p)), key=len, default="")
    shop = next((p for p in parts if p.startswith("฿")), "")
    return {"n": num, "age": age.group(0) if age else "", "s": shown_age_seconds(words), "caption": caption[:120], "strip": shop[:60]}


def cmd_shopee_survey(_: list[str]) -> None:
    """29 Dec 18:25 (coordinator: ten of our Lefant-day posts were not where the list should hold them): LOOK ONLY. Go
    over the own Shopee Video list, videos `from` to `to` by the number each tile carries, open each, unfold its caption,
    note its number, caption and age, and go back. Nothing here can reach a video's menu: the only taps are the Shopee
    tabs, a tile, "ดูเพิ่มเติม" and a sheet's X, and the result goes to the web as one screen named shopee-survey."""
    require_phone_mode()
    job = job_product().get("surveyVideos") or {}
    first, last = int(job.get("from") or 40), int(job.get("to") or 90)
    if not 0 <= first <= last or last - first > 60:
        sys.exit("งานดูรายการคลิปบอกช่วงเลขไม่ถูก จึงไม่ทำ")
    d = connect(); d.screen_on(); d.unlock()
    w, h = d.window_size()

    def stop(name, msg):
        snap(d, f"sv-fail-{name}", picture=True); back_out(d); sys.exit(msg)

    d.app_start("com.shopee.th", stop=True); time.sleep(random.uniform(10, 14))
    if not tap_any(d, ["Live & Video"], timeout=15, desc=False):
        stop("tab", "หาแท็บ Live & Video ไม่เจอ")
    time.sleep(random.uniform(5, 8))
    me = d(descriptionContains="click me page icon")
    if not me.exists:
        me = d(textContains="click me page icon")
    if not me.wait(timeout=8):
        stop("me", "หาปุ่มหน้าของฉันใน Shopee Video ไม่เจอ")
    me[0].click(); time.sleep(random.uniform(6, 8))
    dismiss_blockers(d)

    def tiles() -> list[tuple]:
        seen = []
        for n in _nodes(d.dump_hierarchy()):
            x1, y1, x2, y2 = n["box"]
            if n["tap"] and 0.27 * w < x2 - x1 < 0.37 * w and y2 - y1 > 0.25 * w and y1 > h * 0.2 and n["box"] not in seen:
                seen.append(n["box"])
        return sorted(seen, key=lambda b: (b[1] // 40, b[0]))

    rows: list[dict] = []
    if not video_numbers(_nodes(d.dump_hierarchy()), tiles()):
        stop("numbers", "รายการคลิปไม่มีเลขกำกับ (video N) จึงไม่ดูต่อ")
    found, _box, opened, ended = open_by_number(d, w, h, first, last - first + 1, 18 * 60, time.time(),
                                                lambda i, box, shots: survey_open(d, h, box, first + i, rows),
                                                lambda: survey_back(d, h, tiles), grid_of=tiles, age_past=lambda: False)
    report = "\n".join(f"{r['n']} | {r['age'] or '-'} | {r['strip'] or '-'} | {r['caption']}" for r in rows)
    print("SURVEY: " + json.dumps({"from": first, "to": last, "opened": len(rows), "stopped": bool(ended), "last": rows[-1]["n"] if rows else None}))
    try:
        web_call("phone-dump", {"name": f"shopee-survey {first}-{last}", "words": report[:4000], "xml": json.dumps(rows, ensure_ascii=False)[:120000]})
    except Exception as e:
        log(f"Shopee survey: result upload failed: {e}")
    (Path(__file__).with_name("shopee-survey.json")).write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
    back_out(d)


def survey_open(d, h, box: tuple, num: int, rows: list) -> bool:
    """Open one tile, unfold its caption, keep its line. Never says it is "the one", so the walk goes on."""
    d.click((box[0] + box[2]) // 2, (box[1] + box[3]) // 2); time.sleep(random.uniform(5, 7))
    for n in _nodes(d.dump_hierarchy()):
        if "ดูเพิ่มเติม" in n["text"]:
            d.click(n["box"][2] - 40, n["box"][3] - 20); time.sleep(2.5); break
    words = " | ".join(t for n in _nodes(d.dump_hierarchy()) if 0 <= n["box"][1] < n["box"][3] <= h + 200 for t in (n["text"], n["desc"]) if t)
    rows.append(survey_line(num, words))
    return False


def survey_back(d, h, tiles) -> bool:
    for k in range(4):
        if k == 2:  # the comment sheet can stay open: its X closes it
            for n in _nodes(d.dump_hierarchy()):
                label = (n["desc"] or n["text"] or "").strip().lower()
                if n["tap"] and label in ("ปิด", "close", "x", "×", "✕") and n["box"][1] > h * 0.3:
                    d.click((n["box"][0] + n["box"][2]) // 2, (n["box"][1] + n["box"][3]) // 2); time.sleep(2); break
        d.press("back"); time.sleep(random.uniform(3, 4))
        if len(tiles()) >= 3:
            return True
    return False


def cmd_shopee_delete(_: list[str]) -> None:
    """26 Dec (Lucky: "ลบเลยฉันหาไม่เจอ"): delete ONE own Shopee video that went out with the wrong product. The job names
    phrases its page must show and must not show; without a certain match nothing is deleted."""
    require_phone_mode()
    # "checkVideo" (its own name, so no version can take it for a deletion): open the video's basket, look, touch nothing.
    look = job_product().get("checkVideo") or {}
    want = look or job_product().get("deleteVideo") or {}
    if len(want.get("has") or []) < 2:
        sys.exit("งานลบไม่ได้บอกชัดว่าคลิปไหน จึงไม่ลบ")
    d = connect(); d.screen_on(); d.unlock()
    w, h = d.window_size()

    def fail(name, msg):
        words = screen_words(d); snap(d, f"sd-fail-{name}", picture=True); back_out(d); sys.exit(f"{msg}{words}")

    def my_page() -> None:
        d.app_start("com.shopee.th", stop=True); time.sleep(random.uniform(10, 14))
        if not tap_any(d, ["Live & Video"], timeout=12, desc=False):
            d.app_start("com.shopee.th", stop=True); time.sleep(random.uniform(12, 16)); restart_reader(d)
            if not tap_any(d, ["Live & Video"], timeout=15, desc=False):
                fail("tab", "หาแท็บ Live & Video ไม่เจอ")
        time.sleep(random.uniform(5, 8))
        me = d(descriptionContains="click me page icon")
        if not me.exists:
            me = d(textContains="click me page icon")
        if not me.wait(timeout=8):
            fail("me", "หาปุ่มหน้าของฉันใน Shopee Video ไม่เจอ")
        me[0].click(); time.sleep(random.uniform(6, 8))
        dismiss_blockers(d)

    def tiles() -> list[tuple]:
        seen = []
        for n in _nodes(d.dump_hierarchy()):
            x1, y1, x2, y2 = n["box"]
            if n["tap"] and 0.27 * w < x2 - x1 < 0.37 * w and y2 - y1 > 0.25 * w and y1 > h * 0.2 and n["box"] not in seen:
                seen.append(n["box"])
        return sorted(seen, key=lambda b: (b[1] // 40, b[0]))

    def page_words() -> str:
        return " | ".join(t for n in _nodes(d.dump_hierarchy()) if 0 <= n["box"][1] < n["box"][3] <= h + 200 and n["box"][0] < w
                          for t in (n["text"], n["desc"]) if t)

    my_page(); snap(d, "sd-1-me", picture=True)
    grid = tiles()
    if not grid:
        fail("grid", "อ่านรายการคลิปของฉันไม่ได้")
    seen_age = {"s": None}

    def open_and_read(i: int, box: tuple, shots: str) -> bool:
        """Open one video, unfold its caption (Shopee shows it whole in the comment panel) and say whether it is the one."""
        d.click((box[0] + box[2]) // 2, (box[1] + box[3]) // 2); time.sleep(random.uniform(5, 7))
        close_product_card(d, f"{shots}{i + 1}")
        for n in _nodes(d.dump_hierarchy()):
            if "ดูเพิ่มเติม" in n["text"]:
                d.click(n["box"][2] - 40, n["box"][3] - 20); time.sleep(2.5); break
        snap(d, f"{shots}{i + 1}", picture=True)
        words = page_words()
        seen_age["s"] = shown_age_seconds(words)
        if not video_is_the_one(words, want):
            return False
        if look:
            return True
        # 27 Dec: a deletion's video also shows the wrong strip and the post's own age (read while the panel is open).
        page = _norm_title(words)
        if want.get("noBasket"):  # a clip shown without a basket (made by hand): no price strip may be on it
            if any(n["text"].startswith("฿") and n["box"][1] < h * 0.45 for n in _nodes(d.dump_hierarchy())):
                return False
        elif not want.get("onVideo") or not all(_norm_title(x) in page for x in want["onVideo"]):
            return False
        return bool(want.get("postedAt")) and shown_age_matches(words, want["postedAt"], bool(want.get("allowDays")))

    def close_sheet() -> bool:
        """28 Dec (b6bc8aa2, 36th video: the comment sheet stayed open and back did nothing): its X closes it."""
        for n in _nodes(d.dump_hierarchy()):
            label = (n["desc"] or n["text"] or "").strip().lower()
            if n["tap"] and label in ("ปิด", "close", "x", "×", "✕") and n["box"][1] > h * 0.3:
                d.click((n["box"][0] + n["box"][2]) // 2, (n["box"][1] + n["box"][3]) // 2); time.sleep(2); return True
        return False

    def to_list() -> bool:
        for k in range(4):
            if k == 2:
                close_sheet()
            d.press("back"); time.sleep(random.uniform(3, 4))
            if len(tiles()) >= min(3, len(grid)):
                return True
        return False

    def further(boxes: list[tuple]) -> float:
        """Slide the list up so that the last row takes the place of the first (none is missed). Says how far."""
        gap = max(b[1] for b in boxes) - min(b[1] for b in boxes)
        gap = min(gap if gap > h * 0.05 else (boxes[0][3] - boxes[0][1]) * 0.9, h * 0.6)
        d.swipe(w * 0.5, h * 0.86, w * 0.5, h * 0.86 - gap, duration=1.5); time.sleep(random.uniform(3, 4))
        return gap

    # 26 Dec: the wrong one can be a dozen posts back, so go on down the list (at most 24 openings, 8 minutes).
    found, page_no, spot, opened, start, slid, last = False, 0, 0, 0, time.time(), 0.0, -9e9
    # 27 Dec: an older post (31st, 33rd newest) can be named a longer reach.
    most, limit = int(want.get("reach") or 24), (15 if int(want.get("reach") or 24) > 24 else 8) * 60
    # 28 Dec (coordinator): a job that says where the post should be ("at", 1 = newest, from the posts' order) scrolls
    # past the videos before it without opening them, opens from about 3 before, at most 8, within 5 minutes.
    target = int(want.get("at") or 0)
    skip = max(0, target - 4) if target else 0
    # 29 Dec (Lefant f617ffb8): clips not in our records can sit above it, so the counted place is only where to start:
    # a listed deletion names a reach and goes on down until a video is older than the post (past_post_age).
    if target:
        most = max(8, int(want.get("reach") or 8))
        limit = (15 if most > 8 else 5) * 60
    # 30 Dec (MAPLE'S d4de6c02: 8 clips not in our records, posted about 15:00, sat on top; the look opened 8 and said
    # not found): with the post's time known, a look or deletion goes on down until a video is clearly older than the
    # post (past_post_age), at most SHOPEE_AGE_REACH videos and 15 minutes; short of that the check could not be made.
    by_age = bool(want.get("postedAt"))
    if by_age:
        most, limit = max(most, SHOPEE_AGE_REACH), max(limit, 15 * 60)
    passed, past = 0, False
    while not found and opened < most and time.time() - start < limit:
        done = last
        for spot, box in enumerate(grid):
            if box[1] + slid <= done + 0.17 * w:  # this row was opened before the list moved
                continue
            last = max(last, box[1] + slid)
            passed += 1
            if passed <= skip:
                continue
            if open_and_read(opened, box, "sd-2-video"):
                found = True; break
            opened += 1
            past = past_post_age(seen_age["s"], want.get("postedAt") or "")
            if not to_list():
                fail("back", "กลับหน้ารายการคลิปไม่ได้")
            if past:
                log(f"Shopee delete: video {opened} is older than the post: past where it can be"); break
            if opened >= most or time.time() - start > limit:
                break
        if past:
            break
        if not found:
            slid += further(grid); page_no += 1
            grid = tiles()
            if not grid:
                break
    if not found and not past:
        # never "not there": the list was not gone through to videos older than the post
        print("SHOPEE_LOOK: notreached", flush=True)
        fail("notreached", f"ดูคลิปไปแล้ว {opened} คลิป แต่ยังไม่ถึงคลิปที่เก่ากว่าโพสต์นี้ จึงตรวจไม่ได้ (ยังไม่สรุป) ไม่ได้แตะอะไร")
    if not found:
        fail("none", "ดูจนถึงคลิปที่เก่ากว่าโพสต์นี้แล้ว ไม่เจอคลิปที่ตรงทุกข้อ จึงไม่ลบอะไร")
    if not look:
        # 27 Dec: two videos that both show the caption, the wrong strip and the age: nobody can say which one, none is deleted.
        if not to_list():
            fail("back", "กลับหน้ารายการคลิปไม่ได้")
        near = tiles()
        here = next((i for i, b in enumerate(near) if b == grid[spot]), None)
        if here is None:
            fail("again", "กลับมาที่รายการแล้วหาคลิปเดิมไม่เจอ จึงไม่ลบ")
        for k, box in enumerate([b for i, b in enumerate(near) if i != here and abs(i - here) <= 2]):
            if open_and_read(k, box, "sd-2-twin"):
                fail("twice", "เจอคลิปที่ตรงทุกข้อมากกว่า 1 คลิป แยกไม่ออกว่าคลิปไหน จึงไม่ลบ")
            if not to_list():
                fail("back", "กลับหน้ารายการคลิปไม่ได้")
        if not open_and_read(0, near[here], "sd-2-again"):
            fail("again", "เปิดคลิปเดิมซ้ำแล้วไม่ตรงทุกข้อ จึงไม่ลบ")
    if look:
        snap(d, "sd-found", picture=True)   # 30 Dec: a picture once the clip is found
        if close_product_card(d, "found") is False:
            fail("card", "เจอคลิปแล้ว แต่ปิดการ์ดสินค้าใหญ่ไม่ได้ จึงอ่านแถบตะกร้าไม่ได้ (ไม่ได้ลบ)")
        # 27 Dec (read on 20 clips by hand, OPPO 1080 wide, comment panel open): the strip is the label right above the
        # price ("฿…"); the "0 Comment" row sits lower when there is a strip. No price and no strip is a clip shown
        # without a basket, which is not the same as a screen that could not be read.
        nodes = _nodes(d.dump_hierarchy())
        price = next((n for n in nodes if n["text"].startswith("฿") and n["box"][1] < h * 0.45), None)
        if price is None:
            # 28 Dec (2d734cd9 on Clover leaf: the panel was closed and the video paused, no strip showed): play the video
            # (a tap on its upper part) and unfold the caption panel again, with a screen of each, then read once more.
            play = video_area_point(d.dump_hierarchy())
            if play:
                d.click(*play); time.sleep(3)
            else:
                log("Shopee: the video's picture cannot be read: no play tap")
            snap(d, "sc-0-play", picture=True)
            for n in _nodes(d.dump_hierarchy()):
                if "ดูเพิ่มเติม" in n["text"]:
                    d.click(n["box"][2] - 40, n["box"][3] - 20); time.sleep(2.5); break
            close_product_card(d, "after play")
            snap(d, "sc-0-panel", picture=True)
            nodes = _nodes(d.dump_hierarchy())
            price = next((n for n in nodes if n["text"].startswith("฿") and n["box"][1] < h * 0.45), None)
            if price is None:  # the tap may have paused a playing video: once more
                play = video_area_point(d.dump_hierarchy())
                if play:
                    d.click(*play); time.sleep(3)
                snap(d, "sc-0-play2", picture=True)
                nodes = _nodes(d.dump_hierarchy())
                price = next((n for n in nodes if n["text"].startswith("฿") and n["box"][1] < h * 0.45), None)
        basket = [n for n in nodes if price and n["text"] and n is not price and abs(n["box"][3] - price["box"][1]) <= 16
                  and abs(n["box"][0] - price["box"][0]) <= 40] if price else []
        if not basket:  # the older way: a label holding the brand, high on the screen
            basket = [n for n in nodes if str(look.get("basket") or "?").lower() in n["text"].lower()
                      and n["box"][1] < h * 0.45 and "สินค้า " not in n["text"][:8]]
        if not basket:
            comments = next((n for n in nodes if "show the sum of comments" in n["desc"]), None)
            if comments and not price:
                fail("nobasket", "เจอคลิปแล้ว แต่คลิปนี้ไม่มีแถบตะกร้า (ไม่มีสินค้า ไม่มีราคา) (ไม่ได้ลบ)")
            fail("basket", "เจอคลิปแล้ว แต่อ่านแถบตะกร้าไม่ได้ (ไม่ได้ลบ)")
        x1, y1, x2, y2 = basket[0]["box"]
        print(f"BASKET: {basket[0]['text'][:200]}", flush=True)
        d.click((x1 + x2) // 2, (y1 + y2) // 2); time.sleep(random.uniform(7, 9))
        snap(d, "sc-1-product", picture=True)
        d.swipe(w * 0.5, h * 0.75, w * 0.5, h * 0.45, duration=0.5); time.sleep(3); snap(d, "sc-2-product", picture=True)
        # 27 Dec: the product page's own name (the strip's label can be edited by the poster) shows only after the
        # scroll, in "labelProductPageProductName", its text led by a "0". A coupon line is never taken for it.
        label = d(resourceIdMatches=".*labelProductPageProductName")
        named = re.sub(r"^0\s*", "", label[0].info.get("text") or "") if label.exists else ""
        if len(named) >= 10:
            print(f"ITEM: {named[:200]}", flush=True)
        # 27 Dec (straightener: is 9920 one of this listing's options?): open the product page's options row and picture
        # the sheet. Only a row that names options is tapped, never "ซื้อ", "รถเข็น" or any button that buys or adds.
        try:
            # 27 Dec 16:36: "15 ตัวเลือกสินค้า" is a plain text, not clickable: found by its words, and the first option
            # picture right under it is tapped (left of x 780, where a floating "ดู Live" box can sit).
            bad = re.compile(r"ซื้อ|รถเข็น|ตะกร้า|cart|buy|ชำระ|สั่ง|live", re.I)
            nodes = _nodes(d.dump_hierarchy())
            head = next((n for n in nodes if re.search(r"\d+\s*ตัวเลือก", n["text"] or "") and n["box"][1] < h * 0.9), None)
            pic = None
            if head:
                below = [n for n in nodes if head["box"][3] - 5 <= n["box"][1] <= head["box"][3] + 0.25 * h and n["box"][2] <= 780
                         and 40 <= n["box"][2] - n["box"][0] <= 0.4 * w and 40 <= n["box"][3] - n["box"][1] <= 0.3 * h
                         and not bad.search((n["text"] or "") + " " + (n["desc"] or ""))]
                pic = min(below, key=lambda n: (n["box"][1] // 30, n["box"][0]), default=None)
            target = pic or head
            if target:
                x1, y1, x2, y2 = target["box"]
                d.click((x1 + x2) // 2, (y1 + y2) // 2); time.sleep(random.uniform(3, 4))
                seen_words: list[str] = []
                for i in range(4):  # the sheet scrolls: read every option name
                    snap(d, f"sc-3-options-{i + 1}", picture=True)
                    for n in _nodes(d.dump_hierarchy()):
                        t = n["text"] or ""
                        if t and len(t) <= 80 and t not in seen_words and not bad.search(t):
                            seen_words.append(t)
                    d.swipe(w * 0.5, h * 0.8, w * 0.5, h * 0.55, duration=0.5); time.sleep(1.5)
                if seen_words:  # kept with the job's screen dumps (the note has no room for it)
                    web_call("phone-dump", {"name": "sc-options", "words": f"{named[:120]}\n" + " | ".join(seen_words)[:3800], "xml": ""})
                d.press("back"); time.sleep(2)
        except Exception as e:  # the look goes on without the options
            log(f"options not read: {e}")
        back_out(d)
        log("basket looked at: nothing was deleted, bought or changed")
        return
    # 27 Dec: a deletion needs the post's own time: without it nothing is deleted.
    if not want.get("postedAt"):
        fail("age", "งานลบไม่ได้บอกเวลาโพสต์ จึงไม่ลบ")
    # Leave the comment panel: the video itself must be in front, with the wrong product still on it.
    if d(description="close the comment panels").exists:
        d(description="close the comment panels")[0].click(); time.sleep(2.5)
    page = _norm_title(page_words())
    if not d(description="click video share icon").exists or any(_norm_title(x) not in page for x in want.get("onVideo") or []):
        fail("again", "ปิดหน้าคอมเมนต์แล้วยืนยันคลิปซ้ำไม่ได้ จึงไม่ลบ")
    # The menu that holds "delete": the video's own "more" button, else the share sheet.
    if not d(text="ลบ").exists:
        for sel in (d(descriptionContains="more"), d(descriptionContains="click video share icon"), d(textContains="click video share icon"), d(text="แชร์")):
            if sel.exists:
                sel[0].click(); time.sleep(random.uniform(3, 4)); snap(d, "sd-3-menu", picture=True)
                row = d(textContains="คัดลอกลิงก์")
                y = row[0].info["bounds"]["top"] - 50 if row.exists else 0
                for turn in range(5):  # the icons go on to the right
                    if not y or d(text="ลบ").exists or d(text="ลบวิดีโอ").exists:
                        break
                    d.swipe(w * 0.85, y, w * 0.2, y, duration=0.4); time.sleep(2); snap(d, f"sd-3-menu{turn + 2}")
                if d(text="ลบ").exists or d(text="ลบวิดีโอ").exists:
                    break
    if not tap_exact_once(d, ["ลบ", "ลบวิดีโอ"]):
        fail("menu", "เจอคลิปแล้ว แต่หาปุ่มลบไม่เจอ")
    time.sleep(random.uniform(2, 3)); snap(d, "sd-4-confirm", picture=True)
    tap_exact_once(d, ["ลบ", "ลบวิดีโอ", "ยืนยัน", "ตกลง"])
    time.sleep(random.uniform(5, 7)); snap(d, "sd-5-after", picture=True)
    def back_to_place() -> list[tuple]:
        """My page again, slid down to the page the post was on. 28 Dec 15:05 (24b7e69a): a slide that did not move the
        list is made once more, a little longer."""
        my_page()
        now = tiles()
        for _ in range(page_no):
            if not now:
                break
            gap = further(now); moved = tiles()
            if moved == now:
                d.swipe(w * 0.5, h * 0.9, w * 0.5, h * 0.9 - min(gap * 1.3, h * 0.7), duration=1.8); time.sleep(random.uniform(3, 4)); moved = tiles()
            now = moved
        return now

    now = back_to_place(); snap(d, "sd-6-me-after", picture=True)
    if not now:
        fail("check", "กดลบแล้ว แต่เปิดรายการคลิปมาเช็คไม่ได้")
    grid = now
    first = max(0, spot - 2)
    place = spot - first  # where the deleted post was, among the videos checked
    read_ok: set[int] = set()
    i = 0
    while i < len(now[first:spot + 3]):
        box = now[first:spot + 3][i]
        if open_and_read(i, box, "sd-7-check"):
            fail("still", "กดลบแล้ว แต่คลิปยังอยู่")
        read_ok.add(i)
        if not to_list():
            # 28 Dec 15:05 (24b7e69a stayed on NAWANNA after the check: back did not reach the list): my page again, at
            # the same place, and the check goes on from the next video.
            again = back_to_place() if i + 1 < len(now[first:spot + 3]) else now
            if not again or len(again) < len(now):
                # Enough to go by: the post's own place and the one below it now show other videos (the ones below moved up).
                if {place, place + 1} <= read_ok:
                    break
                fail("check", "กดลบแล้ว แต่เช็ครายการคลิปไม่ครบ")
            now = again
        i += 1
    d.press("home")
    log("Shopee video deleted: it is no longer among the newest videos")


def _two_button_sheet(d, w: int, h: int):
    """The box of the "ลบ" button when the screen's bottom sheet is exactly two full-width buttons, "ลบ" above
    "ยกเลิก", with no other words in the sheet (the part of the screen from a little above ลบ down); else None."""
    nodes = _nodes(d.dump_hierarchy())
    try:
        buttons = [d(className="android.widget.Button")[k].info for k in range(d(className="android.widget.Button").count)]
    except Exception:
        return None
    named = [(b.get("text") or b.get("contentDescription") or "").strip() for b in buttons]
    if sorted(named) != sorted(["ลบ", "ยกเลิก"]):
        return None
    box = {n: (b["bounds"]["left"], b["bounds"]["top"], b["bounds"]["right"], b["bounds"]["bottom"]) for n, b in zip(named, buttons)}
    dl, cancel = box["ลบ"], box["ยกเลิก"]
    if not (dl[3] <= cancel[1] and dl[1] > h * 0.6 and dl[2] - dl[0] >= 0.8 * w and cancel[2] - cancel[0] >= 0.8 * w):
        return None
    top = dl[1] - int(0.12 * h)
    others = [n for n in nodes if (n["text"] or n["desc"]).strip() and n["box"][1] >= top
              and (n["text"] or n["desc"]).strip() not in ("ลบ", "ยกเลิก")]
    return None if others else dl


def tt_amounts_fit(title: str, page: str) -> bool:
    """30 Dec 22:44 (8079fd05: Madame Fin 10 ml, and a 15 ml post with the same opening words matched): a size, weight
    or count the open post shows in a unit the clip's title also states must be one the title states."""
    want, shown = _amounts(title), _amounts(page)
    keys = {k for _, k in want}
    return not any(k in keys and (v, k) not in want for v, k in shown)


def cmd_tiktok_delete(_: list[str]) -> None:
    """27 Dec (Lucky: "ให้ระบบลบออโต้เลยแล้วหาคลิปใหม่มาลง"): delete ONE own TikTok post that went out wrong. The job names
    the post's caption phrases ("has") and words its basket shows ("basket"). Among the newest videos exactly one must show
    all of them, twice (opened again before deleting); anything less certain deletes nothing. Prints "TTDELETE: done"."""
    require_phone_mode()
    want = job_product().get("deleteTikTok") or {}
    has = [x for x in want.get("has") or [] if _norm_title(x)]
    basket = [x for x in want.get("basket") or [] if _norm_title(x)]
    look = bool(want.get("look"))  # the first run only finds the post and says what it saw
    want_title = job_product().get("title") or ""
    if len(has) < 2 or not (basket or look):
        sys.exit("งานลบ TikTok ไม่ได้บอกชัดว่าโพสต์ไหน จึงไม่ลบ")
    d = connect(); d.screen_on(); d.unlock()
    pkg = first_installed(d, TIKTOK_PACKAGES)
    if not pkg:
        sys.exit("ไม่พบแอป TikTok บนมือถือ")
    w, h = d.window_size()

    def fail(name, msg):
        snap(d, f"tt-del-fail-{name}", picture=True); d.press("back"); time.sleep(1); d.press("home"); sys.exit(msg)

    def open_profile():
        d.app_start(pkg, stop=True); time.sleep(random.uniform(8, 11))
        account = account_for("tiktok")
        if account:
            ensure_tiktok_account(d, account)
        _tiktok_clear_screen(d); _tiktok_profile_tab(d); time.sleep(random.uniform(5, 7))
        tab = d(description="วิดีโอ")
        if not tab.exists:
            tab = d(text="วิดีโอ")
        if tab.exists:
            tab[0].click(); time.sleep(random.uniform(3, 4))

    def tiles() -> list[tuple]:
        seen = []
        nodes = _nodes(d.dump_hierarchy())
        drafts = [n["box"] for n in nodes if "แบบร่าง" in (n["text"] or "") or "แบบร่าง" in (n["desc"] or "") or "draft" in (n["desc"] or "").lower()]
        def has_draft(b):
            return any(b[0] <= (x[0] + x[2]) // 2 <= b[2] and b[1] <= (x[1] + x[3]) // 2 <= b[3] for x in drafts)
        for n in nodes:
            x1, y1, x2, y2 = n["box"]
            if n["tap"] and 0.27 * w < x2 - x1 < 0.37 * w and y2 - y1 > 0.3 * w and y1 > h * 0.3 and n["box"] not in seen and not has_draft(n["box"]):
                seen.append(n["box"])
        return sorted(seen, key=lambda b: (b[1] // 40, b[0]))

    def this_one(tag: str) -> bool:
        for n in _nodes(d.dump_hierarchy()):
            if n["text"] in ("เพิ่มเติม", "more", "ดูเพิ่มเติม"):
                d.click((n["box"][0] + n["box"][2]) // 2, (n["box"][1] + n["box"][3]) // 2); time.sleep(2); break
        snap(d, f"tt-del-{tag}", picture=True)
        ns = _nodes(d.dump_hierarchy())
        if scheduled_page(ns):
            # 30 Dec: a post the open page shows as scheduled is never a match (nor read for "gone")
            log(f"TikTok delete: the open post ({tag}) is a scheduled one; never touched")
            reads.append({"caption": False, "basket": False, "read": False, "scheduled": True})
            return False
        raw = " | ".join(t for n in ns for t in (n["text"], n["desc"]) if t)
        page = _norm_title(raw)
        # 28 Dec (checkFirst): what each opened video showed, so "gone" is said only when every one was read.
        reads.append({"caption": all(_norm_title(x) in page for x in has), "basket": bool(basket) and all(_norm_title(x) in page for x in basket),
                      "read": len(page) >= 60})
        # 27 Dec: whole phrases and whole basket words ("กระเป๋าเดินทาง Tpartner" alone fits every suitcase there).
        # 30 Dec 22:44 (8079fd05): a look checks the basket words too when the job names them, and a size the post
        # shows that is not the clip's (15 ml for 10 ml) is never a match. Every match keeps a picture.
        ok = all(_norm_title(x) in page for x in has) and (not basket or all(_norm_title(x) in page for x in basket)) \
            and tt_amounts_fit(want_title, raw)
        if ok:
            snap(d, f"tt-del-match-{tag}", picture=True)
        return ok

    reads: list[dict] = []

    open_profile()
    grid = tiles()
    if not grid:
        fail("nogrid", "เปิดโปรไฟล์ TikTok แล้วอ่านรายการคลิปไม่ได้ จึงไม่ลบ")
    # 28 Dec: the post's place is newer + 1 (pinned not counted): the walk scrolls to 2 before it and goes 3 past.
    target = int(want.get("newer") or 0) + 1
    first, last = max(1, target - 2), target + 3
    hits = []

    def look_at(place):
        if this_one(f"look{place}"):
            hits.append(place)
    passed, opened = tiktok_grid_walk(d, w, h, tiles, first, last, look_at, near=want.get("near") or [], posted_at=want.get("postedAt"))
    if look:
        d.press("home")
        # 30 Dec 22:44: more than one match is never settled; nothing is taken as the first.
        print(f"TTDELETE: look {len(hits)} {','.join(str(i) for i in hits)}{' unsettled' if len(hits) > 1 else ''}", flush=True)
        log(f"TikTok delete (look only): {len(hits)} post(s) match, nothing deleted"); return
    # 28 Dec (19d97f6e: ลบ was tapped, the post still showed 2 minutes later): a try after that opens TikTok afresh
    # (open_profile stops the app first) and looks first: the post no longer among a full set of newest videos is
    # taken as deleted, and nothing is tapped.
    # 28 Dec (coordinator): "gone" only when every one of the newest videos was opened and read and none shows the
    # post's caption phrases; one whose caption fits but whose strip was not read, or one not read at all: "unsure".
    if want.get("checkFirst") and not hits and not want.get("menuOnly"):
        if passed and len(reads) >= len(opened) > 0 and all(r["read"] for r in reads) and not any(r["caption"] for r in reads):
            d.press("home")
            print("TTDELETE: done", flush=True)
            log("TikTok delete: after a fresh start every newest video was read and none is the post; nothing tapped"); return
        print("TTDELETE: unsure", flush=True)
        fail("unsure", "เปิดแอปใหม่แล้วอ่านคลิปล่าสุดได้ไม่ครบ หรือเจอแคปชันตรงแต่อ่านแถบสินค้าไม่ได้ จึงไม่แน่ใจและไม่กดอะไร")
    # 28 Dec (7e21a58b): a walk that stopped short of the post's place never counts as "gone" or as a deletion.
    if not passed and not hits:
        print("TTDELETE: unsure", flush=True)
        fail("notreached", f"เลื่อนดูโพสต์ไปไม่ถึงตำแหน่งที่ {target} (เปิดได้ถึงที่ {max(opened or [first - 1])}) จึงไม่ลบ")
    if len(hits) != 1:
        fail("count", f"เจอโพสต์ที่ตรงทุกข้อ {len(hits)} โพสต์ (ต้องเป็น 1 พอดี) จึงไม่ลบ")
    # The same walk again, from a fresh profile, to the one post that fitted: opened and checked once more, and left open.
    open_profile()
    again = {"ok": False}

    def reopen(place):
        again["ok"] = this_one("again")
        return "stop"
    tiktok_grid_walk(d, w, h, tiles, hits[0], hits[0], reopen)
    if any(r.get("scheduled") for r in reads[-1:]) or scheduled_page(_nodes(d.dump_hierarchy())):
        fail("scheduled", "โพสต์ที่เปิดอยู่เป็นคลิปที่ตั้งเวลาไว้ (ยังไม่เผยแพร่) จึงไม่เปิดเมนูและไม่ลบ")
    if not again["ok"]:
        fail("again2", "เปิดโพสต์เดิมซ้ำแล้วไม่ตรงทุกข้อ จึงไม่ลบ")
    # A hold set meanwhile stops the deletion too. 30 Dec (85de535e stopped before the menu): a menu-only practice presses
    # nothing, and a practice job is always "held", so it skips this look; real deletions keep it.
    if not want.get("menuOnly"):
        held_before_post(d)
    # The own video's menu: "…" / share on the right rail, then "ลบ" in the sheet, then confirm.
    menu = None
    for t in ("ตัวเลือกเพิ่มเติม", "More options", "เพิ่มเติม", "แชร์", "Share"):
        for sel in (d(description=t), d(text=t)):
            if sel.exists and sel[0].info["bounds"]["left"] > w * 0.75:
                menu = sel[0]; break
        if menu is not None:
            break
    # 27 Dec 23:49 (dumps of this phone): the own video's "•••"/share button is described "แชร์วิดีโอ แชร์ N ครั้ง".
    if menu is None:
        for t in ("แชร์วิดีโอ", "Share video", "ตัวเลือก", "Options"):
            sel = d(descriptionStartsWith=t)
            for k in range(sel.count if sel.exists else 0):
                if sel[k].info["bounds"]["left"] > w * 0.75:
                    menu = sel[k]; break
            if menu is not None:
                break
    if menu is None:
        fail("menu", "หาปุ่มเมนูของโพสต์ไม่เจอ จึงไม่ลบ")
    menu.click(); time.sleep(random.uniform(2.5, 4))
    snap(d, "tt-del-sheet", picture=True)
    delete = None
    # 28 Dec 00:36 (dumps 9591/9592): the "ส่งไปยัง" sheet's bottom row holds the post's own actions (การวิเคราะห์,
    # ดาวน์โหลด, ปักหมุด…) and runs off the right edge; ลบ is further along it. Only that row is swiped, found by its
    # labels; the rows above send the video to people and apps and are never touched.
    # 29 Dec 22:11 (Kera 9c23dcc8: after two swipes the four first labels had gone left and the row showed ดูเอ็ท,
    # สร้างสติกเกอร์, ความเร็วในการเล่น, แก้ไขโพสต์…, so the walk stopped before ลบ): more of the row's own labels, and the
    # height found on the first screen is kept (the row moves sideways only, the rows above are never swiped).
    row_y = {"y": None}
    def own_row_y():
        row_y["y"] = tt_own_row_y(d, h, row_y["y"])
        return row_y["y"]
    for turn in range(5):
        for t in ("ลบ", "Delete"):
            for sel in (d(text=t), d(description=t)):
                if sel.exists and sel[0].info["bounds"]["top"] > h * 0.6:  # only the own-actions row at the bottom
                    delete = sel[0]; break
            if delete is not None:
                break
        if delete is not None or turn == 4:
            break
        y = own_row_y()
        if y is None or y < h * 0.6:
            break  # the own-actions row is not there: nothing else on this sheet is swiped
        d.swipe(w * 0.88, y, w * 0.14, y, duration=0.35); time.sleep(1.5)
        snap(d, f"tt-del-row{turn + 1}", picture=True)
    if want.get("menuOnly"):  # 27 Dec: this run proves the menu opens and shows ลบ; nothing is pressed in it
        seen = [delete] if delete is not None else []
        d.press("back"); time.sleep(1.5); d.press("back"); time.sleep(1.5); d.press("home")
        print(f"TTDELETE: menu {'delete-shown' if seen else 'no-delete'}", flush=True)
        log(f"TikTok delete (menu only): menu opened, delete button {'seen' if seen else 'not seen'}, nothing deleted"); return
    if delete is None:
        fail("delete", "หาปุ่มลบในเมนูไม่เจอ จึงไม่ลบ")
    delete.click(); time.sleep(random.uniform(2, 3))
    snap(d, "tt-del-confirm", picture=True)
    # 28 Dec 01:27 (dumps 9723/9724): after ลบ, TikTok opens a sheet titled "ลบ" with two rows: "ลบและแก้ไขอีกครั้ง" (never
    # pressed) and a red "ลบ" with "กู้คืนโพสต์ภายใน 30 วัน…" under it. Only that row's "ลบ" is pressed, never the title.
    def bounds_of(sel, k=0):
        b = sel[k].info["bounds"]
        return b["left"], b["top"], b["right"], b["bottom"]
    again, keep = d(textStartsWith="ลบและแก้ไข"), d(textContains="กู้คืนโพสต์ภายใน 30 วัน")
    if again.exists and keep.exists:
        _, a_top, _, a_bot = bounds_of(again)
        _, k_top, _, _ = bounds_of(keep)
        labels = d(text="ลบ")
        rows = [k for k in range(labels.count if labels.exists else 0) if a_bot <= bounds_of(labels, k)[1] < k_top]
        if len(rows) != 1:
            d.press("back"); time.sleep(1); d.press("back")
            fail("confirm-row", "หน้ายืนยันการลบมีปุ่มลบไม่ตรงแบบที่รู้จัก จึงไม่ลบ")
        ok = labels[rows[0]]
        # 28 Dec (dump 9858): the word ลบ is not clickable; its row ([36,1804][1044,2100]) is. A rowTap job taps the middle
        # of the smallest clickable box that holds the word, is wide and lies below "ลบและแก้ไข…"; none: nothing tapped.
        if want.get("rowTap"):
            lx1, ly1, lx2, ly2 = bounds_of(labels, rows[0])
            cx, cy = (lx1 + lx2) // 2, (ly1 + ly2) // 2
            boxes = [n["box"] for n in _nodes(d.dump_hierarchy()) if n["tap"] and n["box"][0] <= cx <= n["box"][2] and n["box"][1] <= cy <= n["box"][3]
                     and n["box"][2] - n["box"][0] >= 0.6 * w and n["box"][1] >= a_bot - 5 and n["box"][3] - n["box"][1] <= 0.25 * h]
            if not boxes:
                d.press("back"); time.sleep(1); d.press("back")
                fail("confirm-rowbox", "หาแถวลบที่กดได้ไม่เจอ จึงไม่ลบ")
            row = min(boxes, key=lambda b: (b[2] - b[0]) * (b[3] - b[1]))
            log(f"TikTok delete: tapping the delete row {row}")
            ok = None
            d.click((row[0] + row[2]) // 2, (row[1] + row[3]) // 2)
            # A short message after the tap: the screen and its words at 1, 3 and 6 seconds.
            for at, wait_s in ((1, 1), (3, 2), (6, 3)):
                time.sleep(wait_s)
                snap(d, f"tt-del-after-{at}s", picture=True)
                log(f"TikTok delete, {at} s after the tap: {' | '.join(_screen_texts(d))[:400]}")
    elif want.get("rowTap") and (pair := _two_button_sheet(d, w, h)):
        # 28 Dec 03:15 (pictures 10051/10053, dump 10052): the other form of the confirmation: a small sheet whose
        # 30-day line is only in the picture, with exactly Button "ลบ" above Button "ยกเลิก" and no other words.
        # Straight after ลบ in this post's own menu, its ลบ button is tapped once.
        x1, y1, x2, y2 = pair
        log(f"TikTok delete: two-button sheet, tapping its ลบ button {pair}")
        ok = None
        d.click((x1 + x2) // 2, (y1 + y2) // 2)
        for at, wait_s in ((1, 1), (3, 2), (6, 3)):
            time.sleep(wait_s)
            snap(d, f"tt-del-after-{at}s", picture=True)
            log(f"TikTok delete, {at} s after the tap: {' | '.join(_screen_texts(d))[:400]}")
    else:
        # Another kind of confirmation is accepted only when it asks about deleting this post.
        about = " ".join(_screen_texts(d))
        if not re.search(r"ลบ(วิดีโอ|โพสต์|คลิป)|ต้องการลบ|delete (this )?(video|post)", about, re.I):
            snap(d, "tt-del-unknown", picture=True)
            d.press("back"); time.sleep(1); d.press("back")
            fail("confirm-what", "หน้ายืนยันไม่ได้ถามเรื่องลบโพสต์นี้ จึงไม่ลบ")
        ok = None
        for t in ("ลบ", "Delete", "ยืนยัน", "Confirm"):
            sel = d(text=t, className="android.widget.Button")
            if sel.exists:
                ok = sel[-1]; break
        if ok is None:
            fail("confirm", "หาปุ่มยืนยันการลบไม่เจอ จึงไม่ลบ")
    if ok is not None:
        ok.click(); time.sleep(random.uniform(4, 6))
        snap(d, "tt-del-after", picture=True)
    # One more question may follow; it is answered only when it is about deleting this post.
    about = " ".join(_screen_texts(d))
    if re.search(r"ลบ(วิดีโอ|โพสต์|คลิป)|ต้องการลบ|delete (this )?(video|post)", about, re.I):
        sel = d(text="ลบ", className="android.widget.Button")
        if sel.exists:
            sel[-1].click(); time.sleep(random.uniform(4, 6))
    # Check: the post is no longer among the newest videos.
    open_profile()
    still = []

    def after(place):
        if this_one(f"after{place}"):
            still.append(place)
        return "stop" if still else None
    went_past, _ = tiktok_grid_walk(d, w, h, tiles, first, last, after, near=want.get("near") or [], posted_at=want.get("postedAt"))
    gone = not still and went_past  # not seen, and the walk went past its place
    d.press("home")
    print(f"TTDELETE: {'done' if gone else 'still' if still else 'unsure'}", flush=True)
    if still:
        sys.exit("กดลบแล้วแต่ยังเห็นโพสต์อยู่ในโปรไฟล์")
    if not gone:
        sys.exit("กดลบแล้ว แต่เช็กซ้ำเลื่อนดูไปไม่ถึงตำแหน่งเดิม จึงยังไม่รู้ว่าลบแล้วหรือยัง")
    log("TikTok: the wrong post was deleted")


# 28 Dec: the mark a settled TikTok "gone" / "missing" carries (rev 166 on); the server acts on no such answer without it.
WALK_SETTLED = "เดินดูผ่านโพสต์ข้างเคียงแล้ว"
_DATE = re.compile(r"^\d{1,2}-\d{1,2}$|^\d{4}-\d{1,2}-\d{1,2}$|ที่แล้ว|\bago\b|^เมื่อวาน|^\d+\s*(วัน|ชม|ชั่วโมง|นาที|สัปดาห์)")


def _post_id(nodes: list, w: int, h: int):
    """28 Dec (6f090ac0: the player did not move, but some words on screen changed, and the walk counted a post): what
    tells one post from another in the player: its caption, date and basket strip (the texts low on the left, clear of
    the right-hand buttons and the tab bar). None when no caption-like text can be read: unknown, never a move."""
    texts = []
    for n in nodes:
        x = (n["box"][0] + n["box"][2]) // 2; y = (n["box"][1] + n["box"][3]) // 2
        if not (x < w * 0.8 and h * 0.45 < y < h * 0.93):
            continue
        for t in (n["text"], n["desc"]):
            t = (t or "").strip()
            if t and not re.fullmatch(r"[\d.,:/ KkMmพันหมื่นล้าน]+", t) and t not in ("เพิ่มเติม", "more", "ดูเพิ่มเติม", "ซ่อน", "See less"):
                texts.append(t[:60])  # an unfolded caption reads like the folded one
    if not any(len(t) >= 8 and not _DATE.search(t) for t in texts):
        return None
    return "|".join(sorted(set(texts)))


_SCHEDULED = re.compile(r"\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}(/\d{2,4})?|\b\d{1,2}:\d{2}\b|ตั้งเวลา|กำหนดเวลา|กำหนดการ|scheduled|schedule", re.I)
_SCHEDULED_WORDS = re.compile(r"ตั้งเวลา|กำหนดเวลา|กำหนดการ|scheduled|schedule", re.I)
_PLAYS = re.compile(r"^\s*\d[\d.,]*\s*(k|m|b|พัน|หมื่น|แสน|ล้าน)?\s*$", re.I)
SCHEDULED_POST = "\x00scheduled"


def tiles_from_first_played(nodes: list[dict], boxes: list[tuple]) -> tuple[list[tuple], bool]:
    """30 Dec (ported from the phone app, b821196; Lucky's scheduled clips, e.g. "2027-01-04", fill the first screens of
    lunarissie and rosierachel._): a tile with a date, a time or a schedule word is a post TikTok hasn't published yet
    and is never opened. The walk starts at the first tile that shows a play count; tiles before it are left out too.
    Returns (tiles from there, whether any scheduled tile was seen)."""
    def inside(b, n):
        return b[0] <= (n["box"][0] + n["box"][2]) // 2 <= b[2] and b[1] <= (n["box"][1] + n["box"][3]) // 2 <= b[3]
    def words(b):
        return [((n.get("text") or "") + " " + (n.get("desc") or "")).strip() for n in nodes if inside(b, n)]
    def plays(b):
        return any(_PLAYS.match(n.get("text") or "") or _PLAYS.match(n.get("desc") or "") for n in nodes if inside(b, n) and n["box"] != b)
    sched = [b for b in boxes if any(_SCHEDULED.search(x) for x in words(b))]
    out, started = [], False
    for b in boxes:
        if b in sched:
            continue
        if not started and not plays(b):
            continue  # before the first played post: unknown, never opened
        started = True
        out.append(b)
    return out, bool(sched)


def scheduled_page(nodes: list[dict]) -> bool:
    """An open post that TikTok shows as scheduled (not published yet): never counted, opened for a menu or deleted."""
    return any(_SCHEDULED_WORDS.search((n.get("text") or "") + " " + (n.get("desc") or "")) for n in nodes)


TT_AGE_REACH = 40


def tiktok_age_range(nodes: list[dict], w: int, h: int, now=None) -> tuple | None:
    """30 Dec 22:00 (ad59cfea): the age TikTok shows beside the poster's name in the player ("3 ชม. ก่อน", "1 วันก่อน",
    "2 วันที่แล้ว", "เมื่อวาน", "12-28", "2025-12-01", "3h ago"), as the least and the most it can mean in seconds (TikTok
    rounds down: "2 วันที่แล้ว" is 2 to 3 days); None when none can be read."""
    from datetime import datetime as _dt, timedelta
    now = now or _dt.now()
    units = {"วินาที": 1, "นาที": 60, "ชม": 3600, "ชั่วโมง": 3600, "วัน": 86400, "สัปดาห์": 604800, "สป": 604800, "เดือน": 2592000,
             "s": 1, "m": 60, "h": 3600, "d": 86400, "w": 604800}
    for n in nodes:
        x, y = (n["box"][0] + n["box"][2]) // 2, (n["box"][1] + n["box"][3]) // 2
        if not (x < w * 0.85 and y > h * 0.4):
            continue
        for t in (n["text"], n["desc"]):
            t = (t or "").strip()
            for part in re.split(r"\s*[·•|]\s*", t):
                m = re.search(r"(\d+)\s*(วินาที|นาที|ชม|ชั่วโมง|วัน|สัปดาห์|สป|เดือน)\.?\s*(?:ก่อน|ที่แล้ว)", part) or \
                    re.fullmatch(r"(\d+)\s*(s|m|h|d|w)\s+ago", part.strip(), re.I)
                if m:
                    u = units[m.group(2).lower() if m.group(2).isascii() else m.group(2)]
                    return int(m.group(1)) * u, (int(m.group(1)) + 1) * u
                midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
                if re.fullmatch(r"เมื่อวาน|yesterday", part.strip(), re.I):
                    since = (now - midnight).total_seconds()
                    return since, since + 86400
                m = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", part.strip()) or re.fullmatch(r"(\d{1,2})-(\d{1,2})", part.strip())
                if m:
                    g = [int(v) for v in m.groups()]
                    try:
                        day = _dt(*g) if len(g) == 3 else _dt(now.year, g[0], g[1])
                        if day > now:
                            day = day.replace(year=day.year - 1)
                    except ValueError:
                        continue
                    return max(0.0, (now - (day + timedelta(days=1))).total_seconds()), max(0.0, (now - day).total_seconds())
    return None


def tiktok_age_seconds(nodes: list[dict], w: int, h: int, now=None) -> float | None:
    """The least age the player shows (tiktok_age_range)."""
    got = tiktok_age_range(nodes, w, h, now)
    return got[0] if got else None


TT_AGE_SLACK = 3600


def tt_age_fits(got, want_age) -> bool:
    """30 Dec 22:44 (8079fd05: a Madame Fin post marked "2 วันที่แล้ว" matched ours, 25 h old): a post can be ours only
    when the age it shows can mean our post's age (an hour either way for the clock and TikTok's processing)."""
    if got is None or want_age is None:
        return True
    return got[0] - TT_AGE_SLACK <= want_age <= got[1] + TT_AGE_SLACK


def tt_past_post(age, posted_at: str) -> bool:
    """A post clearly older than ours: its least age is more than a day beyond our post's age."""
    from datetime import timezone
    if age is None or not posted_at:
        return False
    try:
        want = (datetime.now(timezone.utc) - datetime.fromisoformat(posted_at.replace("Z", "+00:00"))).total_seconds()
    except ValueError:
        return False
    return age > want + 86400


def tiktok_grid_walk(d, w: int, h: int, tiles_fn, first: int, last: int, visit, near=None, posted_at: str | None = None) -> tuple:
    """30 Dec: the grid walk starts only at a published post (tiles_from_first_played); the grid is scrolled past
    scheduled tiles, up to 10 screens. When no played tile is found for certain, nothing is opened and the walk did not
    reach anything (never "missing" or "gone")."""
    for n in range(11):
        boxes = tiles_fn()
        try:
            got, sched = tiles_from_first_played(_nodes(d.dump_hierarchy()), boxes)
        except Exception:
            got, sched = [], False
        if got:
            if n or sched:
                log(f"TikTok: ข้ามคลิปที่ตั้งเวลาไว้ เริ่มจากโพสต์แรกที่มียอดดู (เลื่อน {n} หน้า)")
            return _grid_walk(d, w, h, lambda: got, first, last, visit, near=near, posted_at=posted_at)
        if not boxes or n == 10:
            break
        d.swipe(w * 0.5, h * 0.8, w * 0.5, h * 0.35, duration=0.4); time.sleep(2.5)
    snap(d, "tt-walk-no-played", picture=True)
    log("TikTok: หาโพสต์ที่เผยแพร่แล้ว (มียอดดู) ไม่เจอแน่ชัด ไม่เปิดคลิปไหนเลย (ไม่แตะคลิปที่ตั้งเวลาไว้); not reached")
    return False, []


def _grid_walk(d, w: int, h: int, tiles_fn, first: int, last: int, visit, near=None, posted_at: str | None = None) -> tuple:
    """28 Dec (d04e9ba7: six tiles on the first screen, the suitcase 7th): go through the account's posts in order, at
    places first..last (1 = newest, pinned posts not counted). The first tile is opened and the player is swiped up from
    post to post (TikTok's player goes on to the next older post). Pinned posts (always first, labelled on the grid) are
    passed. A move is counted only when the post's caption, date or basket strip changed to one not seen on this walk;
    unknown or a repeat ends the walk short. visit(place) reads the open post; "stop" leaves it open.
    near: the first caption phrase of the posts our records put next to this one: "went past" also needs one of them
    seen on the walk. Returns (went past `last`, places visited); otherwise the player is closed back to the grid."""
    boxes = tiles_fn()
    if not boxes:
        return False, []
    nodes = _nodes(d.dump_hierarchy())
    def pinned(b):
        return any(re.search(r"ปักหมุด|pinned", (n["text"] or "") + " " + (n["desc"] or ""), re.I)
                   and b[0] <= (n["box"][0] + n["box"][2]) // 2 <= b[2] and b[1] <= (n["box"][1] + n["box"][3]) // 2 <= b[3] for n in nodes)
    skip = sum(1 for b in boxes[:3] if pinned(b))
    b0 = boxes[0]
    d.click((b0[0] + b0[2]) // 2, (b0[1] + b0[3]) // 2); time.sleep(random.uniform(5, 7))
    at, opened = 0, []
    # 30 Dec 22:00 (ad59cfea: clips Lucky posts outside ViralFlow sat above ours, so the place counted from our records
    # was short): with the post's time known, the walk goes by the age each post shows: from the newest, newer posts are
    # passed, a caption counts only on a post of about our post's age, and the walk is settled once a post is clearly
    # older (at most TT_AGE_REACH posts; pinned ones are passed and never count). Short of that: not settled.
    by_age = bool(posted_at)
    if by_age:
        from datetime import timezone as _tz
        try:
            want_age = (datetime.now(_tz.utc) - datetime.fromisoformat(posted_at.replace("Z", "+00:00"))).total_seconds()
        except ValueError:
            want_age, by_age = None, False
    if by_age:
        first, last, near = 1, TT_AGE_REACH, None
    need_near = near is not None
    near = [_norm_title(x)[:8] for x in (near or []) if len(_norm_title(x)) >= 4]
    older = {"yes": False}
    near_seen, repeat, skipped = {"yes": False}, {"yes": False}, {"n": 0}
    def look():
        ns = _nodes(d.dump_hierarchy())
        if scheduled_page(ns):
            return SCHEDULED_POST
        if near and not near_seen["yes"]:
            page = _norm_title(" | ".join(t for n in ns for t in (n["text"], n["desc"]) if t))
            near_seen["yes"] = any(x in page for x in near)
        return _post_id(ns, w, h)
    here = look()
    if here == SCHEDULED_POST:
        here = None   # the first post opened is a scheduled one: nothing can be counted from it
    if here is None:
        snap(d, "tt-walk-unread-1", picture=True)
        log("TikTok walk: the first post's caption could not be read; not reached")
        d.press("back"); time.sleep(2)
        return False, opened
    visited = [here]
    def done(went):
        return went and not repeat["yes"] and (near_seen["yes"] or not need_near)
    for place in range(first, last + 1):
        while at < skip + place - 1:
            # 28 Dec 06:42 (7e21a58b: the short quick swipe from 42 % to 6 % did not move on): a longer, slower swipe in
            # the middle of the video, left of the right-hand buttons and above the caption and basket strip.
            d.swipe(w * 0.4, h * 0.72, w * 0.4, h * 0.25, duration=0.35); time.sleep(random.uniform(2.5, 3.5))
            now = look()
            # 30 Dec: a scheduled post in the player (after pinned ones) is passed without being counted or visited.
            while now == SCHEDULED_POST and skipped["n"] < 60:
                skipped["n"] += 1
                d.swipe(w * 0.4, h * 0.72, w * 0.4, h * 0.25, duration=0.35); time.sleep(random.uniform(2.5, 3.5))
                now = look()
            if now == SCHEDULED_POST:
                now = None
            # A post seen before means the player did not move on (or went back): once that happened, this walk can
            # never say "missing" or "gone", whatever comes after.
            repeat["yes"] |= now in visited
            if now is None or now in visited:
                time.sleep(3); now = look()  # a slow load
                repeat["yes"] |= now in visited
            if now is None or now in visited:
                # A popup or panel may hold the player: close it, then swipe once more another way.
                for nd in _nodes(d.dump_hierarchy()):
                    if (nd["text"] or nd["desc"]) in ("ปิด", "Close", "ไม่ใช่ตอนนี้", "Not now", "ข้าม", "Skip"):
                        d.click((nd["box"][0] + nd["box"][2]) // 2, (nd["box"][1] + nd["box"][3]) // 2); time.sleep(2); break
                d.swipe(w * 0.3, h * 0.65, w * 0.3, h * 0.15, duration=0.6); time.sleep(random.uniform(3.5, 4.5))
                now = look()
                repeat["yes"] |= now in visited
            snap(d, f"tt-walk-{skip + at + 2}")
            if now is None or now in visited:  # unknown, or a post already seen: short of its place, never "past" it
                snap(d, f"tt-walk-stuck-{place}", picture=True)
                log(f"TikTok walk: no new post after {at + 1} ({'unread' if now is None else 'a repeat'}; wanted {skip + place}); not reached")
                d.press("back"); time.sleep(2)
                return False, opened
            visited.append(now)
            at += 1
        if by_age:
            got = tiktok_age_range(_nodes(d.dump_hierarchy()), w, h)
            age = got[0] if got else None
            if tt_past_post(age, posted_at):
                older["yes"] = True
                log(f"TikTok walk: post {place} is clearly older than ours ({age / 3600:.0f} h); settled")
                break
            if not tt_age_fits(got, want_age):
                # 30 Dec 22:44: a post whose shown age cannot be ours is passed; its caption never counts (not "read").
                log(f"TikTok walk: post {place} shows {got[0] / 3600:.0f}-{got[1] / 3600:.0f} h, ours is {want_age / 3600:.0f} h; passed")
                continue
        opened.append(place)
        if visit(place) == "stop":
            look()
            return done(place >= last or by_age), opened
        look()
    d.press("back"); time.sleep(random.uniform(2.5, 3.5))
    went = done(older["yes"] if by_age else True)
    if not went:
        log("TikTok walk: " + (f"no post clearly older than ours within {TT_AGE_REACH} posts; not settled" if by_age
                               else "went past the place, but no post that should be next to it was seen; not settled"))
    return went, opened


def cmd_tiktok_check(_: list[str]) -> None:
    """26 Dec (the 13:29 LUKA post was marked posted but is not on the profile): look only. Open the account's Profile,
    open its newest videos one by one and say whether one shows the post's caption phrases ("checkPost.has").
    Prints "TTCHECK: found" or "TTCHECK: missing"; nothing is tapped that changes anything."""
    require_phone_mode()
    want = job_product().get("checkPost") or {}
    has = [x for x in want.get("has") or [] if _norm_title(x)]
    if len(has) < 2:
        sys.exit("งานเช็กโพสต์ TikTok ไม่ได้บอกข้อความของคลิป จึงไม่เช็ก")
    d = connect(); d.screen_on(); d.unlock()
    pkg = first_installed(d, TIKTOK_PACKAGES)
    if not pkg:
        sys.exit("ไม่พบแอป TikTok บนมือถือ")
    d.app_start(pkg, stop=True); time.sleep(random.uniform(8, 11))
    account = account_for("tiktok")
    if account:
        ensure_tiktok_account(d, account)
    _tiktok_clear_screen(d); _tiktok_profile_tab(d); time.sleep(random.uniform(5, 7))
    w, h = d.window_size()
    # 27 Dec: the profile can open on the shopping-bag tab: tap the tab named exactly "วิดีโอ" (not "วิดีโอส่วนตัว",
    # "วิดีโอที่รีโพสต์" or "วิดีโอที่ถูกใจ" beside it). Found by its name, as the tab row moves with the profile text.
    tab = d(description="วิดีโอ")
    if not tab.exists:
        tab = d(text="วิดีโอ")
    if tab.exists:
        tab[0].click(); time.sleep(random.uniform(3, 4))
    snap(d, "tt-check-1-profile", picture=True)

    def tiles() -> list[tuple]:
        seen = []
        nodes = _nodes(d.dump_hierarchy())
        # 27 Dec: the first tile can be the Drafts folder ("แบบร่าง: 1"): a look-only check never opens drafts.
        drafts = [n["box"] for n in nodes if "แบบร่าง" in (n["text"] or "") or "แบบร่าง" in (n["desc"] or "") or "draft" in (n["desc"] or "").lower()]
        def has_draft(b):
            return any(b[0] <= (x[0] + x[2]) // 2 <= b[2] and b[1] <= (x[1] + x[3]) // 2 <= b[3] for x in drafts)
        for n in nodes:
            x1, y1, x2, y2 = n["box"]
            if n["tap"] and 0.27 * w < x2 - x1 < 0.37 * w and y2 - y1 > 0.3 * w and y1 > h * 0.3 and n["box"] not in seen and not has_draft(n["box"]):
                seen.append(n["box"])
        return sorted(seen, key=lambda b: (b[1] // 40, b[0]))

    def page_words() -> str:
        return " | ".join(t for n in _nodes(d.dump_hierarchy()) for t in (n["text"], n["desc"]) if t)

    grid = tiles()
    if not grid:
        for _ in range(2):  # the header can push the grid below the screen
            d.swipe(w * 0.5, h * 0.8, w * 0.5, h * 0.45, duration=0.6); time.sleep(3)
            grid = tiles()
            if grid:
                break
    if not grid:
        snap(d, "tt-check-nogrid", picture=True); d.press("home")
        sys.exit("เปิดโปรไฟล์ TikTok แล้วอ่านรายการคลิปไม่ได้")
    # The post has "newer" posts of this account after it, and up to 3 pinned videos can come first: it is among the
    # first newer + 4 tiles. Fewer tiles on the screen than that means it was not reached, which is not "missing".
    # 28 Dec: the post's place is newer + 1 (pinned posts not counted); the walk scrolls to 2 before it and goes 2 past.
    target = int(want.get("newer") or 0) + 1
    found = {"yes": False}
    hits: list[int] = []
    want_title = job_product().get("title") or ""

    def visit(place):
        for n in _nodes(d.dump_hierarchy()):
            if n["text"] in ("เพิ่มเติม", "more", "ดูเพิ่มเติม"):
                d.click((n["box"][0] + n["box"][2]) // 2, (n["box"][1] + n["box"][3]) // 2); time.sleep(2); break
        snap(d, f"tt-check-2-video{place}", picture=True)
        page = _norm_title(page_words())
        # 27 Dec (fitness platform: TikTok cut the caption to "แพลตฟอร์มเขย่าฟิต…เพิ่มเติม"): the start of each phrase is enough.
        # 30 Dec 22:44 (8079fd05): a size the post shows that is not the clip's is another post; every post that fits is
        # looked at (never the first one taken), and each keeps a picture.
        if all(_norm_title(x)[:8] in page for x in has) and tt_amounts_fit(want_title, page_words()):
            hits.append(place); snap(d, f"tt-check-match{place}", picture=True)
        return None
    passed, _ = tiktok_grid_walk(d, w, h, tiles, max(1, target - 2), target + 2, visit, near=want.get("near") or [], posted_at=want.get("postedAt"))
    found = len(hits) == 1
    d.press("home")
    # "missing" only when the walk went past the post's place, else "not reached"; two or more that fit: not settled.
    verdict = "unsure" if len(hits) > 1 else "found" if found else "missing" if passed else "notreached"
    if len(hits) > 1:
        log(f"TikTok profile check: {len(hits)} posts fit ({','.join(map(str, hits))}); not settled")
    print(f"TTCHECK: {verdict}", flush=True)
    log(f"TikTok profile check: {'the post is there' if found else 'the post was not among the newest videos'}")


def ig_home(d) -> None:
    """17 Dec (seen): Instagram can open on the Reels feed, where the Create (+) button is hidden: go to Home first."""
    for sel in (d(resourceIdMatches="(.*:id/)?feed_tab"), d(description="หน้าหลัก"), d(description="Home")):
        if sel.exists:
            sel[0].click(); time.sleep(2.5); return


# 30 Dec (posting thread: Instagram on the OPPO was on khunmingisone, not on the job's runarisie, and cmd_ig_post never
# looked): Instagram, Facebook, YouTube and Shopee read the signed-in account on the app's own profile screen before
# anything is typed or a video is chosen, switch to the job's account when it is signed in on the phone, read it again,
# and stop with a Thai note when it still differs or cannot be read. The post screen is checked once more just before the
# final button, and the app is put back on its earlier account when the job is over.
_ACCT_TAB = {"instagram": ["โปรไฟล์", "Profile"], "facebook": ["เมนู", "Menu"], "youtube": ["คุณ", "You"], "shopee": ["ฉัน", "Me"]}
_ACCT_SWITCH = {"instagram": ["สลับบัญชี", "Switch accounts", "Switch account"],
                "facebook": ["สลับโปรไฟล์", "Switch profile", "ดูโปรไฟล์ทั้งหมด", "See all profiles"],
                "youtube": ["บัญชี", "Account", "สลับบัญชี", "Switch account"], "shopee": []}
# 30 Dec (OPPO dumps): Facebook's bottom tabs read "โปรไฟล์, แท็บ 6 จาก 6" (a Page) or "เมนู, แท็บ …"; the switcher is
# the button "เปิดตัวสลับโปรไฟล์" on the same row as the name.
_FB_TABS = ("โปรไฟล์, แท็บ", "Profile, tab", "เมนู, แท็บ", "Menu, tab")
_FB_SWITCHER = ("เปิดตัวสลับโปรไฟล์", "Open profile switcher")
_ACCT_NAME = {"instagram": "Instagram", "facebook": "Facebook", "youtube": "YouTube", "shopee": "Shopee"}
_ACCT_UI = {"โปรไฟล์", "Profile", "เมนู", "Menu", "คุณ", "You", "ฉัน", "Me", "หน้าหลัก", "Home", "ค้นหา", "Search", "การตั้งค่า",
            "Settings", "แก้ไขโปรไฟล์", "Edit profile", "แชร์โปรไฟล์", "Share profile", "โพสต์", "ผู้ติดตาม", "กำลังติดตาม",
            "Followers", "Following", "สลับบัญชี", "Switch account", "ดูช่อง", "View channel", "ร้านค้าของฉัน", "การแจ้งเตือน"}
_ACCT = {"platform": "", "was": "", "was_all": [], "want": "", "in_use": False, "switched": False, "toast": ""}


def acct_key(name: str) -> str:
    """One account name as compared: no @, no spaces, no case (YouTube's "KairiszaAi" is the channel "Kairisza Ai")."""
    return re.sub(r"[\s\u200b\u200c\u200d\ufeff]+", "", html.unescape(name or "")).lstrip("@").lower()


def account_names_from(platform: str, xml: str, h: int) -> list[str]:
    """The account names the profile screen shows, best first. Instagram: the username in the title bar. YouTube: the
    @handle and the channel name. Facebook and Shopee: the names at the top of the Menu / Me screen."""
    nodes = _tt_nodes(xml)
    top = [n for n in nodes if n["box"][1] < h * 0.45 and "EditText" not in n["cls"]]
    out: list[str] = []

    def add(s: str) -> None:
        s = (s or "").strip()
        if s and s not in out and s not in _ACCT_UI and len(acct_key(s)) >= 2:
            out.append(s)
    if platform == "instagram":
        for n in top:  # never the highlight titles (their id is "username")
            if re.search(r"(^|:id/)(action_bar_title|action_bar_large_title(_auto_size)?)$", n["rid"]):
                add(n["text"] or n["desc"])
        for n in top:  # "สตอรี่ของ runarisie, 0 จาก 1" on the own avatar
            m = re.match(r"(?:สตอรี่ของ|Story of|.*'s story)\s*([\w.]+)", n["desc"])
            if m and n["desc"].startswith(("สตอรี่ของ", "Story of")):
                add(m.group(1))
        return out
    if platform == "youtube":
        for n in top:
            for s in (n["text"], *n["desc"].split(",")):
                s = s.strip()
                if s.startswith("@") and " " not in s:
                    add(s)
                    above = [m for m in top if (m["text"] or m["desc"]) and m["box"][3] <= n["box"][1] + 4 and m["box"][1] >= n["box"][1] - 220]
                    if above:
                        add(above[-1]["text"] or above[-1]["desc"])
        return out
    if platform == "shopee":  # 30 Dec (OPPO): the Me tab's own username field ("lunarissie"), never a banner or an offer
        for n in nodes:
            if re.search(r"(^|:id/)labelUserName$", n["rid"]):  # 30 Dec: Shopee's id has no package in front
                add(n["text"])
        return out
    if platform == "facebook":
        sw = next((n for n in nodes if n["desc"].startswith(_FB_SWITCHER)), None)
        if sw is not None:  # the name on the switcher's row, left of it
            for n in nodes:
                if n["text"] and abs(n["box"][1] - sw["box"][1]) < 40 and n["box"][2] <= sw["box"][0] + 4:
                    add(n["text"])
            return out
    for n in top:  # Facebook / Shopee: only the top of the screen, where the profile row is (shortcuts sit lower)
        if n["box"][1] < h * 0.3:
            add(n["text"])
            add(n["desc"].split(",")[0])
    return out


def account_matches(names: list[str], want: str) -> bool:
    k = acct_key(want)
    return bool(k) and any(acct_key(n) == k for n in names)


def _acct_stop(d, msg: str, tag: str) -> None:
    dump(d, f"acct-{tag}")
    try:
        d.press("home")
    except Exception:
        pass
    sys.exit(msg)


YT_TV_SHEET = ("แสดงบนทีวี", "รหัสแบบครั้งเดียว", "on your TV", "one-time code")


FB_PICKER = "เลือกรูปภาพหรือวิดีโอสำหรับโพสต์ของคุณ"


def fb_feed(d) -> bool:
    """30 Dec (practice from another profile): after the account check Facebook is on its profile tab, and the Home tab
    reads "หน้าหลัก, แท็บ 1 จาก 6". Tap it by that label (or a plain "หน้าหลัก") and wait for the feed's composer."""
    for _ in range(3):
        for t in ("หน้าหลัก, แท็บ", "Home, tab"):
            tab = d(descriptionStartsWith=t)
            if tab.exists:
                human_pause(); tab[0].click(); break
        else:
            tap_exact(d, ["หน้าหลัก", "Home", "ฟีด", "Feed"], timeout=4)
        if d(description=FB_PICKER).wait(timeout=8) or d(textContains="คิดอะไรอยู่").exists:
            return True
        log("Facebook: the feed's composer is not showing yet, tapping Home again")
    return False


YT_LIMIT_TEXT = "อัปโหลดวิดีโอครบจำนวนที่จำกัดต่อวันแล้ว"
YT_LIMIT_NOTE = "YouTube ไม่รับคลิปนี้: อัปโหลดวิดีโอครบจำนวนที่จำกัดต่อวันแล้ว (คลิปไม่ได้ขึ้นช่อง งาน YouTube อื่นของบัญชีนี้รอถึงพรุ่งนี้)"
YT_KIDS_NO = "ไม่ วิดีโอนี้ไม่ได้สร้างมาเพื่อเด็ก"
YT_SAVE_DRAFT = ("บันทึกเป็นฉบับร่าง", "บันทึกฉบับร่าง", "Save draft", "Save as draft")


def radio_filled(img, label_box: tuple) -> bool | None:
    """30 Dec (YouTube's audience and AI pages: the dump marks no choice, checked is always false): the round button left
    of a choice's label, from the screen picture. A ring with a dot in the middle is chosen, an empty ring is not; None
    when no ring is found. label_box is the label's (l, t, r, b) in screen pixels; img a PIL picture of the screen."""
    px, W = img.load(), img.size[0]
    l, t, r, b = label_box
    cy = (t + b) // 2
    bg = px[min(W - 1, max(0, l - 4)), max(0, t - 20)]
    far = lambda p: sum(abs(p[i] - bg[i]) for i in range(3)) > 120
    marks = [x for x in range(max(0, l - 150), max(0, l - 6)) if far(px[x, cy])]
    if len(marks) < 2:
        return None
    x0, x1 = marks[0], marks[-1]
    if x1 - x0 < 20:
        return None
    cx = (x0 + x1) // 2
    core = [px[x, y] for x in range(cx - 3, cx + 4) for y in range(cy - 3, cy + 4)]
    return sum(1 for p in core if far(p)) >= len(core) // 2


def label_box(xml: str, label: str) -> tuple | None:
    """Where the choice's label is on this screen read (30 Dec: after "ไม่" is chosen YouTube adds a "ตั้งค่าโดยคุณ"
    badge and the label moves 87 px down, so it is found again on a fresh read before every look)."""
    for n in _tt_nodes(xml):
        if label in (n["text"].strip(), n["desc"].strip()):
            return n["box"]
    return None


def _yt_read_choice(d, label: str, page: str) -> bool | None:
    """The choice's round button, from a fresh screen read and picture (3 tries): True chosen, False not, None unread."""
    for _ in range(3):  # 30 Dec: a picture can fail; a few tries, then the caller stops with a Thai note
        try:
            box = label_box(d.dump_hierarchy(), label)
            if box is None:
                time.sleep(1.5); continue
            return radio_filled(d.screenshot().convert("RGB"), box)
        except Exception as e:
            log(f"YouTube {page}: no picture to read the choice back ({str(e)[:50]})"); time.sleep(2)
    return None


def _yt_choose(d, label: str, page: str) -> bool | None:
    """Tap the choice whose label is label and read it back from the picture: True chosen, False not, None unreadable."""
    sel = d(text=label)
    if not sel.wait(timeout=6):
        sel = d(description=label)
        if not sel.exists:
            return None
    before = _yt_read_choice(d, label, page)
    if before is not True:
        box = label_box(d.dump_hierarchy(), label)
        if box is None:
            return None
        human_pause(); d.click((box[0] + box[2]) // 2, (box[1] + box[3]) // 2); time.sleep(2)
    after = _yt_read_choice(d, label, page)
    snap(d, f"yt-{page}-chosen", picture=True)
    return after


def _yt_back_to_details(d) -> bool:
    for _ in range(3):
        if d(resourceIdMatches="(.*:id/)?upload_bottom_button").exists or d(text="อัปโหลด Shorts").exists:
            return True
        if not tap_exact(d, ["กลับ", "Back"], timeout=3):
            d.press("back")
        time.sleep(2)
    return d(resourceIdMatches="(.*:id/)?upload_bottom_button").exists or d(text="อัปโหลด Shorts").exists


def yt_details(d, fail) -> None:
    """30 Dec (coordinator): on "เพิ่มรายละเอียด", before the upload button: visibility must read สาธารณะ; the audience is
    "not made for kids", chosen and read back; AI use (แสดงเพิ่มเติม > การใช้งาน AIและแท็ก > การใช้งาน AI) is "ใช่", read
    back, and a version without it goes on with AILABEL saying so. Paid promotion is left alone."""
    w, h = d.window_size()
    seen = yt_visibility(d.dump_hierarchy())
    if seen not in ("สาธารณะ", "Public"):
        fail("visibility", f"ระดับการแชร์ของ Shorts เป็น '{seen or 'อ่านไม่ได้'}' ไม่ใช่ สาธารณะ จึงไม่อัปโหลด")
    # audience
    if not tap_exact(d, ["เลือกผู้ชม", "Select audience"], timeout=6):
        fail("audience", "หาช่องเลือกผู้ชมไม่เจอ จึงไม่อัปโหลด")
    time.sleep(3); dump(d, "yt-step-audience")
    kids = _yt_choose(d, YT_KIDS_NO, "audience")
    if kids is not True:
        fail("audience", "เลือก 'ไม่ได้สร้างมาเพื่อเด็ก' แล้วอ่านกลับไม่ได้ จึงไม่อัปโหลด")
    if not _yt_back_to_details(d):
        fail("audience-back", "กลับหน้ารายละเอียดหลังเลือกผู้ชมไม่ได้")
    log("YouTube: audience set to not made for kids (read back)")
    # AI use
    why = ""
    if tap_exact(d, ["แสดงเพิ่มเติม", "Show more"], timeout=4):
        time.sleep(2)
    for _ in range(4):
        if d(text="การใช้งาน AIและแท็ก").exists or d(textStartsWith="การใช้งาน AI").exists:
            break
        d.swipe(w * 0.5, h * 0.7, w * 0.5, h * 0.4, duration=0.3); time.sleep(1.5)
    row = d(text="การใช้งาน AIและแท็ก")
    if not row.exists:
        row = d(textStartsWith="การใช้งาน AI")
    if not row.exists:
        why = "ไม่มีหัวข้อการใช้งาน AI ในแอปเวอร์ชันนี้"
    else:
        row.click(); time.sleep(3); dump(d, "yt-step-ai-tags")
        if not tap_exact(d, ["การใช้งาน AI", "AI use"], timeout=6):
            why = "ไม่มีหัวข้อการใช้งาน AI ในหน้าแอตทริบิวต์"
        else:
            time.sleep(3); dump(d, "yt-step-ai-use")
            on = _yt_choose(d, "ใช่", "ai-use")
            if on is not True:
                _yt_back_to_details(d)
                fail("ai-label", "เลือก 'ใช่' ในการใช้งาน AI แล้วอ่านกลับไม่ได้ จึงไม่อัปโหลด")
        if not _yt_back_to_details(d):
            fail("ai-back", "กลับหน้ารายละเอียดหลังตั้งการใช้งาน AI ไม่ได้")
    print("AILABEL: on" if not why else f"AILABEL: missing {why}", flush=True)
    log("YouTube: AI use set to yes (read back)" if not why else f"YouTube: {why}, going on")


def yt_leave(d) -> bool:
    """Leave the Shorts editor without keeping anything. 30 Dec: "ทิ้งการแก้ไข" goes back to the camera with the clip still
    loaded, and closing the app there kept a draft; so go on with the camera's X until YouTube's own page (bottom bar)
    shows. A choice that only offers to keep a draft, or that is not known, is never tapped: the screen is dumped and the
    job stops. True once the normal page shows."""
    job_end("backing out")
    for step in range(8):
        try:
            xml = d.dump_hierarchy()
        except Exception:
            xml = ""
        nodes = _tt_nodes(xml)
        if any(re.search(r"(^|:id/)pivot_bar$", n["rid"]) for n in nodes):
            return True
        words = [(n["text"] or n["desc"]).strip() for n in nodes]
        sheet = next((n for n in nodes if re.search(r"(^|:id/)close_bottom_sheet_reshoot$", n["rid"])), None)
        if sheet is not None:
            l, t, r, b = sheet["box"]; leave_tap(d, lambda: d.click((l + r) // 2, (t + b) // 2)); time.sleep(2); continue
        hit = next((n for n in nodes if (n["text"] or n["desc"]).strip() in YT_DISCARD), None)
        if hit is not None:
            l, t, r, b = hit["box"]; leave_tap(d, lambda: d.click((l + r) // 2, (t + b) // 2)); time.sleep(2); continue
        on_page = any(re.search(r"(^|:id/)(upload_bottom_button|shorts_post_bottom_button|shorts_edit_back)$", n["rid"]) for n in nodes)
        if not on_page and any(w in YT_SAVE_DRAFT for w in words):  # a choice box, not the details page's own draft button
            dump(d, "yt-leave-unknown")
            log("YouTube: leaving offers only to keep a draft or an unknown choice: stopped, nothing tapped")
            return False
        x = next((n for n in nodes if (n["desc"] or n["text"]).strip() in ("ปิด", "Close", "ออก", "Exit", "ออกจากเครื่องมือแก้ไข")
                  or re.search(r"(^|:id/)(close|exit|cancel)(_button)?$", n["rid"])), None)
        if x is not None:
            l, t, r, b = x["box"]; leave_tap(d, lambda: d.click((l + r) // 2, (t + b) // 2))
        else:
            leave_tap(d, lambda: d.press("back") or True)
        time.sleep(2.5)
    dump(d, "yt-leave-unknown")
    return False


def yt_upload_result(d, title: str) -> str:
    """30 Dec (18 Dec: two clips refused for the daily limit were marked posted): after the upload, the channel's own
    Shorts list. "limit" when the new clip's tile carries the daily-limit message, "up" when it is there without it,
    "" when it is not seen."""
    key = acct_key(title)[:20]
    for attempt in range(4):
        try:
            d.app_start("com.google.android.youtube", stop=True); time.sleep(8)
            tap_exact(d, ["คุณ", "You"], timeout=8); time.sleep(4)
            if not tap_exact(d, ["ดูช่อง", "View channel"], timeout=6):
                continue
            time.sleep(5)
            tap_exact(d, ["ยังก่อน", "Not now"], timeout=3)
            for t in (d(resourceIdMatches="(.*:id/)?tabs_bar_text_tab_view", description="Shorts"),):
                if t.exists:
                    t[0].click(); time.sleep(3)
            dump(d, "yt-after-upload")
            for n in _tt_nodes(d.dump_hierarchy()):
                if key and acct_key(n["desc"]).startswith(key):
                    return "limit" if YT_LIMIT_TEXT in n["desc"] else "up"
        except Exception as e:
            log(f"YouTube: reading the channel after the upload failed: {str(e)[:60]}")
        time.sleep(20)
    return ""


def yt_visibility(xml: str) -> str:
    """30 Dec (details page "เพิ่มรายละเอียด"): the value shown right under "ระดับการแชร์" ("สาธารณะ"); "" if not read."""
    nodes = _tt_nodes(xml)
    label = next((n for n in nodes if (n["text"] or n["desc"]).strip() in ("ระดับการแชร์", "Visibility")), None)
    if label is None:
        return ""
    below = [n for n in nodes if (n["text"] or n["desc"]).strip() and label["box"][3] - 4 <= n["box"][1] <= label["box"][3] + 120
             and abs(n["box"][0] - label["box"][0]) < 60 and n is not label]
    return (below[0]["text"] or below[0]["desc"]).strip() if below else ""


def yt_bottom_bar(d, w: int, h: int) -> bool:
    """The bottom bar (หน้าแรก / Shorts / สร้าง / คุณ) is showing; a small pull down brings it back when it hid."""
    for k in range(4):
        if d(resourceIdMatches="(.*:id/)?pivot_bar").exists or d(description="สร้าง").exists or d(description="Create").exists:
            return True
        if k < 3:
            log("YouTube: bottom bar hidden, pulling the feed down a little")
            d.swipe(w * 0.5, h * 0.4, w * 0.5, h * 0.55, duration=0.3); time.sleep(1.5)
    return False


def yt_clear_tv_sheet(d) -> bool:
    """30 Dec (YouTube practice): a TV-pairing sheet ("รหัสแบบครั้งเดียวนี้จะแสดงบนทีวี", four boxes and a keypad) came
    over the app. Nothing is ever typed in it: closed by its X, else Back. True when one was closed."""
    try:
        xml = d.dump_hierarchy()
    except Exception:
        return False
    if not any(t in xml for t in YT_TV_SHEET):
        return False
    log("YouTube: a TV pairing sheet is open, closing it (nothing typed)")
    if not tap_exact(d, ["ปิด", "Close", "ยกเลิก", "Cancel"], timeout=3):
        d.press("back")
    time.sleep(2)
    if any(t in (d.dump_hierarchy() or "") for t in YT_TV_SHEET):
        d.press("back"); time.sleep(2)
    return True


_SHOPEE_TABS = ("หน้าหลัก", "Home", "Live & Video", "การแจ้งเตือน", "Notifications", "ฉัน", "Me", "Mall", "ฟีด")


def promo_close_x(xml: str, w: int, h: int):
    """31 Dec 13:15 (Shopee practice 55f1f4c8): promotion boxes over the bottom tabs ("โค้ดส่วนลด 30%" with a red
    "ซื้อเลย", a coins banner with "ดูเลย"). Their close X is an unlabelled, roughly square ImageView (60-140 px) centred
    45-55 % across and below every text of its box: its centre, else None. A labelled button is never chosen."""
    nodes = _tt_nodes(xml)
    labelled = [n for n in nodes if n["text"] or n["desc"]]
    for n in sorted(nodes, key=lambda n: n["box"][1]):
        l, t, r, b = n["box"]
        bw, bh = r - l, b - t
        if n["text"] or n["desc"] or "ImageView" not in n["cls"]:
            continue
        if not (0.055 * w <= bw <= 0.13 * w and 0.055 * w <= bh <= 0.13 * w and 0.75 <= bw / bh <= 1.33):  # 60-140 px at 1080
            continue
        cx, cy = (l + r) / 2, (t + b) / 2
        if not (0.45 * w <= cx <= 0.55 * w and 0.2 * h <= cy <= 0.92 * h):
            continue
        # the box's texts: labelled nodes just above it (within 45 % of the screen) over its middle; it lies below all
        above = [m for m in labelled if m["box"][3] <= t + 4 and t - m["box"][3] < 0.45 * h
                 and m["box"][0] < cx < m["box"][2] and m["box"][2] - m["box"][0] < w * 0.98]
        inside = [m for m in labelled if m["box"][1] < cy < m["box"][3] and m["box"][0] < cx < m["box"][2]
                  and (m["box"][2] - m["box"][0]) < 0.9 * w]
        if above and not inside:
            return (int(cx), int(cy))
    return None


def shopee_close_boxes(d) -> int:
    """When none of Shopee's bottom tabs can be read, close the boxes over them by their X (up to 4), else Back once.
    The number closed."""
    closed = 0
    for _ in range(5):
        try:
            xml = d.dump_hierarchy()
        except Exception:
            return closed
        if pickoo_shown(xml) and shopee_leave_pickoo(d):
            continue
        labels = {n["text"] for n in _tt_nodes(xml)} | {n["desc"] for n in _tt_nodes(xml)}
        if any(t in labels for t in _SHOPEE_TABS) or closed >= 4:
            return closed
        w, h = d.window_size()
        x = promo_close_x(xml, w, h)
        if x is None:
            if closed == 0:
                log("Shopee: its tabs are covered and no box X can be read: Back once")
                snap(d, "shopee-box-noX", picture=True)
                d.press("back"); time.sleep(2)
            return closed
        log(f"Shopee: a promotion box covers the tabs: its X at {x} tapped")
        d.click(*x); time.sleep(2); closed += 1
    return closed


def _acct_read(d, platform: str) -> list[str]:
    h = d.window_size()[1]
    for i in range(3):
        if platform == "shopee":
            shopee_close_boxes(d)
        try:
            names = account_names_from(platform, d.dump_hierarchy(), h)
        except Exception:
            names = []
        if names:
            return names
        if platform == "youtube" and yt_clear_tv_sheet(d):
            _acct_profile(d, platform); continue
        if i == 1 and reader_blind(d):
            restart_reader(d)
        time.sleep(3)
    return []


def _acct_profile(d, platform: str) -> None:
    """The app's own profile screen, by exact labels only (a loose match could tap a post)."""
    if platform == "instagram":
        tab = d(resourceIdMatches="(.*:id/)?(profile_tab|tab_avatar)")
        if tab.exists:
            tab[0].click(); time.sleep(4); return
    if platform == "facebook":
        for t in _FB_TABS:
            tab = d(descriptionStartsWith=t)
            if tab.exists:
                human_pause(); tab[0].click(); time.sleep(5); return
    if platform == "shopee":
        shopee_close_boxes(d)
    tap_exact(d, _ACCT_TAB[platform], timeout=8)
    time.sleep(4)


def switch_toast(d, secs: float = 5) -> str:
    """30 Dec: Facebook says "สลับเป็น <name>" right after a switch; the name it gives ("" when none showed)."""
    end = time.time() + secs
    while time.time() < end:
        try:
            for n in _tt_nodes(d.dump_hierarchy()):
                for s in (n["text"], n["desc"]):
                    m = re.match(r"\s*(?:สลับเป็น|Switched to)\s+(.+?)\s*$", s or "")
                    if m:
                        return m.group(1)
        except Exception:
            return ""
        time.sleep(0.8)
    return ""


def _acct_switch_to(d, platform: str, name) -> bool:
    """Open the app's account list from its profile screen and tap the row that is name. False when it is not listed."""
    if platform == "shopee":
        return False
    opened = False
    if platform == "instagram":
        title = d(resourceIdMatches="(.*:id/)?(action_bar_title|action_bar_large_title.*|action_bar_username_container)")
        if title.exists:
            title[0].click(); opened = True
    if platform == "facebook":
        for t in _FB_SWITCHER:
            sw = d(descriptionStartsWith=t)
            if sw.exists:
                human_pause(); sw[0].click(); opened = True; break
    if not opened:
        opened = tap_exact(d, _ACCT_SWITCH[platform], timeout=6)
    if not opened:
        return False
    time.sleep(4)
    keys = {acct_key(x) for x in ([name] if isinstance(name, str) else name)} - {""}
    h = d.window_size()[1]
    for n in _tt_nodes(d.dump_hierarchy()):
        for s in (n["text"], n["desc"].split(",")[0]):
            if s and acct_key(s) in keys and n["box"][1] > h * 0.1:
                l, t, r, b = n["box"]
                human_pause(); d.click((l + r) // 2, (t + b) // 2)
                _ACCT["toast"] = switch_toast(d)
                time.sleep(random.uniform(5, 8))
                _ACCT["switched"] = True
                return True
    dump(d, f"acct-list-{platform}")
    d.press("back"); time.sleep(1.5)
    return False


def ensure_app_account(d, platform: str, want: str) -> None:
    """Before anything is typed or a video is chosen: the app is on the job's account, or the job stops."""
    app = _ACCT_NAME[platform]
    _ACCT.update(platform=platform, want=want, was="")
    _acct_profile(d, platform)
    names = _acct_read(d, platform)
    if not want or want == PLACEHOLDER_ACCOUNT:
        # 30 Dec (coordinator): the job names no account ("บัญชีในมือถือ"): the signed-in name is read and kept as this phone's
        # account for the app; a later job that finds another account signed in stops instead of posting.
        if not names:
            _acct_stop(d, f"อ่านชื่อบัญชี {app} ในหน้าโปรไฟล์ไม่ได้ (งานนี้ไม่ได้ระบุชื่อบัญชี) จึงไม่โพสต์", f"unread-{platform}")
        reg = registry()
        seen = reg.get(SERIAL, {}).get("seen", {}).get(platform, "")
        if seen and not account_matches(names, seen):
            _acct_stop(d, f"{app} ในมือถือนี้เปลี่ยนเป็นบัญชี {names[0]} ไม่ใช่ {seen} ที่เคยโพสต์ จึงไม่โพสต์ (ระบุชื่อบัญชีในเว็บให้ตรงก่อน)", f"changed-{platform}")
        if not seen and SERIAL in reg:
            reg[SERIAL].setdefault("seen", {})[platform] = names[0]; save_registry(reg)
        _ACCT["want"] = seen or names[0]
        log(f"{app}: job account not named, signed in as {names[0]}")
        print(f"ACCOUNT_SEEN: {platform}:{names[0]}", flush=True)
        return
    if account_matches(names, want):
        log(f"{app}: already on {want}")
        return
    if not names:
        _acct_stop(d, f"อ่านชื่อบัญชี {app} ในหน้าโปรไฟล์ไม่ได้ ไม่รู้ว่าเป็นบัญชี {want} หรือไม่ จึงไม่โพสต์", f"unread-{platform}")
    _ACCT["was"], _ACCT["was_all"] = names[0], names
    log(f"{app}: on {names[0]}, not {want}: switching")
    if not _acct_switch_to(d, platform, want):
        if platform == "shopee":
            _acct_stop(d, f"Shopee ล็อกอินบัญชี {names[0]} อยู่ ไม่ใช่ {want} (Shopee สลับเองไม่ได้ ต้องล็อกอิน {want} ในมือถือก่อน) จึงไม่โพสต์", "shopee-other")
        _acct_stop(d, f"{app} อยู่บัญชี {names[0]} ไม่ใช่ {want} และในรายการสลับบัญชีไม่มี {want} (ล็อกอิน {want} ในแอปของมือถือก่อน) จึงไม่โพสต์", f"noswitch-{platform}")
    _acct_profile(d, platform)
    again = _acct_read(d, platform)
    if not account_matches(again, want):
        _acct_stop(d, f"สลับ {app} ไป {want} แล้วยังเห็นเป็น {again[0] if again else 'บัญชีที่อ่านไม่ได้'} จึงไม่โพสต์", f"switched-{platform}")
    log(f"{app}: switched to {want} (was {_ACCT['was']})")


def post_screen_account_ok(platform: str, xml: str, want: str, strict: bool = False) -> bool:
    """Just before the final button: False when the screen names another account of this app (the phone's other
    accounts, or the one the app was on) and not the job's. A screen that names no account passes, unless strict (the
    Facebook composer always names who posts: there the job's name must show)."""
    if not want or want == PLACEHOLDER_ACCOUNT:
        want = _ACCT["want"] if _ACCT["want"] != PLACEHOLDER_ACCOUNT else ""
    if not want:
        return True
    others = {acct_key(a) for a in phone_accounts(SERIAL, platform) + [_ACCT["was"]] if a and a != PLACEHOLDER_ACCOUNT} - {acct_key(want), ""}
    shown = set()
    for n in _tt_nodes(xml):
        if "EditText" in n["cls"]:
            continue  # the caption may name anything
        for s in (n["text"], *n["desc"].split(",")):
            shown.add(acct_key(s.strip()))
    return acct_key(want) in shown or (not strict and not (others & shown))


def check_post_account(d, platform: str, want: str, fail, strict: bool = False) -> None:
    xml = ""
    for _ in range(2):
        try:
            xml = d.dump_hierarchy()
        except Exception:
            xml = ""
        if xml and post_screen_account_ok(platform, xml, want, strict):
            return
        time.sleep(2)
    if not xml and not strict:
        return
    if not post_screen_account_ok(platform, xml, want, strict):
        fail("acct-post", f"หน้าโพสต์ {_ACCT_NAME[platform]} แสดงบัญชีอื่น ไม่ใช่ {want} จึงไม่โพสต์")


def put_account_back() -> None:
    """Once per job, however it ended (also when a command is run on its own, not through this file's main)."""
    if not _ACCT["platform"]:
        return
    try:
        restore_app_account(connect())
    except BaseException as e:
        log(f"account put-back could not start: {str(e)[:80]}")
        if _ACCT["switched"]:
            print(f"ACCOUNT_LEFT: {_ACCT_NAME.get(_ACCT['platform'], '')}|{_ACCT['want']}|{_ACCT['was']}|error", flush=True)
    _ACCT["platform"] = ""


def restore_app_account(d) -> None:
    """When the job is over: the app goes back to the account it was on before the job switched it (best effort)."""
    platform, was, want = _ACCT["platform"], _ACCT["was"], _ACCT["want"]
    if not platform:
        return  # no app account was looked at in this job
    app = _ACCT_NAME.get(platform, platform)
    if not _ACCT["switched"] or not was or acct_key(was) == acct_key(want):
        log(f"{app}: account put-back not needed (not switched in this job)")
        return
    _ACCT["was"], _ACCT["switched"] = "", False

    def left(why: str, on: str) -> None:
        log(f"{app}: account NOT put back on {was} ({why}), left on {on}")
        print(f"ACCOUNT_LEFT: {app}|{on}|{was}|{why}", flush=True)

    def unsure(why: str) -> None:
        log(f"{app}: put back on {was} could not be confirmed ({why})")
        print(f"ACCOUNT_LEFT: {app}|ยืนยันไม่ได้|{was}|{why}", flush=True)
    if _ACCT["in_use"]:
        left("someone is using the phone", want); return
    pkg = {"instagram": "com.instagram.android", "facebook": "com.facebook.katana", "youtube": "com.google.android.youtube"}.get(platform)
    if not pkg:
        left("this app cannot switch", want); return
    try:
        d.app_start(pkg, stop=True); time.sleep(random.uniform(8, 12))
        _acct_profile(d, platform)
        _ACCT["toast"] = ""
        ok = _acct_switch_to(d, platform, _ACCT["was_all"] or [was])
        if ok and _ACCT["toast"] and account_matches([_ACCT["toast"]], was):
            log(f"{app}: put back on {was} (the app said: สลับเป็น {_ACCT['toast']})")
            d.press("home"); return
        if not ok:
            left("the switch list did not take it", want); d.press("home"); return
        try:
            _acct_profile(d, platform)
            now = _acct_read(d, platform)
        except BaseException as e:
            now = []
            log(f"{app}: re-reading the name failed: {str(e)[:60]}")
        if account_matches(now, was):
            log(f"{app}: put back on {was}")
        elif now:
            left("the profile shows another name", now[0])
        else:
            unsure("the name could not be read again")
        d.press("home")
    except BaseException as e:  # SystemExit too: the job's own result stays as it was
        left(f"error {str(e)[:60]}", want)


# 30 Dec (Instagram practice): the discard button reads "เริ่มต้นใหม่"; back_out knew only "เริ่มใหม่" and the editor stayed open.
IG_DISCARD = ("ทิ้ง", "ละทิ้ง", "Discard", "ทิ้งรีล", "เริ่มต้นใหม่", "เริ่มใหม่", "Start over")
IG_CAPTION_HINT = ("เขียนคำบรรยายและแฮชแท็ก", "เขียนคำบรรยาย", "Write a caption", "Add a caption")


def ig_on_share_page(d) -> bool:
    """30 Dec ("คลิป Reels ใหม่"): the page whose bottom button already reads "แชร์" is the caption page, even when its
    dump shows no caption box yet."""
    btn = d(resourceIdMatches="(.*:id/)?share_button")
    try:
        if btn.exists and (btn.info.get("text") or btn.info.get("contentDescription") or "") in ("แชร์", "Share"):
            return True
    except Exception:
        pass
    return bool(d(text="แชร์").exists or d(text="Share").exists)


def ig_caption_box(d):
    """The caption box: an EditText, or the field carrying the hint "เขียนคำบรรยายและแฮชแท็ก…" (read twice). None if neither."""
    for i in range(2):
        box = d(className="android.widget.EditText")
        if box.wait(timeout=8 if i else 5):
            return box
        for hint in IG_CAPTION_HINT:
            for sel in (d(textStartsWith=hint), d(descriptionStartsWith=hint)):
                if sel.exists:
                    return sel
        if reader_blind(d):
            restart_reader(d)
        time.sleep(2)
    return None


@post_command("instagram")
def cmd_ig_post(args: list[str]) -> None:
    """16 Dec: Instagram Reel upload (first version, screens sent to the web for calibration)."""
    require_phone_mode()
    live = "--live" in args
    args = [a for a in args if a != "--live"]
    if len(args) < 2:
        sys.exit('ใช้: ig-post <ไฟล์วิดีโอ> "<แคปชัน>" [--live]')
    video, caption = Path(args[0]), args[1]
    if job_product().get("storyOnly"):
        # 30 Dec: the Reel is already out and only its link Story failed: a retry does the Story alone, never the Reel.
        d = connect(); d.screen_on(); d.unlock()
        push_to_gallery(video)
        d.app_start("com.instagram.android", stop=True); time.sleep(random.uniform(8, 12))
        tap_any(d, ["ไม่ใช่ตอนนี้", "Not now"], timeout=3, desc=False)
        ensure_app_account(d, "instagram", account_for("instagram"))
        if not ig_story_link(d, live):
            sys.exit("ลงสตอรี่ลิงก์ Instagram ไม่สำเร็จ (Reel ลงไปแล้ว งานนี้ลองเฉพาะสตอรี่)")
        return
    if not video.exists():
        sys.exit(f"ไม่พบไฟล์ {video}")
    d = connect()
    account = account_for("instagram")
    no_second_post("instagram", account, video, live)
    push_to_gallery(video)
    d.screen_on(); d.unlock()
    d.app_start("com.instagram.android", stop=True); time.sleep(random.uniform(8, 12))
    w, h = d.window_size()

    def fail(name, msg):
        words = screen_words(d); dump(d, f"ig-{name}"); back_out(d, discard=IG_DISCARD); sys.exit(f"{msg}{words}")

    tap_any(d, ["ไม่ใช่ตอนนี้", "Not now"], timeout=3, desc=False)
    ensure_app_account(d, "instagram", account)
    ig_home(d)
    snap(d, "ig-0-home")
    if not tap_exact(d, ["สร้าง", "Create", "โพสต์ใหม่", "New post", "กล้อง", "Camera"], timeout=8):
        fail("create", "หาปุ่มสร้าง (+) ไม่เจอ")
    human_pause("long")
    for _ in range(3):
        if not tap_any(d, ["เฉพาะครั้งนี้", "Only this time", "อนุญาต", "Allow"], timeout=3, desc=False):
            break
    snap(d, "ig-1-create")
    # 17 Dec (seen): after a Story, Create opens on the story camera; its "โพสต์" mode leads back to the gallery
    if d(descriptionContains="ชัตเตอร์").exists or d(descriptionContains="Shutter").exists:
        if not tap_exact(d, ["รีล", "REEL", "Reel", "REELS"], timeout=3):
            tap_exact(d, ["โพสต์", "POST", "Post"], timeout=4)
        human_pause("long"); snap(d, "ig-1b-mode")
    tap_exact(d, ["รีล", "REEL", "Reel", "REELS"], timeout=6); human_pause("long")
    snap(d, "ig-2-reel")
    # 16 Dec (seen on the phone): the newest video is already ticked ("เลือกแล้ว ..."); the first grid cell is the camera.
    thumbs = d(resourceIdMatches=".*gallery_grid_item_thumbnail")
    if thumbs.exists and not (thumbs[0].info.get("contentDescription") or "").startswith("เลือกแล้ว"):
        thumbs[0].click(); human_pause("long")
    snap(d, "ig-3-picked")

    def next_step(name: str) -> None:
        tap_any(d, ["เฉพาะครั้งนี้", "Only this time"], timeout=2, desc=False)  # camera / microphone prompt
        btn = d(resourceIdMatches=".*next_button.*")
        if not btn.wait(timeout=10) and reader_blind(d):
            # 21 Dec (17:32 run): the screen reader saw only the status and navigation bars; restart it and look again
            restart_reader(d); btn = d(resourceIdMatches=".*next_button.*"); btn.wait(timeout=8)
        if not btn.exists:
            if not tap_exact(d, ["ถัดไป", "Next"], timeout=5):
                fail(name, "หาปุ่มถัดไปไม่เจอ")
        else:
            human_pause(); click_clear(d, btn)
        time.sleep(random.uniform(5, 8)); snap(d, f"ig-{name}")

    next_step("4-after-pick")
    for i in range(5):  # edit screen(s) until the caption box shows
        if d(className="android.widget.EditText").exists or ig_on_share_page(d):
            break
        tap_any(d, ["ตกลง", "OK"], timeout=2, desc=False)
        if tap_any(d, ["เฉพาะครั้งนี้", "Only this time"], timeout=2, desc=False):
            human_pause("long"); continue
        next_step(f"5-next{i}")
    snap(d, "ig-5-share")
    box = ig_caption_box(d)
    if box is None:
        fail("caption", "หาช่องแคปชันไม่เจอ ไม่โพสต์โดยไม่มีแคปชัน")
    box.click(); human_pause()
    type_human(d, caption)
    human_pause()
    try:
        got = (d(className="android.widget.EditText").get_text() or "").strip()
    except Exception:
        got = "?"
    if not caption_matches(d, caption) and (not got or got.startswith(IG_CAPTION_HINT)):
        fail("caption-empty", "พิมพ์แคปชันแล้วช่องยังว่าง ไม่โพสต์โดยไม่มีแคปชัน")
    if not tap_exact(d, ["เสร็จ", "Done", "ตกลง", "OK"], timeout=4):  # 16 Dec: "เสร็จ" closes the caption editor
        keyboard_down(d)   # 30 Dec: Back only while the keyboard is up
    human_pause("long")
    snap(d, "ig-6-before-share")
    share = None
    for sel in (d(resourceIdMatches="(.*:id/)?share_button"), d(text="แชร์"), d(description="แชร์"), d(text="Share"), d(description="Share")):
        if sel.exists:
            share = sel; break
    if share is None:
        fail("share-btn", "หาปุ่มแชร์ไม่เจอ")
    check_post_account(d, "instagram", account, fail)
    if not live:
        ig_ai_label(d)
        if (share.info.get("text") or share.info.get("contentDescription") or "") in ("ถัดไป", "Next"):  # not the publish button yet: look at the next screen too
            human_pause(); share.click(); time.sleep(random.uniform(5, 7)); snap(d, "ig-7-dry-next")
            if d(text="แชร์").exists or d(description="แชร์").exists or d(text="Share").exists:
                log("IG DRY RUN: final Share button seen")
            elif d(resourceIdMatches="(.*:id/)?share_button").exists:
                pass
            else:
                fail("share-final", "กดถัดไปแล้วไม่เห็นปุ่มแชร์สุดท้าย")
            d.press("back"); human_pause()
        if not back_out(d, discard=IG_DISCARD):
            sys.exit("ซ้อมถึงปุ่มแชร์ Instagram แล้ว แต่ปิดหน้าแก้ไขไม่ได้ (ยังค้างในแอป ไม่ได้แชร์)")
        log("IG DRY RUN ok: reached Share with caption typed; discarded.")
        ig_story_link(d, live=False)
        return
    ig_ai_label(d)  # 30 Dec: before the final tap, read back; a version without the switch goes on
    share = next((sel for sel in (d(resourceIdMatches="(.*:id/)?share_button"), d(text="แชร์"), d(description="แชร์"), d(text="Share"), d(description="Share")) if sel.exists), share)
    human_pause()
    why = clear_to_tap(d, share)
    if why:
        fail("share-covered", f"ปุ่มแชร์{why} ไม่ได้กด")
    post_tapped("instagram")  # from here on the job is never put back in the queue (cmd_web_run)
    share.click(); time.sleep(random.uniform(6, 9))
    snap(d, "ig-7-after-share")
    # 16 Dec: the bottom button reads "ถัดไป"; a last screen may follow with the real Share / "not now" prompts
    # 16 Dec (first live post): only the "เกี่ยวกับ Reels" sheet's own Share button; a plain "แชร์" tap after posting
    # opened the share sheet of the new reel in the feed.
    for _ in range(3):
        nux = d(resourceIdMatches=".*clips_nux_sheet_share_button")
        if nux.exists:
            human_pause(); nux.click()
        elif not tap_exact(d, ["ไม่ใช่ตอนนี้", "Not now"], timeout=3):
            break
        time.sleep(random.uniform(4, 6)); snap(d, "ig-8-after")
    time.sleep(random.uniform(10, 15))
    record_post("instagram", account, video)
    log(f"POSTED to Instagram: {video.name}")
    ig_story_link(d, live=True)



def ig_story_leave(d) -> None:
    """Back out of the story editor, throwing the draft away (never a draft kept). 30 Dec (practice 0.33: left on the
    Story camera): every way out ends at Instagram's home feed; when Back does not get there, the app is opened afresh."""
    try:
        for _ in range(6):
            if d(resourceIdMatches="(.*:id/)?feed_tab").exists or d.app_current().get("package") != "com.instagram.android":
                return
            d.press("back"); time.sleep(1.8)
            tap_any(d, ["ทิ้ง", "ละทิ้ง", "Discard", "ทิ้งสตอรี่", "เริ่มต้นใหม่"], timeout=2, desc=False, _again=False)
        log("IG Story: Back did not reach the feed, opening Instagram afresh")
        d.app_start("com.instagram.android", stop=True); time.sleep(8)
        ig_home(d)
    except Exception as e:
        log(f"IG Story leave: {str(e)[:80]}")


def story_tick(xml: str, w: int, h: int) -> tuple[int, int] | None:
    """The blue tick of the link form: a Button at the top right, from one screen read (never a live list)."""
    for n in _tt_nodes(xml):
        l, t, r, b = n["box"]
        if n["cls"].endswith("Button") and l > w * 0.8 and b < h * 0.3 and r > l and b > t:
            return (l + r) // 2, (t + b) // 2
    return None


def ig_story_link(d, live: bool) -> bool:
    """17 Dec (Lucky: a link people can tap on Instagram, free): after the Reel, the same clip goes to the Story with a
    link sticker to the clip's Shopee commission link. Never fails the Reel; dry run backs out before sharing."""
    link = shopee_link_for_job(d)
    if not link:
        log("IG Story: no Shopee link for this clip, skipped")
        print("IGSTORY: none", flush=True)
        return True
    product = job_product()
    label = "🛒 ดูสินค้าใน Shopee"
    try:
        d.app_start("com.instagram.android", stop=True); time.sleep(random.uniform(8, 11))
        tap_any(d, ["ไม่ใช่ตอนนี้", "Not now"], timeout=3, desc=False)
        ig_home(d)
        if not tap_exact(d, ["สร้าง", "Create", "โพสต์ใหม่", "New post"], timeout=8):
            raise RuntimeError("no create button")
        human_pause("long")
        for _ in range(3):
            if not tap_any(d, ["เฉพาะครั้งนี้", "Only this time", "อนุญาต", "Allow"], timeout=3, desc=False):
                break
        tap_exact(d, ["สตอรี่", "STORY", "Story", "สตอรี"], timeout=6); human_pause("long")
        snap(d, "igs-1-story", picture=True)
        thumbs = d(resourceIdMatches=".*gallery_grid_item_thumbnail")
        if thumbs.exists:
            idx = 1 if len(thumbs) > 1 and "กล้อง" in (thumbs[0].info.get("contentDescription") or "") else 0
            thumbs[idx].click()
        else:
            g = d(resourceIdMatches=".*(gallery|camera_roll|media_picker).*")
            if not g.exists:
                raise RuntimeError("no gallery")
            g[0].click(); time.sleep(3)
            thumbs = d(resourceIdMatches=".*gallery_grid_item_thumbnail")
            if not thumbs.wait(timeout=6):
                raise RuntimeError("no gallery items")
            thumbs[0].click()
        time.sleep(random.uniform(5, 7))
        snap(d, "igs-2-edit", picture=True)
        # 17 Dec (seen live): the story's video plays in the editor and a screen read can miss every button for a
        # while: look again for up to 20 s, then tap the sticker icon's place (2nd icon of the right-hand column).
        sticker, end = None, time.time() + 20
        while sticker is None and time.time() < end:
            for sel in (d(description="สติกเกอร์"), d(descriptionContains="Sticker"), d(descriptionContains="สติกเกอร์"), d(resourceIdMatches=".*asset_button.*")):
                if sel.exists:
                    sticker = sel; break
            else:
                time.sleep(1.5)
        if sticker is not None:
            sticker[0].click()
        else:
            dump(d, "igs-no-sticker")
            raise RuntimeError("the Story's sticker button cannot be read (no tap by its place)")
        time.sleep(3)
        w0, h0 = d.window_size()
        snap(d, "igs-3-stickers", picture=True)
        chip = d(description="สติกเกอร์ลิงก์")
        for _ in range(8):  # the same slow reads: give the tray a few looks before scrolling it
            if chip.exists:
                break
            chip = d(descriptionContains="Link sticker")
            if chip.exists:
                break
            time.sleep(1.5); chip = d(description="สติกเกอร์ลิงก์")
        if not chip.exists:
            d.swipe(w0 // 2, int(h0 * 0.75), w0 // 2, int(h0 * 0.45), 0.3); time.sleep(1.5)
            chip = d(description="สติกเกอร์ลิงก์")
        if not chip.exists:
            raise RuntimeError("no link sticker")
        chip[0].click()
        time.sleep(3)
        snap(d, "igs-4-link", picture=True)
        boxes = d(className="android.widget.EditText")
        if not boxes.wait(timeout=6):
            raise RuntimeError("no URL box")
        boxes[0].click(); d.send_keys(link, clear=True); human_pause()
        if tap_any(d, ["ปรับแต่งข้อความสติกเกอร์", "Customize sticker text", "ปรับแต่งข้อความ"], timeout=3, desc=True):
            time.sleep(1.5)
            boxes = d(className="android.widget.EditText")
            if len(boxes) > 1:
                boxes[1].click(); d.send_keys(label, clear=True); human_pause()
        snap(d, "igs-5-filled", picture=True)
        # 17 Dec (seen): the confirm is the blue tick at the top right of "เพิ่มลิงก์" (a Button with no label).
        # 30 Dec (practice 0.33: "{'className': 'android.widget.Button'}"): a button went away while the list was read;
        # the tick is found in one screen read and tapped by its place, and looked for again a few times.
        for attempt in range(4):
            tick = story_tick(d.dump_hierarchy(), w0, h0)
            if tick:
                human_pause(); d.click(*tick)
            elif not tap_exact(d, ["เสร็จ", "Done", "เสร็จสิ้น"], timeout=3):
                time.sleep(2); continue
            time.sleep(3)
            if not d(resourceIdMatches=".*link_sticker_list_web_url_edit").exists:
                break
        else:
            raise RuntimeError("ติ๊กยืนยันลิงก์ไม่ได้ (ฟอร์มลิงก์ยังเปิดอยู่)")
        # 17 Dec (Lucky: the sticker covered the face): drag it from the middle down to the lower part of the story
        sx, sy = w0 // 2, int(h0 * 0.42)
        for sel in (d(textContains="SHOPEE"), d(textContains="Shopee"), d(descriptionContains="ดูสินค้า"), d(textContains="ดูสินค้า")):
            if sel.exists:
                b = sel[0].info["bounds"]; sx, sy = (b["left"] + b["right"]) // 2, (b["top"] + b["bottom"]) // 2; break
        d.drag(sx, sy, w0 // 2, int(h0 * 0.70), 0.6); time.sleep(2)
        # 17 Dec: tapping to change the sticker's colour opened IG's text tool instead (seen); the default style stays
        snap(d, "igs-6-sticker", picture=True)
        share = None
        for sel in (d(textContains="สตอรี่ของคุณ"), d(descriptionContains="สตอรี่ของคุณ"), d(textContains="Your story"), d(descriptionContains="Your story")):
            if sel.exists:
                share = sel; break
        if share is None:
            raise RuntimeError("no Your story button")
        if not live:
            log(f"IG Story DRY RUN ok: link sticker {link} ready; discarded")
            print("IGSTORY: ready", flush=True)
            ig_story_leave(d)
            return True
        human_pause(); share[0].click(); time.sleep(random.uniform(10, 14))
        snap(d, "igs-7-shared")
        log(f"IG Story posted with link {link}")
        print("IGSTORY: posted", flush=True)
        ig_story_leave(d)
        return True
    except Exception as e:
        log(f"IG Story skipped: {e}")
        print(f"IGSTORY: failed {str(e)[:80]}", flush=True)
        try:
            snap(d, f"igs-err {str(e)[:50]}", picture=True)
        except Exception:
            pass
        ig_story_leave(d)
        return False


def shorts_title(caption: str, most: int = 100) -> str:
    """YouTube Shorts take one title line of at most 100 characters: the first line, then hashtags while they fit."""
    lines = [l.strip() for l in caption.splitlines() if l.strip()]
    if not lines:
        return ""
    title = lines[0][:most]
    tags = [w for l in lines[1:] for w in l.split() if w.startswith("#")]
    for t in tags:
        if len(title) + 1 + len(t) > most:
            break
        title += " " + t
    return title


@post_command("youtube")
def cmd_yt_post(args: list[str]) -> None:
    """YouTube Shorts upload. Calibrated 2026-12-15 on channel Kairisza Ai, Thai UI."""
    require_phone_mode()
    live = "--live" in args
    args = [a for a in args if a != "--live"]
    if len(args) < 2:
        sys.exit('ใช้: yt-post <ไฟล์วิดีโอ> "<แคปชัน>" [--live]')
    video, caption = Path(args[0]), shorts_title(args[1])
    if job_product().get("commentOnly"):  # 17 Dec: only the pinned Shopee comment, on the newest Short
        d = connect(); d.screen_on(); d.unlock()
        if not yt_pin_comment(d, live, caption.split(" #")[0].strip()):
            sys.exit("คอมเมนต์ลิงก์ Shopee ใต้คลิป YouTube ไม่สำเร็จ")
        if not live:
            sys.exit(0)
        return
    if not video.exists():
        sys.exit(f"ไม่พบไฟล์ {video}")
    if live:
        ok, why = next_allowed("youtube", ACCOUNT)
        if not ok:
            sys.exit(f"ยังไม่โพสต์: {why}")
    d = connect()
    account = account_for("youtube")
    no_second_post("youtube", account, video, live)
    push_to_gallery(video)
    d.screen_on(); d.unlock()
    d.app_start("com.google.android.youtube", stop=True); time.sleep(random.uniform(8, 12))
    w, h = d.window_size()

    def fail(name, msg):
        words = screen_words(d); dump(d, f"yt-{name}"); yt_leave(d); d.press("home"); sys.exit(f"{msg}{words}")

    tap_any(d, ["ไว้คราวหน้า", "ไม่ใช่ตอนนี้", "ไม่เป็นไร", "No thanks", "Not now"], timeout=2, desc=False, _again=False)
    for t in ("ดำเนินการต่อในชื่อ", "Continue as"):  # the account is read on the You tab right after
        if d(textStartsWith=t).exists:
            d(textStartsWith=t).click(); time.sleep(3)
    yt_clear_tv_sheet(d)
    ensure_app_account(d, "youtube", account)
    tap_exact(d, ["หน้าแรก", "Home"], timeout=6); time.sleep(random.uniform(3, 6))  # a moment on the feed, never scrolled:
    # 30 Dec (YouTube practice): this version hides its bottom bar, and "สร้าง" with it, when the feed is scrolled.
    # 17 Dec (seen): a "Premium free for 1 month" offer can cover the app; say not now
    # 20 Dec (seen twice): the Premium offer can appear a few seconds later, and YouTube can ask which account to
    # continue as ("ดำเนินการต่อในชื่อ ..."). Clear either one and look for Create again, three times.
    created = False
    for _ in range(3):
        tap_any(d, ["ไว้คราวหน้า", "ไม่ใช่ตอนนี้", "ไม่เป็นไร", "No thanks", "Not now"], timeout=2, desc=False, _again=False)
        cont = d(textStartsWith="ดำเนินการต่อในชื่อ")
        if not cont.exists:
            cont = d(textStartsWith="Continue as")
        if cont.exists:
            cont.click(); time.sleep(3)
        yt_clear_tv_sheet(d)
        yt_bottom_bar(d, w, h)
        if tap_exact(d, ["สร้าง", "Create"], timeout=6):  # exact: a video title can hold the word
            created = True; break
        time.sleep(2)
    if not created:
        fail("create", "หาปุ่มสร้างไม่เจอ")
    human_pause("long")
    for _ in range(3):  # camera / microphone: only this time
        if not tap_any(d, ["เฉพาะครั้งนี้", "Only this time"], timeout=3, desc=False):
            break
        human_pause()
    tap_any(d, ["เริ่มใหม่", "Start over"], timeout=3, desc=False)  # an old draft left from an earlier try
    if d(textContains="สร้างช่อง").exists:
        fail("channel", "บัญชี YouTube นี้ยังไม่มีช่อง")
    human_pause("long")
    dump(d, "yt-step-gallery")  # 30 Dec: every YouTube step leaves its screen read, to check the next run against
    tile = d(description=gallery_name(video))
    if not tile.wait(timeout=10):
        tile = d(descriptionContains=gallery_name(video)[:15])
    for _ in range(4):  # an older-dated clip sits further down the gallery
        if tile.exists:
            break
        d.swipe(w * 0.5, h * 0.75, w * 0.5, h * 0.35, duration=0.4); time.sleep(2)
        tile = d(descriptionContains=gallery_name(video)[:15])
    if not tile.exists:
        fail("gallery", f"ไม่เจอวิดีโอ {video.name} ในแกลเลอรี")
    tile.click(); human_pause()
    dump(d, "yt-step-picked")
    if not tap_any(d, ["ถัดไป", "Next"], timeout=10):
        fail("pick", "เลือกวิดีโอไม่ได้")
    time.sleep(random.uniform(6, 9))
    dump(d, "yt-step-editor")
    if not tap_any(d, ["ถัดไป", "Next"], timeout=20):
        fail("editor", "หน้าแก้ไขไม่ขึ้น")
    human_pause("long")
    dump(d, "yt-step-details")
    box = d(className="android.widget.EditText")
    if not box.wait(timeout=15):
        fail("caption", "หาช่องคำบรรยายไม่เจอ")
    box.click(); human_pause()
    type_human(d, caption)
    if not caption_matches(d, caption):
        dump(d, "caption-mismatch"); yt_leave(d); d.press("home")
        sys.exit("คำบรรยายในช่องไม่ตรงกับที่ส่งไป (แอปแก้ข้อความระหว่างพิมพ์) ไม่ไปต่อ")
    hide_keyboard(d); human_pause()
    yt_details(d, fail)
    post = d(text="อัปโหลด Shorts")
    if not post.exists:
        post = d(description="อัปโหลด Shorts")
    dump(d, "yt-before-post")
    if not post.exists:
        fail("post-btn", "หาปุ่มอัปโหลด Shorts ไม่เจอ")
    check_post_account(d, "youtube", account, fail)
    if not live:
        if not yt_leave(d):
            sys.exit("ซ้อมถึงปุ่มอัปโหลด Shorts แล้ว แต่ปิดหน้าแก้ไขไม่ได้ (คลิปยังค้างในแอป ไม่ได้อัปโหลด)")
        log("YOUTUBE DRY RUN ok: reached the Upload Shorts button with the title typed; discarded.")
        d.press("home")
        return
    why = clear_to_tap(d, post)
    if why:
        fail("post-covered", f"ปุ่มอัปโหลด Shorts{why} ไม่ได้กด")
    human_pause(); post_tapped("youtube")
    post.click(); time.sleep(random.uniform(15, 25))
    seen = yt_upload_result(d, caption)
    if seen == "limit":
        print("YT_LIMIT", flush=True)
        d.press("home")
        sys.exit(YT_LIMIT_NOTE)
    if not seen:
        d.press("home")
        sys.exit("กดอัปโหลด Shorts แล้ว แต่ไม่เห็นคลิปใหม่ในช่อง (ยืนยันไม่ได้)")
    record_post("youtube", account, video)
    log(f"POSTED to YouTube Shorts: {video.name}")
    # 17 Dec (Lucky): Shorts links cannot be tapped, so the Shopee link goes in a comment pinned at the top.
    try:
        time.sleep(random.uniform(40, 60))  # the new Short needs a moment before it shows on the channel
        yt_pin_comment(d, True, caption.split(" #")[0].strip())
    except Exception as e:
        log(f"YouTube comment failed: {e}")
    d.press("home")


YT_PIN = False  # 17 Dec: see yt_pin_comment


def yt_short_id(handle: str, expect: str) -> str:
    """The id of the channel's Short whose title starts like expect (newest first), from YouTube's public feed."""
    import urllib.request
    norm = lambda t: re.sub(r"\s+", "", __import__("html").unescape(t))[:14]
    hdr = {"User-Agent": "Mozilla/5.0", "Accept-Language": "th"}
    try:
        page = urllib.request.urlopen(urllib.request.Request(f"https://www.youtube.com/@{handle.lstrip('@')}", headers=hdr), timeout=20).read().decode("utf-8", "replace")
        m = re.search(r'"(?:channelId|externalId)":"(UC[\w-]{22})"', page)
        if not m:
            return ""
        feed = urllib.request.urlopen(urllib.request.Request(f"https://www.youtube.com/feeds/videos.xml?channel_id={m.group(1)}", headers=hdr), timeout=20).read().decode("utf-8", "replace")
    except Exception as e:
        log(f"YouTube feed: {e}"); return ""
    entries = re.findall(r"<yt:videoId>([\w-]+)</yt:videoId>.*?<title>(.*?)</title>", feed, re.S)
    if not expect:
        return entries[0][0] if entries else ""
    want = norm(expect)
    for vid, title in entries:
        if want and norm(title)[:len(want)] == want:
            return vid
    return ""


def yt_pin_comment(d, live: bool, expect: str = "") -> bool:
    """17 Dec (Lucky: "comment"): on the channel's newest Short, comment the Shopee link and pin it.
    YouTube has not let anyone tap links in Shorts since 2023: viewers see and copy it. Dry run stops before sending."""
    link = shopee_link_for_job(d)
    if not link:
        log("YouTube comment: no Shopee link for this clip"); return False
    text = f"🛒 สั่งซื้อสินค้าในคลิปที่ Shopee (ก๊อปลิงก์ไปเปิด): {link}"
    # 17 Dec (seen: the phone's screen reader is often blind in YouTube, so finding the Short by tapping the channel
    # grid opened the wrong video or an ad): look the Short up in the channel's public feed by its title and open it
    # straight by its address. New uploads can take a few minutes to show in the feed.
    vid = ""
    for attempt in range(12):
        vid = yt_short_id(ACCOUNT or "KairiszaAi", expect)
        if vid or not expect:
            break
        log("YouTube: the new Short is not in the channel feed yet, waiting"); time.sleep(30)
    if not vid:
        log(f"YouTube comment: could not find the Short '{expect[:30]}' in the channel feed"); return False
    adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", f"https://www.youtube.com/shorts/{vid}", "com.google.android.youtube")
    time.sleep(10)
    w, h = d.window_size()
    for t in ("ปัดขึ้นเพื่อไปยังวิดีโอถัดไป", "Swipe up"):  # a one-time tips layer over the first Short
        tip = d(textContains=t)
        if tip.exists:
            tip.click(); time.sleep(2); log("YouTube: closed swipe tip")
    if any(sel.exists for sel in (d(text="คัดลอกลิงก์"), d(text="Quick Share"), d(text="Copy link"))):
        d.press("back"); time.sleep(2.5); log("YouTube: closed the share sheet")
    snap(d, "ytc-4-short", picture=True)
    opened = False
    for sel in (d(description="ความคิดเห็น"), d(descriptionStartsWith="ความคิดเห็น"), d(descriptionContains="ความคิดเห็น"), d(descriptionContains="omment")):
        if sel.exists:
            sel[0].click(); opened = True; break
    if not opened:
        dump(d, "ytc-no-comments"); log("YouTube comment: the comments button cannot be read: no tap by its place")
        d.press("back"); return False
    time.sleep(4); snap(d, "ytc-5-comments", picture=True)
    pin_only = bool(job_product().get("pinOnly")) and live  # 17 Dec: our comment is already there, only pin it
    if not pin_only and not tap_any(d, ["เพิ่มความคิดเห็น...", "เพิ่มความคิดเห็น", "Add a comment...", "Add a comment"], timeout=6):
        box = d(className="android.widget.EditText")
        if box.exists:
            box.click()
        else:
            dump(d, "ytc-no-bar"); log("YouTube comment: the add-a-comment bar cannot be read: no tap by its place")
            d.press("back"); d.press("back"); return False
    if not pin_only:
        time.sleep(3)
        box = d(className="android.widget.EditText")
        if box.wait(timeout=4):
            box.set_text(text)
        else:
            d.send_keys(text)
        time.sleep(2)
        snap(d, "ytc-6-typed", picture=True)
    if not live:
        log("YouTube comment: dry run, not sent"); d.press("back"); d.press("back"); d.press("back"); return True
    sent = pin_only
    for sel in () if pin_only else (d(description="แสดงความคิดเห็น"), d(description="ส่ง"), d(description="Send"), d(descriptionContains="ความคิดเห็น", className="android.widget.ImageView"), d(resourceIdMatches=".*send.*")):
        if sel.exists:
            sel[0].click(); sent = True; break
    if not sent:  # 17 Dec (seen): the red send arrow sits at the right end of the comment bar, above the keyboard
        xml = d.dump_hierarchy()
        boxes = edit_boxes(xml, "")
        arrow = right_of_row(xml, boxes[0]["box"], w) if boxes else None
        if arrow is None:
            dump(d, "ytc-no-send"); log("YouTube comment: the send arrow cannot be read: nothing sent, left")
            for _ in range(3):
                d.press("back"); time.sleep(1)
            return False
        d.click(*arrow)
    time.sleep(6); snap(d, "ytc-7-sent", picture=True)
    # 17 Dec (seen): pinning needs the channel's "advanced features" (a one-time identity check by the owner);
    # until Lucky turns that on, leave the comment unpinned (it is the first comment anyway).
    if not YT_PIN:
        log("YouTube: comment posted (pinning is off until the channel has advanced features)")
        d.press("back"); d.press("back"); return True
    # pin: the comment's own ⋮ menu → ปักหมุด → confirm
    menu = d(descriptionContains="ตัวเลือกเพิ่มเติม")
    if not menu.exists:
        menu = d(descriptionContains="Action menu")
    if menu.exists:
        menu[0].click()
    else:  # 17 Dec: the reader could not see the sheet; no tap by its place: the comment stays unpinned
        dump(d, "ytc-no-menu"); log("YouTube: the comment's menu cannot be read: left unpinned")
        d.press("back"); d.press("back"); return True
    time.sleep(2.5); snap(d, "ytc-8-menu", picture=True)
    if not tap_any(d, ["ปักหมุด", "Pin"], timeout=5, desc=False, _again=False):
        dump(d, "ytc-no-pin"); log("YouTube: the menu's Pin cannot be read: left unpinned")
        d.press("back"); d.press("back"); d.press("back"); return True
    time.sleep(2.5); snap(d, "ytc-8b-confirm", picture=True)
    tap_any(d, ["ปักหมุด", "Pin"], timeout=5, desc=False, _again=False)  # the confirm dialog, when readable
    time.sleep(3); snap(d, "ytc-9-pinned", picture=True); log("YouTube: Shopee comment pin tapped")
    d.press("back"); d.press("back")
    return True


def handles_in_list(xml: str, height: int) -> list[str]:
    """The @names in TikTok's open account list (the lower part of the screen). Display names are left out: only a
    name written like a TikTok handle counts, so a wrong name never becomes a posting account."""
    import html
    skip = {"home", "profile", "inbox", "shop", "friends", "close", "menu", "share", "edit", "done", "follow", "live", "cancel", "back"}
    names: list[str] = []
    for m in re.finditer(r"<node [^>]*>", xml):
        node = m.group(0)
        cls, box = re.search(r'class="([^"]*)"', node), re.search(r'bounds="\[\d+,(\d+)\]', node)
        if not cls or not cls.group(1).endswith("Button") or not box or int(box.group(1)) < height * 0.3:
            continue
        desc = re.search(r'content-desc="([^"]*)"', node)
        name = html.unescape(desc.group(1)).strip().lstrip("@") if desc else ""
        if re.fullmatch(r"[a-z0-9_.]{2,24}", name) and re.search(r"[a-z]", name) and name not in skip and name not in names:
            names.append(name)
    return names[:10]


def tiktok_account_names(d, first: str) -> list[str]:
    """25 Dec (Lucky: customers cannot set up every phone by hand): every TikTok account logged in on this phone. The
    profile is open and shows @first; open the account list, read it and close it. Nothing in the list is tapped."""
    names = [first]
    try:
        b = d(text=f"@{first}").info["bounds"]
        d.click((b["left"] + b["right"]) // 2, b["top"] - (b["bottom"] - b["top"])); time.sleep(4)
        if any(d(textContains=t).exists or d(descriptionContains=t).exists for t in ("เพิ่มบัญชี", "Add account")):
            names += [n for n in handles_in_list(d.dump_hierarchy(), d.window_size()[1]) if n != first]
        dump(d, "tt-accounts"); d.press("back")
    except Exception as e:
        log(f"read TikTok account list failed: {e}")
    return names[:10]


def read_account_name(d, platform: str, pkg: str) -> str:
    """16 Dec: a new phone fills its own account names (Lucky should never type them). Best effort; "" = not readable."""
    import re
    try:
        if platform == "instagram":
            d.app_start(pkg, stop=True); time.sleep(10)
            for node in re.findall(r'content-desc="([^"]*)"', d.dump_hierarchy()):
                if node.startswith("สตอรี่ของ ") and ", 0 จาก" in node:
                    return node.split(",")[0].replace("สตอรี่ของ ", "").strip()
        elif platform == "tiktok":
            d.app_start(pkg, stop=True); time.sleep(10)
            if tap_any(d, ["โปรไฟล์", "Profile"], timeout=8):
                time.sleep(4)
                h = d(textStartsWith="@")
                if h.wait(timeout=8):
                    first = h.get_text().lstrip("@").strip()
                    return ",".join(tiktok_account_names(d, first)) if first else ""
    except Exception as e:
        log(f"read {platform} account failed: {e}")
    finally:
        try:
            d.press("home")
        except Exception:
            pass
    return ""


def read_accounts(d, platform: str, pkg: str) -> list[str]:
    return [n for n in read_account_name(d, platform, pkg).split(",") if n]


RESCAN_TRIES, RESCAN_EVERY_S = 4, 30 * 60


def rescan_due(e: dict, now: float) -> bool:
    """A phone is often plugged in before its apps are logged in: look again a few times on its first day."""
    try:
        age = now - datetime.fromisoformat(e.get("first_seen", "")).timestamp()
    except ValueError:
        return False
    return age < 86400 and e.get("rescans", 0) < RESCAN_TRIES and now - e.get("rescan_at", 0) >= RESCAN_EVERY_S


def rescan_phone(serial: str) -> dict:
    """Apps and accounts that were added after the phone's first set-up. Returns only the new account names."""
    global SERIAL
    SERIAL = serial
    reg = registry(); e = reg[serial]
    e["rescans"], e["rescan_at"] = e.get("rescans", 0) + 1, time.time(); save_registry(reg)  # counted even if it fails
    d = connect()
    found: dict = {}
    apps, accounts = dict(e.get("apps") or {}), dict(e.get("accounts") or {})
    for platform, pk in (("tiktok", TIKTOK_PACKAGES), ("instagram", ["com.instagram.android"]), ("facebook", ["com.facebook.katana"]),
                         ("youtube", ["com.google.android.youtube"]), ("shopee", ["com.shopee.th"])):
        apps[platform] = first_installed(d, pk)
        have = [a for a in accounts.get(platform, []) if a != PLACEHOLDER_ACCOUNT]
        if not apps[platform] or (platform != "tiktok" and have):
            continue
        names = read_accounts(d, platform, apps[platform]) if platform in ("tiktok", "instagram") else []
        new = [n for n in names if n not in have]
        if new:
            found[platform], accounts[platform] = new, (have + new)[:10]
        elif not accounts.get(platform):
            found[platform] = accounts[platform] = [PLACEHOLDER_ACCOUNT]
    reg = registry(); reg[serial] = {**reg[serial], "apps": apps, "accounts": accounts}; save_registry(reg)
    log(f"phone {serial}: looked for new accounts, found {found or 'none'}")
    return found


def cmd_devices(only: list[str]) -> None:
    """One-time setup per phone, remembered in out/devices.json. Safe to run again any time. With serials: only those."""
    global SERIAL
    known = registry()
    serials = [s for s in list_serials() if not only or s in only]
    if not serials:
        sys.exit("ไม่พบมือถือ")
    for s in serials:
        SERIAL = s
        d = connect()  # first connect installs the small uiautomator helper on the phone
        apps = {name: first_installed(d, pk) for name, pk in [
            ("tiktok", TIKTOK_PACKAGES), ("facebook", ["com.facebook.katana"]), ("instagram", ["com.instagram.android"]),
            ("youtube", ["com.google.android.youtube"]), ("shopee", ["com.shopee.th"]), ("meta_ai", META_AI_PACKAGES)]}
        info = d.device_info
        accounts = dict(known.get(s, {}).get("accounts") or {})
        # accounts already set on the web: not a new phone, so no first-day second looks (see rescan_due)
        first = "2000-01-02T00:00:00" if accounts else datetime.now().isoformat(timespec="seconds")
        for platform in ("tiktok", "facebook", "instagram", "youtube", "shopee"):
            if apps.get(platform) and not accounts.get(platform):
                accounts[platform] = read_accounts(d, platform, apps[platform]) or [PLACEHOLDER_ACCOUNT]
        known[s] = {**known.get(s, {}), "accounts": accounts, "model": info.get("model"), "brand": info.get("brand"), "android": info.get("version"),
                    "screen": list(d.window_size()), "apps": apps, "last_seen": datetime.now().isoformat(timespec="seconds"),
                    "first_seen": known.get(s, {}).get("first_seen", first)}
        print(f"{s}  {info.get('brand')} {info.get('model')}  " + "  ".join(f"{k}:{'มี' if v else '-'}" for k, v in apps.items()))
    DEVICES_FILE.write_text(json.dumps(known, ensure_ascii=False, indent=1), encoding="utf-8")


def cmd_assign(args: list[str]) -> None:
    """assign <serial> owner=<web user> tiktok=a,b facebook=x shopee=y  (one-time per phone; repeat to change)."""
    if not args:
        sys.exit("ใช้: assign <serial> owner=<ผู้ใช้> tiktok=บัญชี1,บัญชี2 facebook=ชื่อเพจ shopee=ชื่อร้าน")
    reg = registry()
    serial = args[0]
    entry = reg.setdefault(serial, {})
    for kv in args[1:]:
        k, _, v = kv.partition("=")
        if k == "owner":
            entry["owner"] = v
        elif k in ("tiktok", "facebook", "shopee", "youtube"):
            entry.setdefault("accounts", {})[k] = [a.strip().lstrip("@") for a in v.split(",") if a.strip()]
        else:
            sys.exit(f"ไม่รู้จัก {k}")
    save_registry(reg)
    print(json.dumps({serial: entry}, ensure_ascii=False, indent=1))


def cmd_accounts(_: list[str]) -> None:
    """Who owns which phone, and which platform accounts each phone posts as."""
    reg = registry(); live = set(list_serials())
    by_owner: dict[str, list] = {}
    for serial, e in reg.items():
        by_owner.setdefault(e.get("owner") or "(ยังไม่ระบุเจ้าของ)", []).append((serial, e))
    for owner, phones in sorted(by_owner.items()):
        print(f"ผู้ใช้: {owner}")
        for serial, e in phones:
            accts = "  ".join(f"{k}:{','.join(v)}" for k, v in e.get("accounts", {}).items()) or "ยังไม่ผูกบัญชี"
            print(f"  {serial} {e.get('brand','')} {e.get('model','')} [{'เสียบอยู่' if serial in live else 'ไม่ได้เสียบ'}]  {accts}")


def find_phone(owner: str, platform: str, account: str) -> str:
    """The phone that holds the account. 25 Dec: when several do (a new phone replaced the old one), the plugged-in one."""
    found = [serial for serial, e in registry().items()
             if (not owner or e.get("owner") == owner) and account.lstrip("@") in e.get("accounts", {}).get(platform, [])]
    if len(found) > 1:
        plugged = list_serials()
        found.sort(key=lambda serial: serial not in plugged)
    return found[0] if found else ""


def cmd_post_as(args: list[str]) -> None:
    """post-as <owner> <tiktok|facebook|shopee> <account> <video> "<caption>" [--live]: finds the right phone itself."""
    if len(args) < 5:
        sys.exit('ใช้: post-as <ผู้ใช้> <tiktok|facebook|shopee> <บัญชี> <ไฟล์วิดีโอ> "<แคปชัน>" [--live]')
    owner, platform, account, rest = args[0], args[1], args[2].lstrip("@"), args[3:]
    serial = find_phone(owner, platform, account)
    if not serial:
        sys.exit(f"ไม่พบมือถือที่ผูกบัญชี {platform}:{account} ของ {owner} (ดูคำสั่ง accounts)")
    if serial not in list_serials():
        sys.exit(f"มือถือ {serial} ของบัญชีนี้ไม่ได้เสียบอยู่")
    cmd = {"tiktok": "tiktok-post", "facebook": "fb-post", "shopee": "shopee-post"}[platform]
    r = subprocess.run([sys.executable, __file__, "--device", serial, "--account", account, cmd, *rest])
    sys.exit(r.returncode)


def cmd_all(args: list[str]) -> None:
    """Run one command on every connected phone, one after another, with a random gap."""
    if not args:
        sys.exit("ใช้: all <คำสั่ง> ...  เช่น all tiktok-post clip.mp4 \"แคปชัน\"")
    serials = list_serials()
    for i, s in enumerate(serials):
        print(f"=== {s} ===", flush=True)
        subprocess.run([sys.executable, __file__, "--device", s, *args])
        if i < len(serials) - 1:
            time.sleep(random.uniform(60, 180))  # phones should not act in lockstep


def cmd_status(_: list[str]) -> None:
    ok, why = next_allowed()
    today = [p for p in ledger() if p.get("live") and p["at"][:10] == f"{datetime.now():%Y-%m-%d}"]
    print("โหมด:", get_mode(), "| โพสต์วันนี้:", len(today), "|", why)


# ---------------------------------------------------------------- ViralFlow web (14 Dec, Lucky: link phone mode to the web)
# The ClipMaker worker (farm.mjs) starts these: it passes the web address and its own token in the environment and
# writes the web's phone state from its one-minute check to out/web-state.json. Nothing here polls the web by itself.
WEB_STATE = OUT / "web-state.json"
WEB_SENT = OUT / "web-sync-sent.json"
WEB_CLIPS = OUT / "web-clips"  # clips downloaded for phone jobs (only when the PC has no copy); kept 3 days
PLATFORM_COMMANDS = {"tiktok": "tiktok-post", "facebook": "fb-post", "instagram": "ig-post", "shopee": "shopee-post", "youtube": "yt-post"}


# The TikTok "ส่งไปยัง" sheet's own-actions row, left to right as far as it has been seen (29 Dec: Kera's dumps).
TT_OWN_ROW_LABELS = ("การวิเคราะห์", "ดาวน์โหลด", "ปักหมุด", "แคสต์", "ดูเอ็ท", "สร้างสติกเกอร์", "ความเร็วในการเล่น", "แก้ไขโพสต์",
                     "การตั้งค่าความเป็นส่วนตัว", "แชร์เป็น GIF", "Analytics", "Download", "Pin", "Duet", "Create sticker", "Playback speed",
                     "Edit post", "Privacy settings", "Share as GIF")


def tt_own_row_y(d, h: int, known: int | None) -> int | None:
    """The height of the sheet's own-actions row: from any of its labels in the lower part of the screen (at the height
    already found, when one was), else the height found before."""
    for t in TT_OWN_ROW_LABELS:
        for sel in (d(text=t), d(description=t)):
            if sel.exists:
                b = sel[0].info["bounds"]
                y = (b["top"] + b["bottom"]) // 2
                if y >= h * 0.6 and (known is None or abs(y - known) < h * 0.05):
                    return y
    return known


def held_before_post(d) -> None:
    """27 Dec (two posts went out while a hold was being deployed): one look at the web just before the final post button.
    A held job backs out without posting; when the web cannot be reached the post goes on as usual."""
    import os
    job = os.environ.get("VF_JOB_ID", "")
    if not job:
        return
    try:
        said = web_call("phone-hold", {"jobId": job})
    except Exception as e:
        log(f"hold check skipped ({str(e)[:60]}), posting as usual"); return
    if said.get("hold"):
        why = str(said.get("why") or "")[:120]
        back_out(d)
        print(f"HELD: {why}", flush=True)
        sys.exit(f"ระงับก่อนกดโพสต์: {why}")
    job_end("final button next")


def web_call(action: str, body: dict | None = None) -> dict:
    import os
    import urllib.request
    use_valid_certs()
    portal, token = os.environ.get("VF_PORTAL", ""), os.environ.get("VF_WORKER_TOKEN", "")
    if not portal or not token:
        raise RuntimeError("ไม่มีที่อยู่เว็บ/โทเคน (ต้องเริ่มจากโปรแกรม ClipMaker)")
    # 28 Dec: the posting host (the owner's PC) can go down in the middle of a job; the same call then goes to the site
    # itself, like the worker's own calls (farm.mjs), so a finished post is never left unreported.
    # 30 Dec: several, comma-separated: the host's other addresses first, then the site.
    others = [u for u in os.environ.get("VF_PORTAL_FALLBACK", "").split(",") if u and u != portal]
    # The host swaps in a new version in about a second, so it is asked twice before the site.
    bases = [portal, portal, *others] if others else [portal]
    for i, base in enumerate(bases):
        if i == 1:
            time.sleep(5)
        req = urllib.request.Request(f"{base}/api/flow-worker/{action}", method="POST" if body is not None else "GET",
                                     data=json.dumps(body).encode() if body is not None else None,
                                     headers={"authorization": f"Bearer {token}", "content-type": "application/json",
                                              "x-flow-worker": "self-update-1", "user-agent": "viralflow-phone-agent"})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read().decode() or "{}")
        except Exception as e:
            code = getattr(e, "code", None)  # an answer such as 409 is final; no answer, 5xx, 401, 403, a paused site (402) and a used-up limit (429) are not
            if i == len(bases) - 1 or (code is not None and code < 500 and code not in (401, 402, 403, 429)):
                raise
            log(f"web: {action} got no answer from the posting host ({code or type(e).__name__}), {'asking again' if i == 0 else 'trying the next address'}")
    return {}


def store_certs(certs) -> list[bytes]:
    """The CA certificates out of Windows' own stores that may vouch for a website and have not run out."""
    import ssl
    good = []
    for der, kind, trust in certs:
        if kind != "x509_asn" or not (trust is True or "1.3.6.1.5.5.7.3.1" in trust):
            continue
        try:
            one = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT); one.load_verify_locations(cadata=der)
            if one.get_ca_certs() and ssl.cert_time_to_seconds(one.get_ca_certs()[0]["notAfter"]) > time.time():
                good.append(der)
        except (ssl.SSLError, ValueError):
            continue
    return good


_CERTS_SET = False


def use_valid_certs() -> None:
    """30 Dec ("certificate has expired" on every call to the owner's PC, whose certificate was fine): Windows still held
    Let's Encrypt's old "ISRG Root X2" (ended Sep 2025), and Python's OpenSSL takes a store's certificate before the
    valid one the site sends. Certificates that ran out are left out, certifi's list is added when it is there, and
    every check stays on: the site's own certificate must still be valid and carry the right name."""
    global _CERTS_SET
    if _CERTS_SET or sys.platform != "win32":
        return
    _CERTS_SET = True
    import ssl
    import urllib.request
    try:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)  # name and certificate are checked
        for der in store_certs([c for store in ("ROOT", "CA") for c in ssl.enum_certificates(store)]):
            context.load_verify_locations(cadata=der)
        try:
            import certifi
            context.load_verify_locations(certifi.where())
        except (ImportError, OSError):
            pass
        if not context.get_ca_certs():
            return
        urllib.request.install_opener(urllib.request.build_opener(urllib.request.HTTPSHandler(context=context)))
    except Exception as e:
        log(f"web: Windows' certificates could not be sorted ({type(e).__name__}), Python's own way is used")


def apply_web_accounts(devices: list[dict]) -> None:
    """Account lists typed on the web win over the PC's own list (once the web has any)."""
    reg = registry(); changed = False
    for dev in devices:
        accts = {k: v for k, v in (dev.get("accounts") or {}).items() if v}
        if accts and reg.get(dev["serial"], {}).get("accounts") != accts:
            reg.setdefault(dev["serial"], {})["accounts"] = accts; changed = True
    if changed:
        save_registry(reg)
        log("web: updated phone accounts from the web")


def keep_awake_on_usb(serial: str) -> None:
    """18 Dec: a phone that falls asleep on the cable can drop off USB (OPPO/ColorOS); keep it awake while plugged in."""
    try:
        subprocess.run([adb_path(), "-s", serial, "shell", "svc", "power", "stayon", "usb"], capture_output=True, timeout=15)
    except Exception:
        pass


OWN_APP = "ai.viralflow.phone"


def runs_own_app(serial: str) -> bool:
    """30 Dec: a phone with our own app may be in the middle of its job. Then this computer opens nothing there by itself
    (uiautomator also switches the app's accessibility service off); a job of the queue over the cable still runs. Not
    known counts as yes."""
    try:
        r = subprocess.run([adb_path(), "-s", serial, "shell", "pm", "list", "packages", OWN_APP], capture_output=True, text=True, timeout=20)
        return r.returncode != 0 or f"package:{OWN_APP}" in r.stdout.split()
    except Exception:
        return True


def look_by_adb(serial: str) -> dict:
    """30 Dec: name and apps of a phone that has our own app, by adb alone: nothing is opened and the app keeps working.
    Its accounts are typed on the web. {} when adb gives no answer (looked at again next time)."""
    def ask(*args: str) -> str:
        r = subprocess.run([adb_path(), "-s", serial, "shell", *args], capture_output=True, text=True, timeout=20)
        if r.returncode != 0:
            raise RuntimeError("adb")
        return r.stdout.strip()
    try:
        have = {line.removeprefix("package:").strip() for line in ask("pm", "list", "packages").splitlines()}
        if len(have) < 5:
            return {}
        groups = {"tiktok": TIKTOK_PACKAGES, "facebook": ["com.facebook.katana"], "instagram": ["com.instagram.android"],
                  "youtube": ["com.google.android.youtube"], "shopee": ["com.shopee.th"], "meta_ai": META_AI_PACKAGES}
        return {"apps": {name: next((p for p in pk if p in have), None) for name, pk in groups.items()},
                "brand": ask("getprop", "ro.product.brand"), "model": ask("getprop", "ro.product.model")}
    except Exception:
        return {}


def cmd_web_sync(_: list[str]) -> None:
    """Tell the web which phones are plugged in: only when the list changed, or every 6 hours."""
    serials = list_serials()
    for s in serials:
        keep_awake_on_usb(s)
    # 25 Dec: a phone known only from the web's account list has no name or apps yet, so it is looked at once too. A failed
    # look must not keep the web from hearing that the phone is plugged in.
    new = [s for s in serials if not registry().get(s, {}).get("apps")]
    own = [s for s in new if runs_own_app(s)]
    if own:
        reg = registry()
        for s in own:  # told to the web as plugged in with its name and apps, not opened
            reg[s] = {**look_by_adb(s), **reg.get(s, {})}
        save_registry(reg)
        new = [s for s in new if s not in own]
    if new:
        try:
            cmd_devices(new)  # one-time inventory (installs the uiautomator helper)
        except (Exception, SystemExit) as e:
            log(f"phone inventory failed: {e}")
            reg = registry()
            for s in serials:
                reg.setdefault(s, {})
            save_registry(reg)
    found: dict = {}
    for s in serials:
        if rescan_due(registry().get(s, {}), time.time()) and not runs_own_app(s):
            try:
                found[s] = rescan_phone(s)
            except (Exception, SystemExit) as e:
                log(f"phone {s}: second look failed: {e}")
            break  # one phone per check
    reg = registry()
    devices = [{**({"foundAccounts": found[s]} if found.get(s) else {}), "serial": s, "brand": e.get("brand"), "model": e.get("model"), "connected": s in serials,
                "apps": {k: bool(v) for k, v in (e.get("apps") or {}).items()}, "accounts": e.get("accounts") or {}}
               for s, e in reg.items()]
    if not devices:
        return
    payload = json.dumps(devices, sort_keys=True, ensure_ascii=False)
    sent = json.loads(WEB_SENT.read_text(encoding="utf-8")) if WEB_SENT.exists() else {}
    fresh = sent.get("payload") == payload and time.time() - sent.get("at", 0) < 6 * 3600
    if fresh:
        return
    answer = web_call("phone-devices", {"devices": devices})
    WEB_SENT.write_text(json.dumps({"payload": payload, "at": time.time()}, ensure_ascii=False), encoding="utf-8")
    apply_web_accounts(answer.get("devices", []))
    print(f"web: sent {len(devices)} phone(s)")


def job_video(job: dict) -> Path:
    local = job.get("localPath")
    if local and Path(local).exists():
        return Path(local)
    WEB_CLIPS.mkdir(parents=True, exist_ok=True)
    for old in WEB_CLIPS.glob("*.mp4"):
        if time.time() - old.stat().st_mtime > 3 * 86400:
            old.unlink(missing_ok=True)
    cached = WEB_CLIPS / f"{job['clip_id']}.mp4"
    if not cached.exists():
        import urllib.request
        url = web_call("phone-clip", {"jobId": job["id"]})["url"]
        part = cached.with_suffix(".part")
        urllib.request.urlretrieve(url, part)
        part.replace(cached)
    return cached


def phone_front(serial: str) -> str:
    """The package in front on a phone, read with adb only (nothing is tapped), or "" when the screen is off or unknown."""
    try:
        power = subprocess.run([adb_path(), "-s", serial, "shell", "dumpsys", "power"], capture_output=True, text=True, timeout=20).stdout
        if "mWakefulness=Asleep" in power or "mWakefulness=Dozing" in power:
            return ""
        out = subprocess.run([adb_path(), "-s", serial, "shell", "dumpsys", "window"], capture_output=True, text=True, timeout=20).stdout
        m = re.search(r"mCurrentFocus=Window\{\S+ \S+ ([\w.]+)/", out) or re.search(r"mFocusedApp=.*? ([\w.]+)/", out)
        return m.group(1) if m else ""
    except Exception:
        return ""


def phone_idle_seconds(serial: str):
    """Seconds since the phone's screen was last touched (by anyone), or None when the phone does not say."""
    try:
        power = subprocess.run([adb_path(), "-s", serial, "shell", "dumpsys", "power"], capture_output=True, text=True, timeout=20).stdout
        m = re.search(r"mLastUserActivityTime=(-?[\w.+]+)", power)
        if not m:
            return None
        value = m.group(1)
        if re.fullmatch(r"\d+", value):
            up = subprocess.run([adb_path(), "-s", serial, "shell", "cat", "/proc/uptime"], capture_output=True, text=True, timeout=20).stdout.split()
            return max(0.0, float(up[0]) - int(value) / 1000) if up else None
        parts = re.findall(r"(\d+)(h|ms|m|s)", value)  # "-1m2s345ms" (ago)
        return sum(int(n) * {"h": 3600, "m": 60, "s": 1, "ms": 0.001}[u] for n, u in parts) if parts else None
    except Exception:
        return None


def run_offers(job: dict, serial: str, report) -> None:
    """29 Dec 19:45: the look-only read of Shopee's best sellers (shopee_offers.py: never adds, never posts). Its file
    stays on this computer's D: and goes to the web as one screen named "shopee-offers <date>", which the server keeps."""
    screens = str(int((job.get("product") or {}).get("shopeeOffers", {}).get("screens") or 6))
    try:
        r = subprocess.run([sys.executable, str(Path(__file__).with_name("shopee_offers.py")), "--device", serial, "--screens", screens, "--from-web", "1"],
                           capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=15 * 60)
    except subprocess.TimeoutExpired:
        adb("-s", serial, "shell", "input", "keyevent", "KEYCODE_HOME")
        report("FAILED", "อ่านสินค้าขายดี Shopee นานเกิน 15 นาที หยุดไว้ (แค่ดู ไม่ได้เพิ่มหรือโพสต์อะไร)"); return
    last = next((l for l in reversed(r.stdout.splitlines()) if l.strip()), f"exit {r.returncode}")
    if r.returncode == 0:
        report("DRY_RUN_OK", f"อ่านสินค้าขายดี Shopee แล้ว (แค่ดู ไม่ได้เพิ่มหรือโพสต์อะไร) · {last}"[:300])
    elif r.returncode in (4, 5):
        report("QUEUED", f"อ่านสินค้าขายดี Shopee รอก่อน: {last}"[:300])
    else:
        report("FAILED", f"อ่านสินค้าขายดี Shopee ไม่สำเร็จ (แค่ดู ไม่ได้เพิ่มหรือโพสต์อะไร) · {last}"[:300])


def dropped_before_any_tap(output: str) -> bool:
    """25 Dec: the phone fell off USB before anything was tapped in the app, so nothing can have been posted."""
    lost = re.search(r"device '?[\w.:-]+'? (not found|not online|offline)|device offline|no devices/emulators found|ไม่พบมือถือ", output)
    return bool(lost) and "] tap" not in output


def account_left_note(out: str) -> str:
    """30 Dec: when an app could not be put back on its earlier account, the job's note says which account it is on."""
    for l in out.splitlines():
        if l.startswith("ACCOUNT_LEFT:"):
            app, on, was, _why = (l.split(":", 1)[1].strip().split("|") + ["", "", "", ""])[:4]
            if on == "ยืนยันไม่ได้":
                return f" · ⚠️ {app}: สลับกลับบัญชีเดิม {was} แล้วแต่ยืนยันไม่ได้ (อ่านชื่อซ้ำไม่ได้)"
            return f" · ⚠️ {app} ยังค้างอยู่บัญชี {on} (คืนกลับบัญชีเดิม {was} ไม่สำเร็จ)"
    return ""


IG_STORY_FAILED_NOTE = "สตอรี่ลิงก์ Instagram ไม่ได้ลง (Reel ลงแล้ว ลองใหม่ได้เฉพาะสตอรี่)"


def story_note(out: str) -> str:
    """The Instagram link Story's own result, kept apart from the Reel's."""
    said = next((l.split(":", 1)[1].strip() for l in out.splitlines() if l.startswith("IGSTORY:")), "")
    if said.startswith("failed"):
        return f" · ⚠️ {IG_STORY_FAILED_NOTE}: {said[7:]}"
    return {"posted": " · สตอรี่ลิงก์: ลงแล้ว", "ready": " · สตอรี่ลิงก์: ซ้อมถึงปุ่มแชร์แล้ว"}.get(said, "")


# 30 Dec (app 0.77): the computer and the ViralFlow app on the same phone never run a job at once. While the computer
# runs one, the app is told to start nothing (PC_JOB, renewed while the job runs, 0 when it ends); a job the app is
# running (its wake lock "vf:job") is waited for, and then left queued rather than started on top of it.
PHONE_APP = "ai.viralflow.phone"
APP_HOLD_SECONDS, APP_RENEW_SECONDS, APP_WAIT_SECONDS = 1200, 600, 300
_app_hold: dict = {"serial": None, "stop": None}


def app_on_phone(serial: str) -> bool:
    try:
        return f"package:{PHONE_APP}" in adb("-s", serial, "shell", "pm", "list", "packages", PHONE_APP).split()
    except Exception:
        return False


def tell_app(serial: str, seconds: int) -> None:
    """The app's own receiver; an app without it (missing or older) ignores the broadcast, and nothing else changes."""
    try:
        adb("-s", serial, "shell", "am", "broadcast", "-n", f"{PHONE_APP}/.ControlReceiver", "-a", f"{PHONE_APP}.PC_JOB", "--el", "seconds", str(seconds))
    except Exception as e:
        log(f"web: could not tell the app on {serial} ({seconds} s): {e}")


def app_running_job(serial: str) -> bool:
    try:
        return any("vf:job" in line for line in adb("-s", serial, "shell", "dumpsys", "power").splitlines())
    except Exception:
        return False


def app_hold(serial: str) -> bool:
    """Ask the app to wait, then make sure it is not running a job. False (hold taken back): the app is still busy."""
    import threading
    if not app_on_phone(serial):
        return True
    tell_app(serial, APP_HOLD_SECONDS)
    end = time.time() + APP_WAIT_SECONDS
    while app_running_job(serial) and time.time() < end:
        time.sleep(10)
    if app_running_job(serial):
        tell_app(serial, 0)
        return False
    stop = threading.Event()

    def renew():
        while not stop.wait(APP_RENEW_SECONDS):
            tell_app(serial, APP_HOLD_SECONDS)
    threading.Thread(target=renew, daemon=True).start()
    _app_hold.update(serial=serial, stop=stop)
    return True


def app_release() -> None:
    serial, stop = _app_hold["serial"], _app_hold["stop"]
    if serial:
        stop.set(); tell_app(serial, 0)
        _app_hold.update(serial=None, stop=None)


def cmd_web_run(args: list[str]) -> None:
    """Queued phone jobs from the web, one at a time. A job posts for real only when the web marked it live (16 Dec, Lucky's switch)."""
    try:
        _web_run(args)
    finally:
        app_release()


def _web_run(_: list[str]) -> None:
    state = json.loads(WEB_STATE.read_text(encoding="utf-8")) if WEB_STATE.exists() else {}
    apply_web_accounts(state.get("devices", []))
    jobs = state.get("jobs", [])
    for i, job in enumerate(jobs):
        app_release()   # the last job's hold ends before anything else
        extra = {"note": ""}

        def report(status: str, note: str = "") -> bool:
            """False when the web says the job is no longer waiting (cancelled or already done), or could not be told that it starts."""
            # 28 Dec: a job whose start could not be recorded is not posted (it stays queued and comes again), and a result
            # is tried again, because a live post that is never reported stays queued and would be posted twice.
            for wait in ((0, 5) if status == "RUNNING" else (0, 15, 60, 120)):
                time.sleep(wait)
                try:
                    if extra["note"] and status != "RUNNING":
                        note = note[:300 - len(extra["note"])] + extra["note"]
                    return web_call("phone-job", {"jobId": job["id"], "status": status, **({"note": note[:300]} if note else {})}).get("ok") is not False
                except Exception as e:
                    log(f"web: report {status} failed: {e}")
            return status != "RUNNING"
        if get_mode() != "phone":
            report("FAILED", "คอมอยู่โหมดคอม (pc): สลับเป็นโหมดมือถือก่อน"); continue
        platform, account = job["platform"], job["account"]
        serial = find_phone("", platform, account)
        if not serial:
            report("FAILED", f"ไม่พบมือถือที่ล็อกอิน {platform}:{account}"); continue
        # 20 Dec: a phone that dropped off USB must not fail the whole queue one job after another. Wait up to 2 minutes
        # for it to come back (the worker reconnects it); if it does not, stop here and leave the jobs queued.
        # 25 Dec: another phone is plugged in, so do not hold its posts for the one that is not.
        if serial not in list_serials() and list_serials():
            log(f"web: phone {serial} is not connected, job {job['id'][:8]} stays queued"); continue
        end = time.time() + 120
        while serial not in list_serials() and time.time() < end:
            time.sleep(10)
        if serial not in list_serials():
            log(f"web: phone {serial} is not connected, {len(jobs) - i} job(s) left queued until it is back")
            return
        # 27 Dec: someone is using the phone (another app in front, not the home screen): the job waits, nothing is opened.
        front, idle = phone_front(serial), phone_idle_seconds(serial)
        # Another app in front means use; one of the posting apps left in front by an earlier job, or
        # our own app left open (30 Dec), only when touched lately. While our app works, the web refuses the start below.
        if front and not is_home_screen(front) and front not in _SYSTEM_FRONT and (front not in (*APP_PACKAGES, OWN_APP) or (idle is not None and idle < 90)):
            log(f"web: {front} is in front on {serial}: someone is using the phone, {len(jobs) - i} job(s) wait")
            return
        # 30 Dec: the app on this phone is told to wait; a job it is running is waited for, then this one stays queued.
        if not app_hold(serial):
            log(f"web: the ViralFlow app is running a job on {serial}; {len(jobs) - i} job(s) stay queued")
            return
        # 25 Dec (Lucky): jobs cancelled on the web while this list was being worked through were still posted.
        if not report("RUNNING"):
            log(f"web: job {job['id'][:8]} was cancelled on the web or its start could not be saved, skipped"); continue
        surveying = platform == "shopee" and "surveyVideos" in (job.get("product") or {})  # 29 Dec: look-only list pass
        if platform == "shopee" and "shopeeOffers" in (job.get("product") or {}):  # 29 Dec 19:45: look-only best-seller read
            run_offers(job, serial, report); continue
        deleting = platform == "shopee" and bool({"deleteVideo", "checkVideo", "surveyVideos"} & set(job.get("product") or {}))
        tt_check = platform == "tiktok" and "checkPost" in (job.get("product") or {})  # 26 Dec: look-only profile check
        tt_delete = platform == "tiktok" and "deleteTikTok" in (job.get("product") or {})  # 27 Dec: delete one wrong post
        tt_check = tt_check or tt_delete  # neither posts anything: reported as DRY_RUN_OK
        deleting = deleting or tt_check
        try:  # a comment-only job (17 Dec) and a delete job (26 Dec) need no video
            video = Path(__file__) if (job.get("product") or {}).get("commentOnly") or deleting else job_video(job)
        except Exception as e:
            report("FAILED", f"โหลดคลิปไม่สำเร็จ: {e}"); continue
        caption = job.get("caption") or ""
        # The library caption may already end with its tags, and the web adds them again: keep each line once.
        seen: set[str] = set()
        caption = "\n".join(l for l in caption.split("\n") if not l.strip() or not (l.strip() in seen or seen.add(l.strip())))
        live = bool(job.get("live"))
        log(f"web job {job['id'][:8]}: {platform}:{account} on {serial} ({'LIVE' if live else 'practice'})")
        try:
            r = subprocess.run([sys.executable, __file__, "--device", serial, "--account", account, "tiktok-delete" if tt_delete else "tiktok-check" if tt_check else "shopee-survey" if surveying else "shopee-delete" if deleting else PLATFORM_COMMANDS[platform],
                            str(video), caption, *(["--live"] if live else [])],
                            env={**__import__("os").environ, "VF_PRODUCT": json.dumps(job.get("product") or {}, ensure_ascii=False), "VF_JOB_ID": str(job.get("id") or "")}, capture_output=True, text=True, encoding="utf-8", errors="replace",
                            timeout=(22 if deleting else 15) * 60)
        except subprocess.TimeoutExpired as e:
            adb("-s", serial, "shell", "input", "keyevent", "KEYCODE_HOME")
            out = e.stdout.decode("utf-8", "replace") if isinstance(e.stdout, bytes) else (e.stdout or "")
            if live and "JOB_END: posted" in out:  # 30 Dec: the post went out before the hang: never posted again
                report("POSTED", "โพสต์จริงแล้ว · ⚠️ มือถือค้างหลังโพสต์ (ขั้นหลังโพสต์ไม่ครบ)" + story_note(out))
            elif "POST_TAPPED" in out:
                report("FAILED", f"{SHOPEE_UNCONFIRMED_NOTE} · มือถือค้างหลังกดโพสต์")
            else:
                report("FAILED", "มือถือค้างเกิน 15 นาที (หน้าจอดับหรือแอปค้าง) ลองใหม่อีกครั้ง")
            continue
        lines = [l for l in (r.stdout + "\n" + r.stderr).splitlines() if l.strip()]
        extra["note"] = account_left_note(r.stdout)
        # 26 Dec: what the phone really read on the screen goes into the job's note, for the web to check.
        said = {k: next((l.split(":", 1)[1].strip() for l in r.stdout.splitlines() if l.startswith(k + ":")), "") for k in ("PINNED", "BASKET", "ITEM", "TTCHECK", "AILABEL", "TTDELETE", "SURVEY")}
        if r.returncode == 0 and surveying:
            sv = json.loads(said["SURVEY"] or "{}")
            report("DRY_RUN_OK", f"ดูรายการคลิป Shopee แล้ว (แค่ดู ไม่ได้ลบ ไม่ได้โพสต์) · เปิด {sv.get('opened', 0)} คลิป เลข {sv.get('from')}–{sv.get('last')}"
                   + (" · หยุดก่อนครบ (หาเลขถัดไปไม่เจอหรือหมดเวลา)" if sv.get("stopped") or (sv.get("last") or -1) < (sv.get("to") or 0) else "") + " · ผลอยู่ในหน้าจอชื่อ shopee-survey")
        elif r.returncode == 0 and deleting:
            if tt_delete and said["TTDELETE"].startswith("look"):
                n, at = (said["TTDELETE"].split() + ["", "", ""])[1:3]
                report("DRY_RUN_OK", f"เปิดดูโพสต์ที่จะลบแล้ว (แค่ดู ยังไม่ลบ) · เจอที่ตรงทุกข้อ {n} โพสต์ (คลิปที่ {at or '-'}) ดูภาพ tt-del-look"
                       + (" · ตรงมากกว่า 1 โพสต์ ยังไม่สรุป (ไม่เลือกโพสต์แรก)" if "unsettled" in said["TTDELETE"] else ""))
            elif tt_delete and said["TTDELETE"].startswith("menu"):
                report("DRY_RUN_OK", "เปิดเมนูโพสต์ที่จะลบแล้ว (แค่เปิดเมนู ยังไม่ลบ) · " + ("เห็นปุ่มลบ" if "delete-shown" in said["TTDELETE"] else "ไม่เห็นปุ่มลบในเมนู"))
            elif tt_delete:
                report("DRY_RUN_OK", "ลบโพสต์ TikTok ที่ผิดแล้ว เช็กซ้ำไม่เจอโพสต์นั้นแล้ว (งานนี้ไม่ได้โพสต์อะไร) · " + WALK_SETTLED if said["TTDELETE"] == "done" else "กดลบแล้วแต่ยังเห็นโพสต์อยู่")
            elif tt_check:
                report("DRY_RUN_OK", "เช็กโปรไฟล์ TikTok แล้ว (แค่ดู) · " + ("โพสต์ขึ้นโปรไฟล์แล้ว" if said["TTCHECK"] == "found" else "ยังไม่เห็นโพสต์ในโปรไฟล์ · " + WALK_SETTLED if said["TTCHECK"] == "missing" else "เจอโพสต์ที่ตรงมากกว่า 1 โพสต์ (ยังไม่สรุป)" if said["TTCHECK"] == "unsure" else "เลื่อนไม่ถึงโพสต์นี้ (ยังไม่สรุป)"))
            elif (job.get("product") or {}).get("checkVideo"):
                report("DRY_RUN_OK", f"เปิดดูตะกร้าของคลิปแล้ว (แค่ดู) · ตะกร้า: {said['BASKET']} · สินค้า: {said['ITEM']}"[:300])
            else:
                report("DRY_RUN_OK", "ลบคลิปที่ปักผิดสินค้าแล้ว เช็คซ้ำไม่เจอคลิปนั้นแล้ว (งานนี้ไม่ได้โพสต์อะไร)")
        elif r.returncode == 0 or (live and "JOB_END: posted" in r.stdout):
            # 30 Dec: a post that went out and then stopped (an Instagram link Story that failed) still counts as posted,
            # so it is never posted again; what stopped goes into the note.
            pinned = f" · ปักจริง: {said['PINNED']}" if said["PINNED"] else ""
            if said["AILABEL"]:
                pinned += " · ป้าย AI: เปิดแล้ว" if said["AILABEL"] == "on" else f" · ⚠️ ป้าย AI ไม่ได้เปิด ({said['AILABEL'][8:]})"
            pinned += story_note(r.stdout)
            if r.returncode != 0:
                pinned += f" · ⚠️ หยุดหลังโพสต์: {lines[-1] if lines else r.returncode}"
            report("POSTED", f"โพสต์จริงแล้ว{pinned}"[:300]) if live else report("DRY_RUN_OK", f"ซ้อมถึงปุ่มโพสต์แล้วถอยออก (ยังไม่โพสต์จริง){pinned}"[:300])
        elif "YT_LIMIT" in r.stdout:  # 30 Dec: refused by YouTube's daily limit: not posted, the account waits for tomorrow
            report("FAILED", YT_LIMIT_NOTE)
        elif "POST_TAPPED" in r.stdout:
            # 29 Dec: Post was tapped and the post was not confirmed: never queued again (it may have gone out).
            words = next((l.split(":", 1)[1].strip() for l in r.stdout.splitlines() if l.startswith("SHOPEE_UNCONFIRMED:")), "")
            report("FAILED", (SHOPEE_UNCONFIRMED_NOTE if "SHOPEE_UNCONFIRMED" in r.stdout else f"{SHOPEE_UNCONFIRMED_NOTE} · หยุดหลังกดโพสต์: {lines[-1] if lines else r.returncode}")
                   + (f" · จอ: {words}" if words else ""))
        elif "PHONE_IN_USE" in r.stdout and "JOB_END" not in r.stdout:
            app = (re.search(r"PHONE_IN_USE ([\w.]+)", r.stdout) or [None, "?"])[1]  # the package name only, never the screen
            report("QUEUED", f"มีคนใช้มือถืออยู่ (แอป {app} อยู่หน้าจอ) ไม่ได้แตะหรือพิมพ์อะไรต่อ รอแล้วทำต่อเอง")
            log(f"web: someone is using {serial}, job {job['id'][:8]} goes back to the queue")
            return
        elif dropped_before_any_tap(r.stdout + "\n" + r.stderr) and "JOB_END" not in r.stdout:
            # Three posts of one round were marked failed this way while the cable link kept dropping. Put the job back
            # and stop here, so the worker can reconnect the phone (it never does while posts are running).
            report("QUEUED", "มือถือหลุดก่อนเริ่มโพสต์ รอมือถือกลับมาแล้วโพสต์ต่อเอง")
            log(f"web: phone {serial} dropped before the post began, job {job['id'][:8]} goes back to the queue")
            return
        else:
            report("FAILED", lines[-1] if lines else f"exit {r.returncode}")
        clear_gallery_now(serial)
        app_release()
        if i < len(jobs) - 1:
            time.sleep(random.uniform(60, 180))


COMMANDS = {"mode": cmd_mode, "check": cmd_check, "dump": cmd_dump, "meta-clip": cmd_meta_clip,
            "tiktok-post": cmd_tiktok_post, "fb-post": cmd_fb_post, "shopee-post": cmd_shopee_post, "shopee-delete": cmd_shopee_delete, "shopee-survey": cmd_shopee_survey, "tiktok-check": cmd_tiktok_check, "tiktok-delete": cmd_tiktok_delete, "ig-post": cmd_ig_post, "yt-post": cmd_yt_post, "devices": cmd_devices, "all": cmd_all, "assign": cmd_assign, "accounts": cmd_accounts, "post-as": cmd_post_as, "status": cmd_status,
            "web-sync": cmd_web_sync, "web-run": cmd_web_run}

if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8"); sys.stderr.reconfigure(encoding="utf-8")
    if "--device" in sys.argv:
        i = sys.argv.index("--device"); SERIAL = sys.argv[i + 1]; del sys.argv[i:i + 2]
    if "--account" in sys.argv:
        i = sys.argv.index("--account"); ACCOUNT = sys.argv[i + 1].lstrip("@"); del sys.argv[i:i + 2]
    if len(sys.argv) < 2 or sys.argv[1] not in COMMANDS:
        print(__doc__); sys.exit(1)
    reset_job_state()
    try:
        COMMANDS[sys.argv[1]](sys.argv[2:])
    finally:
        put_account_back()
        if sys.argv[1] in _POST_COMMANDS:
            end_on_home()
