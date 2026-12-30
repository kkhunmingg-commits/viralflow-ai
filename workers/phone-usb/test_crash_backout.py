"""30 Dec (Shopee: a failed picture crashed the job and the filled-in page stayed open, "โพสต์" one tap away): every
post command that ends in an error backs out like a normal stop, and never after the final button.
Run: python workers/phone-usb/test_crash_backout.py"""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.time.sleep = lambda s: None
pa.log = lambda *a, **k: None
pa.dump = lambda *a, **k: None
pa.put_account_back = lambda: None


class Phone:
    def __init__(self, front): self.front, self.home = front, 0
    def app_current(self): return {"package": self.front}
    def press(self, key): self.home += key == "home"


def run(platform, front, tapped=False):
    left = []
    pa.leave_post = lambda d, p: left.append(p) or True
    phone = Phone(front)
    pa.connect = lambda: phone
    pa._JOB.update(end=False, tapped=False, why="")
    pa._ACCT["in_use"] = False

    @pa.post_command(platform)
    def cmd(args):  # the page before the final button, then an unexpected error (a failed screen picture)
        if tapped:
            pa.post_tapped(platform)
        raise OSError("screenshot failed")
    try:
        cmd([])
    except SystemExit as e:
        return left, str(e)
    raise AssertionError("no stop")


def test_each_app_backs_out_before_the_final_button():
    for platform, pkg in (("tiktok", pa.TIKTOK_PACKAGES[0]), ("instagram", "com.instagram.android"), ("facebook", "com.facebook.katana"),
                          ("youtube", "com.google.android.youtube"), ("shopee", "com.shopee.th")):
        left, note = run(platform, pkg)
        assert left == [platform] and "ไม่ได้โพสต์" in note, platform


def test_nothing_pressed_after_the_final_button_or_on_another_app():
    for platform, pkg in (("shopee", "com.shopee.th"), ("youtube", "com.google.android.youtube")):
        left, note = run(platform, pkg, tapped=True)
        assert left == [] and "หลังกดโพสต์" in note
    left, _ = run("shopee", "com.instagram.android")  # someone else's app in front
    assert left == []


def test_every_post_command_is_wrapped():
    src = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")
    for c, p in (("cmd_tiktok_post", "tiktok"), ("cmd_ig_post", "instagram"), ("cmd_fb_post", "facebook"), ("cmd_yt_post", "youtube"), ("cmd_shopee_post", "shopee")):
        assert f'@post_command("{p}")\ndef {c}(' in src
    assert src.count("post_tapped(\"") >= 5 and 'print("POST_TAPPED' not in src


def test_dump_survives_a_failed_picture():
    spec2 = importlib.util.spec_from_file_location("pa2", pathlib.Path(__file__).with_name("phone_agent.py"))
    pb = importlib.util.module_from_spec(spec2); spec2.loader.exec_module(pb)
    pb.log = lambda *a, **k: None; pb.upload_screen = lambda *a: None
    import tempfile
    pb.DUMPS = pathlib.Path(tempfile.mkdtemp())

    class D:
        def screenshot(self, *a): raise OSError("no picture")
        def dump_hierarchy(self): return "<hierarchy />"
    pb.dump(D(), "x")
    assert list(pb.DUMPS.glob("*.xml"))


def test_web_knows_the_note_after_the_tap():
    """The note every failure after POST_TAPPED gets starts with the words the web's mayBeOut looks for."""
    contracts = (pathlib.Path(__file__).parents[2] / "src/features/phone-usb/contracts.ts").read_text(encoding="utf-8")
    import re
    web = re.search(r'UNCONFIRMED_POST_NOTE = "([^"]+)"', contracts).group(1)
    assert pa.SHOPEE_UNCONFIRMED_NOTE.startswith(web)
    src = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")
    run = src[src.index("def cmd_web_run("):]
    tapped = run[run.index('elif "POST_TAPPED" in r.stdout:'):run.index('elif "PHONE_IN_USE" in r.stdout')]
    assert "SHOPEE_UNCONFIRMED_NOTE" in tapped


if __name__ == "__main__":
    for name, f in list(globals().items()):
        if name.startswith("test_"):
            f()
    print("crash backout ok")
