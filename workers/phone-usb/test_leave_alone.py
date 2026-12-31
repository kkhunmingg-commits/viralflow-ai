"""31 Dec: a phone in leave-alone.json is not there for this computer: never listed, opened, kept awake or posted from.
Run: python workers/phone-usb/test_leave_alone.py"""
import importlib.util
import pathlib
import tempfile

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.LEAVE_ALONE_FILE = pathlib.Path(tempfile.mkdtemp()) / "leave-alone.json"
asked = []
pa.adb = lambda *args: asked.append(args) or "List of devices attached\nOPPO1\tdevice\nTECNO2\tdevice\n"

assert pa.list_serials() == ["OPPO1", "TECNO2"]
pa.LEAVE_ALONE_FILE.write_text('\ufeff["TECNO2"]', encoding="utf-8")
assert pa.list_serials() == ["OPPO1"]
pa.SERIAL = "TECNO2"  # asked for by name
try:
    pa.connect()
    raise AssertionError("opened")
except SystemExit as e:
    assert "TECNO2" in str(e)
except ModuleNotFoundError:
    pass  # no uiautomator2 here: connect() stops before anything
woken = []
pa.keep_awake_on_usb, pa.registry, pa.rescan_due = woken.append, lambda: {"OPPO1": {"apps": {"tiktok": "x"}}}, lambda *a: False
pa.save_registry, pa.apply_web_accounts, pa.web_call = lambda r: None, lambda d: None, lambda *a: {}
pa.WEB_SENT = pa.LEAVE_ALONE_FILE.with_name("sent.json")
pa.cmd_devices = lambda a: (_ for _ in ()).throw(AssertionError("set up"))
pa.cmd_web_sync([])
assert woken == ["OPPO1"]
for broken in ("oops", '"TECNO2"'):  # cannot be read: no phone at all
    pa.LEAVE_ALONE_FILE.write_text(broken, encoding="utf-8")
    assert pa.list_serials() == []
assert all(args == ("devices",) for args in asked)
print("ok")
