"""30 Dec 20:33 (c444077e): TikTok's floating banner over the gallery's first row. Run: python workers/phone-usb/test_gallery_banner.py"""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.time.sleep = lambda s: None
pa.human_pause = lambda *a, **k: None
pa.snap = lambda *a, **k: None
pa.log = lambda *a, **k: None
pa.reader_blind = lambda d: False

N = '<node text="{t}" resource-id="{r}" class="{c}" package="com.ss.android.ugc.trill" content-desc="{d}" clickable="{k}" bounds="[{a},{b}][{e},{f}]" />'
TILES = "".join(N.format(t="", r="", c="android.widget.FrameLayout", d="", k="true", a=(i % 3) * 360, b=500 + (i // 3) * 486, e=(i % 3) * 360 + 358, f=986 + (i // 3) * 486) for i in range(6))
BANNER = (N.format(t="", r="com.ss.android.ugc.trill:id/banner", c="android.view.ViewGroup", d="", k="true", a=30, b=560, e=1050, f=730)
          + N.format(t="ฟีเจอร์พิเศษ", r="com.ss.android.ugc.trill:id/tv_title", c="android.widget.TextView", d="", k="false", a=180, b=591, e=900, f=648)
          + N.format(t="อัปโหลดวิดีโอความยาวสูงสุด 3 นาที", r="com.ss.android.ugc.trill:id/tv_content", c="android.widget.TextView", d="", k="false", a=180, b=654, e=900, f=697))
X = N.format(t="", r="com.ss.android.ugc.trill:id/iv_close", c="android.widget.ImageView", d="", k="true", a=950, b=610, e=1020, f=680)


class Sel:
    def __init__(self, ok): self.exists = ok
    def wait(self, timeout=0): return self.exists


class Gallery:
    def __init__(self, banner=True, x=True, picks_from=0):
        self.banner, self.x, self.picks_from, self.taps, self.picked = banner, x, picks_from, [], None
    def dump_hierarchy(self):
        return TILES + ((BANNER + (X if self.x else "")) if self.banner else "")
    def click(self, x, y):
        self.taps.append((x, y))
        if self.banner and self.x and 950 <= x <= 1020 and 610 <= y <= 680:
            self.banner = False; return
        if self.banner and 30 <= x <= 1050 and 560 <= y <= 730:
            raise AssertionError(f"tapped the banner at {(x, y)}")
        if len(self.taps) > self.picks_from and 0 <= x <= 358 and 500 <= y <= 986:
            self.picked = "first"
        elif 360 <= x:
            self.picked = "other"
    def __call__(self, text=None, **_):
        return Sel(text == "ถัดไป" and self.picked == "first")


class Stop(Exception): pass


def fail(name, msg): raise Stop(name)


def test_banner_closed_by_its_x_then_the_first_clip_picked():
    g = Gallery()
    pa.pick_first_clip(g, 1080, 2340, 480, fail)
    assert g.taps[0] == (985, 645) and g.picked == "first" and len(g.taps) == 2


def test_no_x_the_uncovered_part_of_the_tile_is_tapped():
    g = Gallery(x=False)
    pa.pick_first_clip(g, 1080, 2340, 480, fail)
    assert g.picked == "first" and g.taps[0][1] > 730


def test_one_more_try_then_a_clean_stop():
    g = Gallery(banner=False, picks_from=1)
    pa.pick_first_clip(g, 1080, 2340, 480, fail)
    assert g.picked == "first" and len(g.taps) == 2
    g = Gallery(banner=False, picks_from=9)
    try:
        pa.pick_first_clip(g, 1080, 2340, 480, fail)
    except Stop as e:
        assert str(e) == "pick" and len(g.taps) == 2 and all(x < 360 for x, _ in g.taps)
    else:
        raise AssertionError("no stop")


def test_the_banner_offer_is_never_tapped():
    nodes = pa._all_nodes(TILES + BANNER)
    assert pa.banner_close_point(nodes, pa.gallery_banner(nodes, 1080)) is None


# 30 Dec 20:51 (2a96200e): the gallery's top bar holds the "✓ เลือก" multi-select switch at [830,96][1044,228] and
# another tv_title ("ล่าสุด"); agent 205 took the switch for the banner's X and turned it off.
TOP = (N.format(t="", r="com.ss.android.ugc.trill:id/tv_title", c="android.widget.TextView", d="", k="false", a=400, b=120, e=680, f=200).replace('text=""', 'text="ล่าสุด"')
       + N.format(t="", r="com.ss.android.ugc.trill:id/select", c="android.view.ViewGroup", d="", k="true", a=830, b=96, e=1044, f=228)
       + N.format(t="เลือก", r="", c="android.widget.TextView", d="", k="false", a=900, b=130, e=1020, f=190))
REAL_X = N.format(t="", r="", c="android.widget.ImageView", d="", k="true", a=940, b=595, e=1004, f=659)


def test_the_top_bar_switch_is_never_the_x():
    nodes = pa._all_nodes(TOP + TILES + BANNER + REAL_X)
    banner = pa.gallery_banner(nodes, 1080, 480)
    assert banner[1] == (180, 591, 900, 697) and banner[0][1] >= 480
    assert pa.banner_close_point(nodes, banner) == (972, 627)
    nodes = pa._all_nodes(TOP + TILES + BANNER)   # no X in the banner: none at all, never the switch
    assert pa.banner_close_point(nodes, pa.gallery_banner(nodes, 1080, 480)) is None


def test_with_the_real_top_bar_the_switch_is_left_alone():
    class Real(Gallery):
        def dump_hierarchy(self):
            return TOP + super().dump_hierarchy()
        def click(self, x, y):
            assert not (830 <= x <= 1044 and 96 <= y <= 228), "tapped เลือก"
            super().click(x, y)
    g = Real(x=False)
    pa.pick_first_clip(g, 1080, 2340, 480, fail)
    assert g.picked == "first" and g.taps[0][1] > 730


def test_a_tile_of_another_length_is_never_picked():
    tile = (0, 500, 358, 986)
    nodes = pa._all_nodes(TILES + N.format(t="00:42", r="", c="android.widget.TextView", d="", k="false", a=250, b=930, e=340, f=970))
    assert pa.tile_seconds(nodes, tile) == 42
    class Long(Gallery):
        def dump_hierarchy(self):
            return super().dump_hierarchy() + N.format(t="00:42", r="", c="android.widget.TextView", d="", k="false", a=250, b=930, e=340, f=970)
    g = Long(banner=False)
    try:
        pa.pick_first_clip(g, 1080, 2340, 480, fail, want_secs=15.2)
    except Stop as e:
        assert str(e) == "pick-not-ours" and not g.taps
    else:
        raise AssertionError("picked another clip")
    g = Long(banner=False)
    pa.pick_first_clip(g, 1080, 2340, 480, fail, want_secs=41.6)
    assert g.picked == "first"


def test_mp4_length_is_read_from_the_file(tmp=pathlib.Path("/tmp/vf-mvhd.mp4")):
    import struct
    mvhd = b"mvhd" + bytes([0, 0, 0, 0]) + struct.pack(">II", 0, 0) + struct.pack(">II", 1000, 15200)
    tmp.write_bytes(struct.pack(">I", 8 + len(mvhd) + 8) + b"moov" + struct.pack(">I", 8 + len(mvhd)) + mvhd)
    assert abs(pa.mp4_seconds(tmp) - 15.2) < 0.01 and pa.mp4_seconds(pathlib.Path("/tmp/none.mp4")) is None


def test_the_post_page_is_reached_either_way():
    src = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")
    body = src[src.index("def tiktok_page()"):src.index("    # 6. caption")]
    assert body.index('if page == "post":') < body.index("tap_next()")
    tt = src[src.index("def cmd_tiktok_post("):src.index("def tiktok_ai_label(") if "def tiktok_ai_label(" in src[src.index("def cmd_tiktok_post("):] else None]
    assert 'fail("editor", "หน้าแก้ไขไม่ขึ้น")' not in src[src.index("def cmd_tiktok_post("):src.index("    # 6. caption")]


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"):
            f(); print("ok", k)
