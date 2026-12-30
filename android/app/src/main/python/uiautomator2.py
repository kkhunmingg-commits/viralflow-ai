"""A stand-in for the uiautomator2 package, inside the ViralFlow Phone app: the same calls phone_agent.py makes on the
laptop (d(text=...).click(), dump_hierarchy(), swipe, send_keys, ...), done by the app's own accessibility service.
So the laptop and the phone run one posting logic (29 Dec)."""
from __future__ import annotations

import html
import re
import time

from java import jclass

B = jclass("ai.viralflow.phone.Bridge")
_NODE = re.compile(r"<node ([^>]*)>")
_ATTR = re.compile(r'([\w-]+)="([^"]*)"')
_BOX = re.compile(r"\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]")


def connect(serial: str = "") -> "Device":
    return Device()


def _nodes(xml: str) -> list[dict]:
    out = []
    for m in _NODE.finditer(xml):
        a = {k: html.unescape(v) for k, v in _ATTR.findall(m.group(1))}
        b = _BOX.match(a.get("bounds", ""))
        if b:
            a["_box"] = tuple(map(int, b.groups()))
            out.append(a)
    return out


def _match(n: dict, kw: dict) -> bool:
    t, d, c, rid, pkg = n.get("text", ""), n.get("content-desc", ""), n.get("class", ""), n.get("resource-id", ""), n.get("package", "")
    for k, v in kw.items():
        if k == "instance":
            continue
        ok = {
            "text": lambda: t == v, "textContains": lambda: v in t, "textStartsWith": lambda: t.startswith(v),
            "textMatches": lambda: re.fullmatch(v, t, re.S) is not None,
            "description": lambda: d == v, "descriptionContains": lambda: v in d, "descriptionStartsWith": lambda: d.startswith(v),
            "descriptionMatches": lambda: re.fullmatch(v, d, re.S) is not None,
            "className": lambda: c == v, "classNameMatches": lambda: re.fullmatch(v, c) is not None,
            "resourceId": lambda: rid == v, "resourceIdMatches": lambda: re.fullmatch(v, rid) is not None,
            "packageName": lambda: pkg == v,
            "clickable": lambda: (n.get("clickable") == "true") == bool(v), "checkable": lambda: (n.get("checkable") == "true") == bool(v),
            "checked": lambda: (n.get("checked") == "true") == bool(v), "selected": lambda: (n.get("selected") == "true") == bool(v),
            "enabled": lambda: (n.get("enabled") == "true") == bool(v), "focused": lambda: (n.get("focused") == "true") == bool(v),
            "scrollable": lambda: (n.get("scrollable") == "true") == bool(v),
        }.get(k)
        if ok is None or not ok():
            return False
    return True


class _Exists:
    """`sel.exists` reads as a bool and can also be called with a timeout, as in uiautomator2."""
    def __init__(self, sel): self.sel = sel
    def __bool__(self): return bool(self.sel._find())
    def __call__(self, timeout: float = 0): return self.sel.wait(timeout=timeout) if timeout else bool(self)


COVERED_AT: int | None = None
_UNSURE_SEEN = 0.0


def _wait_uncovered(x: int, y: int, wait: float = 8.0) -> bool:
    """30 Dec: a dropped-down notification or another app's window over the point: wait for it to go away (never tap,
    open or swipe it). True when it was covered and has gone, so the caller reads the screen again. Raises a plain
    Thai reason when it stays; its words are never written anywhere."""
    got = str(B.coverAt(int(x), int(y)) or "")
    if not got:
        return False
    kind, why, win = (got.split("|", 2) + ["", ""])[:3]
    print(f"รอ: {why} (ไม่แตะ ไม่ปัด) · {win}", flush=True)
    if kind == "UNSURE":
        global _UNSURE_SEEN
        if _UNSURE_SEEN and time.time() - _UNSURE_SEEN < 30:
            return False  # already waited once for this unknown window: go on
        _UNSURE_SEEN = time.time()
        # 30 Dec: a window whose owner can't be read: wait once, then ordinary buttons go on (a final post button
        # is still refused by the app's guard).
        end = time.time() + 4
        while time.time() < end and str(B.coverAt(int(x), int(y)) or ""):
            time.sleep(0.5)
        print("ไม่แน่ใจว่าบังจริง รอแล้ว 1 ครั้ง กดต่อ (ปุ่มโพสต์ไม่กด)", flush=True)
        return True
    end = time.time() + wait
    while time.time() < end:
        time.sleep(0.5)
        got = str(B.coverAt(int(x), int(y)) or "")
        if not got.startswith("COVER|"):
            time.sleep(0.4)
            return True
    global COVERED_AT
    COVERED_AT = int(B.actions())  # how many presses had been sent when this one was given up (nothing sent for it)
    raise RuntimeError(f"COVERED: {why} นานเกิน {wait:.0f} วินาที จึงไม่แตะต่อ")


def _keyboard() -> tuple | None:
    """The keyboard's box (l, t, r, b, package), or None when it isn't up."""
    k = list(B.keyboardRect() or [])
    return (int(k[0]), int(k[1]), int(k[2]), int(k[3]), str(k[4])) if len(k) == 5 else None


def _on_keyboard(x: int, y: int) -> bool:
    k = _keyboard()
    return bool(k) and k[0] <= x < k[2] and k[1] <= y < k[3]


def hide_keyboard() -> bool:
    """Back only when the keyboard is really up (so Back can't leave the page); True once it has gone."""
    for _ in range(2):
        if not B.keyboardShown():
            return True
        B.key("back")
        end = time.time() + 2
        while time.time() < end:
            time.sleep(0.25)
            if not B.keyboardShown():
                time.sleep(0.3)
                return True
    return not B.keyboardShown()


def _maybe_notice(y: int) -> None:
    """Test option (practice jobs only, once): a drop-down notification right before a tap in the top 300 px."""
    if y < 300 and B.isPractice() and B.takeNoticeArm():
        print("ทดสอบ: ขึ้นแจ้งเตือนก่อนแตะด้านบน 1 ครั้ง", flush=True)
        B.showTestNotice(); time.sleep(1.5)


def _refused(e: Exception) -> bool:
    return "Refused" in type(e).__name__ or "Guard$Refused" in str(e) or "Guard.Refused" in str(e)


def _tap_judged(x: int, y: int, refind=None) -> None:
    """30 Dec: a tap the guard refuses is never made there. The page may still be settling (Instagram's Reels page,
    8 s after ถัดไป): wait a second, read the screen again, find the target again (or, for a bare position, only when
    the screen changed) and judge afresh, up to 3 times; then stop as before."""
    before = None
    for n in range(4):
        try:
            if not B.tap(x, y):
                raise RuntimeError(f"tap {x},{y} was not delivered")
            return
        except Exception as e:
            if not _refused(e) or n == 3:
                raise
            if "KEYBOARD:" in str(e) and refind is None:
                raise  # a bare position on the keyboard: refused, nothing to find again
            if "KEYBOARD:" in str(e):
                hide_keyboard()
            print(f"ไม่แตะ: {str(e).split(': ', 1)[-1][:200]} · ลองอ่านหน้าจอใหม่ ({n + 1}/3)", flush=True)
            if before is None:
                before = str(B.dumpXml())
            time.sleep(1.0)
            if refind is not None:
                found = refind()
                if found is None:
                    raise
                x, y = found
            else:
                now = str(B.dumpXml())
                if now == before:
                    raise  # a bare position on an unchanged screen: judged once only
                before = now
            _wait_uncovered(x, y)


class Selector:
    def __init__(self, dev: "Device", kw: dict, index: int | None = None):
        self.dev, self.kw, self.index = dev, kw, kw.get("instance", index)

    def _all(self) -> list[dict]:
        return [n for n in _nodes(self.dev.dump_hierarchy()) if _match(n, self.kw)]

    def _find(self) -> dict | None:
        found = self._all()
        i = self.index or 0
        return found[i] if len(found) > i else None

    @property
    def exists(self): return _Exists(self)

    @property
    def count(self) -> int: return len(self._all())

    def __len__(self): return self.count

    def __getitem__(self, i: int) -> "Selector": return Selector(self.dev, {k: v for k, v in self.kw.items() if k != "instance"}, i)

    def wait(self, timeout: float = 10, exists: bool = True) -> bool:
        end = time.time() + (timeout or 0)
        while True:
            if bool(self._find()) == exists:
                return True
            if time.time() >= end:
                return False
            time.sleep(0.5)

    def wait_gone(self, timeout: float = 10) -> bool: return self.wait(timeout, exists=False)

    @property
    def info(self) -> dict:
        n = self._find()
        if not n:
            raise UiObjectNotFoundError(str(self.kw))
        l, t, r, b = n["_box"]
        return {"text": n.get("text", ""), "contentDescription": n.get("content-desc", ""), "className": n.get("class", ""),
                "resourceName": n.get("resource-id", ""), "packageName": n.get("package", ""),
                "bounds": {"left": l, "top": t, "right": r, "bottom": b}, "visibleBounds": {"left": l, "top": t, "right": r, "bottom": b},
                "clickable": n.get("clickable") == "true", "checked": n.get("checked") == "true", "selected": n.get("selected") == "true",
                "enabled": n.get("enabled") == "true", "focused": n.get("focused") == "true"}

    def get_text(self) -> str: return self.info["text"]

    def center(self) -> tuple[int, int]:
        b = self.info["bounds"]
        return (b["left"] + b["right"]) // 2, (b["top"] + b["bottom"]) // 2

    def _fresh_center(self) -> tuple[int, int]:
        """The target's centre; when something covered it, found again on a fresh screen after it went away.
        30 Dec: a target Android says isn't visible to the user, or one lying under the keyboard (TikTok's
        edit_anchor_add_button), is never tapped: the keyboard is hidden and the target found again, a few times."""
        for n in range(4):
            node = self._find()
            if not node:
                raise UiObjectNotFoundError(str(self.kw))
            l, t, r, b = node["_box"]
            cx, cy = (l + r) // 2, (t + b) // 2
            k = _keyboard()
            mine = bool(k) and node.get("package", "") == k[4]
            under = bool(k) and not mine and k[0] <= cx < k[2] and k[1] <= cy < k[3]
            if node.get("visible-to-user") != "false" and not under:
                break
            if n == 3:
                raise UiObjectNotFoundError(f"ปุ่มมองไม่เห็นบนจอ (อยู่ใต้คีย์บอร์ดหรือถูกบัง) ไม่แตะ: {self.kw}")
            print(f"ปุ่มยังมองไม่เห็นบนจอ{' (อยู่ใต้คีย์บอร์ด)' if under else ''} ซ่อนคีย์บอร์ดแล้วหาใหม่ ({n + 1}/3)", flush=True)
            if k and not mine:
                hide_keyboard()
            time.sleep(1.0)
            self.wait(2)
        _maybe_notice(cy)
        x, y = self.center()
        for _ in range(3):
            if not _wait_uncovered(x, y):
                return x, y
            if not self.wait(3):
                raise UiObjectNotFoundError(str(self.kw))
            x, y = self.center()
        return x, y

    def _refind(self):
        return self._fresh_center() if self.wait(2) else None

    def click(self, timeout: float | None = None, offset=None) -> None:
        if not self.wait(timeout if timeout is not None else self.dev.wait_s):
            raise UiObjectNotFoundError(str(self.kw))
        self._tap()

    def _tap(self) -> None:
        x, y = self._fresh_center()
        k = _keyboard()
        n = self._find()
        if k and n and n.get("package", "") == k[4]:
            B.tapKeyboard(x, y); return  # a key of the keyboard itself, meant for it
        _tap_judged(x, y, refind=self._refind)

    def click_exists(self, timeout: float = 0) -> bool:
        if not self.wait(timeout):
            return False
        self._tap(); return True

    def long_click(self, duration: float = 0.8) -> None:
        x, y = self._fresh_center(); B.swipe(x, y, x, y, int(duration * 1000))

    def set_text(self, text: str) -> None:
        self.click(); time.sleep(0.4); B.typeText(text, True)

    def clear_text(self) -> None:
        self.click(); time.sleep(0.4); B.typeText("", True)


class UiObjectNotFoundError(Exception):
    pass


class _Shell:
    def __init__(self, output: str): self.output, self.exit_code = output, 0


class _Uia:
    def start(self): pass
    def stop(self): pass


class Device:
    wait_s = 8.0
    uiautomator = _Uia()

    def __call__(self, **kw) -> Selector: return Selector(self, kw)

    def implicitly_wait(self, s: float) -> None: self.wait_s = float(s)

    def dump_hierarchy(self, *a, **k) -> str: return str(B.dumpXml())

    def window_size(self) -> tuple[int, int]:
        s = B.size(); return int(s[0]), int(s[1])

    def _xy(self, x, y):
        if 0 <= x < 1 and 0 <= y < 1:  # uiautomator2 reads numbers below 1 as parts of the screen
            w, h = self.window_size(); return int(x * w), int(y * h)
        return int(x), int(y)

    def click(self, x, y) -> None:
        x, y = self._xy(x, y)
        _maybe_notice(y)
        _wait_uncovered(x, y)
        _tap_judged(x, y)

    def double_click(self, x, y, duration: float = 0.1) -> None:
        self.click(x, y); time.sleep(duration); self.click(x, y)

    def long_click(self, x, y, duration: float = 0.8) -> None:
        x, y = self._xy(x, y); _wait_uncovered(x, y); B.swipe(x, y, x, y, int(duration * 1000))

    def swipe(self, fx, fy, tx, ty, duration: float = 0.3, steps=None) -> None:
        fx, fy = self._xy(fx, fy); tx, ty = self._xy(tx, ty)
        _wait_uncovered(fx, fy)
        B.swipe(fx, fy, tx, ty, max(60, int((duration or 0.3) * 1000)))
        time.sleep((duration or 0.3) + 0.2)

    def drag(self, sx, sy, ex, ey, duration: float = 0.5) -> None: self.swipe(sx, sy, ex, ey, duration)

    # 30 Dec: every key phone_agent presses, and a loud failure for any other (so gaps show in one run, not one per run).
    _KEYS = {"back", "home", "enter", "search", "recent", "app_switch", "wakeup", "power", "3", "4", "66", "224"}

    def press(self, key) -> bool:
        k = str(key).lower()
        if k in ("279", "paste"):  # KEYCODE_PASTE: what phone_agent put on the clipboard goes into the focused box
            if not B.paste():
                raise RuntimeError("ViralFlow Phone: วางข้อความ (paste) ไม่ได้ ไม่มีช่องพิมพ์ที่เลือกอยู่")
            return True
        if k not in self._KEYS:
            raise RuntimeError(f"ViralFlow Phone: ยังไม่รองรับปุ่ม {key}")
        return bool(B.key({"3": "home", "4": "back", "66": "enter", "224": "wakeup"}.get(k, k)))

    def send_keys(self, text: str, clear: bool = False) -> None:
        if not B.typeText(text, bool(clear)):
            raise RuntimeError("no text box has the focus")

    def app_start(self, package_name: str, activity: str | None = None, stop: bool = False, **kw) -> None:
        """30 Dec: Android holds app launches for up to 5 s after Home, and ColorOS can drop one. The launch is
        tried for about 8 s until the app is really in front, each try in the log. It returns once the result is known
        and never raises for a slow app: phone_agent (194) then checks the front itself and starts again up to 3 times."""
        t0 = time.time()
        for n in range(1, 5):
            if not B.startApp(package_name, bool(stop) and n == 1):
                raise RuntimeError(f"cannot open {package_name} (not installed)")
            while time.time() - t0 < 2.2 * n:
                time.sleep(0.4)
                if str(B.currentPackage() or "") == package_name:
                    print(f"open {package_name}: in front after try {n} ({time.time() - t0:.1f} s)", flush=True)
                    return
            print(f"open {package_name}: try {n} not in front yet (front: {B.currentPackage() or '-'})", flush=True)
            if time.time() - t0 > 8:
                break
        print(f"open {package_name}: not in front after {time.time() - t0:.0f} s, left to phone_agent's check", flush=True)

    def app_stop(self, package_name: str) -> None:
        """30 Dec: an app can't force-stop another. Back until the app (e.g. TikTok's composer) is no longer in front,
        then Home. phone_agent has already chosen ทิ้ง (discard) before this, so no draft is kept."""
        for _ in range(5):
            if str(B.currentPackage() or "") != package_name:
                break
            B.key("back"); time.sleep(0.9)
        B.key("home")

    def app_current(self) -> dict:
        # 30 Dec: ViralFlow Phone's own screen is never "someone using the phone", at any point of a job.
        pkg = str(B.currentPackage() or "")
        return {"package": "" if pkg == "ai.viralflow.phone" else pkg, "activity": ""}

    def app_list(self, *a) -> list[str]: return [str(p) for p in B.installedApps()]

    def app_info(self, package_name: str) -> dict: return {"packageName": package_name}

    def screen_on(self) -> None: B.wake()

    def screen_off(self) -> None: pass

    def unlock(self) -> None: B.wake()

    def screenshot(self, filename: str | None = None, format: str = "pillow"):
        path = filename or str(B.tempPath("shot.png"))
        if not B.screenshot(path):
            raise RuntimeError(f"the screen picture failed (Android codes {B.shotErrors() or '-'}, 4 tries)")
        if B.shotErrors():
            print(f"screen picture: taken after Android refused it first (codes {B.shotErrors()})", flush=True)
        if filename:
            return filename
        from PIL import Image
        img = Image.open(path); img.load(); return img

    @property
    def clipboard(self) -> str: return str(B.getClipboard() or "")

    def set_clipboard(self, text: str, label=None) -> None: B.setClipboard(text)

    def shell(self, cmd, timeout=60) -> _Shell:
        c = cmd if isinstance(cmd, str) else " ".join(cmd)
        if "input_method" in c:
            return _Shell("mInputShown=true" if B.keyboardShown() else "mInputShown=false")
        raise RuntimeError(f"ViralFlow Phone: ยังไม่รองรับคำสั่ง shell '{c[:60]}'")

    @property
    def info(self) -> dict:
        w, h = self.window_size(); return {"displayWidth": w, "displayHeight": h, "screenOn": bool(B.screenOn()), "currentPackageName": self.app_current()["package"]}

    @property
    def device_info(self) -> dict:
        i = B.deviceInfo(); return {"brand": str(i[0]), "model": str(i[1]), "sdk": int(i[2]), "version": str(i[3])}

    @property
    def serial(self) -> str: return "phone"

    def show_float_window(self, show: bool = True) -> None: pass

    def reset_uiautomator(self, *a) -> None: pass

    def mkdir(self, *a, **k) -> None: pass


UiObject = Selector  # phone_agent wraps UiObject.set_text and friends for its front-app check
