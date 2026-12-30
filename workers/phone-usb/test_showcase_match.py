"""30 Dec 15:38 (c801815d, lunarissie, Arboleaf body-fat scale): the first search result, the brand's food scale, had its
green tick trusted. The opened product must be the clip's product before a tick is trusted or anything is added.
Run: python workers/phone-usb/test_showcase_match.py"""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.time.sleep = lambda s: None
logs = []
pa.log = lambda m, *a, **k: logs.append(m)
for name in ("snap", "dump", "adb", "_dismiss_tiktok_prompts", "_tiktok_clear_screen", "human_pause"):
    setattr(pa, name, lambda *a, **k: None)
pa.tap_exact = lambda *a, **k: False
pa.refusal_shown = lambda *a, **k: ""
pa.reader_blind = lambda d: False

BODY = "เครื่องชั่งน้ำมันในร่างกายอัจฉริยะ Arboleaf วัดไขมัน 14 ค่า เชื่อมแอป"
FOOD = "เครื่องชั่งอาหาร Arboleaf – เครื่องชั่งครัวดิจิทัลความแม่นยำ 1 กรัม"
PRODUCT = {"tiktokId": "17", "title": BODY}


def card(name, price, l, t):
    row = '<node text="{}" resource-id="" class="android.widget.TextView" package="com.ss.android.ugc.trill" content-desc="" bounds="[{},{}][{},{}]" />'
    return row.format(name, l, t, l + 500, t + 80) + row.format(price, l, t + 100, l + 200, t + 150)


SEARCH = '<node content-desc="แผ่นล่าง" package="com.ss.android.ugc.trill" bounds="[0,300][1080,2208]" />'


class Sel:
    def __init__(self, ok, phone=None, key=None): self.exists, self.phone, self.key = ok, phone, key
    def click(self): self.phone.clicks.append(self.key); self.phone.on_click(self.key)


class Phone:
    def __init__(self, sheet, pdp):
        self.screen, self.sheet, self.pdp, self.clicks = "none", sheet, pdp, []
    def window_size(self): return (1080, 2340)
    def xml(self): return {"sheet": SEARCH + self.sheet, "pdp": self.pdp}.get(self.screen, "")
    def dump_hierarchy(self): return self.xml()
    def __call__(self, text=None, description=None, textContains=None, descriptionContains=None, **_):
        x = self.xml()
        ok = (text and f'text="{text}"' in x) or (description and f'content-desc="{description}"' in x) \
            or (textContains and textContains in x) or (descriptionContains and descriptionContains in x)
        return Sel(bool(ok), self, text or description)
    def on_click(self, key): pass
    def click(self, x, y):
        self.clicks.append((int(x), int(y)))
        if self.screen == "sheet":
            self.screen = "pdp"
    def swipe(self, *a, **k): pass
    def press(self, key):
        if key == "back" and self.screen == "pdp":
            self.screen = "sheet"
    def app_start(self, *a, **k): self.screen = "none"


def opened(phone):
    real = pa.adb
    pa.adb = lambda *a: setattr(phone, "screen", "sheet")
    try:
        return pa.tiktok_add_to_showcase(phone, "com.ss.android.ugc.trill", PRODUCT)
    finally:
        pa.adb = real


ADD_BAR = (540, int(2340 * 0.893))


def test_rules_are_the_basket_check():
    assert pa.showcase_name_ok(PRODUCT, BODY) and pa.showcase_name_ok(PRODUCT, BODY[:30])
    assert not pa.showcase_name_ok(PRODUCT, FOOD) and not pa.showcase_name_ok(PRODUCT, FOOD[:30])


def test_only_other_products_stops_with_a_named_note():
    ticks = []
    pa._showcase_ticked = lambda d: ticks.append(1) or True
    phone = Phone(card(FOOD, "฿949.00", 40, 900) + card("Arboleaf เครื่องชั่งกระเป๋าเดินทาง ดิจิทัล", "฿399", 560, 900), "")
    logs.clear()
    try:
        opened(phone)
    except pa.ShowcaseNoMatch as e:
        note = str(e)
    else:
        raise AssertionError("no stop")
    assert "ไม่เจอ 'เครื่องชั่งน้ำมันในร่างกายอัจฉริยะ" in note and "เครื่องชั่งอาหาร Arboleaf" in note and "฿949.00" in note
    assert not ticks and ADD_BAR not in phone.clicks and not [c for c in phone.clicks if isinstance(c, str)]
    assert any("another product" in m and "฿949.00" in m for m in logs)


def test_the_matching_card_is_opened_not_the_first():
    pa._showcase_ticked = lambda d: True
    phone = Phone(card(FOOD, "฿949.00", 40, 900) + card(BODY, "฿590", 560, 900), "")
    logs.clear()
    opened(phone)
    assert phone.clicks[0] == (810, 940)   # the body scale's card, on the right
    assert any("clip's product is already in this account's showcase" in m for m in logs)


def test_unreadable_cards_and_page_add_nothing():
    ticks = []
    pa._showcase_ticked = lambda d: ticks.append(1) or False
    phone = Phone("", "")
    logs.clear()
    opened(phone)
    assert not ticks and ADD_BAR not in phone.clicks and not [c for c in phone.clicks if isinstance(c, str)]
    assert any("cannot be read" in m for m in logs)


def test_unreadable_cards_then_another_product_page_tries_the_next_then_stops():
    pa._showcase_ticked = lambda d: True
    phone = Phone("", card(FOOD, "฿949.00", 40, 700))
    try:
        opened(phone)
    except pa.ShowcaseNoMatch as e:
        assert "เครื่องชั่งอาหาร Arboleaf" in str(e) and "฿949.00" in str(e)
    else:
        raise AssertionError("no stop")
    assert [c for c in phone.clicks if isinstance(c, tuple)] == [(259, 1310), (799, 1310)]


def test_result_rows_read_name_and_price():
    xml = ('<node content-desc="button_add_product" bounds="[900,800][1040,880]" />'
           '<node text="เครื่องชั่งอาหาร Arboleaf – เครื่องชั่งครัว" bounds="[300,760][880,820]" /><node text="฿949.00" bounds="[300,840][500,880]" />'
           '<node content-desc="button_add_product" bounds="[900,1100][1040,1180]" />'
           '<node text="Arboleaf เครื่องชั่งน้ำหนัก" bounds="[300,1060][880,1120]" />')
    assert pa.result_rows(xml) == [("เครื่องชั่งอาหาร Arboleaf – เครื่องชั่งครัว", "฿949.00"), ("Arboleaf เครื่องชั่งน้ำหนัก", "")]


def test_a_read_name_is_not_a_blind_reader():
    restarts = []
    pa.restart_reader = lambda d: restarts.append(1)
    pa._screen_texts = lambda d: ["เครื่องชั่งอาหาร Arboleaf – เค"]
    class Stop(Exception): pass
    def fail(name, msg): raise Stop(msg)
    try:
        pa.verify_tiktok_product(None, BODY, fail)
    except Stop as e:
        assert "เครื่องชั่งอาหาร Arboleaf" in str(e)
    assert not restarts
    pa._screen_texts = lambda d: []
    assert pa.verify_tiktok_product(None, BODY, fail) is False and len(restarts) == 2


def test_failure_note_leaves_out_the_keyboard():
    class D:
        def dump_hierarchy(self):
            return ('<node text="" content-desc="Open features menu" package="com.google.android.inputmethod.latin" />'
                    '<node text="q" package="com.google.android.inputmethod.latin" />'
                    '<node text="เปลี่ยนชื่อสินค้า" package="com.ss.android.ugc.trill" />')
    assert pa.screen_words(D()) == " · บนจอเห็น: เปลี่ยนชื่อสินค้า"


def test_way_out_reaches_the_feed_and_never_a_draft():
    class T:
        def __init__(self): self.page, self.taps, self.home = "camera", [], 0
        def app_stop(self, p): pass
        def app_start(self, p, **k): self.page = "camera"
        def app_current(self): return {"package": "com.ss.android.ugc.trill"}
        def window_size(self): return (1080, 2340)
        def dump_hierarchy(self):
            return {"camera": '<node content-desc="ปิด" bounds="[30,120][130,220]" /><node text="บันทึกฉบับร่าง" bounds="[0,900][1080,1000]" />',
                    "feed": '<node text="สำหรับคุณ" bounds="[400,120][700,200]" /><node content-desc="หน้าหลัก" bounds="[0,2100][200,2200]" />'}[self.page]
        def __call__(self, text=None, description=None, **_):
            x = self.dump_hierarchy(); key = text or description
            sel = Sel(bool(key) and (f'"{key}"' in x))
            sel.click = lambda: (self.taps.append(key), setattr(self, "page", "feed"))
            return sel
        def press(self, k): self.home += k == "home"
    pa.dismiss_tiktok_box = lambda d: None
    pa._ACCT["in_use"] = False
    t = T()
    assert pa.tiktok_home(t, "com.ss.android.ugc.trill") and t.taps == ["ปิด"] and t.home == 1


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"):
            f(); print("ok", k)
