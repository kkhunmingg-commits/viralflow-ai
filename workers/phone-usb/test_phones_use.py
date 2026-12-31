"""31 Dec: a phone without a yes in phones-use.json gets no command. Run: python workers/phone-usb/test_phones_use.py"""
import importlib.util
import pathlib
import tempfile

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
here = pathlib.Path(tempfile.mkdtemp())
pa.LEAVE_ALONE_FILE, pa.PHONES_USE_FILE = here / "leave-alone.json", here / "phones-use.json"
asked = []
pa.adb = lambda *args: asked.append(args) or "List of devices attached\nOLD1\tdevice\nNEW2\tdevice\nNO3\tdevice\n"
assert pa.list_serials() == ["OLD1", "NEW2", "NO3"]  # no worker here: as before
pa.PHONES_USE_FILE.write_text('{"key":"k","use":{"OLD1":true,"NO3":false}}', encoding="utf-8")
assert pa.list_serials() == ["OLD1"]
pa.LEAVE_ALONE_FILE.write_text('["OLD1"]', encoding="utf-8")
assert pa.list_serials() == []
pa.LEAVE_ALONE_FILE.unlink()
for name in ("NEW2", "NO3"):  # asked for by name
    pa.SERIAL = name
    try:
        pa.connect()
        raise AssertionError("opened")
    except (SystemExit, ModuleNotFoundError):
        pass
woken = []
pa.keep_awake_on_usb, pa.registry, pa.rescan_due = woken.append, lambda: {"OLD1": {"apps": {"tiktok": "x"}}}, lambda *a: False
pa.save_registry, pa.apply_web_accounts, pa.web_call = lambda r: None, lambda d: None, lambda *a: {}
pa.WEB_SENT = here / "sent.json"
pa.cmd_devices = lambda a: (_ for _ in ()).throw(AssertionError("set up"))
pa.cmd_web_sync([])
assert woken == ["OLD1"]
for broken in ("oops", "[]", '{"use":["NEW2"]}'):
    pa.PHONES_USE_FILE.write_text(broken, encoding="utf-8")
    assert pa.list_serials() == []
assert all(args == ("devices",) for args in asked)
print("ok")
