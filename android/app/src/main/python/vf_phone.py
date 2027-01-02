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
            import uiautomator2 as _u2
            x, y = int(float(words[2])), int(float(words[3]))
            _u2._wait_uncovered(x, y); B.tap(x, y); return ""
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
        # Not needed inside the app (its own files, or the app does it another way): answered empty on purpose.
        if words[:1] in (["mkdir"], ["touch"], ["stat"]) or words[:2] in (["wm", "dismiss-keyguard"], ["dumpsys", "activity"]) \
                or (words[:2] == ["am", "broadcast"] and "MEDIA_SCANNER_SCAN_FILE" in " ".join(words)) or words[:2] == ["cmd", "locale"] \
                or (words[:1] == ["find"] and "/DCIM/ViralFlow" in " ".join(words)):
            return ""
        # 30 Dec: other apps' settings are not ours to change (appops, force-stop): never done from the app.
        raise RuntimeError(f"ViralFlow Phone: ไม่ทำคำสั่ง adb '{' '.join(words)[:60]}' ในแอป")
    raise RuntimeError(f"ViralFlow Phone: ไม่ทำคำสั่ง adb '{' '.join(a)[:60]}' ในแอป")


_UPD = {"key": "", "rev": ""}  # the central-update copy in use ("" = the bundled one)


def _upd_dir() -> Path:
    return Path(str(B.filesDir())) / "agent-update"


def _switch_in() -> None:
    """31 Dec (central update, off by default): a staged, verified copy becomes the active one only here, at the start of
    a check round, when no job runs (the round holds the app's job lock); the copy it replaces is kept as the last good."""
    global _pa
    d = _upd_dir()
    st, sj = d / "staged.py", d / "staged.json"
    if not (st.is_file() and sj.is_file()):
        return
    try:
        if (d / "active.py").is_file() and not B.agentBad(_key_of(d / "active.json")):
            (d / "active.py").replace(d / "good.py"); (d / "active.json").replace(d / "good.json")
        st.replace(d / "active.py"); sj.replace(d / "active.json")
        _pa = None  # loaded again below, before any job
        print("ใช้ตัวโพสต์ที่อัปเดตจากส่วนกลางตั้งแต่รอบนี้")
    except Exception as e:
        print(f"สลับตัวโพสต์ไม่สำเร็จ ({str(e)[:80]}) ใช้ตัวเดิม")


def _key_of(manifest: Path) -> str:
    try:
        m = json.loads(manifest.read_text(encoding="utf-8"))
        return f"{m.get('rev')}:{m.get('sha256')}"
    except Exception:
        return ""


def _load_agent():
    """The bundled phone_agent, or with the central update switched on the active copy, else the last good one. A copy
    that fails to load is marked bad and the next one is tried; the bundled copy is always the last fallback."""
    import importlib.util
    _UPD.update(key="", rev="")
    if B.agentUpdates():
        d = _upd_dir()
        for name in ("active", "good"):
            f, mf = d / f"{name}.py", d / f"{name}.json"
            key = _key_of(mf)
            if not f.is_file() or not key or B.agentBad(key):
                continue
            try:
                spec = importlib.util.spec_from_file_location("phone_agent", f)
                mod = importlib.util.module_from_spec(spec)
                sys.modules["phone_agent"] = mod
                spec.loader.exec_module(mod)
                _UPD.update(key=key, rev=key.split(":")[0])
                print(f"ตัวโพสต์: rev {_UPD['rev']} จากส่วนกลาง ({name})")
                return mod
            except Exception as e:
                sys.modules.pop("phone_agent", None)
                B.agentMarkBad(key)
                print(f"ตัวโพสต์ rev {key.split(':')[0]} โหลดไม่ได้ ({str(e)[:80]}) ไม่ใช้อีก กลับไปใช้ตัวก่อน")
    m = sys.modules.get("phone_agent")
    if m is not None and getattr(m, "__file__", "") and Path(m.__file__).parent != Path(__file__).parent:
        sys.modules.pop("phone_agent", None)  # a central copy was loaded before: back to the bundled one
    import phone_agent as pa
    return pa


def _job_health(text: str) -> None:
    """2 jobs in a row ending with an unexpected error on a central copy: it is marked bad, and the next round loads the
    last good copy (or the bundled one)."""
    global _pa
    if not _UPD["key"]:
        return
    c = conf()
    if "unexpected error" in text or "Traceback (most recent call last)" in text:
        c["agentErrors"] = int(c.get("agentErrors") or 0) + 1
    else:
        c["agentErrors"] = 0
    if c["agentErrors"] >= 2:
        B.agentMarkBad(_UPD["key"]); c["agentErrors"] = 0
        print(f"ตัวโพสต์ rev {_UPD['rev']} ผิดพลาด 2 งานติดกัน: ไม่ใช้อีก รอบหน้ากลับไปใช้ตัวก่อน")
        _pa = None
    _save(c)


def agent():
    """phone_agent, loaded once and pointed at the phone itself."""
    global _pa
    if _pa is None:
        try:  # every https call in phone_agent (e.g. a clip's signed link) checks certificates against certifi's list
            import os as _os, certifi as _c
            _os.environ.setdefault("SSL_CERT_FILE", _c.where())
        except Exception:
            pass
        pa = _load_agent()
        # 30 Dec: phone_agent keeps its files (post-ledger.json with the daily limits, devices.json with the account
        # names it read, logs) in out/ beside itself. Inside the app that folder is replaced on every update, so it is
        # moved to the app's own files, which survive restarts and updates. Files from an older build are copied once.
        import shutil as _sh
        keep = Path(str(B.filesDir())) / "agent-out"
        old = Path(pa.OUT)
        if old.resolve() != keep.resolve():
            keep.mkdir(parents=True, exist_ok=True)
            for name in ("post-ledger.json", "devices.json", "web-state.json", "web-sync-sent.json"):
                if (old / name).is_file() and not (keep / name).exists():
                    try:
                        _sh.copy2(old / name, keep / name)
                    except Exception:
                        pass
            pa.OUT = keep
            for var, sub in (("CLIPS", "clips"), ("DUMPS", "dumps"), ("LOGS", "logs"), ("LEDGER", "post-ledger.json"),
                             ("DEVICES_FILE", "devices.json"), ("WEB_STATE", "web-state.json"),
                             ("WEB_SENT", "web-sync-sent.json"), ("WEB_CLIPS", "web-clips")):
                if hasattr(pa, var):
                    setattr(pa, var, keep / sub)
            for d in (pa.CLIPS, pa.DUMPS, pa.LOGS):
                d.mkdir(parents=True, exist_ok=True)
        pa.adb = adb
        pa.SERIAL = "phone"
        pa.list_serials = lambda: ["phone"]
        pa.force_thai_apps = lambda: None          # needs adb; the customer sets the apps to Thai once instead
        pa.keep_awake_on_usb = lambda serial: None
        pa.newest_phone_video = lambda since: (str(B.newestVideoSince(int(since))) or None)
        pa.push_to_gallery = lambda video: str(B.saveVideoToGallery(str(video), pa.gallery_name(video)))
        pa.clear_old_gallery = lambda: B.deleteOurVideos(120)
        pa.clear_gallery_now = lambda serial: B.deleteOurVideos(0)
        # 30 Dec: customers' other apps are not ours to change: no switching off their floating windows or
        # picture-in-picture from the app. The shade is closed and the job goes on.
        pa.close_pip = lambda *a, **k: None
        pa.clear_phone_screen = lambda d: None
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


# ---- Web jobs (29 Dec). Server contract from the server thread: pair once with a code, then a phone token that sees only
# this phone's jobs. Polling is NOT turned on here: the app asks once per button press until Lucky approves polling.

import re
import os
import subprocess
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

_TRY_NEXT = {401, 402, 403, 429}
# 30 Dec: only ViralFlow's own addresses, never one a link or a page names (the app also refuses plain http except localhost).
CLOUD = "https://nbtshqmtspgzrfzkqjxx.supabase.co/functions/v1/phone"  # 2 Jan: the phone calls without PC Luck (Supabase Edge Function)
OURS = {CLOUD, "https://viralflow-ai-ivory.vercel.app", "https://luck.tail831301.ts.net", "http://localhost:3000", "http://127.0.0.1:3000"}


def _ours(a: str) -> bool:
    return a.strip().rstrip("/") in OURS


def _conf_path() -> Path:
    return Path(str(B.filesDir())) / "server.json"


def conf() -> dict:
    p = _conf_path()
    c = json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}
    if not c.get("serial"):
        c["serial"] = "app-" + uuid.uuid4().hex[:16]  # made once, kept: the server knows this phone by it
        p.write_text(json.dumps(c), encoding="utf-8")
    return c


def _save(c: dict) -> None:
    _conf_path().write_text(json.dumps(c), encoding="utf-8")


class TokenRejected(RuntimeError):
    pass


_OWN_JOB = {"phone-job", "phone-clip", "phone-hold", "phone-file"}  # 403 there means "not this phone's job": final


def _agent_rev() -> str:
    if _UPD["rev"]:
        return _UPD["rev"]  # the central copy in use, so the web's live gates see the real revision
    try:
        return (Path(__file__).parent / "agent_rev.txt").read_text().strip()
    except Exception:
        return "0"


HOME_NAME = "https://luck.tail831301.ts.net"


def _tls():
    import ssl
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return ssl.create_default_context()


def _opener(base: str):
    """30 Dec (cable-free on home Wi-Fi): PC Luck's name is reached at its home IP (a setting), with the same name in TLS
    and in the Host header, so the certificate is checked as usual. Never plain http, never checks turned off."""
    import http.client
    import socket
    from urllib.parse import urlparse
    ip = conf().get("homeIp") or ""
    host = urlparse(base).hostname
    if not ip or base.rstrip("/") != HOME_NAME:
        return urllib.request.build_opener(urllib.request.HTTPSHandler(context=_tls()))
    ctx = _tls()

    class Conn(http.client.HTTPSConnection):
        def connect(self):
            sock = socket.create_connection((ip, 443), timeout=self.timeout)
            self.sock = ctx.wrap_socket(sock, server_hostname=host)

    class Handler(urllib.request.HTTPSHandler):
        def https_open(self, req):
            return self.do_open(lambda h, **kw: Conn(h, timeout=kw.get("timeout", 60)), req)

    return urllib.request.build_opener(Handler())


def _via(base: str) -> str:
    """Which way the website was reached, for the log (no address written)."""
    b = base.rstrip("/")
    if "localhost" in b or "127.0.0.1" in b:
        return "สาย USB"
    if b == HOME_NAME:
        return "Wi-Fi บ้าน (ตรงไปที่คอม)" if conf().get("homeIp") else "อินเทอร์เน็ต (ผ่านคอม)"
    return "เว็บหลัก"


def _power_word() -> str:
    return {"battery": "แบตเตอรี่", "usb": "เสียบสาย USB", "ac": "เสียบปลั๊กชาร์จ", "wireless": "ชาร์จไร้สาย"}.get(str(B.power()), "ไฟไม่ทราบ")


def _where(what: str) -> None:
    print(f"{what} · ต่อเว็บทาง: {_ROUND.get('via', '-')} · ไฟ: {_power_word()}", flush=True)


def _send(base: str, path: str, method: str, data: bytes | None, headers: dict, to=None) -> dict:
    """30 Dec: one request on its own connection, always closed afterwards (urllib left the TLS socket of the home
    Wi-Fi path open: "ResourceWarning: unclosed SSLSocket" in the log). Same checks as before: certificates against
    certifi, the home IP only for PC Luck's name with that name in TLS and the Host header, plain http only locally."""
    import http.client
    import socket
    from urllib.parse import urlparse
    u = urlparse(base.rstrip("/"))
    host, port = u.hostname or "", u.port
    ip = conf().get("homeIp") or ""
    if u.scheme == "http":
        if host not in ("localhost", "127.0.0.1"):
            raise RuntimeError("plain http is only for the cable")
        conn = http.client.HTTPConnection(host, port or 80, timeout=60)
    elif ip and base.rstrip("/") == HOME_NAME:
        ctx = _tls()

        class Conn(http.client.HTTPSConnection):
            def connect(self):
                raw = socket.create_connection((ip, 443), timeout=self.timeout)
                try:
                    self.sock = ctx.wrap_socket(raw, server_hostname=host)
                except Exception:
                    raw.close(); raise
        conn = Conn(host, 443, timeout=60)
    else:
        conn = http.client.HTTPSConnection(host, port or 443, timeout=60, context=_tls())
    try:
        conn.request(method, (u.path or "") + path, body=data, headers={**headers, "connection": "close"})
        r = conn.getresponse()
        if to is not None and r.status < 400:
            with open(to, "wb") as f:  # 30 Dec (keepClip): a file, streamed to disk
                while True:
                    chunk = r.read(1 << 16)
                    if not chunk:
                        break
                    f.write(chunk)
            return {}
        raw = r.read()
        if r.status >= 400:
            err = urllib.error.HTTPError(base + path, r.status, r.reason, r.headers, None)
            err.body = raw[:2000]  # 2 Jan: the server's word (e.g. PLAN_LIVE_CHANGED), for the plan screen
            raise err
        return json.loads(raw.decode() or "{}")
    finally:
        conn.close()


def _call(addresses: list[str], action: str, body: dict | None, token: str = "", to=None) -> dict:
    """One call, trying each address in order. 401, 402, 403, 429, 5xx and no answer mean try the next one."""
    last = None
    if token and CLOUD not in addresses:
        addresses = [CLOUD, *addresses]  # 2 Jan: asked first, the same token (kept in the database); not there yet: 404, next
    if conf().get("homeIp") and HOME_NAME not in addresses:
        addresses = [*addresses, HOME_NAME]  # the cable address refuses at once when unplugged; then home Wi-Fi
    for base in addresses:
        headers = {"content-type": "application/json", "user-agent": "viralflow-phone-app", "x-phone-agent": _agent_rev(), "x-phone-kinds": "metaClip,metaCheck,keepClip"}
        if token:
            headers["authorization"] = f"Bearer {token}"
        try:
            res = _send(base, f"/api/flow-worker/{action}", "POST" if body is not None else "GET",
                        json.dumps(body).encode() if body is not None else None, headers, to)
            _ROUND["via"] = _via(base)
            return res
        except urllib.error.HTTPError as e:
            last = e
            # 2 Jan: 404 = that address has no phone calls yet (the PC's copy has them, the website may not): the next one
            # is tried, except for a job of this phone, where 404 means the job is gone (the cloud address: always the next one,
            # since 404 there may mean the function is not deployed yet).
            own = action.split("?")[0] in _OWN_JOB
            if (e.code not in _TRY_NEXT and e.code < 500 and not (e.code == 404 and (not own or base == CLOUD))) or (e.code == 403 and own):
                raise
        except Exception as e:
            last = e
    if token and getattr(last, "code", None) == 401:
        raise TokenRejected("เว็บไม่รับรหัสของมือถือเครื่องนี้แล้ว: จับคู่ใหม่")
    raise RuntimeError(f"ติดต่อเว็บไม่ได้ทุกที่อยู่ ({getattr(last, 'code', None) or type(last).__name__})")


def paired() -> bool:
    c = conf()
    return bool(c.get("token") and c.get("addresses"))


def pair(code: str, address: str, say) -> bool:
    """Pair with the code shown on the ViralFlow web (8 characters, 10 minutes, one use)."""
    c = conf()
    try:  # the web's QR text: {"viralflow":1,"code":"…","addresses":["…"]}, pasted or scanned
        q = json.loads(code)
        code, address = q.get("code", ""), ",".join(q.get("addresses") or []) or address
    except Exception:
        pass
    addresses = [a.strip().rstrip("/") for a in (address or "").split(",") if a.strip()] or c.get("addresses") or []
    if any(not _ours(a) for a in addresses):
        say.say("ไม่จับคู่: ที่อยู่นี้ไม่ใช่ของ ViralFlow"); return False
    if not addresses:
        addresses = sorted(OURS, key=lambda a: not a.startswith("http:"))  # the cable address first: it answers or refuses at once
    try:
        r = _call(addresses, "phone-pair", {"code": code.strip().upper(), "serial": c["serial"], "model": str(B.deviceInfo()[1])})
    except Exception as e:
        say.say(f"จับคู่ไม่สำเร็จ: {e}"); return False
    if not r.get("token"):
        say.say("จับคู่ไม่สำเร็จ: รหัสผิดหรือหมดอายุ ขอรหัสใหม่จากหน้าเว็บ"); return False
    used = next(iter(addresses))
    c.update(token=r["token"], addresses=list(dict.fromkeys([*addresses, *[a.rstrip("/") for a in (r.get("addresses") or []) if _ours(a)]])))
    c["addresses"].remove(used); c["addresses"].insert(0, used)  # keep the address we paired on, tried first
    _save(c)
    c["account"] = r.get("account") or ""
    _save(c)
    say.say("✅ จับคู่กับเว็บ ViralFlow แล้ว" + (f" · บัญชี {c['account']}" if c["account"] else ""))
    return True


def unpair() -> None:
    c = conf(); c.pop("token", None); _save(c)


def plan_get() -> str:
    """2 Jan (no PC): the phone's own plan for the plan screen, read only while that screen is open."""
    return json.dumps(_web_call("phone-plan"))


def plan_do(body_json: str) -> str:
    """Start or stop this phone's own plan. A start carries live exactly as the screen read it from the server
    (choices.live) and showed it; the server refuses it (409 PLAN_LIVE_CHANGED) when the switch changed since."""
    body = json.loads(body_json)
    if body.get("do") not in ("start", "stop"):
        raise ValueError("do must be start or stop")
    if body["do"] == "start" and not isinstance(body.get("live"), bool):
        raise ValueError("live must be the switch the screen showed")
    try:
        return json.dumps(_web_call("phone-plan", body))
    except urllib.error.HTTPError as e:
        said = (getattr(e, "body", b"") or b"").decode("utf-8", "replace")
        if e.code == 409 and "PLAN_LIVE_CHANGED" in said:
            raise RuntimeError("สวิตช์โพสต์จริงของมือถือเครื่องนี้เพิ่งเปลี่ยน ดูหน้านี้อีกครั้งว่าแผนจะโพสต์จริงหรือซ้อม แล้วค่อยกดใหม่")
        if e.code == 409:
            raise RuntimeError("ระบบกำลังบันทึกแผนอยู่ รอสักครู่แล้วดูแผนก่อนกดใหม่")
        raise


def _web_call(action: str, body: dict | None = None) -> dict:
    c = conf()
    if not c.get("token"):
        raise RuntimeError("ยังไม่ได้จับคู่มือถือกับเว็บ")
    return _call(c["addresses"], action, body, c["token"])


class _Done:
    def __init__(self, code, out): self.returncode, self.stdout, self.stderr = code, out, ""


class _Sub:
    """phone_agent runs each job as `python phone_agent.py --device X --account Y cmd ...`. The app has no python
    program to start, so the job runs here in the same process; adb calls (no adb on a phone) answer empty."""
    TimeoutExpired = subprocess.TimeoutExpired
    CalledProcessError = subprocess.CalledProcessError
    PIPE, DEVNULL, STDOUT = subprocess.PIPE, subprocess.DEVNULL, subprocess.STDOUT

    def __getattr__(self, name):
        return getattr(subprocess, name)

    def run(self, cmd, *a, env=None, **k):
        pa = agent()
        cmd = [str(x) for x in cmd]
        if len(cmd) < 2 or not cmd[1].endswith("phone_agent.py"):
            return _Done(0, "")
        argv = cmd[2:]
        live_platform = ""
        if "--live" in argv and _ROUND.get("phoneLive"):
            # Only a posting command gets its final button; a live deletion gets ลบ (below), never the post button.
            live_platform = next((p for p, c in pa.PLATFORM_COMMANDS.items() if c in argv), "")
        if "--device" in argv:
            i = argv.index("--device"); del argv[i:i + 2]
        if "--account" in argv:
            i = argv.index("--account"); pa.ACCOUNT = argv[i + 1].lstrip("@"); del argv[i:i + 2]
        keep_env = {x: os.environ.get(x) for x in ("VF_PRODUCT", "VF_JOB_ID")}
        for x in keep_env:
            if env and x in env:
                os.environ[x] = env[x]
        out = sys.stdout

        jid_now = (env or {}).get("VF_JOB_ID") or os.environ.get("VF_JOB_ID") or ""

        class _Tee(io.StringIO):  # 30 Dec: each step reaches the log as it happens, not when the job ends
            def write(self, s):
                out.write(s)
                if jid_now and "--live" in argv:  # saved the moment it is printed, before the final share
                    if "POST_TAPPED" in s:
                        _ROUND["acts_at_tap"] = int(B.actions())
                        _mark_final(jid_now)
                    if "JOB_END: posted" in s:
                        _mark_final(jid_now, posted=True)
                return super().write(s)

        # 30 Dec: an earlier post still open (a job that crashed and couldn't be left) is left before a new job starts.
        if conf().get("openPost") and str(B.currentPackage() or "") == conf().get("openPost"):
            if _ROUND.get("screen_was_off"):  # nobody was using the phone: the screen was off when the round began
                _leave_post(pa, "งานก่อนหน้าค้างไว้")
            else:
                print("มีหน้าโพสต์ของงานก่อนค้างอยู่ แต่จอเปิดอยู่ (อาจมีคนใช้) ไม่แตะ งานนี้รอก่อน")
        buf = _Tee()
        import uiautomator2 as _u2
        _u2.COVERED_AT = None
        _ROUND["acts_at_tap"] = None
        sys.stdout = buf
        code = 0
        _ROUND["dumps"] = []
        B.jobAwake(True)
        out.write(f"เริ่มงาน {argv[0]} {jid_now[:8]} · ต่อเว็บทาง: {_ROUND.get('via', '-')} · ไฟ: {_power_word()}\n")
        prod = {}
        try:
            prod = json.loads((env or {}).get("VF_PRODUCT") or os.environ.get("VF_PRODUCT") or "{}")
        except Exception:
            pass
        dk = _delete_kind({"product": prod})
        B.setDeleting("real" if dk == "real" and "--live" in argv and _ROUND.get("phoneLive") else "look" if dk else "")
        B.setLive(live_platform)
        B.setPlatform(_platform_of(pa, argv))
        if hasattr(pa, "reset_job_state"):  # 31 Dec (agent 218): no state from the job before (the app runs all in one process)
            pa.reset_job_state()
        try:
            pa.COMMANDS[argv[0]](argv[1:])
        except SystemExit as e:
            code = 0 if e.code in (None, 0) else 1
            if code:
                print(str(e.code))
        except Exception:
            print(traceback.format_exc()[-800:]); code = 1
            try:
                _leave_post(pa, "งานหยุดเพราะเกิดข้อผิดพลาด", buf.getvalue(),
                            next((p for p, c in pa.PLATFORM_COMMANDS.items() if c in argv), ""))
            except Exception as e:
                print(f"ออกจากหน้าโพสต์ไม่สำเร็จ: {str(e)[:120]}")
        finally:
            if B.finalPresses() > 0 and os.environ.get("VF_JOB_ID"):
                _mark_final(os.environ["VF_JOB_ID"])
            B.setLive(""); B.setPlatform(""); B.setDeleting("")
            B.jobAwake(False)
            sys.stdout = out
            # 31 Dec: the command put the account back itself (post_command wrapper); then Home, as phone_agent's main does.
            if hasattr(pa, "end_on_home") and argv and argv[0] in getattr(pa, "_POST_COMMANDS", ()):
                try:
                    pa.end_on_home()
                except Exception as e:
                    print(f"end_on_home: {str(e)[:100]}")
            _home_after(pa, _platform_of(pa, argv))
            out.write(f"จบงาน {argv[0]} {jid_now[:8]} · ต่อเว็บทาง: {_ROUND.get('via', '-')} · ไฟ: {_power_word()}\n")
            for x, v in keep_env.items():
                if v is None:
                    os.environ.pop(x, None)
                else:
                    os.environ[x] = v
        text = buf.getvalue()
        _job_health(text)
        # 30 Dec: the final button covered by a notification. When the app gave that press up with nothing sent since
        # POST_TAPPED was printed, the post certainly did not go out: reported as not posted, never as "unconfirmed".
        at = _ROUND.get("acts_at_tap")
        if at is not None and _u2.COVERED_AT is not None and _u2.COVERED_AT == at and "JOB_END: posted" not in text:
            jid = jid_now
            text = "\n".join(l for l in text.splitlines() if "POST_TAPPED" not in l)
            text += "\nยังไม่ได้โพสต์: มีการแจ้งเตือนบังปุ่มโพสต์ แอปไม่ได้แตะปุ่มโพสต์เลย"
            code = code or 1
            if jid:
                c = conf()
                c["finalJobs"] = [j for j in (c.get("finalJobs") or []) if j != jid]
                (c.get("unreported") or {}).pop(jid, None)
                _save(c)
        # 30 Dec: once a job reached its end point (the post screen was seen, or it was held or done), nothing that
        # happens while cleaning up may put it back in the queue: "someone is using the phone" then only goes in the log.
        ended = any(e in n for n in _ROUND.get("dumps", []) for e in _END_DUMPS) or "DRY RUN" in text or "HELD:" in text
        if ended and "PHONE_IN_USE" in text and "POST_TAPPED" not in text:
            print("หมายเหตุ: มีแอปอื่นขึ้นมาตอนเก็บงาน งานนี้จบแล้ว ไม่กลับเข้าคิว")
            text = "\n".join(l for l in text.splitlines() if "PHONE_IN_USE" not in l)
            # Practice: it reached the post button, so it is done. A live job that was not tapped is never called posted:
            # it ends as failed (never queued again by this, never posted twice).
            if "--live" in argv:
                code = 1; text += "\nหยุดหลังถึงหน้าโพสต์ (ยังไม่กดโพสต์) มีแอปอื่นขึ้นมา"
            else:
                code = 0
        if code and "HELD:" in text and "งานซ้อม" in text:
            code = 0  # 30 Dec: the server holds every practice job at the post button: a finished practice, not a failure
        return _Done(code, text)


_ROUND = {"screen_was_off": False}


def _front(serial: str = "") -> str:
    """The app in front, for phone_agent's "someone is using the phone" check. 30 Dec: ViralFlow Phone itself doesn't
    count (its button or its service starts the round), and a screen that was off when the round began means nobody is
    using the phone. Any other app in front with the screen on still makes jobs wait."""
    if _ROUND["screen_was_off"]:
        return ""
    pkg = str(B.currentPackage() or "")
    if pkg == "ai.viralflow.phone":
        return ""
    # 30 Dec: an app the app itself left in front after its last clip or check job (home failed), with nobody touching the
    # phone since (no tap, typing or new page seen) and within 15 minutes, is not a person using it.
    own = conf().get("ownFront") or {}
    if pkg and own.get("pkg") == pkg and time.time() * 1000 - float(own.get("at") or 0) < 15 * 60_000 and not B.touchedSince(int(own.get("at") or 0)):
        print(f"{pkg} อยู่หน้าจอจากงานก่อนของแอปเอง ไม่มีคนแตะต่อ: ไม่นับว่ามีคนใช้ กดกลับหน้าโฮมแล้วทำงานต่อ")
        try:
            B.key("home"); time.sleep(1.5)
        except Exception:
            pass
        return ""
    return pkg


def _home_after(pa, platform: str) -> None:
    """31 Dec: after a phone_agent job, its own app left in front (YouTube on its feed, ...) goes Home, so the next job
    does not take it for a person using the phone. Another app in front is left alone."""
    own = set(pa.TIKTOK_PACKAGES) if platform == "tiktok" else {(getattr(pa, "POST_APPS", {}) or {}).get(platform) or ""}
    if platform in ("facebook", "instagram"):
        own.add("com.shopee.th")  # their jobs copy the product link in Shopee
    own.discard("")
    if (getattr(pa, "_ACCT", {}) or {}).get("in_use"):
        return  # the job found someone using the phone: nothing is pressed
    try:
        if str(B.currentPackage() or "") in own:
            _go_home("งาน " + platform)
    except Exception as e:
        print(f"กลับหน้าโฮมไม่สำเร็จ: {str(e)[:120]}")


def _go_home(what: str) -> None:
    """30 Dec: after every clip and check job, passed or failed: back to the home screen, and what was left in front is
    remembered as the app's own (see _front)."""
    try:
        pkg = str(B.currentPackage() or "")
        if pkg and pkg != "ai.viralflow.phone":
            c = conf(); c["ownFront"] = {"pkg": pkg, "at": int(time.time() * 1000)}; _save(c)
        B.key("home"); time.sleep(1.5)
        left = str(B.currentPackage() or "")
        print(f"จบ{what}: กดกลับหน้าโฮมแล้ว (หน้าจอตอนนี้: {left or '-'})")
    except Exception as e:
        print(f"กลับหน้าโฮมไม่สำเร็จ: {str(e)[:120]}")


_END_DUMPS = ("before-post", "before-share")
_POSTING_APPS = ("com.zhiliaoapp.musically", "com.ss.android.ugc.trill", "com.shopee.th", "com.facebook.katana",
                 "com.instagram.android", "com.google.android.youtube")


_APP_OF = {"tiktok": ("com.zhiliaoapp.musically", "com.ss.android.ugc.trill"), "shopee": ("com.shopee.th",),
           "facebook": ("com.facebook.katana",), "instagram": ("com.instagram.android",), "youtube": ("com.google.android.youtube",)}


def _leave_post(pa, why: str, text: str = "", platform: str = "") -> None:
    """30 Dec, last safety net: a job ended by an error with a posting app still in front (a filled-in post one tap from
    โพสต์). It is left the same way as a normal stop (Back and discard, never a draft), never by the post button: the
    guard refuses that in every mode. If it can't be left, it is noted, and the next job leaves it first."""
    pkg = str(B.currentPackage() or "")
    if pkg not in (_APP_OF.get(platform) or _POSTING_APPS):
        return  # only the job's own app; never another app in front
    # 30 Dec (199): the agent backs out itself after an error; the app acts only when it couldn't, and never once the
    # final button was pressed.
    if "POST_TAPPED" in text or "JOB_END: backing out" in text or "JOB_END: posted" in text or B.finalPresses() > 0:
        return
    print(f"ออกจากหน้าโพสต์ที่ค้างอยู่ ({why}) ไม่กดโพสต์", flush=True)
    try:
        import uiautomator2 as _u2
        pa.back_out(_u2.connect())
    except Exception as e:
        print(f"ออกจากหน้าโพสต์ไม่สำเร็จ: {str(e)[:120]}", flush=True)
    c = conf()
    left = str(B.currentPackage() or "")
    c["openPost"] = left if left in _POSTING_APPS else ""
    _save(c)


def _starts_ok(jid: str) -> bool:
    """30 Dec: a job is started at most twice by this phone, and never again once its final button was pressed."""
    c = conf()
    if jid in (c.get("finalJobs") or []):
        print(f"❌ งาน {jid[:8]} กดปุ่มโพสต์ไปแล้ว ไม่เริ่มซ้ำ"); return False
    starts = c.get("starts") or {}
    if starts.get(jid, 0) >= 2:
        print(f"❌ งาน {jid[:8]} เริ่มไปแล้ว 2 ครั้ง ไม่เริ่มอีก"); return False
    starts[jid] = starts.get(jid, 0) + 1
    c["starts"] = dict(list(starts.items())[-200:])
    _save(c)
    return True


def _mark_final(jid: str, posted: bool = False) -> None:
    """Saved at once (30 Dec): if the app is killed or loses the network after the final button, the job still never
    starts again, and its end is sent the next time the app asks for jobs."""
    c = conf()
    if jid not in (c.get("finalJobs") or []):
        c["finalJobs"] = [*(c.get("finalJobs") or [])[-200:], jid]
    ends = c.get("unreported") or {}
    if posted or jid not in ends:
        ends[jid] = "posted" if posted else "tapped"
    c["unreported"] = ends
    _save(c)


def _end_note(jid: str, state: str) -> dict:
    if state == "posted":
        return {"jobId": jid, "status": "POSTED", "note": "โพสต์จริงแล้ว · ⚠️ แอปถูกปิดหรือเน็ตหลุดหลังโพสต์ (ขั้นหลังโพสต์ไม่ครบ)"}
    note = getattr(agent(), "SHOPEE_UNCONFIRMED_NOTE", "กดโพสต์แล้ว ยืนยันไม่ได้ว่าโพสต์ออกไป (ไม่กดซ้ำ ไม่ลงแทนเอง)")
    return {"jobId": jid, "status": "FAILED", "note": f"{note} · แอปถูกปิดหรือเน็ตหลุดหลังกดโพสต์"}


def _send_unreported() -> None:
    """Ends of jobs whose final button was pressed but whose result never reached the web (app killed, no network)."""
    for jid, state in list((conf().get("unreported") or {}).items()):
        try:
            _web_call("phone-job", _end_note(jid, state))
            c = conf(); (c.get("unreported") or {}).pop(jid, None); _save(c)
            print(f"ส่งผลงาน {jid[:8]} ที่ค้างไว้ขึ้นเว็บแล้ว")
        except Exception as e:
            print(f"ส่งผลงาน {jid[:8]} ที่ค้างไว้ไม่ได้ ({e}) จะลองใหม่รอบหน้า")


def _guarded_web_call(action: str, body: dict | None = None) -> dict:
    """phone_agent's own web calls. Claiming a job (RUNNING) goes through the start limit first."""
    jid = str((body or {}).get("jobId") or "")
    if action == "phone-job" and body and body.get("status") == "RUNNING" and not _starts_ok(jid):
        state = (conf().get("unreported") or {}).get(jid) or ("tapped" if jid in (conf().get("finalJobs") or []) else "")
        try:
            _web_call("phone-job", _end_note(jid, state) if state else
                      {"jobId": jid, "status": "FAILED", "note": "มือถือไม่เริ่มงานนี้ซ้ำ (เริ่มไปแล้ว 2 ครั้ง)"})
        except Exception:
            pass
        return {"ok": False}
    if action == "phone-hold":
        # 30 Dec: phone_agent posts "as usual" when the hold check fails. In the app no answer, a 403 or a timeout
        # means hold: never press the final button.
        try:
            res = _web_call(action, body)
        except Exception as e:
            print(f"เช็คก่อนกดโพสต์ไม่ได้ ({type(e).__name__}) ไม่กดโพสต์")
            return {"hold": True, "why": "เช็คกับเว็บก่อนกดโพสต์ไม่ได้ จึงไม่กดโพสต์"}
        return res if isinstance(res, dict) and "hold" in res else {"hold": True, "why": "เว็บไม่ได้ตอบว่าให้โพสต์ จึงไม่กดโพสต์"}
    res = _web_call(action, body)
    if action == "phone-job" and body and body.get("status") not in ("RUNNING", None):
        c = conf()
        if jid in (c.get("unreported") or {}):
            c["unreported"].pop(jid, None); _save(c)
    return res


def _for_jobs(pa) -> None:
    pa.web_call = _guarded_web_call
    # 30 Dec: the scheduled-tile walk is in phone_agent itself from revision 204 (the app's own wrapper is dropped).
    if hasattr(pa, "_vf_real_walk"):
        pa.tiktok_grid_walk = pa._vf_real_walk
    real_dump = getattr(pa, "_vf_real_dump", pa.dump)
    pa._vf_real_dump = real_dump

    def dump(d, name, *a, **k):
        _ROUND.setdefault("dumps", []).append(str(name))
        return real_dump(d, name, *a, **k)
    pa.dump = dump
    real_snap = getattr(pa, "_vf_real_snap", pa.snap)
    pa._vf_real_snap = real_snap

    def snap(d, name, *a, **k):
        _ROUND.setdefault("dumps", []).append(str(name))
        return real_snap(d, name, *a, **k)
    pa.snap = snap
    pa.subprocess = _Sub()
    pa.find_phone = lambda owner, platform, account: "phone"   # the phone token only ever sees this phone's jobs
    pa.phone_front = _front
    pa.phone_idle_seconds = lambda serial: None
    pa.get_mode = lambda: "phone"
    pa.apply_web_accounts = lambda devices: None


def jobs_once(say) -> int:
    """Ask the web once for this phone's jobs and do them. Real posts stay off in this build: a job marked live is left
    queued (not claimed), for the PC or a later version. Returns how many jobs were taken."""
    out, err = sys.stdout, sys.stderr
    sys.stdout = sys.stderr = _Say(say)
    _ROUND["busy"] = False
    try:
        _switch_in()
        pa = agent(); _for_jobs(pa)
        _send_unreported()
        state = _web_call("phone-state")
        if state.get("register"):
            c = conf(); info = B.deviceInfo()
            _web_call("phone-devices", {"devices": [{"serial": c["serial"], "brand": str(info[0]), "model": str(info[1]), "connected": True}]})
            print("บอกเว็บว่ามีมือถือเครื่องนี้แล้ว: ใส่ชื่อบัญชีของเครื่องนี้ที่หน้าเว็บ /phones แล้วกดรับงานอีกครั้ง")
            return 0
        jobs = state.get("jobs") or []
        _ROUND["busy"] = bool(jobs)
        _where("เช็คงาน")
        # 30 Dec: the computer is driving this phone over the cable (its PC_JOB signal): nothing is started, all jobs wait.
        if B.pcBusy():
            if jobs:
                print(f"คอมกำลังทำงานกับมือถือเครื่องนี้: ปล่อยงาน {len(jobs)} งานไว้ในคิว รอคอมเสร็จก่อน")
            return 0
        # 30 Dec (a whole day without anyone): on battery under 20% nothing starts (a job cut off by an empty battery
        # could leave a post half done); the jobs wait in the queue until the phone is charging or above 20% again.
        lvl = int(B.battery())
        if jobs and str(B.power()) == "battery" and 0 <= lvl < 20:
            print(f"แบตเหลือ {lvl}% และไม่ได้ชาร์จ: ปล่อยงาน {len(jobs)} งานไว้ในคิว รอชาร์จหรือแบตเกิน 20%")
            return 0
        # 30 Dec (night test switch): 00:00-06:00 only practice and clip jobs; a live job waits for the morning.
        if B.night():
            nl = [j for j in jobs if j.get("live")]
            if nl:
                print(f"ช่วง 00:00-06:00 ไม่โพสต์จริง: ปล่อยงานโพสต์จริง {len(nl)} งานไว้ในคิว")
            jobs = [j for j in jobs if not j.get("live")]
        # 30 Dec (test switch): while on, clip and practice jobs wait in the queue until the phone runs on battery.
        # Live jobs are never held or touched by it.
        if B.unplugOnly() and str(B.power()) != "battery":
            held = [j for j in jobs if not j.get("live")]
            if held:
                print(f"สวิตช์ทดสอบเปิดอยู่: มือถือยังเสียบสาย/ชาร์จอยู่ ปล่อยงาน {len(held)} งานไว้ในคิว รอถอดสายก่อน")
            jobs = [j for j in jobs if j.get("live")]
            unplug_round = False
        else:
            unplug_round = bool(B.unplugOnly())
        if jobs:
            _ROUND["screen_was_off"] = not B.screenOn()
            B.wake()  # screen on and kept on for the round, swipe lock opened (cable-free runs)
        q = str(B.metaQuota())
        if q and any(j.get("kind") == "metaClip" for j in jobs):
            n = sum(1 for j in jobs if j.get("kind") == "metaClip")
            print(f"Meta AI โควต้าสร้างวิดีโอหมดถึง {q}: ปล่อยงานทำคลิป {n} งานไว้ในคิว (ตรวจซ้ำและโพสต์ทำต่อ)")
            jobs = [j for j in jobs if j.get("kind") != "metaClip"]
        kinds = ("keepClip", "metaClip", "metaCheck")
        clips = sorted((j for j in jobs if j.get("kind") in kinds), key=lambda j: kinds.index(j.get("kind")))
        jobs = [j for j in jobs if j.get("kind") not in kinds]
        for j in clips:
            _where(f"เริ่มงานคลิป {str(j.get('id'))[:8]}"); B.jobAwake(True)
            try:
                if j.get("kind") == "keepClip":
                    keep_job(j, say); continue
                (check_job if j.get("kind") == "metaCheck" else clip_job)(j, say)
            finally:
                if _ROUND.get("took"):
                    _go_home("งานตรวจซ้ำ" if j.get("kind") == "metaCheck" else "งานคลิป")
                _ROUND["took"] = False
                B.jobAwake(False); _where(f"จบงานคลิป {str(j.get('id'))[:8]}")
        if unplug_round and clips:
            B.setUnplugOnly(False); print("สวิตช์ทดสอบ (เริ่มเมื่อถอดสาย) ปิดเองแล้ว: รอบนี้รับงานตอนใช้แบตแล้ว")
        # 30 Dec: deletions are real even though they post nothing: not in this version either.
        # 30 Dec: a live job alone is not enough. The server's own switch for this phone ("phoneLive", set only after
        # Lucky's yes on the card) must say so too; without it a live job is an error and is left untouched.
        real = state.get("phoneLive") is True
        _ROUND["phoneLive"] = real
        if any(j.get("live") for j in jobs) and not real:
            print("❌ เว็บส่งงานโพสต์จริงมา แต่มือถือเครื่องนี้ยังไม่ได้เปิดโพสต์จริง: ไม่ทำงานนั้น")
        # 30 Dec: a real deletion needs the job marked live and phoneLive, like a post. A live post also needs the
        # server's counted product check (checkPassed, from the PC or a phone check that counts); without it, refused.
        left = []
        for j in jobs:
            kind = _delete_kind(j)
            if kind == "real" and not (j.get("live") and real):
                left.append((j, "งานลบจริงต้องเปิดโพสต์จริงก่อน"))
            elif j.get("live") and not real:
                left.append((j, "ยังไม่ได้เปิดโพสต์จริง"))
            elif j.get("live") and not kind and not _check_counts(j):
                left.append((j, "สินค้ายังไม่ผ่านการตรวจที่นับจริง"))
        jobs = [j for j in jobs if all(j is not x for x, _ in left)]
        for j, why in left:
            print(f"ปล่อยงาน {str(j.get('id'))[:8]} ไว้ในคิว: {why}")
        for j in list(jobs):
            if not (j.get("product") or {}).get("phoneClip"):
                continue
            path = _kept_clip(j)
            if path:
                j["localPath"] = path
                print(f"ใช้คลิปที่เก็บในเครื่อง ไม่ต้องโหลด ({Path(path).name})")
            elif j.get("live"):
                # 30 Dec: the web's link gives the library clip it was made from, another file than the one checked:
                # a real post of it is refused.
                # 30 Dec (server): reported FAILED, nothing posted; left queued it would come back every round.
                jobs.remove(j)
                why = "คลิปที่ทำบนมือถือไม่อยู่ในเครื่องหรือไม่ตรงกับที่ตรวจไว้ ไม่ได้โพสต์"
                print(f"งาน {str(j.get('id'))[:8]}: {why}")
                try:
                    _report({"jobId": j["id"], "status": "FAILED", "note": why})
                except Exception as e:
                    print(f"แจ้งเว็บไม่สำเร็จ: {str(e)[:120]}")
            else:
                print("⚠️ คลิปที่ทำบนมือถือไม่อยู่ในเครื่องหรือไม่ตรง: งานซ้อมนี้ใช้คลิปต้นฉบับจากเว็บแทน (คนละไฟล์กับที่ตรวจ)")
        if not jobs:
            return len(clips)
        if not jobs:
            if not clips:
                print("ไม่มีงานซ้อมหรืองานดูอย่างเดียวรออยู่")
            return len(clips)
        pa.WEB_STATE.parent.mkdir(parents=True, exist_ok=True)
        pa.WEB_STATE.write_text(json.dumps({"jobs": jobs}, ensure_ascii=False), encoding="utf-8")
        print(f"รับงาน {len(jobs)} งานจากเว็บ")
        B.setPractice(True)  # only practice and look-only jobs are left here; Post itself stays refused by the app
        try:
            pa.cmd_web_run([])
        finally:
            B.setPractice(False)
        if unplug_round:
            B.setUnplugOnly(False); print("สวิตช์ทดสอบ (เริ่มเมื่อถอดสาย) ปิดเองแล้ว: รอบนี้รับงานตอนใช้แบตแล้ว")
        return len(jobs) + len(clips)
    except TokenRejected as e:
        print(f"❌ {e}"); unpair(); return -1  # 30 Dec: stop asking with a dead token (each call is a database lookup)
    except Exception as e:
        print(f"รับงานไม่สำเร็จ: {e}"); return 0
    finally:
        if not _ROUND.get("busy"):
            try:  # 31 Dec: the central update is looked for only in a round with no job (off by default, every 6 h)
                bundled = int((Path(__file__).parent / "agent_rev.txt").read_text().strip() or 0)
                B.agentCheck(bundled, say)
            except Exception:
                pass
        _ROUND["screen_was_off"] = False
        _ROUND["phoneLive"] = False
        B.stayAwake(False)
        sys.stdout.flush()
        sys.stdout, sys.stderr = out, err



def _sha256(path: Path) -> str:
    import hashlib
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _kept_clip(job: dict) -> str:
    """30 Dec: a posting job made from this phone's own clip job uses the file kept on the phone (no download, no
    Supabase egress) when its size and sha256 match what the clip job reported; else "" (the link, as before)."""
    pc = (job.get("product") or {}).get("phoneClip") or {}
    jid = str(pc.get("jobId") or "")
    if not jid or "/" in jid or ".." in jid:
        return ""
    f = Path(str(B.filesDir())) / "clips" / f"{jid}.mp4"
    try:
        if f.is_file() and f.stat().st_size == int(pc.get("bytes") or -1) and _sha256(f) == str(pc.get("sha256") or ""):
            return str(f)
        if f.is_file():
            print(f"คลิปที่เก็บในเครื่อง ({jid[:8]}) ไม่ตรงกับที่เว็บบันทึกไว้ จะโหลดจากเว็บแทน")
    except Exception as e:
        print(f"อ่านคลิปที่เก็บในเครื่องไม่ได้ ({e}) จะโหลดจากเว็บแทน")
    return ""


def _platform_of(pa, argv: list) -> str:
    """The platform of a phone_agent command, deletions and looks included (tiktok-delete, shopee-delete, ...)."""
    for p, c in pa.PLATFORM_COMMANDS.items():
        if c in argv:
            return p
    if any(str(a).startswith("tiktok-") for a in argv):
        return "tiktok"
    if any(str(a).startswith("shopee-") for a in argv):
        return "shopee"
    return ""


def _check_counts(job: dict) -> bool:
    """A counted product check: the server's job.check {pass: true, by, at} (agreed 30 Dec), or product.checkPassed."""
    c = job.get("check") or {}
    return c.get("pass") is True or (job.get("product") or {}).get("checkPassed") is True


def _delete_kind(job: dict) -> str:
    """"" for a normal job; "look" for a look-only or menu-only deletion practice (nothing deleted); "real" for a
    deletion that presses ลบ."""
    p = job.get("product") or {}
    if "checkVideo" in p or "checkPost" in p:
        return "look"  # look-only profile checks (TikTok checkPost, Shopee checkVideo): nothing is deleted
    if "deleteTikTok" in p:
        d = p.get("deleteTikTok") or {}
        return "look" if (d.get("look") or d.get("menuOnly")) else "real"
    if "deleteVideo" in p:
        return "real"
    return ""


def _report(body: dict) -> dict:
    """A clip job's result, tried again (15 s, 60 s, 120 s) if the site is briefly away, e.g. while PC Luck swaps in a new
    version. Repeating DONE or CHECKED is safe on the server."""
    for wait in (0, 15, 60, 120):
        time.sleep(wait)
        try:
            return _web_call("phone-job", body)
        except TokenRejected:
            raise
        except Exception as e:
            last = e
    print(f"ส่งผลงานขึ้นเว็บไม่สำเร็จ: {last}")
    return {}


def clip_job(job: dict, say) -> None:
    """30 Dec: a web clip job. One Meta AI clip from the job's own photo and prompt (word for word), kept on this phone
    (the same phone posts it later; nothing is uploaded), then the central product check through Meta AI on the phone."""
    import shutil
    jid = job["id"]
    pa = agent()
    front = _front()  # 30 Dec: clip jobs wait like posting jobs while someone uses the phone (left queued, not claimed)
    if front and not pa.is_home_screen(front) and front not in pa._SYSTEM_FRONT:
        print(f"มีคนใช้มือถืออยู่ (แอป {front}) งานคลิป {jid[:8]} รอก่อน"); return
    if not _starts_ok(jid):
        _report({"jobId": jid, "status": "FAILED", "note": "มือถือไม่เริ่มงานนี้ซ้ำ (เริ่มไปแล้ว 2 ครั้ง)"}); return
    if _web_call("phone-job", {"jobId": jid, "status": "RUNNING"}).get("ok") is False:
        print(f"งานคลิป {jid[:8]} มีเครื่องอื่นรับไปแล้ว"); return
    _ROUND["took"] = True
    print(f"งานทำคลิป {jid[:8]}: เริ่ม")
    try:
        clip, sheet, secs, w, h, photo = [str(x) for x in B.metaClip(job.get("prompt") or "", job.get("photoUrl") or "", say)]
        keep = Path(str(B.filesDir())) / "clips"
        keep.mkdir(parents=True, exist_ok=True)
        _prune_kept(keep)
        clip = shutil.move(clip, keep / f"{jid}.mp4"); sheet = shutil.move(sheet, keep / f"{jid}-sheet.jpg")
        photo = shutil.copy(photo, keep / f"{jid}-photo.jpg")
    except Exception as e:
        q = re.search(r"QUOTA\|([0-9-]*)\|(.*)", str(e))
        if q:
            return _quota_hit(jid, q.group(1), q.group(2))
        msg = str(e).splitlines()[0][:250] if str(e) else type(e).__name__
        print(f"ทำคลิปไม่สำเร็จ: {msg}")
        _report({"jobId": jid, "status": "FAILED", "note": f"ทำคลิปบนมือถือไม่สำเร็จ: {msg}"}); return
    _report({"jobId": jid, "status": "DONE", "kept": "phone", "made": int(B.metaMade()), "seconds": int(secs), "width": int(w), "height": int(h),
             "sha256": _sha256(Path(str(clip))), "bytes": Path(str(clip)).stat().st_size})
    print(f"✅ ได้คลิป {int(secs)} วิ {w}x{h} เก็บไว้ในเครื่อง ไม่ได้โพสต์")
    question = job.get("question") or ""
    if not question:
        print("งานนี้ไม่มีคำถามตรวจสินค้า: คลิปยังไม่ผ่านการตรวจ"); return
    try:
        answer = str(B.productCheck(question, str(sheet), str(photo), say))
    except Exception as e:
        print(f"ตรวจสินค้าไม่สำเร็จ: {e} (คลิปยังไม่ผ่านการตรวจ)"); return
    if not answer.strip():
        print("Meta AI ไม่ตอบ: คลิปยังไม่ผ่านการตรวจ"); return
    _said(_report({"jobId": jid, "status": "CHECKED", "answer": answer[:8000]}))


def _said(r: dict) -> None:
    why = f" ({str(r.get('why'))[:300]})" if r.get("why") else ""  # 31 Dec: the web's reason beside the word
    if not r.get("word") and r.get("ok") is False:
        print("เว็บไม่รับผลตรวจนี้ (งานจบไปแล้วหรือไม่มีคลิปนี้ในรายการแล้ว)"); return
    if r.get("trial"):
        print(f"ผลตรวจสินค้า: {r.get('word')}{why} · บันทึกไว้อย่างเดียว (วิธีตรวจแบบนี้ยังอยู่ในช่วงทดลอง ยังไม่ใช้ตัดสินคลิป)")
    else:
        print(f"ผลตรวจสินค้า: {r.get('word')}{why} · {'ผ่าน' if r.get('pass') else 'ไม่ผ่าน'}")


def _prune_kept(keep: Path, days: int = 7) -> None:
    """30 Dec: kept clips (with their sheet and photo) older than 7 days leave the phone, so a plan running every day
    does not fill it. The newest 20 clips are always kept."""
    gone = 0
    # the newest 20 clips stay whatever their age (with their sheet and photo)
    clips = sorted((f for f in keep.glob("*.mp4") if f.is_file()), key=lambda f: f.stat().st_mtime, reverse=True)
    newest = {f.stem for f in clips[:20]}
    for f in keep.glob("*"):
        try:
            if f.name.split("-sheet")[0].split("-photo")[0].split(".")[0] in newest:
                continue
            if f.is_file() and time.time() - f.stat().st_mtime > days * 86400:
                f.unlink(); gone += 1
        except Exception:
            pass
    if gone:
        print(f"ลบคลิปที่เก็บไว้เกิน {days} วันออกจากเครื่อง {gone} ไฟล์")


def _quota_hit(jid: str, until: str, words: str) -> None:
    """30 Dec: Meta AI's media quota used up. Not the product's fault: reported QUOTA {until, made} (agreed with the
    server thread), remembered on the phone, and no clip job is taken until that day. Re-checks and posts go on."""
    made = int(B.metaMade())
    B.setMetaQuota(until)
    day = str(B.metaQuota()) or until
    note = f"Meta AI โควต้าสร้างวิดีโอหมด ใช้ได้อีกครั้ง {day or '(ไม่บอกวันที่ รอ 24 ชม.)'} · ทำไปแล้ว {made} คลิปในรอบนี้ · ไม่ใช่สินค้าผิด"
    print(f"⚠️ {note}")
    r = None
    try:
        r = _web_call("phone-job", {"jobId": jid, "status": "QUOTA", "until": until, "made": made, "note": note[:300]})
    except TokenRejected:
        raise
    except Exception as e:
        print(f"เว็บยังไม่รับผล QUOTA ({str(e)[:100]})")
    if not r or r.get("ok") is False:
        # an older server without QUOTA: the clip job ends with the reason in its note, so it is not left RUNNING
        _report({"jobId": jid, "status": "FAILED", "note": ("QUOTA: " + note)[:300]})


def keep_job(job: dict, say) -> None:
    """30 Dec (keepClip): a clip made elsewhere (PC Luck or a laptop), fetched from our own server with this phone's token,
    proved by bytes and sha256 and kept exactly like a phone clip (<id>.mp4, its frames sheet and the shop photo), so
    metaCheck and phoneClip posts work on it as on a clip made here. A wrong or missing file is FAILED, nothing kept."""
    import shutil
    from urllib.parse import quote
    jid = str(job["id"])
    if not jid or "/" in jid or ".." in jid:
        return
    if not _starts_ok(jid):
        _report({"jobId": jid, "status": "FAILED", "note": "มือถือไม่เริ่มงานนี้ซ้ำ (เริ่มไปแล้ว 2 ครั้ง)"}); return
    if _web_call("phone-job", {"jobId": jid, "status": "RUNNING"}).get("ok") is False:
        print(f"งานรับคลิป {jid[:8]} มีเครื่องอื่นรับไปแล้ว"); return
    print(f"งานรับคลิปจากคอม {jid[:8]} ({str(job.get('title') or '')[:60]}): เริ่ม ไม่โพสต์")
    keep = Path(str(B.filesDir())) / "clips"
    keep.mkdir(parents=True, exist_ok=True)
    part = keep / f"{jid}.part"
    want_bytes, want_sha = int(job.get("bytes") or -1), str(job.get("sha256") or "")

    def fail(why: str) -> None:
        for f in (part, keep / f"{jid}.mp4", keep / f"{jid}-sheet.jpg", keep / f"{jid}-photo.jpg"):
            try:
                f.unlink()
            except Exception:
                pass
        print(f"รับคลิปไม่สำเร็จ: {why}")
        _report({"jobId": jid, "status": "FAILED", "note": why[:300]})
    c = conf()
    got = False
    last = ""
    for wait in (0, 20, 60):  # Wi-Fi dropped or the server was busy: the whole file again, at most 3 tries
        time.sleep(wait)
        try:
            _call(c["addresses"], f"phone-file?jobId={quote(jid)}", None, c["token"], to=part)
            if part.stat().st_size == want_bytes and _sha256(part) == want_sha:
                got = True; break
            last = f"ไฟล์ไม่ตรง (ได้ {part.stat().st_size} ไบต์ ต้องการ {want_bytes})"
        except TokenRejected:
            raise
        except Exception as e:
            last = str(e)[:150]
            if getattr(e, "code", None) == 403 or "403" in last:
                break
        print(f"โหลดคลิปไม่สำเร็จ ({last}) ลองใหม่")
    if not got:
        return fail(f"รับคลิปจากเว็บไม่สำเร็จ: {last}")
    try:
        clip = keep / f"{jid}.mp4"
        part.replace(clip)
        sheet, secs, w, h = [str(x) for x in B.clipSheet(str(clip))]
        shutil.move(sheet, keep / f"{jid}-sheet.jpg")
        url = str(job.get("photoUrl") or "")
        if not url.startswith("https://"):
            return fail("ไม่มีลิงก์รูปสินค้าสำหรับตรวจ")
        shutil.copy(str(B.shopPhoto(url)), keep / f"{jid}-photo.jpg")
        _prune_kept(keep)
    except Exception as e:
        return fail(f"เก็บคลิปไม่สำเร็จ: {str(e).splitlines()[0][:200] if str(e) else type(e).__name__}")
    _report({"jobId": jid, "status": "DONE", "kept": "phone", "seconds": int(secs), "width": int(w), "height": int(h),
             "sha256": want_sha, "bytes": want_bytes})
    print(f"✅ เก็บคลิปจากคอมไว้ในเครื่องแล้ว {int(secs)} วิ {w}x{h} (ไม่ได้โพสต์)")


def check_job(job: dict, say) -> None:
    """30 Dec: the product check once more on a clip this phone made and kept (metaCheck): the kept file must match the
    web's size and sha256; no clip is made, nothing is posted. RUNNING, then CHECKED with Meta AI's answer, or FAILED."""
    jid = job["id"]
    pa = agent()
    front = _front()
    if front and not pa.is_home_screen(front) and front not in pa._SYSTEM_FRONT:
        print(f"มีคนใช้มือถืออยู่ (แอป {front}) งานตรวจซ้ำ {jid[:8]} รอก่อน"); return
    cj = str(job.get("clipJob") or "")
    keep = Path(str(B.filesDir())) / "clips"
    clip, sheet, photo = keep / f"{cj}.mp4", keep / f"{cj}-sheet.jpg", keep / f"{cj}-photo.jpg"
    if not _starts_ok(jid):
        _report({"jobId": jid, "status": "FAILED", "note": "มือถือไม่เริ่มงานนี้ซ้ำ (เริ่มไปแล้ว 2 ครั้ง)"}); return
    if _web_call("phone-job", {"jobId": jid, "status": "RUNNING"}).get("ok") is False:
        print(f"งานตรวจซ้ำ {jid[:8]} มีเครื่องอื่นรับไปแล้ว"); return
    _ROUND["took"] = True
    print(f"งานตรวจสินค้าซ้ำ {jid[:8]} (คลิป {cj[:8]}): เริ่ม ไม่ทำคลิปใหม่ ไม่โพสต์")

    def fail(why: str) -> None:
        print(f"ตรวจซ้ำไม่สำเร็จ: {why}")
        _report({"jobId": jid, "status": "FAILED", "note": why[:300]})
    try:
        if not cj or "/" in cj or ".." in cj or not clip.is_file():
            return fail("ไม่มีคลิปนี้เก็บไว้ในมือถือ")
        if clip.stat().st_size != int(job.get("bytes") or -1) or _sha256(clip) != str(job.get("sha256") or ""):
            return fail("คลิปที่เก็บในมือถือไม่ตรงกับที่เว็บบันทึกไว้ (ขนาดหรือ sha256)")
        if not sheet.is_file():
            return fail("ไม่มีภาพรวมคลิป (sheet) ที่เก็บไว้ในมือถือ")
        if not photo.is_file():
            url = str(job.get("photoUrl") or "")
            if not url.startswith("https://"):
                return fail("ไม่มีรูปสินค้าที่เก็บไว้ และไม่มีลิงก์รูป")
            import urllib.request
            part = photo.with_suffix(".part")
            urllib.request.urlretrieve(url, part); part.replace(photo)
        question = str(job.get("question") or "")
        if not question:
            return fail("งานนี้ไม่มีคำถามตรวจสินค้า")
        answer = str(B.productCheck(question, str(sheet), str(photo), say))
    except Exception as e:
        return fail(f"ตรวจสินค้าไม่สำเร็จ: {str(e).splitlines()[0][:200] if str(e) else type(e).__name__}")
    if not answer.strip():
        return fail("Meta AI ไม่ตอบ")
    _said(_report({"jobId": jid, "status": "CHECKED", "answer": answer[:8000]}))


def send_log(text: str) -> None:
    """30 Dec: the app's own log, sent as a screen record (phone-dump) so a run without a cable can be read on the web."""
    words = text[-3900:]
    _web_call("phone-dump", {"name": "app-log " + time.strftime("%m-%d %H:%M"), "words": words, "xml": text[-110000:]})


def set_home_ip(ip: str) -> None:
    import ipaddress
    c = conf()
    ip = ip.strip()
    if ip:
        a = ipaddress.ip_address(ip)
        if not a.is_private:
            raise ValueError("ต้องเป็นเลขในบ้าน เช่น 192.168.1.33")
    c["homeIp"] = ip
    _save(c)
