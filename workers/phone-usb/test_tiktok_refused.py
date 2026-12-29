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


if __name__ == "__main__":
    test_box_read_after_the_tap(); test_box_read_before_any_other_tap(); print("refused ok")
