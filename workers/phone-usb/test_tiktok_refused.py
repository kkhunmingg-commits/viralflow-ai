"""29 Dec 20:41 (Lunio): TikTok's refusal box after "เพิ่มในโชว์เคส". Run: python workers/phone-usb/test_tiktok_refused.py"""
import importlib.util
import pathlib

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
    assert add.index("tiktok_post_screen(d) and tiktok_anchor_labels(d)") < add.index('log("TikTok: product added as basket")')
    post = src[src.index('red = None\n    if not post_btn.exists'):src.index('log("tap \'โพสต์\'")')]
    assert post.index("tiktok_shop_page(d, words)") < post.index("find_color_button(d, (254, 44, 85)")
    assert post.index("tiktok_shop_page(d):") < post.index("d.click(*red)")
    assert "except TikTokUnavailable as e:" in src[src.index("tiktok_add_product(d, job_product(), fail)") - 40:][:400]


if __name__ == "__main__":
    test_box_read_after_the_tap(); test_box_read_before_any_other_tap()
    test_shop_page_is_never_the_post_screen(); test_basket_and_red_button_guards_in_order(); print("refused ok")
