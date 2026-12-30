"""29 Dec 20:41 (Lunio): TikTok's refusal box after "เพิ่มในโชว์เคส". Run: python workers/phone-usb/test_tiktok_refused.py"""
import importlib.util
import pathlib
import re

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
clock = {"t": 0.0}
pa.time.time = lambda: clock["t"]
pa.time.sleep = lambda s: clock.__setitem__("t", clock["t"] + s)

BOX = ('<node text="สินค้าไม่พร้อมจำหน่าย" bounds="[100,900][980,960]" />'
       '<node text="สินค้านี้มีข้อจำกัดโปรโมชั่นแบบชั่วคราว โปรดไปที่มาร์เก็ตเพลสสินค้าเพื่อเลือกสินค้าอื่น" bounds="[100,980][980,1100]" />'
       '<node text="รับทราบ" clickable="true" bounds="[100,1150][980,1250]" />')


class Phone:
    def __init__(self, box_at): self.box_at = box_at

    def dump_hierarchy(self):
        return BOX if self.box_at is not None and clock["t"] >= self.box_at else '<node text="เพิ่มในโชว์เคส" bounds="[0,2000][1080,2100]" />'


def test_box_read_after_the_tap():
    clock["t"] = 0.0
    assert pa.refusal_shown(Phone(0)) == "สินค้าไม่พร้อมจำหน่าย · มีข้อจำกัดโปรโมชั่นชั่วคราว"
    clock["t"] = 0.0
    assert pa.refusal_shown(Phone(3)).startswith("สินค้าไม่พร้อมจำหน่าย")   # the box comes a moment later
    clock["t"] = 0.0
    assert pa.refusal_shown(Phone(None)) == "" and clock["t"] >= 6
    clock["t"] = 0.0
    assert pa.refusal_shown(Phone(None), wait=0) == "" and clock["t"] == 0


def test_box_read_before_any_other_tap():
    src = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")
    body = src[src.index("def tiktok_add_to_showcase("):src.index("def refusal_shown(")]
    tap = body.index('hit[0].click()')
    assert tap < body.index("refusal_shown(d, wait=6)") < body.index('tap_exact(d, ["เพิ่ม", "ยืนยัน", "ตกลง"', tap)


SHOP = ('<node text="Mall Lunio หมอนหนุน" bounds="[0,700][1080,800]" />'
        '<node text="สินค้านี้ไม่มีสิทธิ์ในการรับค่าคอมมิชชั่น" bounds="[0,1700][1080,1800]" />'
        '<node text="ซื้อเลย" clickable="true" bounds="[540,1900][1060,2000]" />')
POST = ('<node text="Lunio หมอนหนุน" bounds="[0,900][1080,960]" />'
        '<node class="android.widget.EditText" text="คลิปดี #fyp" bounds="[0,200][800,500]" />'
        '<node text="โพสต์" class="android.widget.Button" bounds="[560,2000][1060,2100]" />')


class Sel:
    def __init__(self, ok): self.exists = ok


class Screen:
    def __init__(self, xml): self.xml = xml
    def dump_hierarchy(self): return self.xml
    def __call__(self, text=None, className=None, **_):
        x = self.xml
        ok = (text is None or f'text="{text}"' in x) and (className is None or f'class="{className}"' in x)
        return Sel(ok and (text is not None or className is not None))


def test_shop_page_is_never_the_post_screen():
    assert pa.tiktok_shop_page(Screen(SHOP)) and not pa.tiktok_post_screen(Screen(SHOP))
    assert pa.refusal_shown(Screen(SHOP), wait=0).startswith("ไม่มีสิทธิ์ในการรับค่าคอมมิชชั่น")
    assert pa.tiktok_post_screen(Screen(POST)) and not pa.tiktok_shop_page(Screen(POST))
    assert not pa.tiktok_post_screen(Screen(""))  # unreadable: not sure, so not the post screen


def test_basket_and_red_button_guards_in_order():
    src = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")
    add = src[src.index("def tiktok_add_product("):src.index("def tiktok_anchor_labels(")]
    pick = add.index("confirm_add_product_dialog(d)")
    assert pick < add.index("refusal_shown(d, wait=3)") < add.index("verify_tiktok_product(d, title, other")
    assert add.index("tiktok_post_screen(d) and tiktok_anchor_labels(d, [title]") < add.index('log("TikTok: product added as basket")')
    post = src[src.index('red = None\n    if not post_btn.exists'):src.index('log("tap \'โพสต์\'")')]
    assert post.index("tiktok_shop_page(d, words)") < post.index("find_color_button(d, (254, 44, 85)")
    assert post.index("tiktok_shop_page(d):") < post.index("d.click(*red)")
    assert "except TikTokUnavailable as e:" in src[src.index("tiktok_add_product(d, job_product(), fail)") - 40:][:400]


NEW_POST = ('<node text="" resource-id="com.ss.android.ugc.trill:id/x" class="android.widget.EditText" bounds="[0,200][800,500]" />'
            '<node text="ลิงก์" resource-id="" class="android.widget.TextView" bounds="[40,1460][300,1527]" />'
            '{chip}'
            '<node text="การเผยแพร่เนื้อหาและโฆษณา" resource-id="" class="android.widget.TextView" bounds="[40,1640][700,1700]" />'
            '<node text="แชร์" resource-id="" class="android.widget.TextView" bounds="[40,1760][300,1820]" />')
CHIP = ('<node text="Madame Fin น้ำหอม" resource-id="com.ss.android.ugc.trill:id/dje" class="android.widget.TextView" bounds="[138,1550][433,1598]" />'
        '<node text="" resource-id="" content-desc="ปิด" class="android.widget.ImageView" bounds="[451,1549][502,1600]" />')
OLD_POST = ('<node text="เพิ่มลิงก์" resource-id="" class="android.widget.TextView" bounds="[40,1400][300,1460]" />'
            '<node text="Duchess เครื่องชงกาแฟ" resource-id="com.ss.android.ugc.trill:id/col" class="android.widget.TextView" bounds="[40,1480][600,1530]" />')


OLD_NO_BASKET = ('<node text="เพิ่มลิงก์" resource-id="" class="android.widget.TextView" bounds="[40,1400][300,1460]" />'
                 '<node text="ทุกคนสามารถดูโพสต์นี้ได้" resource-id="" class="android.widget.TextView" bounds="[40,1480][600,1530]" />'
                 '<node text="ตัวเลือกเพิ่มเติม" resource-id="" class="android.widget.TextView" bounds="[40,1560][600,1610]" />'
                 '<node text="3" resource-id="" class="android.widget.TextView" bounds="[40,1650][100,1700]" />')


def test_basket_chip_on_both_layouts():
    assert pa.anchor_labels_from(NEW_POST.format(chip=CHIP)) == ["Madame Fin น้ำหอม"]
    assert pa.anchor_labels_from(NEW_POST.format(chip="")) == []  # no basket: the rows below never count
    # 30 Dec: the older layout counts only the picked product's name or a text with the close icon
    assert pa.anchor_labels_from(OLD_POST, ["Duchess เครื่องชงกาแฟ CM5810B"]) == ["Duchess เครื่องชงกาแฟ"]
    assert pa.anchor_labels_from(OLD_POST) == []
    assert pa.anchor_labels_from(OLD_NO_BASKET, ["Duchess เครื่องชงกาแฟ"]) == []
    closed = OLD_NO_BASKET + ('<node text="Lunio หมอนหนุน" resource-id="" class="android.widget.TextView" bounds="[138,1720][433,1768]" />'
                              '<node text="" resource-id="" content-desc="ปิด" class="android.widget.ImageView" bounds="[451,1719][502,1770]" />')
    assert pa.anchor_labels_from(closed) == ["Lunio หมอนหนุน"]


def test_real_post_screen_dump():
    """30 Dec 11:04 (practice 0.24, Madame Fin on lunarissie, TikTok 48.4.2): the nodes of that dump that matter, verbatim."""
    xml = pathlib.Path(__file__).with_name("fixtures").joinpath("tt-post-48-4-2.xml").read_text(encoding="utf-8")
    assert pa.anchor_labels_from(xml) == ["**NEW Package** Madame Fin โปร"]
    bare = re.sub(r"<!--CHIP-->.*?<!--/CHIP-->", "", xml, flags=re.S)
    assert pa.anchor_labels_from(bare) == []
    assert pa.tiktok_post_screen(Screen(xml)) and not pa.tiktok_shop_page(Screen(xml))
    assert not pa.tiktok_shop_page(Screen(xml.replace("กลิ่นหอม #น้ำหอมพกพา", "ซื้อเลย #น้ำหอมพกพา")))


def test_our_caption_never_makes_a_shop_page():
    xml = POST.replace('text="คลิปดี #fyp"', 'text="ซื้อเลย ลดราคา #fyp"')
    assert not pa.tiktok_shop_page(Screen(xml)) and pa.tiktok_post_screen(Screen(xml))


class Box:
    """A screen with a centred white box and no words (or the app's no-words mark)."""
    def __init__(self, xml): self.xml, self.clicks = xml, []
    def dump_hierarchy(self): return self.xml
    def __call__(self, **_): return Sel(False)
    def click(self, *a): self.clicks.append(a)
    def window_size(self): return (1080, 2340)


def test_unreadable_box_after_add_is_a_refusal_never_tapped():
    clock["t"] = 0.0
    pa.snap = lambda *a, **k: None
    for xml, shown in (('<hierarchy vf-no-words="1"></hierarchy>', False), ('<hierarchy><node resource-id="vf:no-words" class="vf.NoWords" bounds="[0,0][1,1]" /></hierarchy>', False),
                       ('<hierarchy></hierarchy>', True)):
        pa._add_dialog_shown = lambda d, s=shown: s
        box = Box(xml)
        try:
            pa.confirm_add_product_dialog(box); raised = False
        except pa.TikTokUnavailable:
            raised = True
        assert raised and box.clicks == []


if __name__ == "__main__":
    test_unreadable_box_after_add_is_a_refusal_never_tapped()
    test_basket_chip_on_both_layouts(); test_real_post_screen_dump(); test_our_caption_never_makes_a_shop_page()
    test_box_read_after_the_tap(); test_box_read_before_any_other_tap()
    test_shop_page_is_never_the_post_screen(); test_basket_and_red_button_guards_in_order(); print("refused ok")
