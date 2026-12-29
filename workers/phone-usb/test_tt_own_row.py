"""29 Dec 22:11 (Kera 9c23dcc8): the own-actions row is still found after its first labels went off screen.
Run: python workers/phone-usb/test_tt_own_row.py"""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
H = 2400


class Sel:
    def __init__(self, hits): self.hits = hits; self.exists = bool(hits)
    def __getitem__(self, k): return type("N", (), {"info": {"bounds": self.hits[k]}})()


class Screen:
    def __init__(self, labels): self.labels = labels  # {text: (top, bottom)}
    def __call__(self, text=None, description=None):
        t = text or description
        return Sel([{"left": 0, "right": 100, "top": self.labels[t][0], "bottom": self.labels[t][1]}] if text and t in self.labels else [])


def test_first_screen_then_later_labels_then_none():
    first = Screen({"การวิเคราะห์": (2000, 2100), "ดาวน์โหลด": (2000, 2100)})
    y = pa.tt_own_row_y(first, H, None)
    assert y == 2050
    later = Screen({"ดูเอ็ท": (2002, 2098), "แก้ไขโพสต์": (2002, 2098), "แชร์เป็น GIF": (2002, 2098)})
    assert pa.tt_own_row_y(later, H, y) == 2050
    assert pa.tt_own_row_y(Screen({}), H, y) == y  # kept from the first screen


def test_rows_above_never_taken():
    people = Screen({"ดาวน์โหลด": (900, 1000)})  # a label up in the people/apps rows
    assert pa.tt_own_row_y(people, H, None) is None
    off = Screen({"ดูเอ็ท": (1700, 1800)})  # lower half but another row than the one found
    assert pa.tt_own_row_y(off, H, 2050) == 2050


if __name__ == "__main__":
    test_first_screen_then_later_labels_then_none()
    test_rows_above_never_taken()
    print("own row ok")
