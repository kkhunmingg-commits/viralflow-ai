"""30 Dec: a computer never opens anything by itself on a phone that has our own app; the phone is still told to the web.
Run: python workers/phone-usb/test_own_app.py"""
import importlib.util
import pathlib
import tempfile
import types

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
out = pathlib.Path(tempfile.mkdtemp())
opened, sent, reg, packages = [], [], {}, {"new": "", "app": "package:ai.viralflow.phone\n"}
pa.WEB_SENT = out / "sent.json"
pa.adb_path = lambda: "adb"
pa.keep_awake_on_usb = lambda s: None
pa.registry = lambda: reg
pa.save_registry = lambda r: None
pa.apply_web_accounts = lambda d: None
pa.cmd_devices = lambda a: opened.append("inventory " + ",".join(a))
real_look = pa.look_by_adb
pa.look_by_adb = lambda s: {"model": "CPH1969", "apps": {"tiktok": "x"}}
pa.rescan_phone = lambda s: opened.append(f"rescan {s}") or {}
pa.web_call = lambda action, body=None: sent.append(body["devices"]) or {}
real_run = pa.subprocess.run
pa.subprocess.run = lambda args, **k: types.SimpleNamespace(returncode=0, stdout=packages[args[2]])


def sync(plugged, known=None):
    opened.clear(); sent.clear(); reg.clear(); reg.update(known or {}); pa.WEB_SENT.unlink(missing_ok=True)
    pa.list_serials = lambda: plugged
    pa.cmd_web_sync([])


try:
    sync(["new"]); assert opened == ["inventory new"]
    sync(["app"]); assert opened == [] and sent[0][0]["serial"] == "app" and sent[0][0]["connected"]
    # a phone with our app beside a new one: the new one is still set up, the other named by adb alone
    sync(["app", "new"]); assert opened == ["inventory new"]
    assert [d["model"] for d in sent[0] if d["serial"] == "app"] == ["CPH1969"]
    first_day = {"apps": {"tiktok": "x"}, "first_seen": pa.datetime.now().isoformat()}
    sync(["new"], {"new": dict(first_day)}); assert opened == ["rescan new"]
    sync(["app"], {"app": dict(first_day)}); assert opened == []
    # adb gave no answer: nothing is opened either
    pa.subprocess.run = lambda args, **k: types.SimpleNamespace(returncode=1, stdout="")
    assert pa.runs_own_app("new")
finally:
    pa.subprocess.run = real_run
print("ok")
