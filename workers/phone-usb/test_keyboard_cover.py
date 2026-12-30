"""30 Dec 16:0x (916f69fe, rosierachel._, HAN RIVER): on TikTok's "เปลี่ยนชื่อสินค้า" page the add button lay under the
keyboard (visible-to-user="false") and the tap at its centre hit the space bar. Run: python workers/phone-usb/test_keyboard_cover.py"""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.time.sleep = lambda s: None
pa.log = lambda *a, **k: None
pa.adb = lambda *a, **k: ""
pa.reader_blind = lambda d: False
pa.restart_reader = lambda d: None
SRC = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")

KB = ('<node resource-id="" package="com.google.android.inputmethod.latin" bounds="[0,96][1080,2340]" visible-to-user="true" />'
      '<node resource-id="android:id/inputArea" package="com.google.android.inputmethod.latin" bounds="[0,96][1080,2208]" visible-to-user="true" />'
      '<node resource-id="keyboard_holder" package="com.google.android.inputmethod.latin" bounds="[0,1443][1080,2208]" visible-to-user="true" />'
      '<node resource-id="key_pos_space" package="com.google.android.inputmethod.latin" content-desc="Space" bounds="[378,2053][806,2208]" visible-to-user="true" />')
BTN_HIDDEN = '<node content-desc=" disabled,edit_anchor_add_button" package="com.ss.android.ugc.trill" bounds="[48,2016][1032,2160]" visible-to-user="false" />'
BTN_SHOWN = '<node content-desc="edit_anchor_add_button" package="com.ss.android.ugc.trill" bounds="[48,2016][1032,2160]" visible-to-user="true" />'


class Out:
    def __init__(self, o): self.output = o


class Sel:
    def __init__(self, phone): self.phone = phone
    @property
    def exists(self): return True
    @property
    def info(self): return {"bounds": {"left": 48, "top": 2016, "right": 1032, "bottom": 2160}}


class Phone:
    def __init__(self, kb, hidden_after_kb, says=None):
        self.kb, self.hidden_after_kb, self.says, self.backs = kb, hidden_after_kb, says, 0
    def shell(self, cmd):
        if self.says is None:
            raise RuntimeError("no shell")
        return Out(f"mInputShown={'true' if self.kb and self.says else 'false'}")
    def dump_hierarchy(self):
        return (KB + BTN_HIDDEN) if self.kb else (BTN_HIDDEN if self.hidden_after_kb else BTN_SHOWN)
    def press(self, key):
        if key == "back":
            self.backs += 1; self.kb = False


def test_keyboard_found_in_the_read():
    # the keyboard window's outer containers start at 96 (tt-confirm.xml); its keys at 1443
    assert pa.keyboard_top(KB + BTN_HIDDEN) == 1443 and pa.keyboard_top(BTN_SHOWN) is None
    name_box = {"left": 48, "top": 1035, "right": 1005, "bottom": 1089}
    assert not (pa.keyboard_top(KB) < name_box["bottom"])
    assert pa.keyboard_up(Phone(True, False)) and not pa.keyboard_up(Phone(False, False))
    assert pa.keyboard_up(Phone(True, False, says=True))   # the keyboard's own state (laptop: no visible-to-user)


def test_button_under_the_keyboard_is_cleared_first():
    ph = Phone(True, False)
    assert pa.covered(ph, Sel(ph))
    assert pa.clear_to_tap(ph, Sel(ph)) == "" and ph.backs == 1


def test_no_back_without_a_keyboard_and_no_tap_on_a_hidden_button():
    ph = Phone(False, True)
    assert pa.clear_to_tap(ph, Sel(ph)) == "ถูกคีย์บอร์ดบังหรือมองไม่เห็น" and ph.backs == 0
    ph = Phone(False, False)
    assert pa.keyboard_down(ph) and ph.backs == 0


def test_name_page_order():
    add = SRC[SRC.index("def tiktok_add_product("):SRC.index("def tiktok_anchor_labels(")]
    assert add.index("clear_to_tap(d, addb)") < add.index('fail("prod-name-changed"') < add.index("addb.click()")
    assert add.index("addb.click()") < add.index("while still_open()") < add.index('log("TikTok: product name confirmed (the name page closed)")')
    assert 'd.press("back"); time.sleep(1.5)  # hides the keyboard only' not in add


def test_every_final_button_is_cleared_before_its_tap():
    for app, sel in (("tiktok", "post_btn"), ("facebook", "post"), ("shopee", "post"), ("instagram", "share"), ("youtube", "post")):
        at = SRC.index(f'post_tapped("{app}")')
        before = SRC[at - 700:at]
        assert f"clear_to_tap(d, {sel})" in before, app
        assert "if why:" in before, app


if __name__ == "__main__":
    for k, f in list(globals().items()):
        if k.startswith("test_"):
            f(); print("ok", k)
