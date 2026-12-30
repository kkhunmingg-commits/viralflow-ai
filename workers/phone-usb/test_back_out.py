"""30 Dec (Facebook practice): back_out stops once the app has left the front or its home feed shows, and a job that
reached its end is never put back in the queue. Run: python workers/phone-usb/test_back_out.py"""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.time.sleep = lambda s: None


class Sel:
    def __init__(self, ok): self.exists = ok
    def click(self): pass


class Phone:
    """Facebook: two Backs leave the composer (one asks to discard), the third shows the feed, a fourth would close it."""
    def __init__(self):
        self.backs, self.front = 0, "com.facebook.katana"
    def app_current(self): return {"package": self.front}
    def press(self, key):
        if key == "back":
            self.backs += 1
            if self.backs >= 4:
                self.front = "com.instagram.android"   # Facebook closed, another app came forward
    def __call__(self, text=None, **_): return Sel(self.backs == 1 and text == "ทิ้ง")
    def dump_hierarchy(self):
        return '<node text="คุณคิดอะไรอยู่" class="android.widget.TextView" content-desc="" bounds="[0,300][1080,400]" />' if self.backs >= 3 else '<node text="แชร์" class="x" content-desc="" bounds="[0,0][1,1]" />'


def test_stops_at_the_home_feed():
    pa._JOB["end"] = False
    p = Phone()
    pa.back_out(p)
    assert p.backs == 3 and p.front == "com.facebook.katana" and pa._JOB["end"]


def test_no_requeue_after_the_end():
    src = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")
    assert 'elif "PHONE_IN_USE" in r.stdout and "JOB_END" not in r.stdout:' in src
    assert "if not used[\"pkg\"] or _JOB[\"end\"]:" in src
    held = src[src.index("def held_before_post("):src.index("def web_call(")]
    assert held.rstrip().endswith('job_end("final button next")')


if __name__ == "__main__":
    test_stops_at_the_home_feed(); test_no_requeue_after_the_end(); print("back out ok")
