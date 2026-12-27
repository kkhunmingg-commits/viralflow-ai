"""28 Dec: the TikTok walk through an account's posts in the player. Run: python workers/phone-usb/test_grid_walk.py"""
import importlib.util
import pathlib
import random

from PIL import Image

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.random.uniform = lambda a, b: 0
pa.time.sleep = lambda s: None
pa.snap = lambda *a, **k: None


class Phone:
    """n posts, the first `pinned` labelled on the grid; `sticky` swipes do nothing (the player did not move)."""
    def __init__(self, n, pinned=0, sticky=0):
        self.n, self.pinned, self.sticky, self.at = n, pinned, sticky, None

    def dump_hierarchy(self):
        if self.at is None:
            return "".join(f'<node text="{"ปักหมุด" if k < self.pinned else ""}" content-desc="" clickable="false" '
                           f'bounds="[{(k % 3) * 360 + 10},{900 + (k // 3) * 480 + 10}][{(k % 3) * 360 + 100},{900 + (k // 3) * 480 + 60}]">' for k in range(6))
        return '<node text="same words" content-desc="" clickable="false" bounds="[0,0][10,10]">'  # two posts can share words

    def screenshot(self):
        r = random.Random(self.at or 0)
        return Image.frombytes("L", (64, 64), bytes(r.randrange(256) for _ in range(4096))).resize((1080, 2340))

    def click(self, x, y):
        self.at = 0

    def swipe(self, *a, **k):
        if self.sticky:
            self.sticky -= 1
        elif self.at < self.n - 1:
            self.at += 1

    def press(self, key):
        self.at = None


def tiles():
    return [((k % 3) * 360, 900 + (k // 3) * 480, (k % 3) * 360 + 350, 900 + (k // 3) * 480 + 470) for k in range(6)]


def walk(phone, first, last):
    seen = []
    out = pa.tiktok_grid_walk(phone, 1080, 2340, tiles, first, last, lambda place: seen.append((place, phone.at)))
    return out, seen


def test_pinned_post_is_passed():
    assert walk(Phone(12, pinned=1), 5, 8) == ((True, [5, 6, 7, 8]), [(5, 5), (6, 6), (7, 7), (8, 8)])


def test_one_stuck_swipe_is_tried_again():
    assert walk(Phone(12, sticky=1), 5, 8)[0] == (True, [5, 6, 7, 8])


def test_stuck_player_is_not_reached():
    assert walk(Phone(12, sticky=2), 5, 8) == ((False, []), [])


def test_end_of_list_is_not_past():
    assert walk(Phone(7), 5, 9)[0] == (False, [5, 6, 7])


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("walk ok")
