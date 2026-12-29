"""29 Dec 17:03 (Lefant f617ffb8): clips not in our records sat above it. Run: python workers/phone-usb/test_shopee_reach.py"""
import importlib.util
import pathlib
from datetime import datetime, timedelta, timezone

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)


def test_ages():
    assert pa.shown_age_seconds("โพสต์ 1 ชั่วโมงที่แล้ว") == 3600
    assert pa.shown_age_seconds("3 วันที่แล้ว") == 3 * 86400
    assert pa.shown_age_seconds("เมื่อสักครู่") == 0
    assert pa.shown_age_seconds("ไม่มีเวลา") is None


def test_past_the_post():
    posted = (datetime.now(timezone.utc) - timedelta(hours=17)).isoformat()
    assert not pa.past_post_age(3600, posted)          # Lucky's own new clips on top: go on
    assert not pa.past_post_age(86400, posted)         # "1 วัน": could be it
    assert not pa.past_post_age(2 * 86400, posted)
    assert pa.past_post_age(3 * 86400, posted)         # three days old: past where it can be
    assert not pa.past_post_age(None, posted) and not pa.past_post_age(10 ** 7, "")


if __name__ == "__main__":
    test_ages(); test_past_the_post(); print("reach ok")
