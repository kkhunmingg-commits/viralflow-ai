"""29 Dec: a Shopee post is POSTED only once the caption page has gone. Run: python workers/phone-usb/test_shopee_confirm.py"""
import importlib.util
import pathlib

src_path = pathlib.Path(__file__).with_name("phone_agent.py")
spec = importlib.util.spec_from_file_location("pa", src_path)
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.log = lambda *a, **k: None
clock = {"t": 0.0}
pa.time.time = lambda: clock["t"]
pa.time.sleep = lambda s: clock.__setitem__("t", clock["t"] + s)


class Sel:
    def __init__(self, on): self.exists = on


class Phone:
    """The caption page stays until `gone_at` seconds after the tap (None: never goes)."""
    def __init__(self, gone_at): self.gone_at = gone_at

    def __call__(self, **k):
        return Sel(self.gone_at is None or clock["t"] < self.gone_at)


def test_waits_for_the_page_to_go():
    clock["t"] = 0.0
    assert pa.caption_page_left(Phone(20), 120) and clock["t"] < 40
    clock["t"] = 0.0
    assert pa.caption_page_left(Phone(100), 120)            # a slow upload gets the whole wait
    clock["t"] = 0.0
    assert not pa.caption_page_left(Phone(None), 120) and 120 <= clock["t"] < 130


def test_post_is_tapped_once_and_marked_first():
    src = src_path.read_text(encoding="utf-8")
    body = src[src.index("def cmd_shopee_post("):src.index("\nSHOPEE_POST_WAIT")]
    assert body.count("post.click()") == 1
    assert body.index('print("POST_TAPPED: shopee"') < body.index("post.click()") < body.index("caption_page_left(")
    run = src[src.index("def cmd_web_run("):]
    # a tapped post is reported before any branch that puts a job back in the queue
    assert run.index('elif "POST_TAPPED" in r.stdout') < run.index('elif "PHONE_IN_USE" in r.stdout') < run.index("elif dropped_before_any_tap(")
    assert pa.SHOPEE_UNCONFIRMED_NOTE.startswith("กดโพสต์แล้วแต่ยังค้างหน้าแคปชัน")


if __name__ == "__main__":
    test_waits_for_the_page_to_go(); test_post_is_tapped_once_and_marked_first(); print("confirm ok")
