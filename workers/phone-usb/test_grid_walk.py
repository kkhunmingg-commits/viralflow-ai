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
    def __init__(self, n, pinned=0, sticky=0, twins=()):
        self.n, self.pinned, self.sticky, self.at, self.ticks, self.twins = n, pinned, sticky, None, 0, set(twins)

    def dump_hierarchy(self):
        if self.at is None:
            return "".join(f'<node text="{"ปักหมุด" if k < self.pinned else ""}" content-desc="" clickable="false" '
                           f'bounds="[{(k % 3) * 360 + 10},{900 + (k // 3) * 480 + 10}][{(k % 3) * 360 + 100},{900 + (k // 3) * 480 + 60}]">' for k in range(6))
        self.ticks += 1
        cap = "caption of post 1" if self.at in self.twins else f"caption of post {self.at}"
        # The like count on the right changes on every read (6f090ac0: changed words, the same post).
        return (f'<node text="{cap}" content-desc="" clickable="false" bounds="[40,1800][700,1860]">'
                f'<node text="{self.ticks}" content-desc="" clickable="false" bounds="[960,1200][1040,1240]">')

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


def walk(phone, first, last, near=None):
    seen = []
    out = pa.tiktok_grid_walk(phone, 1080, 2340, tiles, first, last, lambda place: seen.append((place, phone.at)), near=near)
    return out, seen


def test_pinned_post_is_passed():
    assert walk(Phone(12, pinned=1), 5, 8) == ((True, [5, 6, 7, 8]), [(5, 5), (6, 6), (7, 7), (8, 8)])


def test_one_stuck_swipe_is_tried_again():
    # It reaches every place, but a swipe that did not move means the walk can no longer say "past".
    assert walk(Phone(12, sticky=1), 5, 8) == ((False, [5, 6, 7, 8]), [(5, 4), (6, 5), (7, 6), (8, 7)])


def test_stuck_player_is_not_reached():
    assert walk(Phone(12, sticky=2), 5, 8) == ((False, []), [])


def test_end_of_list_is_not_past():
    assert walk(Phone(7), 5, 9)[0] == (False, [5, 6, 7])


def test_changed_counts_are_not_a_move():
    assert walk(Phone(12, sticky=2), 1, 3) == ((False, [1]), [(1, 0)])


def test_after_a_repeat_never_past():
    assert walk(Phone(12, twins={3}), 1, 5)[0][0] is False


def test_past_needs_a_known_neighbour():
    assert walk(Phone(12), 2, 4, near=["caption of post 2"])[0] == (True, [2, 3, 4])
    assert walk(Phone(12), 2, 4, near=["nothing like this"])[0] == (False, [2, 3, 4])
    assert walk(Phone(12), 2, 4, near=[])[0] == (False, [2, 3, 4])


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("walk ok")
