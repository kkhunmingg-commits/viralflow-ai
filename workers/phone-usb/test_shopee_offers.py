"""Tests for shopee_offers.py. Run from workers/phone-usb (or with a stub phone_agent): python -m unittest test_shopee_offers"""
import ast, sys, types, unittest
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
if "phone_agent" not in sys.modules:  # the real one needs uiautomator2 and a phone: a stub is enough here
    try:
        import phone_agent  # noqa: F401
    except Exception:
        stub = types.ModuleType("phone_agent")
        stub.WEB_STATE = Path("/nonexistent/web-state.json")
        sys.modules["phone_agent"] = stub
import shopee_offers as O, shopee_pick as P

W, H = 1080, 2400
def node(text="", box=(0, 0, 10, 10), clickable=False, desc=""):
    l, t, r, b = box
    return f'<node text="{text}" content-desc="{desc}" clickable="{str(clickable).lower()}" package="com.shopee.th" bounds="[{l},{t}][{r},{b}]">'
def row(y, name, rate, price, sold):
    return "".join([node("", (0, y, 1080, y + 300), True), node(name, (300, y + 20, 900, y + 80)), node(f"ค่าคอมสูงสุด {rate}%", (300, y + 90, 700, y + 130)),
                    node(f"฿{price}", (300, y + 140, 600, y + 190)), node(sold, (600, y + 140, 900, y + 190)), node("เพิ่ม", (900, y + 200, 1060, y + 280), True)])
SCREEN = "<hierarchy>" + row(400, "Jmax JM-4D ลำโพงบลูทูธ เสียงดี", 4, 360, "ขายแล้ว 2พัน+ ชิ้น") + row(720, "ครีมกันแดด SPF50 50ml", 12, "199", "ขายแล้ว 1.5หมื่น ชิ้น") + \
         row(1040, "สบู่ 10 แถม 2 ก้อน", 20, 500, "ขายแล้ว 9พัน ชิ้น") + row(1360, "RIFOAM โฟมล้างหน้า", 30, 300, "ขายแล้ว 3หมื่น ชิ้น") + "</hierarchy>"


class FakeSel:
    def __init__(self, dev, kw): self.dev, self.kw = dev, kw
    @property
    def info(self): return {"text": self.kw.get("text", "")}
    def click(self): self.dev.clicked.append(("sel", self.kw)); return True
    def click_exists(self, timeout=0): return self.click()
class FakeDevice:
    def __init__(self, xml=SCREEN): self.xml, self.clicked = xml, []
    def __call__(self, **kw): return FakeSel(self, kw)
    def dump_hierarchy(self): return self.xml
    def click(self, x, y): self.clicked.append(("xy", x, y)); return True
    def window_size(self): return W, H


class Safety(unittest.TestCase):
    def test_refuses_add_and_post_by_label(self):
        d = O.SafeTaps(FakeDevice())
        for label in ["เพิ่ม", "โพสต์", "Post", "ยืนยัน", "เสร็จ", "เพิ่มสินค้า (1)", "เลือก"]:
            with self.assertRaises(O.Refused, msg=label):
                d(text=label).click()
        self.assertEqual(d._d.clicked, [])

    def test_refuses_add_by_position(self):
        d = O.SafeTaps(FakeDevice())
        with self.assertRaises(O.Refused):
            d.click(980, 640)  # inside the first row's "เพิ่ม"
        self.assertEqual(d._d.clicked, [])

    def test_allows_the_steps_it_needs(self):
        d = O.SafeTaps(FakeDevice())
        for label in ["Affiliate", "สินค้าขายดี", "Live & Video", "ถัดไป", "แตะเพื่อเพิ่มสินค้า", "ทิ้งโพสต์", "คลังภาพ"]:
            d(text=label).click()
        d.click(500, 2350)
        self.assertEqual(len(d._d.clicked), 8)

    def test_no_live_flag_and_no_unsafe_tap_in_code(self):
        src = (HERE / "shopee_offers.py").read_text(encoding="utf-8")
        self.assertNotIn("--live", src)
        tree = ast.parse(src)
        for n in ast.walk(tree):  # every literal passed to a tap helper must be an allowed label
            if isinstance(n, ast.Call) and getattr(n.func, "attr", "") in ("tap_any", "tap_exact", "_tap_exact", "tap_exact_once"):
                for lst in [a for a in n.args if isinstance(a, ast.List)]:
                    for e in lst.elts:
                        self.assertFalse(O.forbidden(e.value), e.value)
        self.assertNotIn("record_post", src)
        self.assertNotIn("pa.shopee_pick(", src); self.assertNotIn("shopee_add_product", src)


class Reading(unittest.TestCase):
    def test_rows(self):
        rows = O.parse_rows(SCREEN, W, H)
        self.assertEqual(len(rows), 4)
        self.assertEqual(rows[0]["title"], "Jmax JM-4D ลำโพงบลูทูธ เสียงดี")
        self.assertAlmostEqual(rows[0]["rateUpTo"], 0.04); self.assertEqual(rows[0]["price"], 360); self.assertEqual(rows[0]["sold"], 2000)
        self.assertEqual(rows[1]["sold"], 15000)

    def test_sold_count(self):
        for t, n in [("ขายแล้ว 2พัน+ ชิ้น", 2000), ("ขายแล้ว 1.2หมื่น", 12000), ("ขายแล้ว 856 ชิ้น", 856), ("ขายแล้ว 3k+", 3000), ("", None)]:
            self.assertEqual(O.sold_count(t), n, t)

    def test_rank_filters_and_order(self):
        picks = O.rank(O.parse_rows(SCREEN, W, H), dict(P.DEFAULTS), {}, date(2026, 12, 30), 10)
        self.assertEqual([p["title"][:4] for p in picks], ["ครีม", "Jmax"])  # 23.88 x log 15001 beats 14.4 x log 2001
        self.assertIn("commissionUpToBaht", picks[0])

    def test_rank_no_repeat(self):
        rows = O.parse_rows(SCREEN, W, H)
        picks = O.rank(rows, dict(P.DEFAULTS), {"ครีมกันแดดspf5050ml": "2026-12-20"}, date(2026, 12, 30), 10)
        self.assertEqual([p["title"][:4] for p in picks], ["Jmax"])


class GivingWay(unittest.TestCase):
    def test_busy_when_jobs_queued(self):
        old = (O.queued_jobs, O.running_posts)
        try:
            O.queued_jobs, O.running_posts = (lambda: 2), (lambda: [])
            self.assertTrue(O.phone_busy())
            with self.assertRaises(O.GaveWay):
                O.check_way()
            O.queued_jobs, O.running_posts = (lambda: 0), (lambda: ["python phone_agent.py --device x shopee-post a.mp4 cap"])
            self.assertTrue(O.phone_busy())
            O.queued_jobs, O.running_posts = (lambda: 0), (lambda: [])
            self.assertEqual(O.phone_busy(), "")
        finally:
            O.queued_jobs, O.running_posts = old


def test_from_web_is_not_busy_with_itself():
    import json as _json, tempfile, pathlib as _pl
    import shopee_offers as so
    tmp = _pl.Path(tempfile.mkdtemp()) / "web-state.json"
    tmp.write_text(_json.dumps({"jobs": [{"product": {"shopeeOffers": {"screens": 6}}}]}), encoding="utf-8")
    so.pa.WEB_STATE = tmp
    so.FROM_WEB = False
    assert so.queued_jobs() == 1
    so.FROM_WEB = True
    assert so.queued_jobs() == 0
    tmp.write_text(_json.dumps({"jobs": [{"product": {"shopeeOffers": {}}}, {"product": {"title": "post"}}]}), encoding="utf-8")
    assert so.queued_jobs() == 1
    print("from web ok")


if __name__ == "__main__":
    test_from_web_is_not_busy_with_itself()
    unittest.main()
