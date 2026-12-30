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
    def __init__(self, n, pinned=0, sticky=0, twins=(), scheduled=0, played=True):
        self.n, self.pinned, self.sticky, self.at, self.ticks, self.twins = n, pinned, sticky, None, 0, set(twins)
        self.scheduled, self.played, self.grid_swipes, self.opened_at = scheduled, played, 0, None

    def dump_hierarchy(self):
        if self.at is None:
            # 30 Dec: a published tile shows its play count at its bottom left; a scheduled one its date instead
            def label(k):
                k += self.grid_swipes * 6
                return "2027-01-04 18:00" if k < self.scheduled else ("1.2K" if self.played else "")
            return "".join(f'<node text="{"ปักหมุด" if k < self.pinned else ""}" content-desc="" clickable="false" '
                           f'bounds="[{(k % 3) * 360 + 10},{900 + (k // 3) * 480 + 10}][{(k % 3) * 360 + 100},{900 + (k // 3) * 480 + 60}]">'
                           f'<node text="{label(k)}" content-desc="" clickable="false" '
                           f'bounds="[{(k % 3) * 360 + 10},{900 + (k // 3) * 480 + 400}][{(k % 3) * 360 + 120},{900 + (k // 3) * 480 + 450}]">' for k in range(6))
        self.ticks += 1
        cap = "caption of post 1" if self.at in self.twins else f"caption of post {self.at}"
        # The like count on the right changes on every read (6f090ac0: changed words, the same post).
        return (f'<node text="{cap}" content-desc="" clickable="false" bounds="[40,1800][700,1860]">'
                f'<node text="{self.ticks}" content-desc="" clickable="false" bounds="[960,1200][1040,1240]">')

    def screenshot(self):
        r = random.Random(self.at or 0)
        return Image.frombytes("L", (64, 64), bytes(r.randrange(256) for _ in range(4096))).resize((1080, 2340))

    def click(self, x, y):
        k = ((y - 900) // 480) * 3 + x // 360 + self.grid_swipes * 6
        self.opened_at = k
        self.at = 0

    def swipe(self, *a, **k):
        if self.at is None:
            self.grid_swipes += 1; return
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


def test_scheduled_tiles_are_never_opened():
    # 30 Dec: Lucky's scheduled clips fill the first tiles; the walk starts at the first tile with a play count
    ph = Phone(12, scheduled=4)
    out, seen = walk(ph, 1, 2)
    assert ph.opened_at == 4 and out[1] == [1, 2]


def test_a_whole_screen_of_scheduled_tiles_is_scrolled_past():
    ph = Phone(12, scheduled=8)
    out, seen = walk(ph, 1, 1)
    assert ph.grid_swipes == 1 and ph.opened_at == 8


def test_no_played_tile_opens_nothing_and_reaches_nothing():
    ph = Phone(12, played=False)
    assert walk(ph, 1, 2) == ((False, []), []) and ph.opened_at is None


class SchedInPlayer(Phone):
    """A pinned post first, then posts 1 and 2 of the player are scheduled ones (TikTok shows them so)."""
    def dump_hierarchy(self):
        x = super().dump_hierarchy()
        if self.at in (1, 2):
            x = x.replace(f"caption of post {self.at}", f"ตั้งเวลาโพสต์ไว้แล้ว คลิป {self.at}")
        return x


def test_scheduled_posts_in_the_player_are_not_counted():
    ph = SchedInPlayer(12, pinned=1)
    out, seen = walk(ph, 1, 2)
    assert seen == [(1, 3), (2, 4)], seen


def test_delete_never_touches_a_scheduled_post():
    src = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")
    body = src[src.index("def cmd_tiktok_delete("):src.index("WALK_SETTLED = ")]
    one = body[body.index("def this_one("):body.index("reads: list[dict] = []")]
    assert one.index("scheduled_page(ns)") < one.index("ok = all(")
    assert body.index('fail("scheduled"') < body.index("if want.get(\"menuOnly\")") < body.index("delete.click()")


def test_shopee_look_goes_by_the_post_age():
    # 30 Dec (MAPLE'S d4de6c02): 8 clips not in our records sat on top; the look must go on until older videos
    src = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")
    body = src[src.index("def cmd_shopee_delete("):src.index("def cmd_shopee_delete(") + 12000]
    assert "most, limit = max(most, SHOPEE_AGE_REACH), max(limit, 15 * 60)" in body
    assert body.index('fail("notreached"') < body.index('fail("none"')
    assert pa.SHOPEE_AGE_REACH >= 30
    import datetime
    posted = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=5)).isoformat()
    assert not pa.past_post_age(3600, posted) and not pa.past_post_age(None, posted) and pa.past_post_age(3 * 86400, posted)


class Aged(Phone):
    """Posts with their shown age: `ages[k]` for player post k (pinned first)."""
    def __init__(self, ages, **k):
        super().__init__(len(ages), **k); self.ages = ages
    def dump_hierarchy(self):
        x = super().dump_hierarchy()
        if self.at is not None:
            x += f'<node text="lunarissie · {self.ages[self.at]}" content-desc="" clickable="false" bounds="[40,1700][600,1750]">'
        return x


def posted(hours):
    import datetime
    return (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=hours)).isoformat()


def test_age_is_read_as_tiktok_shows_it():
    import datetime
    node = lambda t: [{"text": t, "desc": "", "box": (40, 1700, 600, 1750)}]
    now = datetime.datetime(2026, 12, 30, 22, 0)
    assert pa.tiktok_age_seconds(node("ร้านดี · 3 ชม. ก่อน"), 1080, 2340, now) == 3 * 3600
    assert pa.tiktok_age_seconds(node("1 วันก่อน"), 1080, 2340, now) == 86400
    assert pa.tiktok_age_seconds(node("เมื่อวาน"), 1080, 2340, now) == 22 * 3600   # since midnight: the least it can mean
    assert pa.tiktok_age_seconds(node("12-25"), 1080, 2340, now) == 4 * 86400 + 22 * 3600
    assert pa.tiktok_age_seconds(node("2025-12-01"), 1080, 2340, now) > 300 * 86400
    assert pa.tiktok_age_seconds(node("3h ago"), 1080, 2340, now) == 3 * 3600
    assert pa.tiktok_age_seconds(node("caption 12:30 sale"), 1080, 2340, now) is None


def test_walk_by_age_passes_posts_made_outside_viralflow():
    # ad59cfea: a pinned clip, four newer posts (3 to 6 hours) not in our records, then ours (1 day), then older ones
    ages = ["5 วันก่อน", "3 ชม. ก่อน", "4 ชม. ก่อน", "5 ชม. ก่อน", "6 ชม. ก่อน", "1 วันก่อน", "1 วันก่อน", "4 วันก่อน", "5 วันก่อน"]
    ph = Aged(ages, pinned=1)
    seen = []
    def visit(place):
        seen.append(ph.at)
        return "stop" if ph.at == 5 else None
    went, opened = pa.tiktok_grid_walk(ph, 1080, 2340, tiles, 1, 3, visit, near=["x"], posted_at=posted(25))
    # 30 Dec 22:44: the newer posts (3 to 6 hours) cannot be ours (1 day): passed without being read
    assert seen == [5] and went   # the pinned clip (5 days) never counted as older


def test_walk_by_age_is_settled_only_by_an_older_post():
    ages = ["5 วันก่อน", "3 ชม. ก่อน", "4 ชม. ก่อน", "1 วันก่อน", "4 วันก่อน", "5 วันก่อน"]
    ph = Aged(ages, pinned=1)
    went, opened = pa.tiktok_grid_walk(ph, 1080, 2340, tiles, 1, 2, lambda place: None, near=["x"], posted_at=posted(25))
    assert went and opened == [3]
    ph = Aged(["3 ชม. ก่อน"] * 50)
    old = pa.TT_AGE_REACH
    pa.TT_AGE_REACH = 6
    try:
        went, opened = pa.tiktok_grid_walk(ph, 1080, 2340, tiles, 1, 2, lambda place: None, posted_at=posted(25))
    finally:
        pa.TT_AGE_REACH = old
    assert not went and opened == []   # the limit first: not settled, never "missing"
    ph = Aged(["3 ชม. ก่อน", "ไม่มีอายุ"] + ["5 วันก่อน"] * 8)
    went, _ = pa.tiktok_grid_walk(ph, 1080, 2340, tiles, 1, 2, lambda place: None, posted_at=posted(25))
    assert went


def test_age_range_and_fit():
    import datetime
    node = lambda t: [{"text": t, "desc": "", "box": (40, 1700, 600, 1750)}]
    now = datetime.datetime(2026, 12, 30, 22, 44)
    two = pa.tiktok_age_range(node("2 วันที่แล้ว"), 1080, 2340, now)
    assert two == (2 * 86400, 3 * 86400)
    assert not pa.tt_age_fits(two, 25 * 3600)                     # 8079fd05: a 2-day-old post is never our 25-hour one
    assert pa.tt_age_fits(pa.tiktok_age_range(node("1 วันที่แล้ว"), 1080, 2340, now), 25 * 3600)
    assert pa.tt_age_fits(pa.tiktok_age_range(node("23 ชม. ก่อน"), 1080, 2340, now), 24.5 * 3600)   # the hour of slack
    assert pa.tt_age_fits(None, 25 * 3600)                        # no age shown: the caption decides


def test_madame_fin_two_matches_by_age():
    # 8079fd05: ours (10 ml, 25 h) and another Madame Fin post (15 ml) two days old: only ours is read
    ages = ["3 ชม. ก่อน", "1 วันที่แล้ว", "1 วันที่แล้ว", "2 วันที่แล้ว", "2 วันที่แล้ว", "5 วันที่แล้ว", "6 วันที่แล้ว"]
    ph = Aged(ages)
    read = []
    went, opened = pa.tiktok_grid_walk(ph, 1080, 2340, tiles, 1, 3, lambda place: read.append(ph.at), posted_at=posted(25))
    assert went and read == [1, 2] and opened == [2, 3]


def test_a_size_the_post_shows_must_be_the_clips():
    title = "Madame Fin น้ำหอมมาดามฟินรุ่นคลาสสิคขนาด 10 ml. 2 ขวด"
    assert pa.tt_amounts_fit(title, "Madame Fin น้ำหอมกลิ่นหอม | Madame Fin น้ำหอม 10 ml")
    assert pa.tt_amounts_fit(title, "Madame Fin น้ำหอมกลิ่นหอม | 1.2K")
    assert not pa.tt_amounts_fit(title, "Madame Fin น้ำหอม | **NEW Package** Madame Fin 15 ml. 3 ขวด")


def test_more_than_one_match_is_never_settled():
    src = open(pa.__file__, encoding="utf8").read()
    check = src[src.index("def cmd_tiktok_check("):src.index("def ig_home(")]
    assert '"unsure" if len(hits) > 1' in check and '"stop"' not in check
    delete = src[src.index("def cmd_tiktok_delete("):src.index("WALK_SETTLED = ")]
    assert "len(hits) != 1" in delete and "unsettled" in delete and 'snap(d, f"tt-del-match-{tag}"' in delete


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("walk ok")
