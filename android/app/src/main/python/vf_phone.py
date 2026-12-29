"""ViralFlow Phone: runs workers/phone-usb/phone_agent.py inside the app (29 Dec). Everything the laptop did over adb is
done here by the app itself: taps and reading the screen (uiautomator2 stand-in), the gallery, opening links."""
from __future__ import annotations

import io
import json
import shlex
import sys
import traceback

from java import jclass

B = jclass("ai.viralflow.phone.Bridge")
_pa = None
_KEYS = {"KEYCODE_HOME": "home", "KEYCODE_BACK": "back", "KEYCODE_ENTER": "enter", "KEYCODE_WAKEUP": "wakeup",
         "KEYCODE_APP_SWITCH": "recent", "3": "home", "4": "back", "66": "enter", "224": "wakeup"}


def adb(*args: str, check: bool = False) -> str:
    """The laptop's adb commands, done by the phone itself where Android lets an app do so; the rest answer empty."""
    a = list(args)
    if a[:1] == ["-s"]:
        a = a[2:]
    if a and a[0] == "devices":
        return "List of devices attached\nphone\tdevice product:phone model:%s\n" % B.deviceInfo()[1]
    if a and a[0] == "push":
        return str(B.saveVideoToGallery(a[1], a[2].rsplit("/", 1)[-1]))
    if a and a[0] == "pull":
        if not B.copyMedia(a[1], a[2]) and check:
            raise RuntimeError(f"could not copy {a[1]}")
        return ""
    if a and a[0] == "shell":
        words = shlex.split(" ".join(a[1:])) if len(a) == 2 else a[1:]
        if words[:2] == ["input", "keyevent"]:
            B.key(_KEYS.get(words[2], words[2].lower())); return ""
        if words[:2] == ["input", "tap"]:
            B.tap(int(float(words[2])), int(float(words[3]))); return ""
        if words[:2] == ["dumpsys", "power"]:
            return "mWakefulness=Awake" if B.screenOn() else "mWakefulness=Asleep"
        if words[:2] == ["dumpsys", "input_method"]:
            return "mInputShown=true" if B.keyboardShown() else "mInputShown=false"
        if words[:2] == ["am", "start"] and "-d" in words:
            link = words[words.index("-d") + 1]
            pkg = words[words.index("-p") + 1] if "-p" in words else (words[-1] if "." in words[-1] and "/" not in words[-1] else "")
            B.viewUrl(link, pkg); return ""
        if words[:1] == ["getprop"]:
            return str(B.deviceInfo()[3])
    return ""  # statusbar, appops, force-stop, locale, mkdir, touch, media scan: not needed or not allowed for an app


def agent():
    """phone_agent, loaded once and pointed at the phone itself."""
    global _pa
    if _pa is None:
        import phone_agent as pa
        pa.adb = adb
        pa.SERIAL = "phone"
        pa.list_serials = lambda: ["phone"]
        pa.force_thai_apps = lambda: None          # needs adb; the customer sets the apps to Thai once instead
        pa.keep_awake_on_usb = lambda serial: None
        pa.newest_phone_video = lambda since: (str(B.newestVideoSince(int(since))) or None)
        pa.push_to_gallery = lambda video: str(B.saveVideoToGallery(str(video), pa.gallery_name(video)))
        pa.clear_old_gallery = lambda: B.deleteOurVideos(120)
        pa.clear_gallery_now = lambda serial: B.deleteOurVideos(0)
        try:
            pa.MODE_FILE.write_text(json.dumps({"mode": "phone"}), encoding="utf-8")
        except Exception:
            pass
        _pa = pa
    return _pa


class _Say(io.TextIOBase):
    def __init__(self, say): self.say, self.buf = say, ""
    def write(self, s):
        self.buf += s
        while "\n" in self.buf:
            line, self.buf = self.buf.split("\n", 1)
            if line.strip():
                self.say.say(line)
        return len(s)


def run(argv, say) -> int:
    """Run one phone_agent command (as on the laptop, e.g. ["check"]); its printout goes to `say`. 0 = done."""
    argv = [str(x) for x in argv]
    out, err = sys.stdout, sys.stderr
    sys.stdout = sys.stderr = _Say(say)
    try:
        pa = agent()
        if argv[0] not in pa.COMMANDS:
            print(f"ไม่มีคำสั่ง {argv[0]}"); return 2
        pa.COMMANDS[argv[0]](argv[1:])
        return 0
    except SystemExit as e:
        if e.code not in (None, 0):
            print(str(e.code))
        return 0 if e.code in (None, 0) else 1
    except Exception:
        print(traceback.format_exc()[-1500:]); return 1
    finally:
        sys.stdout.flush()
        sys.stdout, sys.stderr = out, err
