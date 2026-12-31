"""30 Dec 01:30 (lunarissie, Madame Fin 15 ml): a buyer's product page, no affiliate panel; the showcase step's fixed tap
(w * 0.5, h * 0.893) landed on "ซื้อเลย ฿1,770". The agent never taps buy, order or pay, by place or by text."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import phone_agent as pa

W, H = 1080, 2340
PKG = "com.ss.android.ugc.trill"


def node(text="", desc="", box=(0, 0, W, H), tap=False, cls="android.view.View", pkg=PKG):
    l, t, r, b = box
    return (f'<node text="{text}" content-desc="{desc}" class="{cls}" package="{pkg}" clickable="{"true" if tap else "false"}" '
            f'bounds="[{l},{t}][{r},{b}]">')


# The page as the phone saw it: the product, its price, and the buyer's bar at the bottom (no affiliate panel).
BUYER_PAGE = "<hierarchy>" + node(box=(0, 0, W, H)) + "".join([
    node("**NEW Package** Madame Fin โปรโมชั่นน้ำหอมGlam ขนาด 15 ml. 3 ขวด", box=(40, 1300, 1040, 1420)),
    node("฿1,770", box=(40, 1200, 400, 1280)),
    node("", "ร้านค้า", box=(0, 2040, 150, 2180), tap=True),
    node("", "แชท", box=(150, 2040, 300, 2180), tap=True),
    node("", "", box=(300, 2040, 560, 2180), tap=True) + node("เพิ่มลงรถเข็น", box=(330, 2080, 540, 2140)) + "</node>",
    node("", "", box=(560, 2040, 1060, 2180), tap=True) + node("ซื้อเลย", box=(600, 2060, 1000, 2110)) + node("฿1,770", box=(700, 2110, 900, 2160)) + "</node>",
]) + "</node></hierarchy>"
PANEL_PAGE = BUYER_PAGE.replace("</node></hierarchy>", node("ข้อมูลโปรโมชั่น", box=(40, 1500, 600, 1560)) + node("เพิ่มในโชว์เคส", box=(100, 1900, 980, 1990), tap=True) + "</node></hierarchy>")
CHECKOUT = "<hierarchy>" + node(box=(0, 0, W, H)) + node("ที่อยู่จัดส่ง", box=(0, 200, W, 300)) + node("ยืนยัน", box=(700, 2200, 1060, 2300), tap=True) + "</node></hierarchy>"


def test_reads_the_buy_button_under_a_fixed_tap():
    assert "ซื้อเลย" in pa.buy_at(BUYER_PAGE, W * 0.5 + 100, H * 0.893)
    assert "รถเข็น" in pa.buy_at(BUYER_PAGE, W * 0.4, H * 0.893)
    assert pa.buy_at(BUYER_PAGE, 75, 2100) == ""            # the shop icon
    assert pa.buy_at(BUYER_PAGE, 500, 1350) == ""           # the product's name, which says โปรโมชั่น but buys nothing
    assert pa.buy_at(PANEL_PAGE, 540, 1950) == ""           # the red "เพิ่มในโชว์เคส" bar
    caption = "<hierarchy>" + node("🛒 สั่งซื้อสินค้าในคลิปที่ Shopee", box=(0, 300, W, 600), tap=True, cls="android.widget.EditText") + "</hierarchy>"
    assert pa.buy_at(caption, 500, 400) == ""                # our own typed caption is never read as a button
    assert pa.checkout_shown(CHECKOUT) and not pa.checkout_shown(BUYER_PAGE)


class Phone:
    def __init__(self, xml):
        self.xml, self.taps, self.swipes = xml, [], []
    def dump_hierarchy(self): return self.xml
    def app_current(self): return {"package": PKG, "activity": "ProductActivity"}
    def window_size(self): return (W, H)
    def click(self, x, y, **kw): self.taps.append((x, y))
    def swipe(self, *a, **kw): self.swipes.append(a)
    def app_start(self, *a, **k): pass
    def __getattr__(self, name): return lambda *a, **k: None


def guarded(xml):
    d = Phone(xml)
    pa.guard_taps(d)
    return d


def refused(fn) -> bool:
    try:
        fn()
    except pa.BuyTapRefused:
        return True
    return False


def test_every_tap_on_a_buy_button_is_left_out():
    pa.snap = lambda *a, **k: None
    d = guarded(BUYER_PAGE)
    assert refused(lambda: d.click(W * 0.5 + 100, H * 0.893))
    assert refused(lambda: d.click(W * 0.4, H * 0.893))
    d.swipe(W * 0.7, H * 0.893, W * 0.7, H * 0.3, duration=0.4)   # browsing the feed passes over ads
    pa._SHOP_PAGE["on"] = True
    try:
        assert refused(lambda: d.swipe(W * 0.7, H * 0.893, W * 0.7, H * 0.3, duration=0.4))  # on a shop page: no
    finally:
        pa._SHOP_PAGE["on"] = False
    assert len(d.swipes) == 1
    d.click(75, 2100)
    assert d.taps == [(75, 2100)]                            # only the shop icon was really tapped
    c = guarded(CHECKOUT)
    assert refused(lambda: c.click(800, 2250)) and not c.taps  # a checkout page's ยืนยัน


def test_on_a_shop_page_no_tap_by_place_where_nothing_can_be_read():
    pa.snap = lambda *a, **k: None
    blind = "<hierarchy>" + node(box=(0, 0, W, H)) + "</node></hierarchy>"
    d = guarded(blind)
    pa._SHOP_PAGE["on"] = True
    try:
        assert refused(lambda: d.click(W * 0.5, H * 0.893)) and not d.taps
    finally:
        pa._SHOP_PAGE["on"] = False
    d.click(W * 0.5, H * 0.5)                                # elsewhere (posting) a blind screen still takes its taps
    assert d.taps


def test_no_affiliate_panel_stops_the_showcase_step():
    assert not pa.affiliate_panel(Phone(BUYER_PAGE))
    assert pa.affiliate_panel(Phone(PANEL_PAGE))
    src = open(pa.__file__, encoding="utf8").read()
    i = src.index("if not affiliate_panel(d):")
    assert i < src.index("d.click(*handle)", i) < src.index("d.click(*at)", i)
    assert "d.click(w * 0.5, h * 0.893)" not in src and "d.click(w * 0.465, h * 0.768)" not in src   # no fixed taps (217)
    # stopped or skipped: TikTok goes back to its feed before "+" is looked for
    j = src.index("except (ShowcaseNoPanel, BuyTapRefused) as e:")
    assert "tiktok_home(d, pkg, stay=True)" in src[j:j + 400] and src.index('fail("create", "หาปุ่มสร้าง (+) ไม่เจอ")') > j
    k = src.index('log(f"TikTok showcase add skipped: {e}")')
    assert "tiktok_home(d, pkg, stay=True)" in src[k:k + 300]


def test_after_a_stopped_showcase_step_tiktok_stays_in_front():
    """31 Dec 13:01 (4888243a): tiktok_home pressed Home, the post went on from the launcher and found no "+"."""
    class T(Phone):
        def __init__(self):
            super().__init__("<hierarchy></hierarchy>"); self.keys = []
        def press(self, key): self.keys.append(key)
        def app_current(self): return {"package": "com.oppo.launcher" if "home" in self.keys else PKG}
    real = (pa.feed_shown, pa.dismiss_tiktok_box, pa._ACCT["in_use"])
    pa.feed_shown, pa.dismiss_tiktok_box, pa._ACCT["in_use"] = (lambda n, d: True), (lambda d: None), False
    try:
        d = T()
        assert pa.tiktok_home(d, PKG, stay=True) and "home" not in d.keys and d.app_current()["package"] == PKG
        d = T()
        assert pa.tiktok_home(d, PKG) and d.keys[-1] == "home"   # the way out of a job still ends on Home
    finally:
        pa.feed_shown, pa.dismiss_tiktok_box, pa._ACCT["in_use"] = real


def test_the_confirm_step_never_presses_a_grid_add():
    """30 Dec 00:19: the panel scrolled to other sellers' products, each with a red "เพิ่ม": nothing is pressed."""
    pa.snap = lambda *a, **k: None
    grid = "<hierarchy>" + node(box=(0, 0, W, H)) + "".join(node("เพิ่ม", box=(40 + 520 * (i % 2), 900 + 300 * (i // 2), 480 + 520 * (i % 2), 980 + 300 * (i // 2)), tap=True) for i in range(6)) + "</node></hierarchy>"
    d = Phone(grid)
    assert not pa.showcase_confirm(d) and not d.taps
    box = "<hierarchy>" + node(box=(0, 0, W, H)) + node("ยกเลิก", box=(100, 1500, 500, 1600), tap=True) + node("ยืนยัน", box=(580, 1500, 980, 1600), tap=True) + "</node></hierarchy>"
    d = Phone(box)
    assert pa.showcase_confirm(d) and d.taps == [(780, 1550)]
    two = "<hierarchy>" + node("ตกลง", box=(0, 100, 200, 200), tap=True) + node("ตกลง", box=(0, 300, 200, 400), tap=True) + "</hierarchy>"
    assert not pa.showcase_confirm(Phone(two))
    assert 'tap_exact(d, ["เพิ่ม", "ยืนยัน"' not in open(pa.__file__, encoding="utf8").read()


# 31 Dec 13:04 (lunarissie, 1080x2340, read by hand): the folded panel and the unfolded one.
FOLDED = "<hierarchy>" + node(box=(0, 0, W, H)) + node("", "เพิ่มขึ้น", box=(510, 1830, 570, 1890), cls="android.widget.ImageView") \
    + node("", "ปิด", box=(996, 1830, 1068, 1902), tap=True) + node("ซื้อเลย ฿1,770", box=(560, 2040, 1060, 2180), tap=True) + "</node></hierarchy>"
UNFOLDED = "<hierarchy>" + node(box=(0, 0, W, H)) + node("", "ลดลง", box=(510, 264, 570, 324)) \
    + node("", "เพิ่ม,button", box=(800, 900, 1000, 960), tap=True) + node("", "เพิ่ม,button", box=(800, 1300, 1000, 1360), tap=True) \
    + node("", " disabled,เพิ่มในโชว์เคสแล้ว", box=(48, 2016, 1032, 2160), tap=True) + "</node></hierarchy>"


def test_folded_panel_is_found_by_its_handle_and_the_add_is_by_name():
    assert pa.panel_handle(FOLDED, W, H) == (540, 1860) and not pa.panel_unfolded(FOLDED)
    assert pa.affiliate_panel(Phone(FOLDED)) and not pa.affiliate_panel(Phone(BUYER_PAGE))
    assert pa.showcase_add_button(FOLDED) is None
    assert pa.panel_unfolded(UNFOLDED)
    label, at, done = pa.showcase_add_button(UNFOLDED)
    assert done and at == (540, 2088) and "เพิ่มในโชว์เคสแล้ว" in label          # already added: no tap
    fresh = UNFOLDED.replace(" disabled,เพิ่มในโชว์เคสแล้ว", "เพิ่มในโชว์เคส")
    label, at, done = pa.showcase_add_button(fresh)
    assert not done and at == (540, 2088)                                       # never another seller's "เพิ่ม"
    # the handle's centre is readable, so the guard lets that tap through, unlike the old place above the panel
    assert pa.readable_at(FOLDED, 540, 1860) and pa.buy_at(FOLDED, 540, 1860) == ""


# 31 Dec 15:36 (rosierachel._, PUMA page, read by hand): no "ปิด" on the ^'s row; the add button not yet pressed.
ROSIE = "<hierarchy>" + node(box=(0, 0, W, H)) + node("", "เพิ่มขึ้น", box=(510, 1770, 570, 1830), cls="android.widget.ImageView") \
    + node("ร้านค้า", box=(40, 2051, 200, 2116), tap=True) + node("แชท", box=(220, 2051, 380, 2116), tap=True) \
    + node("ซื้อเลย", box=(712, 2051, 854, 2116), tap=True) + "</node></hierarchy>"
ROSIE_OPEN = "<hierarchy>" + node(box=(0, 0, W, H)) + node("", "ลดลง", box=(510, 264, 570, 324)) \
    + node("", " เพิ่มในโชว์เคส", box=(48, 2016, 1032, 2160), cls="android.view.ViewGroup") + "</node></hierarchy>"
PROMO = "<hierarchy>" + node(box=(0, 0, W, H)) + node("ปีแห่งการช้อปปิ้งของคุณ", box=(140, 700, 940, 800)) \
    + node("เริ่มเลย", box=(340, 1500, 740, 1600), tap=True) \
    + node("", "", box=(490, 1700, 590, 1800), tap=True, cls="android.widget.ImageView") + "</node></hierarchy>"


def test_rosierachel_folded_panel_and_fresh_add_button():
    assert pa.panel_handle(ROSIE, W, H) == (540, 1800) and pa.affiliate_panel(Phone(ROSIE))
    assert pa.panel_handle(ROSIE.replace("ซื้อเลย", "ดูร้าน"), W, H) is None     # not a product page
    label, at, done = pa.showcase_add_button(ROSIE_OPEN)
    assert not done and at == (540, 2088) and pa.buy_at(ROSIE_OPEN, *at) == ""
    assert pa.readable_at(ROSIE_OPEN, *at)                                      # the guard lets that tap through


def test_shop_promotion_closed_by_its_x_never_start():
    class P(Phone):
        def click(self, x, y, **kw):
            self.taps.append((x, y)); self.xml = BUYER_PAGE
    d = P(PROMO)
    assert pa.tiktok_close_shop_promo(d) and d.taps == [(540, 1750)]


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("ok")
