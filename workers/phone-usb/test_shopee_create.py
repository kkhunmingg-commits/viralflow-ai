"""28 Dec 22:35 (ce660bd9, 5da44b34): Shopee's create (+) did not open. Run: python workers/phone-usb/test_shopee_create.py"""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.human_pause = lambda *a, **k: None
pa.log = lambda *a, **k: None


class Clock:
    t = 0.0

    def __call__(self):
        return self.t


class Phone:
    """The feed shows the create button until it was tapped `deaf` + 1 times; then the Gallery button shows."""
    def __init__(self, clock, deaf, readable=True):
        self.clock, self.deaf, self.readable, self.icon_taps, self.spot_taps = clock, deaf, readable, 0, 0

    def opened(self):
        return self.icon_taps + self.spot_taps > self.deaf

    def click(self, x, y):
        self.spot_taps += 1

    def __call__(self, **kw):
        phone = self

        class Sel:
            @property
            def exists(self):
                return phone.readable and not phone.opened()

            def click(self):
                phone.icon_taps += 1
        return Sel()


def run(deaf, readable=True):
    clock = Clock()
    phone = Phone(clock, deaf, readable)

    def tap_any(d, texts, timeout=10, desc=True):
        clock.t += timeout
        return "คลังภาพ" in texts and phone.opened()
    pa.tap_any = tap_any
    return pa.shopee_open_gallery(phone, 1080, 2400, clock), phone


def test_create_tapped_again():
    ok, phone = run(0)
    assert ok and phone.icon_taps == 1 and phone.spot_taps == 0  # the button itself, once
    ok, phone = run(2)
    assert ok and phone.icon_taps == 3  # still on screen: tapped again
    ok, phone = run(3)
    assert ok and phone.icon_taps == 4  # three more times at most
    ok, phone = run(4)
    assert not ok and phone.icon_taps == 4
    ok, phone = run(0, readable=False)
    assert ok and phone.spot_taps == 1  # not readable: the usual spot, as before


if __name__ == "__main__":
    test_create_tapped_again(); print("create ok")
