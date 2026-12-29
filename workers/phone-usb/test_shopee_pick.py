import csv, json, sys, tempfile, unittest
from datetime import date
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import shopee_pick as P

HEAD = ["itemid", "shopid", "title", "sale_price", "item_sold", "item_rating", "commission_rate", "image_link", "product_link", "shop_name", "stock"]

def row(i, title, price=300, sold="1.2k", rating=4.8, rate="10%", shop=None, img=True, stock=10):
    return [str(i), str(shop or i), title, str(price), str(sold), str(rating), rate,
            "https://cf.shopee.co.th/file/x.jpg" if img else "", f"https://shopee.co.th/p/{i}", f"shop{shop or i}", str(stock)]

def write(rows, head=HEAD):
    f = tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8", newline="")
    w = csv.writer(f); w.writerow(head); w.writerows(rows); f.close()
    return Path(f.name)

class T(unittest.TestCase):
    def test_multi_pack(self):
        for t in ["ครีม 5 กล่อง", "น้ำยา แพ็ค 2", "สบู่ 10 แถม 2", "ซื้อ 1 แถม 1", "ถุงเท้า 12 คู่", "Tissue x3", "ยกลัง น้ำดื่ม", "Set 3 ชิ้น"]:
            self.assertTrue(P.is_multi_pack(t), t)
        for t in ["ครีมกันแดด 50ml", "หม้อทอด 5 ลิตร", "พัดลม 16 นิ้ว", "เครื่องปั่น 1 ชิ้น", "iPhone 15 case", "ที่ชาร์จ 20W", "กระเป๋า 24 นิ้ว"]:
            self.assertFalse(P.is_multi_pack(t), t)

    def test_rank_and_filters(self):
        f = write([
            row(1, "หม้อทอดไร้น้ำมัน", price=1000, sold="500", rate="5%"),     # 50 baht
            row(2, "ครีมหน้าใส", price=200, sold="10k", rate="20%"),           # 40 baht, sells more
            row(3, "RIFOAM โฟมล้างหน้า", price=500, rate="30%"),              # blocked
            row(4, "เครื่องสั่นสลายไขมัน", price=900, rate="30%"),            # blocked
            row(5, "สบู่ 10 แถม 2", price=500, rate="30%"),                   # multi pack
            row(6, "ไม่มีรีวิวดี", rating=3.9, rate="30%"),                    # low rating
            row(7, "ของหมด", stock=0, rate="30%"),
            row(8, "ไม่มีรูป", img=False, rate="30%"),
        ])
        rows, cols = P.read_feed(f)
        prods = [p for p in (P.to_product(r, cols) for r in rows) if p]
        chosen, why = P.pick(prods, dict(P.DEFAULTS), {}, date(2026, 12, 29))
        self.assertEqual([c["itemId"] for c in chosen], ["2", "1"])
        self.assertEqual(why["blocked"], 2); self.assertEqual(why["multi_pack"], 1)
        self.assertEqual(why["low_rating"], 1); self.assertEqual(why["no_stock"], 1); self.assertEqual(why["no_photo"], 1)
        self.assertEqual(chosen[0]["sold"], 10000); self.assertAlmostEqual(chosen[0]["commissionBaht"], 40)

    def test_no_repeat_and_shop_cap(self):
        f = write([row(i, f"สินค้า {chr(65+i)}", shop=1) for i in range(1, 5)] + [row(9, "ซ้ำเมื่อวาน")])
        rows, cols = P.read_feed(f)
        prods = [p for p in (P.to_product(r, cols) for r in rows) if p]
        chosen, why = P.pick(prods, dict(P.DEFAULTS), {"9": "2026-12-28"}, date(2026, 12, 29))
        self.assertEqual(len(chosen), 2)  # one shop at most 2
        self.assertEqual(why["repeat"], 1)

    def test_no_commission_column(self):
        f = write([row(1, "x")[:6]], head=HEAD[:6])
        with self.assertRaises(P.FeedError) as e:
            P.read_feed(f)
        self.assertEqual(e.exception.code, 3)

    def test_main_writes_list(self):
        out = Path(tempfile.mkdtemp())
        f = write([row(1, "หม้อทอด"), row(2, "พัดลม")])
        self.assertEqual(P.main([str(f), "--out", str(out), "--today", "2026-12-29"]), 0)
        data = json.loads((out / "picks-2026-12-29.json").read_text(encoding="utf-8"))
        self.assertEqual(len(data["picks"]), 2)
        self.assertTrue(set(["itemId", "title", "images", "price", "sold", "rating", "commissionBaht", "link", "shop"]) <= set(data["picks"][0]))
        self.assertEqual(P.main([str(f), "--out", str(out), "--today", "2026-12-30"]), 0)  # next day: both are repeats
        self.assertEqual(json.loads((out / "picks-2026-12-30.json").read_text(encoding="utf-8"))["picks"], [])

if __name__ == "__main__":
    unittest.main()
