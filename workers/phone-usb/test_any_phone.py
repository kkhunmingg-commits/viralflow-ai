"""31 Dec (Lucky: every phone must work without teaching, 1,000 users). No tap goes to a saved place: each is a node
found on the screen or placed relative to one. The same screens are built at other sizes and shapes (720x1600, 1080x1920
16:9, 1440x3200, a tablet 1600x2560) and with a larger font (bigger boxes), and with a gesture bar lifting the bottom
bar; every finder must land on the same element."""
import os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import phone_agent as pa

SHAPES = [(1080, 2340, 1.0, 0), (720, 1600, 1.0, 0), (1080, 1920, 1.0, 0), (1440, 3200, 1.0, 0), (1600, 2560, 1.0, 0),
          (1080, 2400, 1.3, 0), (1080, 2400, 1.0, 120)]   # (w, h, font scale, gesture bar height)


def node(text="", desc="", box=(0, 0, 1, 1), tap=False, cls="android.view.View", rid=""):
    l, t, r, b = (int(v) for v in box)
    return (f'<node text="{text}" content-desc="{desc}" class="{cls}" resource-id="{rid}" clickable="{"true" if tap else "false"}" '
            f'bounds="[{l},{t}][{r},{b}]" />')


def box(w, h, fx1, fy1, fx2, fy2, font=1.0):
    """A box placed by fractions, its size grown by the font scale around its centre."""
    cx, cy, bw, bh = (fx1 + fx2) / 2 * w, (fy1 + fy2) / 2 * h, (fx2 - fx1) * w * font, (fy2 - fy1) * h * font
    return (cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2)


def inside(pt, b):
    return b[0] <= pt[0] <= b[2] and b[1] <= pt[1] <= b[3]


def test_tiktok_bottom_bar_profile_and_plus():
    for w, h, f, bar in SHAPES:
        top, bot = h - bar - 0.06 * h, h - bar
        tabs = [(t, (w * i / 5, top, w * (i + 1) / 5, bot)) for i, t in enumerate(["หน้าหลัก", "เพื่อน", "", "กล่องข้อความ", ""])]
        xml = "<hierarchy>" + node(box=(0, 0, w, h)) + "".join(node(t, "สร้าง" if i == 2 else "", b, tap=True) for i, (t, b) in enumerate(tabs)) + "</hierarchy>"
        assert inside(pa.bottom_bar_last_tab(xml, w, h), tabs[4][1]), (w, h, bar)
        if bar == 0:
            assert inside(pa.bottom_create(xml, w, h), tabs[2][1]), (w, h)


def test_tiktok_camera_x_and_gallery_tile():
    for w, h, f, bar in SHAPES:
        x = box(w, h, 0.033, 0.067, 0.156, 0.123, f)
        side = min(w * 0.12 * f, 0.29 * w)
        tile = (w * 0.06, h - bar - 0.1 * h - side / 2, w * 0.06 + side, h - bar - 0.1 * h + side / 2)
        xml = "<hierarchy>" + node(box=(0, 0, w, h)) + node(desc="@2131823691", box=x, tap=True, cls="android.widget.ImageView") \
            + node("Lunaris - เสียงต้นฉบับ", box=box(w, h, 0.3, 0.067, 0.67, 0.123)) \
            + node(desc="ปิด", box=box(w, h, 0.68, 0.082, 0.78, 0.108), tap=True) \
            + node(box=tile, tap=True, cls="android.widget.FrameLayout") \
            + "".join(node(t, box=box(w, h, 0.1 + 0.2 * i, 0.9, 0.26 + 0.2 * i, 0.93), rid="x:id/tab_item_text") for i, t in enumerate(["60 วินาที", "15 วินาที", "รูปภาพ"])) + "</hierarchy>"
        assert pa.camera_page(xml)
        got = pa.camera_page_x(xml, w, h)
        assert got and inside(got, x), (w, h, f, got)
        assert inside(pa.bottom_left_tile(xml, w, h), tile), (w, h, f)


def test_showcase_handle_and_promo_x_scale():
    for w, h, f, bar in SHAPES:
        handle = box(w, h, 0.472, 0.756, 0.528, 0.782, f)
        xml = "<hierarchy>" + node(box=(0, 0, w, h)) + node(desc="เพิ่มขึ้น", box=handle, cls="android.widget.ImageView") \
            + node("ซื้อเลย", box=box(w, h, 0.66, 0.876, 0.79, 0.904, f), tap=True) + "</hierarchy>"
        assert inside(pa.panel_handle(xml, w, h), handle), (w, h, f)
        side = 104 * w / 1080
        xb = (w / 2 - side / 2, 0.64 * h, w / 2 + side / 2, 0.64 * h + side)
        promo = "<hierarchy>" + node(box=(0, 0, w, h)) + node("โค้ดส่วนลด 30%", box=box(w, h, 0.2, 0.4, 0.8, 0.47, f)) \
            + node("ซื้อเลย", box=box(w, h, 0.44, 0.55, 0.56, 0.575, f), tap=True) \
            + node(box=xb, tap=True, cls="android.widget.ImageView") + "</hierarchy>"
        got = pa.promo_close_x(promo, w, h)
        assert got and inside(got, xb), (w, h, got)


def test_send_arrow_beside_its_box_and_video_area():
    for w, h, f, bar in SHAPES:
        kb = h * 0.42   # the keyboard's height differs per phone: the arrow follows the text box, not the screen
        edit = (w * 0.15, h - kb - 0.06 * h * f, w * 0.82, h - kb)
        arrow = (w * 0.85, edit[1] + 5, w * 0.97, edit[3] - 5)
        xml = "<hierarchy>" + node(box=(0, 0, w, h)) + node("ลิงก์", box=edit, tap=True, cls="android.widget.EditText") \
            + node(desc="", box=arrow, tap=True, cls="android.widget.ImageView") + "</hierarchy>"
        assert inside(pa.right_of_row(xml, edit, w), arrow), (w, h, f)
        vid = (0, h * 0.05, w, h * 0.7)
        assert inside(pa.video_area_point("<hierarchy>" + node(box=vid, cls="android.view.TextureView") + "</hierarchy>"), vid)
    assert pa.video_area_point("<hierarchy></hierarchy>") is None


def test_no_tap_by_a_saved_place_is_left():
    src = open(pa.__file__, encoding="utf8").read()
    places = re.findall(r"\.click\(int\([wh]s? \* 0\.\d+\), int\([wh]s? \* 0\.\d+\)\)", src)
    assert not places, places
    offers = open(os.path.join(os.path.dirname(pa.__file__), "shopee_offers.py"), encoding="utf8").read()
    assert not re.findall(r"int\(w \* 0\.12\), int\(h \* 0\.23\)", offers)


if __name__ == "__main__":
    for k, fn in list(globals().items()):
        if k.startswith("test_"):
            fn()
    print("ok")
