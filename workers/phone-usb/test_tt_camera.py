"""31 Dec 13:52 (lunarissie, dump tiktok-camera, 1080x2340): the camera opened with a sound already on ("Lunaris -
เสียงต้นฉบับ") and mode tabs 60 วินาที / 15 วินาที / รูปภาพ / ข้อความ, no "กล้อง". Only the bottom bar's + is pressed;
the camera page is known by its tabs too; with a sound on it is left and + pressed again."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import phone_agent as pa

W, H = 1080, 2340


def n(text="", desc="", box=(0, 0, W, H), rid=""):
    l, t, r, b = box
    return f'<node text="{text}" content-desc="{desc}" resource-id="{rid}" class="android.widget.TextView" bounds="[{l},{t}][{r},{b}]" />'


FEED = "<hierarchy>" + n(desc="สร้าง", box=(900, 600, 1040, 700)) + n(desc="สร้าง", box=(470, 2200, 610, 2320)) + "</hierarchy>"
CAMERA_SOUND = "<hierarchy>" + n(box=(0, 0, W, H)) + n("Lunaris - เสียงต้นฉบับ", box=(300, 120, 780, 190)) + "".join(
    n(t, box=(100 + 200 * i, 2100, 280 + 200 * i, 2160), rid="com.ss.android.ugc.trill:id/tab_item_text")
    for i, t in enumerate(["60 วินาที", "15 วินาที", "รูปภาพ", "ข้อความ"])) + "</hierarchy>"
CAMERA_CLEAN = CAMERA_SOUND.replace("Lunaris - เสียงต้นฉบับ", "เพิ่มเสียง")
# 13:52:12 dump, as read by the phone thread
DUMP = "<hierarchy>" + n(box=(0, 0, W, H)) + "".join([
    n("ทุกเอฟเฟกต์", box=(390, 2064, 690, 2208), rid="com.ss.android.ugc.trill:id/ys_"),
    n(desc="ปิด", box=(912, 2079, 1026, 2193), rid="com.ss.android.ugc.trill:id/ys5"),
    n(desc="@2131823603", box=(375, 1662, 705, 1992), rid="com.ss.android.ugc.trill:id/vy1"),
    n(desc="เสียง: เสียงต้นฉบับ - Lunaris โดย Lunaris", box=(247, 156, 721, 288), rid="com.ss.android.ugc.trill:id/gfb"),
    n(desc="ปิด", box=(730, 192, 838, 252), rid="com.ss.android.ugc.trill:id/gf3"),
    n(desc="@2131823691", box=(36, 156, 168, 288), rid="com.ss.android.ugc.trill:id/n6p"),
]) + "".join(n(t, box=(100 + 200 * i, 2240, 280 + 200 * i, 2300), rid="com.ss.android.ugc.trill:id/tab_item_text")
             for i, t in enumerate(["60 วินาที", "15 วินาที", "รูปภาพ", "ข้อความ"])) + "</hierarchy>"


def test_the_1352_dump_is_left_by_the_page_x_only():
    assert pa.camera_page(DUMP) and pa.camera_extras(DUMP).startswith("เสียงติดมา")
    assert pa.camera_page_x(DUMP, W, H) == (102, 222)          # never (969, 2136) or (784, 222)
    effects_only = DUMP.replace("เสียง: เสียงต้นฉบับ - Lunaris โดย Lunaris", "เพิ่มเสียง")
    assert pa.camera_extras(effects_only) == "แถบเอฟเฟกต์เปิดอยู่"
    assert pa.camera_page_x(FEED, W, H) is None
FLIP = "<hierarchy>" + n(box=(0, 0, W, H)) + n("พลิก", box=(950, 200, 1050, 260)) + n("แฟลช", box=(950, 400, 1050, 460)) + "</hierarchy>"


def test_only_the_bottom_bar_plus():
    assert pa.bottom_create(FEED, W, H) == (540, 2260)
    assert pa.bottom_create(FEED.replace('bounds="[470,2200][610,2320]"', 'bounds="[470,1200][610,1300]"'), W, H) is None


def test_camera_page_by_its_tabs_or_flip_and_flash():
    assert pa.camera_page(CAMERA_SOUND) and pa.camera_page(CAMERA_CLEAN) and pa.camera_page(FLIP)
    assert not pa.camera_page(FEED)


def test_a_sound_already_on_is_not_used():
    assert pa.camera_extras(CAMERA_SOUND).startswith("เสียงติดมา")
    assert pa.camera_extras(CAMERA_SOUND.replace("Lunaris - เสียงต้นฉบับ", "เสียง: Lunaris")).startswith("เสียงติดมา")
    assert pa.camera_extras(CAMERA_CLEAN) == ""


def test_the_post_flow_uses_them():
    src = open(pa.__file__, encoding="utf8").read()
    i = src.index("plus = bottom_create(_dump(d), w, h)")
    assert i < src.index("camera_extras(xml)", i) < src.index("tiktok_home(d, pkg, stay=True)", i) < src.index("# 3. gallery thumbnail", i)
    assert 'plus = d(description="สร้าง")' not in src
    assert src.index("camera_page_x(xml, w, h)", i) < src.index("tiktok_home(d, pkg, stay=True)", i)


if __name__ == "__main__":
    for k, fn in list(globals().items()):
        if k.startswith("test_"):
            fn()
    print("ok")
