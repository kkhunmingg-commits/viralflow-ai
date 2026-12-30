"""30 Dec (YouTube practice screens): radio read-back from the picture, leaving the editor without a draft, the daily
limit. Run: python workers/phone-usb/test_yt_details.py"""
import importlib.util
import pathlib

from PIL import Image, ImageDraw

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.time.sleep = lambda s: None
pa.dump = lambda *a, **k: None
pa.log = lambda *a, **k: None
SRC = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")


def screen(chosen: bool):
    img = Image.new("RGB", (1080, 2208), (255, 255, 255))
    g = ImageDraw.Draw(img)
    g.ellipse((84, 1055, 144, 1115), outline=(15, 15, 15), width=6)  # the ring left of "ไม่ วิดีโอนี้ไม่ได้สร้างมาเพื่อเด็ก"
    if chosen:
        g.ellipse((100, 1071, 128, 1099), fill=(15, 15, 15))
    return img


def test_radio_from_the_picture():
    label = (192, 1053, 800, 1118)  # yt-audience: the label's own box
    assert pa.radio_filled(screen(True), label) is True
    assert pa.radio_filled(screen(False), label) is False
    assert pa.radio_filled(Image.new("RGB", (1080, 2208), (255, 255, 255)), label) is None


def dark(chosen_at=None):
    """30 Dec 15:09 (the OPPO's dark theme, background (15,15,15)): white rings, a white dot in the chosen one."""
    img = Image.new("RGB", (1080, 2340), (15, 15, 15))
    g = ImageDraw.Draw(img)
    for cy in (893, 1085, 980, 1172):
        g.ellipse((96, cy - 30, 156, cy + 30), outline=(241, 241, 241), width=6)
    if chosen_at:
        g.ellipse((112, chosen_at - 14, 140, chosen_at + 14), fill=(241, 241, 241))
    return img


def test_dark_theme_and_the_label_that_moves():
    # before the tap: "ไม่" at [192,1053][800,1118], nothing chosen; after: the badge pushes it to [192,1140][800,1205]
    assert pa.radio_filled(dark(), (192, 1053, 800, 1118)) is False
    after = dark(chosen_at=1172)
    assert pa.radio_filled(after, (192, 1140, 800, 1205)) is True
    assert pa.radio_filled(after, (192, 948, 696, 1013)) is False  # "ใช่" stays empty
    xml_before = node("ไม่ วิดีโอนี้ไม่ได้สร้างมาเพื่อเด็ก", box=(192, 1053, 800, 1118))
    xml_after = node("ตั้งค่าโดยคุณ", box=(72, 400, 400, 460)) + node("ไม่ วิดีโอนี้ไม่ได้สร้างมาเพื่อเด็ก", box=(192, 1140, 800, 1205))

    class D:
        def __init__(self): self.chosen = False
        def __call__(self, text=None, **_): return type("S", (), {"wait": lambda s, timeout=0: True, "exists": True})()
        def dump_hierarchy(self): return xml_after if self.chosen else xml_before
        def screenshot(self): return dark(chosen_at=1172) if self.chosen else dark()
        def click(self, x, y): self.chosen = (x, y) == (496, 1085)
    pa.human_pause = lambda *a, **k: None
    pa.snap = lambda *a, **k: None
    assert pa._yt_choose(D(), "ไม่ วิดีโอนี้ไม่ได้สร้างมาเพื่อเด็ก", "audience") is True


def test_a_refused_tap_while_leaving_falls_back_to_back():
    backs = []

    class D:
        def press(self, key): backs.append(key)
    pa._ACCT["in_use"] = False
    pa.leave_tap(D(), lambda: (_ for _ in ()).throw(SystemExit("covered")))
    assert backs == ["back"]
    pa._ACCT["in_use"] = True
    try:
        pa.leave_tap(D(), lambda: (_ for _ in ()).throw(SystemExit("in use")))
    except SystemExit:
        pass
    else:
        raise AssertionError("went on while someone uses the phone")
    pa._ACCT["in_use"] = False


def node(text="", desc="", rid="", box=(0, 0, 10, 10)):
    l, t, r, b = box
    return f'<node text="{text}" content-desc="{desc}" resource-id="{rid}" class="android.view.ViewGroup" bounds="[{l},{t}][{r},{b}]" />'


class Phone:
    def __init__(self, screens): self.screens, self.taps, self.backs = list(screens), [], 0
    def dump_hierarchy(self): return self.screens[0]
    def click(self, x, y):
        self.taps.append((x, y)); self.screens.pop(0)
    def press(self, key):
        self.backs += 1; self.screens.pop(0)


SHEET = node("", "ทิ้งการแก้ไข", "com.google.android.youtube:id/close_bottom_sheet_reshoot", (24, 1824, 1056, 1992)) + \
    node("", "บันทึกเป็นฉบับร่าง", "com.google.android.youtube:id/close_bottom_sheet_exit", (24, 1992, 1056, 2160))
DETAILS = node("บันทึกฉบับร่าง", rid="shorts_snapshot_bottom_button") + node("อัปโหลด Shorts", rid="upload_bottom_button")
FEED = node(rid="com.google.android.youtube:id/pivot_bar")


def test_leave_discards_and_ends_on_youtube():
    p = Phone([DETAILS, SHEET, node("", "ปิด", box=(20, 100, 140, 220)), FEED])
    assert pa.yt_leave(p) is True
    assert p.taps[0] == ((24 + 1056) // 2, (1824 + 1992) // 2)  # ทิ้งการแก้ไข, never the draft button below it
    assert p.taps[1] == (80, 160)


def test_leave_never_keeps_a_draft():
    p = Phone([node("บันทึกเป็นฉบับร่าง", box=(24, 1992, 1056, 2160)) + node("ยกเลิก", box=(24, 1800, 1056, 1900))])
    assert pa.yt_leave(p) is False and p.taps == [] and p.backs == 0


def test_daily_limit_is_never_posted():
    yt = SRC[SRC.index("def cmd_yt_post("):]
    assert yt.index("yt_upload_result(d, caption)") < yt.index('record_post("youtube"')
    run = SRC[SRC.index("def cmd_web_run("):]
    assert run.index('elif "YT_LIMIT" in r.stdout:') < run.index('elif "POST_TAPPED" in r.stdout:')
    assert pa.YT_LIMIT_TEXT in pa.YT_LIMIT_NOTE
    assert yt.index("yt_details(d, fail)") < yt.index('post = d(text="อัปโหลด Shorts")')


if __name__ == "__main__":
    for name, f in list(globals().items()):
        if name.startswith("test_"):
            f()
    print("yt details ok")
