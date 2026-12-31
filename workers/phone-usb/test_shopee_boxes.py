"""31 Dec 13:15 (Shopee practice 55f1f4c8, dump acct-unread-shopee, 1080x2340): two promotion boxes over the Live & Video
tab. Their X is closed; "ซื้อเลย" and "ดูเลย" are never tapped; with no X, Back once."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import phone_agent as pa

pa.time.sleep = lambda *_: None
pa.snap = lambda *a, **k: None
W, H = 1080, 2340


def n(text="", desc="", box=(0, 0, W, H), cls="android.view.View", tap=False):
    l, t, r, b = box
    return (f'<node text="{text}" content-desc="{desc}" class="{cls}" package="com.shopee.th" '
            f'clickable="{"true" if tap else "false"}" bounds="[{l},{t}][{r},{b}]" />')


BOXES = "<hierarchy>" + n(box=(0, 0, W, H)) + "".join([
    n("สั่งซื้อสินค้าเพื่อรับ", box=(200, 900, 880, 960), cls="android.widget.TextView"),
    n("โค้ดส่วนลด 30%", box=(200, 980, 880, 1100), cls="android.widget.TextView"),
    n("Video Only", box=(300, 1150, 780, 1200), cls="android.widget.TextView"),
    n("ซื้อเลย", box=(474, 1291, 606, 1346), cls="android.widget.TextView", tap=True),
    n(box=(489, 1490, 593, 1594), cls="android.widget.ImageView", tap=True),           # the top box's X
    n("ดูเลย", box=(420, 1700, 660, 1760), cls="android.widget.TextView", tap=True),
]) + "</hierarchy>"
TABS = "<hierarchy>" + n("หน้าหลัก", box=(0, 2200, 216, 2340)) + n("Live & Video", box=(216, 2200, 432, 2340)) \
    + n("ฉัน", box=(864, 2200, 1080, 2340)) + "</hierarchy>"


class Phone:
    def __init__(self, pages):
        self.pages, self.taps, self.keys = list(pages), [], []
    def dump_hierarchy(self): return self.pages[0]
    def window_size(self): return (W, H)
    def click(self, x, y, **kw):
        self.taps.append((x, y)); self.pages.pop(0) if len(self.pages) > 1 else None
    def press(self, k):
        self.keys.append(k); self.pages.pop(0) if len(self.pages) > 1 else None


def test_the_box_x_is_found_and_never_a_labelled_button():
    assert pa.promo_close_x(BOXES, W, H) == (541, 1542)
    assert pa.promo_close_x(TABS, W, H) is None


def test_boxes_are_closed_until_the_tabs_show():
    d = Phone([BOXES, BOXES, TABS])
    assert pa.shopee_close_boxes(d) == 2 and d.taps == [(541, 1542), (541, 1542)] and not d.keys
    for x, y in d.taps:
        assert not (474 <= x <= 606 and 1291 <= y <= 1346) and not (420 <= x <= 660 and 1700 <= y <= 1760)


def test_tabs_shown_nothing_tapped_and_no_x_back_once():
    d = Phone([TABS])
    assert pa.shopee_close_boxes(d) == 0 and not d.taps and not d.keys
    no_x = BOXES.replace('bounds="[489,1490][593,1594]"', 'bounds="[0,0][10,10]"')
    d = Phone([no_x, TABS])
    assert pa.shopee_close_boxes(d) == 0 and not d.taps and d.keys == ["back"]


def test_called_before_the_account_is_read_and_before_live_and_video():
    src = open(pa.__file__, encoding="utf8").read()
    body = src[src.index("def _acct_read("):src.index("def _acct_profile(")]
    assert body.index("shopee_close_boxes(d)") < body.index("account_names_from(")
    post = src[src.index("def cmd_shopee_post("):]
    assert post.index("shopee_close_boxes(d)") < post.index('tap_any(d, ["Live & Video"]')


# 31 Dec: Shopee's "Pickoo" AI tab, second in the bottom bar; its sheet offers a Pickoo account with "ดำเนินการต่อ".
PICKOO_TAB = TABS.replace("</hierarchy>", n("Pickoo", box=(216, 2200, 432, 2340)) + "</hierarchy>")
PICKOO_SHEET = PICKOO_TAB.replace("</hierarchy>", n("สร้างบัญชี Pickoo", box=(100, 1300, 980, 1380), cls="android.widget.TextView")
                                  + n("ดำเนินการต่อ", box=(100, 1900, 980, 2020), cls="android.widget.Button", tap=True) + "</hierarchy>")


def test_pickoo_sheet_is_left_by_back_and_its_button_never_pressed():
    assert not pa.pickoo_shown(PICKOO_TAB) and pa.pickoo_shown(PICKOO_SHEET)
    assert "ดำเนินการต่อ" in pa.buy_at(PICKOO_SHEET, 540, 1960)        # the tap guard refuses it
    assert pa.buy_at(PICKOO_TAB, 540, 1960) == ""
    d = Phone([PICKOO_SHEET, PICKOO_TAB])
    assert pa.shopee_leave_pickoo(d) and d.keys == ["back"] and not d.taps
    d = Phone([PICKOO_SHEET, PICKOO_TAB])
    assert pa.shopee_close_boxes(d) == 0 and d.keys == ["back"] and not d.taps


if __name__ == "__main__":
    for k, fn in list(globals().items()):
        if k.startswith("test_"):
            fn()
    print("ok")
