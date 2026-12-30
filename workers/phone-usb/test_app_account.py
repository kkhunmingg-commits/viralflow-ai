"""30 Dec (Instagram on the OPPO was on khunmingisone, the job's account was runarisie): Instagram, Facebook, YouTube and
Shopee read the signed-in account on the profile screen, switch or stop, and check the post screen again.
Run: python workers/phone-usb/test_app_account.py"""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.time.sleep = lambda s: None
pa.human_pause = lambda *a, **k: None
pa.dump = lambda *a, **k: None
pa.log = lambda *a, **k: None
pa.reader_blind = lambda d: False


def node(text="", desc="", rid="", cls="android.widget.TextView", box=(0, 150, 600, 220)):
    l, t, r, b = box
    return f'<node text="{text}" content-desc="{desc}" resource-id="{rid}" class="{cls}" bounds="[{l},{t}][{r},{b}]" />'


IG_PROFILE = {
    "khunmingisone": node("khunmingisone", rid="com.instagram.android:id/action_bar_title") + node("แก้ไขโปรไฟล์", box=(0, 900, 500, 960)),
    "runarisie": node("runarisie", rid="com.instagram.android:id/action_bar_title"),
}
IG_LIST = node("khunmingisone", box=(100, 1500, 700, 1560)) + node("runarisie", box=(100, 1620, 700, 1680)) + node("เพิ่มบัญชี", box=(100, 1740, 700, 1800))


class Sel:
    def __init__(self, phone, ok): self.phone, self.exists = phone, ok
    def __getitem__(self, i): return self
    def click(self): self.phone.screen = "list"


class Phone:
    def __init__(self, on, listed=True):
        self.on, self.listed, self.screen, self.taps = on, listed, "profile", []
    def window_size(self): return (1080, 2400)
    def dump_hierarchy(self):
        if self.screen == "list":
            return IG_LIST if self.listed else node("เพิ่มบัญชี", box=(100, 1740, 700, 1800))
        return IG_PROFILE[self.on]
    def __call__(self, resourceIdMatches="", **_):
        if "profile_tab" in resourceIdMatches:
            return Sel(self, False)
        return Sel(self, "action_bar_title" in resourceIdMatches and self.screen == "profile")
    def click(self, x, y):
        self.taps.append((x, y))
        if self.screen == "list" and y == 1650:
            self.on = "runarisie"
        self.screen = "profile"
    def press(self, key):
        self.screen = "profile"


pa.tap_exact = lambda d, texts, timeout=8: True
pa.tap_any = lambda d, texts, timeout=10, desc=True, _again=True: True


def test_switches_instagram_to_the_job_account():
    p = Phone("khunmingisone")
    pa.ensure_app_account(p, "instagram", "runarisie")
    assert p.on == "runarisie" and pa._ACCT["was"] == "khunmingisone"


def test_stops_when_the_account_is_not_signed_in():
    p = Phone("khunmingisone", listed=False)
    try:
        pa.ensure_app_account(p, "instagram", "runarisie")
    except SystemExit as e:
        assert "khunmingisone" in str(e) and "runarisie" in str(e) and "ไม่โพสต์" in str(e)
    else:
        raise AssertionError("posted on the wrong account")
    assert p.on == "khunmingisone"


def test_stops_when_the_name_cannot_be_read():
    p = Phone("khunmingisone")
    p.dump_hierarchy = lambda: node("แก้ไขโปรไฟล์", box=(0, 900, 500, 960))
    try:
        pa.ensure_app_account(p, "instagram", "runarisie")
    except SystemExit as e:
        assert "อ่านชื่อบัญชี" in str(e)
    else:
        raise AssertionError("went on without reading the account")


def test_already_right_and_unnamed():
    p = Phone("runarisie")
    pa.ensure_app_account(p, "instagram", "runarisie")
    assert pa._ACCT["was"] == "" and p.taps == []
    pa.ensure_app_account(Phone("khunmingisone"), "instagram", pa.PLACEHOLDER_ACCOUNT)  # not named: goes on, logged


def test_youtube_handle_and_channel_name():
    xml = node("Kairisza Ai", box=(200, 300, 800, 360)) + node("@kairiszaai", box=(200, 370, 800, 420)) + node("ดูช่อง", box=(200, 430, 500, 470))
    names = pa.account_names_from("youtube", xml, 2400)
    assert pa.account_matches(names, "KairiszaAi") and not pa.account_matches(names, "otherchannel")


def test_facebook_top_only():
    xml = node("คุณนายตระกร้า", box=(150, 250, 700, 320)) + node("Other Page", box=(150, 1300, 700, 1360))
    names = pa.account_names_from("facebook", xml, 2400)
    assert names == ["คุณนายตระกร้า"]


def test_post_screen():
    pa.phone_accounts = lambda serial, platform: ["runarisie", "khunmingisone"]
    pa._ACCT["was"] = ""
    other = node("khunmingisone", box=(100, 200, 500, 260)) + node("runarisie ลองใช้ดู", cls="android.widget.EditText")
    assert not pa.post_screen_account_ok("instagram", other, "runarisie")
    assert pa.post_screen_account_ok("instagram", node("แชร์"), "runarisie")
    assert pa.post_screen_account_ok("instagram", node("runarisie"), "runarisie")
    # Facebook's composer always names who posts: there the job's name must show
    assert not pa.post_screen_account_ok("facebook", node("แชร์"), "คุณนายตระกร้า", strict=True)
    assert pa.post_screen_account_ok("facebook", node("คุณนายตระกร้า"), "คุณนายตระกร้า", strict=True)


def test_hooked_before_typing():
    src = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")
    for cmd, plat in (("cmd_ig_post", "instagram"), ("cmd_fb_post", "facebook"), ("cmd_yt_post", "youtube"), ("cmd_shopee_post", "shopee")):
        body = src[src.index(f"def {cmd}("):]
        body = body[:body.index("\ndef ", 10)]
        i = body.index(f'ensure_app_account(d, "{plat}", account)')
        assert i < body.index("type_human(") and f'check_post_account(d, "{plat}", account, fail' in body
    assert "restore_app_account(connect())" in src


# 30 Dec: the OPPO's own screens (D:\cache\tmp\vfphone-acct), the nodes that matter, as dumped.
OPPO_IG_KHUN = (node("แก้ไขโปรไฟล์", box=(156, 96, 410, 142)) + node("B🤍🌹", rid="com.instagram.android:id/username", box=(368, 448, 482, 494))
                + node(desc="ไฮไลท์ของ khunmingisone ที่คอลัมน์ 1", rid="com.instagram.android:id/avatar_image_view", box=(331, 236, 517, 422))
                + node("khunmingisone", "khunmingisone", "com.instagram.android:id/action_bar_title", box=(361, 96, 713, 264)))
OPPO_FB_PAGE = (node(desc="สร้างโน้ต: ความคิดเด็ดๆ ของคุณ...", cls="android.widget.Button", box=(330, 361, 750, 535))
                + node("คุณนายตระกร้า  ", "คุณนายตระกร้า รับการตรวจสอบยืนยัน", cls="android.view.ViewGroup", box=(247, 943, 833, 1038))
                + node("คุณนายตระกร้า", cls="android.widget.Button", box=(247, 943, 743, 1038))
                + node(desc="เปิดตัวสลับโปรไฟล์ การแจ้งเตือนที่ยังไม่ได้อ่าน", cls="android.widget.Button", box=(912, 943, 1044, 1075))
                + node("แดชบอร์ดธุรกิจ", box=(190, 1447, 486, 1503)))
OPPO_YT_YOU = (node(desc="ดูช่อง", box=(48, 288, 264, 504)) + node(desc="Kairisza Ai", box=(312, 312, 1032, 402))
               + node("@KairiszaAi", "@KairiszaAi", box=(312, 414, 506, 462)) + node(desc="บัญชี", cls="android.widget.Button", box=(36, 108, 320, 228)))
OPPO_YT_LIST = "".join(node(n, n, box=(228, y, 700, y + 60)) for n, y in (("Kairisza Ai", 432), ("Khunming Pawichaya ", 588), ("Isshekhunming", 744),
                                                                          ("Doyoung Treasure", 900), ("KHUNMIVERSE", 1056), ("Suchada Yusabai", 1212)))


def test_oppo_screens():
    ig = pa.account_names_from("instagram", OPPO_IG_KHUN, 2208)
    assert ig == ["khunmingisone"] and not pa.account_matches(ig, "runarisie")
    fb = pa.account_names_from("facebook", OPPO_FB_PAGE, 2208)
    assert pa.account_matches(fb, "คุณนายตระกร้า") and not pa.account_matches(fb, "KG Khunming")
    yt = pa.account_names_from("youtube", OPPO_YT_YOU, 2208)
    assert yt[0] == "@KairiszaAi" and pa.account_matches(yt, "KairiszaAi") and not pa.account_matches(yt, "KHUNMIVERSE")
    shopee = (node("ยืนยันตัวตนบัญชีของคุณ", box=(182, 426, 620, 475)) + node("lunarissie", rid="com.shopee.th:id/labelUserName", box=(168, 126, 381, 183))
              + node("Classic", box=(417, 135, 513, 170)) + node("สมัครครั้งแรก รับโค้ด 50%* สูงสุด 100.-", box=(177, 261, 978, 340)))
    assert pa.account_names_from("shopee", shopee, 2208) == ["lunarissie"]
    keys = [pa.acct_key(n["text"]) for n in pa._tt_nodes(OPPO_YT_LIST)]
    assert keys.count(pa.acct_key("KairiszaAi")) == 1  # one row only: no other channel reads the same


def test_put_back_says_where_it_was_left():
    note = pa.account_left_note("x\nACCOUNT_LEFT: Instagram|runarisie|khunmingisone|someone is using the phone\n")
    assert note == " · ⚠️ Instagram ยังค้างอยู่บัญชี runarisie (คืนกลับบัญชีเดิม khunmingisone ไม่สำเร็จ)"
    assert pa.account_left_note("JOB_END: posted") == ""
    said = []
    pa.log = said.append
    pa._ACCT.update(platform="instagram", was="khunmingisone", want="runarisie", switched=True, in_use=True)
    pa.restore_app_account(object())
    assert any("NOT put back" in l and "left on runarisie" in l for l in said)
    pa._ACCT.update(platform="instagram", was="", want="runarisie", switched=False, in_use=False)
    pa.restore_app_account(object())
    assert any("not needed" in l for l in said)
    pa.log = lambda *a, **k: None


def test_app_start_brings_the_app_to_the_front():
    class D:
        def __init__(self): self.starts, self.front = 0, "com.oppo.launcher"
        def app_start(self, pkg, *a, **k):
            self.starts += 1
            if self.starts == 2:
                self.front = pkg
        def app_current(self): return {"package": self.front}
        def click(self, x, y): pass
        def __getattr__(self, name): return lambda *a, **k: None
    d = D()
    pa.guard_taps(d)
    d.app_start("com.instagram.android", stop=True)
    assert d.front == "com.instagram.android"


def test_every_posting_command_puts_the_account_back():
    src = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")
    for c in ("cmd_ig_post", "cmd_fb_post", "cmd_yt_post", "cmd_shopee_post"):
        assert f"\ndef {c}(" in src and "@post_command(" in src[src.index(f"\ndef {c}(") - 40:src.index(f"\ndef {c}(")]


def test_youtube_bottom_bar_and_tv_sheet():
    class D:
        def __init__(self, xml): self.xml, self.swipes, self.backs = xml, 0, 0
        def dump_hierarchy(self): return self.xml
        def __call__(self, resourceIdMatches="", description="", **_):
            return type("S", (), {"exists": ("pivot_bar" in resourceIdMatches and "pivot_bar" in self.xml)})()
        def swipe(self, *a, **k):
            self.swipes += 1
            self.xml += '<node resource-id="com.google.android.youtube:id/pivot_bar" />'
        def press(self, key):
            self.backs += 1; self.xml = "<node />"
    d = D("<node />")  # 30 Dec yt-create: the feed was scrolled and the bottom bar hid
    assert pa.yt_bottom_bar(d, 1080, 2208) and d.swipes == 1
    pa.tap_exact = lambda d, texts, timeout=8: False
    tv = D('<node text="รหัสแบบครั้งเดียวนี้จะแสดงบนทีวี" />')
    assert pa.yt_clear_tv_sheet(tv) and tv.backs == 1
    assert not pa.yt_clear_tv_sheet(D("<node />"))
    src = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")
    yt = src[src.index("def cmd_yt_post("):src.index("def tiktok_account_names(") if "def tiktok_account_names(" in src[src.index("def cmd_yt_post("):] else None]
    assert "look at the feed a moment first" not in yt and 'tap_exact(d, ["สร้าง", "Create"]' in yt
    pa.tap_exact = lambda d, texts, timeout=8: True


def test_facebook_switch_message_and_unsure_note():
    class D:
        def dump_hierarchy(self): return node("สลับเป็น KG Khunming", box=(100, 1900, 900, 1980))
    assert pa.switch_toast(D(), secs=1) == "KG Khunming"
    assert pa.account_matches([pa.switch_toast(D(), secs=1)], "KG Khunming")
    assert "ยืนยันไม่ได้" in pa.account_left_note("ACCOUNT_LEFT: Facebook|ยืนยันไม่ได้|KG Khunming|x")
    src = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")
    fb = src[src.index("def cmd_fb_post("):]
    assert fb.index("fb_feed(d)") < fb.index("pick = d(description=FB_PICKER)")
    assert 'descriptionStartsWith=t' in src[src.index("def fb_feed("):src.index("def yt_bottom_bar(")]


def test_shopee_real_dumps():
    """30 Dec (practice on 195 stopped: Shopee's id is the bare "labelUserName"): the app's own dump and uiautomator's."""
    here = pathlib.Path(__file__).with_name("fixtures")
    for f in ("sh-unread-trimmed.xml", "shopee-me-trimmed.xml"):
        assert pa.account_names_from("shopee", (here / f).read_text(encoding="utf-8"), 2208) == ["lunarissie"], f
    bare = node("runarisie", rid="action_bar_title", box=(377, 96, 655, 264))  # Instagram without the package, too
    assert pa.account_names_from("instagram", bare, 2208) == ["runarisie"]


def test_youtube_visibility_and_discard_sheet():
    details = (node("ระดับการแชร์", "ระดับการแชร์", box=(156, 1119, 876, 1167)) + node("สาธารณะ", "สาธารณะ", box=(156, 1176, 353, 1236))
               + node("เลือกผู้ชม", "เลือกผู้ชม", box=(156, 1317, 351, 1377)))
    assert pa.yt_visibility(details) == "สาธารณะ"
    assert pa.yt_visibility(details.replace("สาธารณะ", "ไม่เป็นสาธารณะ")) == "ไม่เป็นสาธารณะ"
    assert pa.yt_visibility(node("แชร์")) == ""
    assert "ทิ้งการแก้ไข" in pa.YT_DISCARD and "บันทึกเป็นฉบับร่าง" not in pa.YT_DISCARD
    assert pa._DISCARD_IDS == ("close_bottom_sheet_reshoot",)


if __name__ == "__main__":
    for name, f in list(globals().items()):
        if name.startswith("test_"):
            f()
    print("app account ok")
