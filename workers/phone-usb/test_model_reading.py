"""28 Dec: the model list every check uses. Run: python -m pytest workers/phone-usb/test_model_reading.py (or python it)."""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)


def test_pin_confirmed_pairs():
    assert pa.pin_confirmed("Lenovo Xiaoxin 100P โปรเจคเตอร์ 570 CVIA (1300 ANSI) Wifi6 1080P", "Lenovo Xiaoxin 100P โปรเจคเตอร์") == "right"
    assert pa.pin_confirmed("แปรงสีฟันไฟฟ้า usmile P10 Electric กันน้ำ IPX7", "[✨แบตอึดสุด 365 วัน] usmile Y1S แปรงสีฟันไฟฟ้า") == "wrong"


def test_thai_amount_is_not_a_model():
    # 28 Dec (Llamito cacao 250 g): "250 กรัม" is an amount, like "250g".
    assert pa.model_codes("Llamito ผงคาเคาออร์แกนิค 250 กรัม") == set()
    assert pa.pin_confirmed("Llamito Organic Cacao Powder 250g ผงคาเคาออร์แกนิค", "Llamito ผงคาเคาออร์แกนิค 250 กรัม") == "right"


def test_models_of():
    assert pa._models_of("Lenovo Xiaoxin 100P 570 CVIA 1300 ANSI Wifi6 1080P 4K 2+32GB") == ["100P"]
    assert pa._models_of("usmile P10 IPX7 BT5.3 PD3.0 QC3.0") == ["P10"]


def test_sales_text_and_promo_brackets():
    # 28 Dec 13:42 (TIME PHORIA c3eaae39, the real names): the sales text after "|" and "【HOT】" spoiled the comparison.
    tiktok = "【HOT】TIME PHORIA - Lunara Frost 3D Lip Gloss 4ML | เงาสวยจัด 3D เติมเต็มริมฝีปาก ชุ่มชื้น 24 ชม."
    shown = "Time Phoria Lunara Frost 3D Lip Gloss 4ml …"
    assert pa.product_name(tiktok) == "TIME PHORIA - Lunara Frost 3D Lip Gloss 4ML"
    assert pa._brand_of("【HOT】TIME PHORIA - Lunara Frost") == "TIME"
    assert pa.pin_confirmed_named(tiktok, shown) == "right"
    assert pa.pin_confirmed_named("TIME PHORIA - Lunara Frost 3D Lip Gloss 4ML", "TIME PHORIA - Eclipse Spark 3D Lip Gloss 4ML") != "right"
    assert pa.pin_confirmed_named("TIME PHORIA - Lunara Frost 3D Lip Gloss 4ML", "TIME PHORIA - Eclipse Spark 3D Lip Gloss 4ml …") != "right"
    # A part after "|" that names a model, size or scent stays.
    assert pa.product_name("ONKE รองเท้าวิ่ง | รุ่น Elite 13 | ส่งไว") == "ONKE รองเท้าวิ่ง | รุ่น Elite 13"
    assert pa.product_name("VILILY น้ำหอม | กลิ่น White Bloom 30ml") == "VILILY น้ำหอม | กลิ่น White Bloom 30ml"
    # The known wrong pairs stay wrong, with promo words and sales text around them too.
    assert pa.pin_confirmed_named("【HOT】แปรงสีฟันไฟฟ้า usmile P10 Electric กันน้ำ IPX7 | แบตอึด", "[✨แบตอึดสุด 365 วัน] usmile Y1S แปรงสีฟันไฟฟ้า") == "wrong"



def test_air_is_a_kind_not_a_tier():
    # 28 Dec 13:49 (Zinney ZNPAC-12A, 2131611c: "prod-wrong" with the tagged name the saved one).
    assert not pa.tier_off("Zinney แอร์เคลื่อนที่ Portable air conditioner 12000 BTU ZNPAC-12A", "Zinney แอร์เคลื่อนที่ 12000BTU รุ่น ZNPAC-12A")
    assert not pa.tier_off("แอร์ air 9000 BTU", "แอร์ 9000 BTU")
    assert pa.tier_off("Apple iPad Air 11 นิ้ว", "Apple iPad 11 นิ้ว") and pa.tier_off("Buds Air 6", "Buds 6")
    product = {"title": "Zinney แอร์เคลื่อนที่ Portable air conditioner 12000 BTU ZNPAC-12A", "shopeeTitle": "Zinney แอร์เคลื่อนที่ 12000BTU รุ่น ZNPAC-12A ประหยัดไฟ"}
    assert pa.saved_item_fits(product, "Zinney แอร์เคลื่อนที่ 12000BTU รุ่น ZNPAC-12A ประหยัดไฟ")


def test_shop_twin_listings():
    # 28 Dec 17:40 (Q RUSS 4ef9ac73): the shop's other listing of the same coffee was pinned for "LIVE Q RUSS […]".
    own = "LIVE Q RUSS [แบรนด์คิวรัสส์] กาแฟคิวรัสส์ กาแฟปรุงสำเร็จชนิดผง 3in1 1 ถุง 25 ซอง"
    twin = "Q RUSS [แบรนด์คิวรัสส์] กาแฟคิวรัสส์ กาแฟปรุงสำเร็จชนิดผง 3in1 1 ถุง 25 ซอง"
    box = "Q RUSS [แบรนด์คิวรัสส์] กาแฟคิ…"
    assert pa.twin_verdict(own, box, [twin]) == "twin-ok"
    assert pa.twin_verdict(own, box, [twin.replace("1 ถุง 25 ซอง", "2 ถุง 50 ซอง")]) == "twin-bad"
    assert pa.twin_verdict(own, "LIVE Q RUSS [แบรนด์คิวรัสส์] กาแฟ", [twin]) == ""
    # Sizes, pack counts and versions are never taken for each other, cut box or not.
    groups = [["CAMEL เครื่องซักผ้ามินิ ฝาบน 4.5/5.5 kg ปั่นแห้งในตัว", "CAMEL เครื่องซักผ้ามินิ ฝาบน 7.5/8 kg ปั่นแห้งในตัว", "CAMEL เครื่องซักผ้ามินิ ฝาบน 9 kg ปั่นแห้งในตัว"],
              ["หอยแมลงภู่ดอง น้ำจิ้มซีฟู้ด สูตรเด็ด 1 ถุง", "หอยแมลงภู่ดอง น้ำจิ้มซีฟู้ด สูตรเด็ด 2 ถุง"],
              ["NIVEA นีเวีย เอ็กซ์ตร้า ไวท์ โลชั่น 180 มล.", "NIVEA นีเวีย เอ็กซ์ตร้า ไวท์ โลชั่น 525 มล. แพ็คคู่"],
              ["HUAWEI WATCH FIT 5 สมาร์ทวอทช์ สีดำ", "HUAWEI WATCH FIT 5 Pro สมาร์ทวอทช์ สีดำ"]]
    for names in groups:
        for i, mine in enumerate(names):
            others = names[:i] + names[i + 1:]
            assert all(not pa.same_product_listing(mine, o) for o in others), (mine, others)
            cut = pa._raw(mine)[:24] + "…"
            shared = any(pa._box_starts(o, cut) for o in others)
            assert pa.twin_verdict(mine, cut, others) == ("own-bad" if shared else ""), (mine, cut)
            assert pa.twin_verdict(mine, mine, others) in ("", "own-ok"), mine
            for o in others:
                if not pa._box_starts(mine, o):
                    assert pa.twin_verdict(mine, o, others) == "twin-bad", (mine, o)
    assert pa._amounts("CAMEL 4.5/5.5 kg") == {(4.5, "kg"), (5.5, "kg")} and pa._amounts("3in1 กาแฟ") == set()
    # The right product still passes, cut short or with a slogan in front, when the shop has no twin of it.
    for title, box in [("[ 1 ห่อ 30 ซอง ] ปิ๊งปิ๊ง กรีนที แอปเปิล ไซเดอร์ เวนีก้า ลดพุง หุ่นดี", "[ 1 ห่อ 30 ซอง ] ปิ๊งปิ๊ง กรีน"),
                       ("usmile แปรงสีฟันไฟฟ้า P10 Pro ขนแปรงนุ่ม", "usmile แปรงสีฟันไฟฟ้า P10 Pro"),
                       ("TIME PHORIA Lunara Frost ไฮไลท์ ชิมเมอร์", "TIME PHORIA Lunara Frost ไฮไลท์"),
                       ("RAD ครีมกันแดด SPF50 PA++++ 30 มล.", "RAD ครีมกันแดด SPF50 PA++++")]:
        assert pa.twin_verdict(title, box, ["[ Nad+ 1 ห่อ 30 ซอง ] ปิ๊งปิ๊ง เอ็น บริ้งค์", "TIME PHORIA Eclipse Spark ไฮไลท์"]) == "", title


def test_shop_twin_listings_real():
    # 28 Dec 18:00 (the phone thread's check of the 1,995 showcase names, box cut to 30 letters): list A.
    cut = lambda t: pa._raw(t)[:30]
    for own, other in [("[รับประกัน12เดือน] Edifier MR4 ลำโพงมอนิเตอร์ Studio Monitor", "[รับประกัน12เดือน] Edifier MP85 ลำโพงบลูทูธ พกพา"),
                       ("【CCC Certified】UGREEN Power Bank 130W 25000mAh", "【CCC Certified】UGREEN Power Bank 67W 20000mAh"),
                       ("[OBgE Official] Natural Cover Foundation รองพื้น 13g", "[OBgE Official] Natural Cover Lotion โลชั่น 50g"),
                       ("(ตะกร้าหลักบริษัท) สินค้าพร้อมส่ง Pixie Kiss ลิปทรีทเมนต์ บำรุงปาก", "(ตะกร้าหลักบริษัท) สินค้าพร้อมส่งน้ำผลไม้กระสอบ รสส้ม"),
                       ("[จัดส่ง 4 ม.ค.] GLISS THE OBJECT GRAHAM กระเป๋าสะพาย", "[จัดส่ง 4 ม.ค.] GLISS THE OBJECT GAIA MINI กระเป๋าสะพาย"),
                       ("【special】CAMEL เครื่องซักผ้า 2 ถัง 18 kg", "{Special} CAMEL เครื่องซักผ้ามินิ 4.5 kg"),
                       ("LUNAVE ลิปกลอส Poppy Love เนื้อฉ่ำวาว", "LUNAVE ลิปกลอส Unlock Me เนื้อฉ่ำวาว"),
                       ("AGE FREE Lumo Bag กระเป๋าผ้า น้ำหนักเบา", "AGE FREE Lumo bag Gen 2 กระเป๋าผ้า น้ำหนักเบา"),
                       ("SURE ผงซักฟอก สูตรเข้มข้น ถัง 7,000 g", "SURE ผงซักฟอก สูตรเข้มข้น 4in1 ถุง"),
                       ("Llamito ผงชาเขียวมัทฉะ ออร์แกนิค 250 กรัม ชงง่าย", "Llamito ผงบีทรูท ออร์แกนิค 250 กรัม ชงง่าย"),
                       ("JOSE Premium Body Oil ออยล์บำรุงผิว 2 แถม 1", "JOSE Premium Body Oil ออยล์บำรุงผิว 1 แถม 1"),
                       ("Minx Toby อายแชโดว์ พาเลท palette 1 สีน้ำตาล", "Minx Toby อายแชโดว์ พาเลท palette 2 สีน้ำตาล"),
                       ("TOTORI หมอน Cloud นุ่มพิเศษ รองรับสรีระ", "TOTORI หมอนบอดี้ Cloud นุ่มพิเศษ รองรับสรีระ"),
                       ("(โปร 4+1 ) ชาเขียวสูตร 2 ปันนี่ ชาเขียว", "(โปร 4+1 ) ชาเขียวสูตร 1 ปันนี่ ชาเขียว")]:
        assert not pa.same_product_listing(own, other), (own, other)
        v = pa.twin_verdict(own, cut(own), [other])
        assert v in ("own-bad", ""), (own, v)
        if pa._box_starts(other, cut(own)):
            assert v == "own-bad", own
        assert pa.twin_verdict(own, cut(other), [other]) in ("twin-bad", "own-bad", ""), other
        if pa._box_starts(other, cut(other)) and not pa._box_starts(own, cut(other)):
            assert pa.twin_verdict(own, cut(other), [other]) == "twin-bad", other
    assert pa.pin_confirmed("[พร้อมส่ง][SOZE] [COD] MS-3647BT ลำโพงบลูทูธ", "[พร้อมส่ง][SOZE] [COD] MS-3648BT ลำโพง") == "wrong"
    # 18:10: the box is the clip's own name cut inside a code ("AWH150" of "AWH1501"): pin_confirmed says wrong, the box
    # still starts the clip's own name exactly (verify_tiktok_product lets that through; the twin check still runs).
    for own in ["Philips เครื่องฟอกอากาศ AWH1501 สีขาว ฟอกอากาศ", "HAN RIVER เครื่องดูดฝุ่น ไร้สาย 18000Pa แรงดูด", "Deerma DX700S เครื่องดูดฝุ่น 15000PA พลังสูง",
                "Wanbo X5 Pro โปรเจคเตอร์ 1080P Android TV", "[HOT] ANKER Soundcore R50i NC หูฟังไร้สาย"]:
        assert pa.name_box_passes(own, pa._raw(own)[:30]), own
        assert pa.name_box_passes(own, pa._raw(own)[:30] + "…"), own
    soze = "[พร้อมส่ง][SOZE] [COD] MS-3647BT ลำโพงบลูทูธ"
    assert not pa.name_box_passes(soze, "[พร้อมส่ง][SOZE] [COD] MS-3648BT ลำโพง")
    assert not pa.name_box_passes(soze, pa._raw("[พร้อมส่ง][SOZE] [COD] MS-3648BT ลำโพง")[:30])
    # A count of 1 is what a name without a count means (KATHY LIP DUO); the same name twice is the same product.
    assert pa.same_product_listing("KATHY LIP DUO ลิปดูโอ้ เนื้อแมท 1ชิ้น", "KATHY LIP DUO ลิปดูโอ้ เนื้อแมท")
    assert pa.same_product_listing("ANKER Soundcore Liberty 5 หูฟังไร้สาย", "ANKER Soundcore Liberty 5 หูฟังไร้สาย")
    # D: commas, "2 In 1".
    assert pa._amounts("กระเป๋าเดินทาง 20,25,31 นิ้ว") == {(20.0, "in"), (25.0, "in"), (31.0, "in")}
    assert pa._amounts("SURE 7,000 g") == {(7000.0, "g")} and pa._amounts("เครื่องปั่น 2 In 1 และ 8 IN 1") == set()


def test_saved_shopee_row():
    # 28 Dec 19:44 (ZENTIA Linea 3cd74ec0, dump 11818): the saved item was on screen and was refused.
    product = {"title": "ZENTIA ชุดเครื่องนอน Linea Collection ผ้าปูที่นอน + ผ้านวม 6 ฟุต นุ่มลื่น", "query": "ZENTIA เครื่องนอน",
               "shopeeItemId": "45804509269", "shopeeTitle": "ZENTIA ชุดผ้าปู + ผ้านวม รุ่น LINEA Cotton Microtex Soft-Touch นุ่มพิเศษ", "shopeePrice": 1139, "shopeeRate": 18.98}
    right = {"title": "ZENTIA ชุดผ้าปู + ผ้านวม รุ่น LINEA Cotton Microtex Soft-Tou", "price": 1139.0, "high": 1800.0, "rate": 18.98, "pic": (0, 0, 10, 10), "tap": (1, 1)}
    other = {"title": "ZENTIA ชุดผ้าปู + ผ้านวม รุ่น LINEA COLLECTION วัสดุคุณภาพ ใ", "price": 1339.0, "high": 1800.0, "rate": 18.98, "pic": (0, 0, 10, 10), "tap": (2, 2)}
    row, why = pa.shopee_choose(dict(product), [other, right], None, None, {})
    assert row is right, (row, why)
    # Not the saved price, or another commission: not the saved item by this rule.
    assert pa.saved_row(product, [dict(right, price=1339.0)]) is None
    assert pa.saved_row(product, [dict(right, rate=12.0)]) is None
    assert pa.saved_row(dict(product, shopeeRate=None), [right]) is right  # an older job without the commission
    assert pa.saved_row(product, [right, dict(right, tap=(3, 3))]) is None  # two such rows: a guess


if __name__ == "__main__":
    test_pin_confirmed_pairs(); test_models_of(); test_thai_amount_is_not_a_model(); test_sales_text_and_promo_brackets(); test_air_is_a_kind_not_a_tier(); print("ok")


def _xml(*nodes):
    return "".join(f'<node class="{c}" package="{p}" text="{t}" focused="{"true" if f else "false"}" bounds="{b}">' for c, p, t, f, b in nodes)


TT = "com.ss.android.ugc.trill"
KEY = ("android.widget.FrameLayout", "com.google.android.inputmethod.latin", "", True, "[0,1500][108,1600]")


def test_typing_box():
    # 1f0cd8bf / dump 10202: a keyboard key is focused first; the caption box is TikTok's EditText.
    caption = ("android.widget.EditText", TT, "เพิ่มคำอธิบาย...", True, "[48,253][624,721]")
    assert pa.typing_box(_xml(KEY, caption), TT, None, True)["text"] == "เพิ่มคำอธิบาย..."
    # Not marked focused: the box just tapped, with the keyboard open, is taken; without the keyboard it is not.
    caption_nf = caption[:3] + (False,) + caption[4:]
    assert pa.typing_box(_xml(KEY, caption_nf), TT, (300, 400), True) is not None
    assert pa.typing_box(_xml(KEY, caption_nf), TT, (300, 400), False) is None
    assert pa.typing_box(_xml(KEY), TT, (300, 400), True) is None  # only the keyboard: nothing to type into
    shopee = "com.shopee.th"
    for box in [("android.widget.EditText", shopee, "เขียนแคปชั่น...", True, "[40,300][1040,600]"),
                ("android.widget.EditText", shopee, "ค้นหาสินค้า", True, "[144,303][1032,357]"),
                ("android.widget.EditText", TT, "ค้นหา", True, "[144,303][1032,357]")]:
        got = pa.typing_box(_xml(KEY, box), box[1], None, True)
        assert got is not None and not pa.chat_box(got)
    chat = ("android.widget.EditText", TT, "ส่งข้อความ...", True, "[40,2000][900,2100]")
    assert pa.chat_box(pa.typing_box(_xml(KEY, chat), TT, None, True))
    assert not pa.chat_box({"text": "ทักแชทมาได้เลย สินค้าดีมาก ราคาถูก ส่งไว ของแท้ 100%"})



def test_air_is_a_kind_not_a_tier():
    # 28 Dec 13:49 (Zinney ZNPAC-12A, 2131611c: "prod-wrong" with the tagged name the saved one).
    assert not pa.tier_off("Zinney แอร์เคลื่อนที่ Portable air conditioner 12000 BTU ZNPAC-12A", "Zinney แอร์เคลื่อนที่ 12000BTU รุ่น ZNPAC-12A")
    assert not pa.tier_off("แอร์ air 9000 BTU", "แอร์ 9000 BTU")
    assert pa.tier_off("Apple iPad Air 11 นิ้ว", "Apple iPad 11 นิ้ว") and pa.tier_off("Buds Air 6", "Buds 6")
    product = {"title": "Zinney แอร์เคลื่อนที่ Portable air conditioner 12000 BTU ZNPAC-12A", "shopeeTitle": "Zinney แอร์เคลื่อนที่ 12000BTU รุ่น ZNPAC-12A ประหยัดไฟ"}
    assert pa.saved_item_fits(product, "Zinney แอร์เคลื่อนที่ 12000BTU รุ่น ZNPAC-12A ประหยัดไฟ")


def test_confirmed_item_searches():
    # 28 Dec 15:26 (cf1d2533: the item 42231809569 was confirmed; the phone searched "1 ห่อ แถมแก้ว ปิ๊งปิ๊ง ..." and
    # "Foundercolly ปิ๊งปิ๊ง", which lists the brand's gluta, Thai tea and mixed sets).
    saved = "[ 1 ห่อ แถมแก้ว ] ปิ๊งปิ๊ง กรีนที แอปเปิล ไซเดอร์ เวนีก้า Foundercolly 10 ซอง"
    product = {"title": "Foundercolly ปิ๊งปิ๊ง [1 แถม 1] กรีนที แอปเปิล ไซเดอร์ เวนีก้า น้ำส้มสายชูหมักชาเขียว", "shopeeTitle": saved,
               "shopeeItemId": "42231809569", "query": "Foundercolly ปิ๊งปิ๊ง กรีนที แอปเปิล ไซเดอร์ เวนีก้า"}
    searches = pa.shopee_searches(product)
    assert searches[0] == "ปิ๊งปิ๊ง กรีนที แอปเปิล ไซเดอร์" and "Foundercolly กรีนที" in searches and len(searches) >= 3
    assert not any("แถม" in q or "ห่อ" in q for q in searches) and "Foundercolly ปิ๊งปิ๊ง" not in searches
    # Offer brackets go from every search, confirmed or not; brand brackets stay.
    assert not any("แถม" in q for q in pa.shopee_searches({"title": "[1 แถม 1] VILILY น้ำหอม กลิ่น White Bloom 30ml"}))
    assert pa._no_offer("【PLAYBOY】 นาฬิกา 3535 [ส่งฟรี]") == "【PLAYBOY】 นาฬิกา 3535"
    # The pick stays as strict: only the saved item, never the Thai tea one.
    assert pa.saved_item_fits(product, saved)
    assert not pa.saved_item_fits(product, "[ 1 ห่อ แถมแก้ว ] ปิ๊งปิ๊ง ชาไทย Foundercolly 10 ซอง")
    # Today's right pins keep their searches.
    assert pa.shopee_searches({"title": "ONKE รองเท้า Faymar รุ่นที่ 3", "shopeeTitle": "ONKE Faymar รุ่นที่ 3 รองเท้าวิ่ง", "shopeeItemId": "1"})[0] == "ONKE Faymar"
    assert pa.shopee_searches({"title": "แปรงสีฟันไฟฟ้า usmile P10", "shopeeTitle": "usmile P10 แปรงสีฟันไฟฟ้า", "shopeeItemId": "2"})[0] == "usmile P10"
    zinney = pa.shopee_searches({"title": "Zinney แอร์เคลื่อนที่ 12000 BTU ZNPAC-12A", "shopeeTitle": "Zinney แอร์เคลื่อนที่ 12000BTU รุ่น ZNPAC-12A ประหยัดไฟ", "shopeeItemId": "3"})
    assert zinney[0] == "Zinney ZNPAC-12A" and not any(q.endswith("รุ่น") for q in zinney) and len(zinney) <= 5



def test_search_brand_line_model():
    # 28 Dec 15:45 (the phone thread ran the searches over 59 real saved Shopee names; these were wrong).
    def first(title, saved):
        return pa.shopee_searches({"title": title, "shopeeTitle": saved, "shopeeItemId": "1", "query": title})
    navis = first("Tpartner Navis กระเป๋าเป้เดินทาง ใส่โน้ตบุ๊ค 17 นิ้ว", "Carry On Backpack | Tpartner Navis กระเป๋าเป้เดินทาง ใส่ Notebook 17 นิ้ว ขยายได้")
    assert navis[0] == "Tpartner Navis" and not any(q.startswith("Carry") for q in navis), navis
    maxxie = first("Tpartner Maxxie กระเป๋าเดินทาง PP100% 20 24 นิ้ว", "ขายดีอันดับ 1 | Tpartner Maxxie กระเป๋าเดินทาง PP100% ล้อหมุน 360 องศา 20/24/29 นิ้ว")
    assert maxxie[0] == "Tpartner Maxxie" and "Tpartner PP100" not in maxxie and not any("ขายดี" in q for q in maxxie), maxxie
    bag = first("กระเป๋าเดินทาง ชาร์จ USB ได้ 20 นิ้ว", "[พร้อมส่งในไทย] กระเป๋าเดินทาง ชาร์จ USB Baggage PC100% 20 นิ้ว")
    assert "Baggage PC100" not in bag and not any("พร้อมส่ง" in q for q in bag), bag
    assert pa._search_models("กระเป๋า PP100% PC100%") == []
    cupi = first("เครื่องหนีบผม Cupicute JMF-ET 9932 หนีบผมเงา", "เครื่องหนีบผมเงา Super Professional Premium Cupicute JMF-ET 9932")
    assert cupi[0] == "Cupicute JMF-ET 9932" and not any(q.startswith("Super") for q in cupi), cupi
    orsen = first("Orsen by Eloop E29 แบตสำรอง Type-C 4 ช่อง", "Orsen by Eloop E29 / E29 Ultra / E73 แบตสำรอง 30000mAh PD 20W Type-C 4 ช่อง")
    assert orsen[0] == "Orsen E29" and not any("Type-C" in q.split()[1:2] for q in orsen[:1]), orsen
    for lead in ("มีส่งทันที", "ส่งเร็ว", "พร้อมส่ง", "สร้างได้ด้วยตัวเรา"):
        got = first("ONKE รองเท้า Faymar รุ่นที่ 3", f"{lead} ONKE Faymar รุ่นที่ 3 รองเท้าวิ่ง")
        assert got[0] == "ONKE Faymar" and not any(lead in q for q in got), got
    # The pick check reads names as before: a material code still counts there.
    assert pa._models_of("Tpartner Maxxie PP100%") == ["PP100"]



def test_raw_cut_name_box():
    # 28 Dec 15:59 (ff93a834): TikTok's name box holds the clip's own title cut at 30 letters.
    title = "[ 1 ห่อ 30 ซอง ] ปิ๊งปิ๊ง กรีนที แอปเปิล ไซเดอร์ เวนีก้า ลดพุง หุ่นดี"
    box = "[ 1 ห่อ 30 ซอง ] ปิ๊งปิ๊ง กรีน"
    assert pa.raw_cut(title, box) and pa.raw_cut(title, box + "…")
    assert not pa.raw_cut(title, "[ Nad+ 1 ห่อ 30 ซอง ] ปิ๊งปิ๊ง เอ็น บริ้งค์")
    assert not pa.raw_cut(title, "[ 1 ห่อ 30 ซอง ] ปิ๊ง")  # too short to tell
    assert not pa.raw_cut(title, box, True)  # the web could not tell whether another name starts the same way
    # Another showcase product starts the same way: unsure (FULI, HUAWEI, the shampoo with several variants).
    for mine, other in [("[ขายดีที่สุด] [รุ่นอัปเกรด] FULI RubyWave ไดร์เป่าผม 1800W", "[ขายดีที่สุด] [รุ่นอัปเกรด] FULI RubyWave เครื่องหนีบผม"),
                        ("[โค้ดลดเพิ่ม 500] HUAWEI WATCH FIT 5 สมาร์ทวอทช์ สีดำ", "[โค้ดลดเพิ่ม 500] HUAWEI WATCH FIT 5 Pro สมาร์ทวอทช์"),
                        ("[สูตรใหม่เดี่ยว/คู่] แชมพู/ทรีทเม้นท์ แทงกีโมรี สูตรผมนุ่ม", "[สูตรใหม่เดี่ยว/คู่] แชมพู/ทรีทเม้นท์ แทงกีโมรี สูตรลดผมร่วง")]:
        cut = pa._raw(mine)[:30]
        assert pa.raw_cut(mine, cut) and not pa.raw_cut(mine, cut, [pa._raw(other)[:60]]), mine
    # 28 Dec 16:12: Shopee's styled letters ("𝗔𝗨𝗧𝗢𝗕𝗢𝗧") read as plain ones, in either case.
    assert pa._norm_title("𝗔𝗨𝗧𝗢𝗕𝗢𝗧 Scrubbot") == pa._norm_title("autobot scrubbot")
    # titles_match still has to agree, and the strict words check is unchanged for other names.
    assert pa.titles_match(title, box)


if __name__ == "__main__":
    test_typing_box(); test_confirmed_item_searches(); test_search_brand_line_model(); test_raw_cut_name_box(); test_shop_twin_listings(); test_shop_twin_listings_real(); test_saved_shopee_row(); print("typing ok")
