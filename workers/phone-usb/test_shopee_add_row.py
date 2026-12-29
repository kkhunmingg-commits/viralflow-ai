"""29 Dec 22:15 (PUMA 62321dcf): no add-product row: wait, reopen once, then stop with the screen saved; never post
without the item. Run: python workers/phone-usb/test_shopee_add_row.py"""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.log = lambda *a, **k: None
pa.human_pause = lambda *a, **k: None
snaps = []
pa.snap = lambda d, name, **k: snaps.append(name)
clock = {"t": 0.0}
pa.time.time = lambda: clock["t"]
pa.time.sleep = lambda s: clock.__setitem__("t", clock["t"] + s)


class Sel:
    def __init__(self, on): self.exists = on; self.clicked = 0
    def click(self): self.clicked += 1


class Page:
    def __init__(self, row_at=None): self.row_at = row_at; self.row = Sel(True)
    def __call__(self, resourceIdMatches=None, text=None, **k):
        if resourceIdMatches and self.row_at is not None and clock["t"] >= self.row_at:
            return self.row
        return Sel(False)


class Stop(Exception):
    pass


def fail(name, msg):
    raise Stop(f"{name}|{msg}")


def test_row_comes_late():
    clock["t"] = 0.0
    page = Page(row_at=18)
    try:
        pa.shopee_add_product(page, {"shopeeTitle": "PUMA Caven Mix"}, fail, reopen=lambda: True)
    except Stop as e:  # stops later on the product page, which this fake has not got
        assert not str(e).startswith("prod-add"), e
    assert page.row.clicked >= 1  # (the fake page never opens the product list, so it is tapped again there)


def test_reopen_once_then_stop():
    clock["t"] = 0.0; snaps.clear()
    reopened = []
    try:
        pa.shopee_add_product(Page(), {"shopeeTitle": "PUMA Caven Mix"}, fail, reopen=lambda: reopened.append(1) or True)
        raise AssertionError("went on without the row")
    except Stop as e:
        assert str(e).startswith("prod-add|" + pa.SHOPEE_NO_ADD_ROW_NOTE), e
    assert reopened == [1] and "shopee-no-add-row" in snaps and clock["t"] >= 50


def test_reopen_failed_stops_too():
    clock["t"] = 0.0
    try:
        pa.shopee_add_product(Page(), {"shopeeTitle": "PUMA"}, fail, reopen=lambda: False)
        raise AssertionError("went on")
    except Stop as e:
        assert str(e).startswith("prod-add|"), e


def test_same_words_as_the_web():
    ts = (pathlib.Path(__file__).parents[2] / "src/features/phone-usb/contracts.ts").read_text(encoding="utf-8")
    assert f'NO_ADD_ROW_NOTE = "{pa.SHOPEE_NO_ADD_ROW_NOTE}"' in ts
    body = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")
    assert "shopee_add_product(d, job_product(), fail, reopen)" in body


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("add row ok")
