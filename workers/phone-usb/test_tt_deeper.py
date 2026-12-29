"""29 Dec 20:52 (rosierachel._: clips not ours among ours): a TikTok look or deletion goes on past its count until a
post is two days older than ours. Run: python workers/phone-usb/test_tt_deeper.py"""
import importlib.util
import pathlib
from datetime import datetime, timedelta, timezone

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.random.uniform = lambda a, b: 0
pa.time.sleep = lambda s: None
pa.snap = lambda *a, **k: None
TH = timezone(timedelta(hours=7))
NOW = datetime(2026, 12, 29, 21, 0, tzinfo=TH)


class Phone:
    """Posts newest first; post k is `ages[k]` hours old; ours is `ours`."""
    def __init__(self, ages, ours=None):
        self.ages, self.ours, self.at = ages, ours, None

    def dump_hierarchy(self):
        if self.at is None:
            return "".join(f'<node text="" content-desc="" clickable="false" bounds="[{(k % 3) * 360 + 10},{900 + (k // 3) * 480 + 10}][{(k % 3) * 360 + 100},{900 + (k // 3) * 480 + 60}]">' for k in range(6))
        hours = self.ages[self.at]
        date = f"{hours} ชม.ที่แล้ว" if hours < 24 else f"{hours // 24} วันที่แล้ว"
        cap = "HAN RIVER หมอน ของเรา" if self.at == self.ours else f"คลิปอื่น ที่ {self.at} ของบัญชีนี้"
        return (f'<node text="{cap}" content-desc="" clickable="false" bounds="[40,1800][700,1860]">'
                f'<node text="{date}" content-desc="" clickable="false" bounds="[40,1870][400,1910]">')

    def click(self, x, y): self.at = 0
    def swipe(self, *a, **k):
        if self.at < len(self.ages) - 1:
            self.at += 1
    def press(self, key): self.at = None


def tiles():
    return [((k % 3) * 360, 900 + (k // 3) * 480, (k % 3) * 360 + 350, 900 + (k // 3) * 480 + 470) for k in range(6)]


def walk(phone, first, last, posted_hours_ago):
    pa.datetime = type("D", (datetime,), {"now": classmethod(lambda cls, tz=None: NOW)})
    posted = (NOW - timedelta(hours=posted_hours_ago)).isoformat()
    seen = []
    def visit(place):
        seen.append(place)
        return "stop" if phone.at == phone.ours else None
    return pa.tiktok_grid_walk(phone, 1080, 2340, tiles, first, last, visit, deeper=25, posted_at=posted), seen


def test_ages_read():
    n = lambda t: [{"text": t, "desc": ""}]
    assert pa.tiktok_age_seconds(n("3 ชม.ที่แล้ว"), NOW) == 3 * 3600
    assert pa.tiktok_age_seconds(n("2 วันที่แล้ว"), NOW) == 2 * 86400
    assert pa.tiktok_age_seconds(n("เมื่อวาน"), NOW) == 86400
    assert abs(pa.tiktok_age_seconds(n("12-25"), NOW) - (4 * 86400 + 9 * 3600)) < 60
    assert pa.tiktok_age_seconds(n("caption only"), NOW) is None


def test_found_below_its_count():
    # ours is 13 hours old, counted 11th, but 24 newer clips sit above it: found at place 25
    ages = [1] * 24 + [13] + [20, 30, 60, 80, 100, 120]
    (went, opened), seen = walk(Phone(ages, ours=24), 10, 14, 13)
    assert seen[-1] == 25 and opened[-1] == 25   # found there (a found post is "found", whatever "went" says)


def test_missing_only_after_the_age_stop():
    ages = [1] * 20 + [30, 40, 70, 90]          # ours is not there; post 23 is 90 h old (> 13 h + 48 h)
    (went, opened), seen = walk(Phone(ages), 10, 14, 13)
    assert went and seen[-1] == 24             # "3 วันที่แล้ว" (90 h shown as 3 days) is the first past 13 h + 2 days
    ages = [1] * 40                              # never reaches an older post within 25 more places
    (went, opened), seen = walk(Phone(ages), 10, 14, 13)
    assert not went and seen[-1] == 39 and len(seen) <= 30


def test_old_jobs_walk_as_before():
    ages = [1] * 30
    phone = Phone(ages)
    out = pa.tiktok_grid_walk(phone, 1080, 2340, tiles, 10, 14, lambda p: None)
    assert out[1] == [10, 11, 12, 13, 14]


if __name__ == "__main__":
    test_ages_read(); test_found_below_its_count(); test_missing_only_after_the_age_stop(); test_old_jobs_walk_as_before(); print("deeper ok")
