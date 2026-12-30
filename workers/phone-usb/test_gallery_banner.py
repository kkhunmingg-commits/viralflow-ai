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


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"):
            f(); print("ok", k)
