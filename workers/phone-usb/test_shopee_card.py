"""30 Dec 21:38 (9e71064a, MAPLE'S): Shopee's big product card instead of the small strip.
Run: python workers/phone-usb/test_shopee_card.py"""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.time.sleep = lambda s: None
pa.log = lambda *a, **k: None

N = '<node text="{t}" content-desc="{d}" clickable="true" bounds="[{a},{b}][{e},{f}]" />'
CARD = (N.format(t="โปรโมชั่นลูกค้าใหม่", d="", a=40, b=1500, e=700, f=1560) + N.format(t="฿", d="", a=40, b=1700, e=80, f=1760)
        + N.format(t="449", d="", a=80, b=1700, e=200, f=1760) + N.format(t="", d="click video product card buynow", a=40, b=1450, e=1040, f=2000)
        + N.format(t="ซื้อเลย", d="", a=760, b=1880, e=1040, f=1980) + N.format(t="", d="close product panel", a=960, b=1460, e=1030, f=1530))
STRIP = N.format(t="MAPLE'S ครีม", d="", a=40, b=600, e=600, f=650) + N.format(t="฿449", d="", a=40, b=660, e=200, f=700)


class Phone:
    def __init__(self, sticky=False): self.card, self.sticky, self.taps = True, sticky, []
    def dump_hierarchy(self): return CARD if self.card else STRIP
    def click(self, x, y):
        self.taps.append((x, y))
        assert (960 <= x <= 1030 and 1460 <= y <= 1530), f"tapped {(x, y)}, not the close button"
        if not self.sticky:
            self.card = False


def test_card_closed_by_its_button_only():
    ph = Phone()
    assert pa.close_product_card(ph) is True and ph.taps == [(995, 1495)] and not ph.card


def test_no_card_nothing_tapped():
    ph = Phone(); ph.card = False
    assert pa.close_product_card(ph) is None and not ph.taps


def test_a_card_that_stays_is_reported():
    ph = Phone(sticky=True)
    assert pa.close_product_card(ph) is False and len(ph.taps) == 2


def test_look_closes_the_card_and_keeps_a_picture():
    src = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")
    body = src[src.index("def cmd_shopee_delete("):]
    look = body[body.index("    if look:\n        snap(d, \"sd-found\""):]
    assert look.index('close_product_card(d, "found")') < look.index("price = next(")
    assert 'fail("card"' in look
    one = body[body.index("def open_and_read("):body.index("def close_sheet(")]
    assert one.index("close_product_card(") < one.index("words = page_words()")


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"):
            f(); print("ok", k)
