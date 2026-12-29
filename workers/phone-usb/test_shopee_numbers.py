"""29 Dec 18:10 (Lefant 5a5ecadc: the list jumped). Run: python workers/phone-usb/test_shopee_numbers.py"""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.log = lambda *a, **k: None
pa.snap = lambda *a, **k: None
pa.time.sleep = lambda s: None


class List:
    """A "me" list of `total` videos, six on screen from `top`; a swipe moves it by `jump` (a jumpy list moves more)."""
    def __init__(self, total, jump=3):
        self.total, self.top, self.jump = total, 0, jump

    def shown(self):
        return {i: (0, 400 + (i - self.top) * 300, 300, 680 + (i - self.top) * 300) for i in range(self.top, min(self.total, self.top + 6))}

    def swipe(self, x1, y1, x2, y2, duration=0):
        moved = max(1, round(self.jump * abs(y2 - y1) / 840))
        self.top = max(0, min(self.total - 6, self.top + (moved if y2 < y1 else -moved)))

    def dump_hierarchy(self):
        return "".join(f'<node content-desc="click video {i}" clickable="true" bounds="[{b[0]},{b[1]}][{b[2]},{b[3]}]" />' for i, b in self.shown().items())


def run(lst, first, most, the_one=None, old_from=None):
    opened = []

    def open_and_read(i, box, shots):
        num = next(n for n, b in lst.shown().items() if b == box)
        opened.append(num)
        return num == the_one
    ages = {"n": None}
    result = pa.open_by_number(lst, 1080, 2400, first, most, 900, pa.time.time(), open_and_read, lambda: True,
                               grid_of=lambda: list(lst.shown().values()), age_past=lambda: old_from is not None and opened[-1] >= old_from)
    return result, opened


def test_by_number():
    (found, box, n, past), opened = run(List(70, jump=9), 30, 25, the_one=36)
    assert found and opened == list(range(30, 37))   # every number in turn, even on a jumpy list
    (found, box, n, past), opened = run(List(70), 30, 5)
    assert not found and opened == [30, 31, 32, 33, 34] and not past
    (found, box, n, past), opened = run(List(70), 30, 25, old_from=33)
    assert not found and past and opened == [30, 31, 32, 33]
    (found, box, n, past), opened = run(List(20), 30, 5)
    assert not found and past and opened == []          # not in the list: stopped, nothing opened


def test_numbers_read():
    nodes = pa._nodes(List(70).dump_hierarchy())
    grid = [n["box"] for n in nodes]
    assert sorted(pa.video_numbers(nodes, grid)) == [0, 1, 2, 3, 4, 5]
    assert pa.video_numbers(nodes, grid + [(500, 500, 600, 600)]) == {}


if __name__ == "__main__":
    test_by_number(); test_numbers_read(); print("numbers ok")
