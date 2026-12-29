"""29 Dec 16:19 (Kera deletion 3ff73307): the account list stayed open and the Profile tab's place was "เพิ่มบัญชี".
Run: python workers/phone-usb/test_account_list.py"""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.human_pause = lambda *a, **k: None
pa.log = lambda *a, **k: None
pa.snap = lambda *a, **k: None
pa.time.sleep = lambda s: None


class Phone:
    """Shows the account list until Back was pressed `stuck` + 1 times; a tap at the bottom right while the list is
    open opens the sign-in page."""
    def __init__(self, stuck=0, sign_in=False):
        self.stuck, self.backs, self.keys, self.taps, self.sign_in = stuck, 0, [], [], sign_in

    def list_open(self):
        return self.backs <= self.stuck

    def window_size(self):
        return (1080, 2400)

    def press(self, key):
        self.keys.append(key)
        if key == "back":
            self.backs += 1

    def click(self, x, y):
        self.taps.append((x, y))
        if self.list_open():
            self.sign_in = True

    def __call__(self, **kw):
        phone = self
        word = kw.get("textContains") or kw.get("descriptionContains") or kw.get("text") or kw.get("description") or ""

        class Sel:
            @property
            def exists(self):
                if word in pa.TIKTOK_ACCOUNT_LIST:
                    return phone.list_open()
                if word in pa.TIKTOK_SIGN_IN:
                    return phone.sign_in
                return False
        return Sel()


def stops(fn):
    try:
        fn()
    except SystemExit:
        return True
    return False


def test_list_closed_before_profile_tab():
    phone = Phone(stuck=0)
    assert not stops(lambda: pa._tiktok_profile_tab(phone))
    assert phone.keys[0] == "back" and phone.taps and not phone.sign_in


def test_list_that_stays_open_stops_without_a_tap():
    phone = Phone(stuck=5)
    assert stops(lambda: pa._tiktok_profile_tab(phone))
    assert phone.taps == []


def test_sign_in_page_stops():
    phone = Phone(stuck=-1, sign_in=True)
    assert stops(lambda: pa._tiktok_profile_tab(phone))
    assert phone.taps == [] and phone.keys[-1] == "home"


def test_welcome_back_page_is_sign_in_not_the_list():
    # 29 Dec: "ยินดีต้อนรับกลับมา" / "เพิ่มบัญชีอื่น" / "สร้างบัญชี": stopped, never Back-and-tap as if it were the list.
    phone = Phone(stuck=5, sign_in=True)
    assert "ยินดีต้อนรับกลับมา" in pa.TIKTOK_SIGN_IN and "สร้างบัญชี" in pa.TIKTOK_SIGN_IN
    assert stops(lambda: pa._tiktok_profile_tab(phone))
    assert phone.taps == [] and phone.keys == ["back", "home"]


def test_ticked_row():
    class Row:
        def __init__(self, info):
            self.info = info
    assert pa._row_ticked(Row({"checked": True})) and pa._row_ticked(Row({"selected": True})) and not pa._row_ticked(Row({}))


if __name__ == "__main__":
    test_list_closed_before_profile_tab(); test_list_that_stays_open_stops_without_a_tap(); test_sign_in_page_stops(); test_welcome_back_page_is_sign_in_not_the_list(); test_ticked_row()
    print("account list ok")
