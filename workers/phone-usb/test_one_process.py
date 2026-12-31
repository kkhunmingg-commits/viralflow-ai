"""31 Dec (phone app, all jobs in ONE process): a Facebook job right after a Shopee job stopped with "com.facebook.katana
is in front, not com.shopee.th: someone is using the phone". The selector patch kept the first job's checks. Each job's
selector clicks must be judged by that job's app, and each job starts with no state left from the one before."""
import os, sys, types
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# a stand-in for uiautomator2's UiObject (not installed here): the class the agent patches once per process
fake = types.ModuleType("uiautomator2")


class UiObject:
    clicked = []

    def __init__(self, label=""):
        self.label = label

    @property
    def info(self):
        return {"text": self.label, "contentDescription": "", "className": "android.widget.Button"}

    def click(self, *a, **kw):
        UiObject.clicked.append(self.label)

    def long_click(self, *a, **kw): pass
    def set_text(self, *a, **kw): pass
    def clear_text(self, *a, **kw): pass
    def send_keys(self, *a, **kw): pass


fake.UiObject = UiObject
sys.modules["uiautomator2"] = fake
import phone_agent as pa  # noqa: E402

pa.time.sleep = lambda *_: None
pa.snap = lambda *a, **k: None


class Phone:
    def __init__(self, front):
        self.front = front

    def app_start(self, pkg, *a, **kw): self.front = pkg
    def app_current(self): return {"package": self.front, "activity": "Main"}
    def window_size(self): return (1080, 2340)
    def dump_hierarchy(self): return "<hierarchy></hierarchy>"
    def click(self, *a, **kw): pass
    def swipe(self, *a, **kw): pass
    def press(self, *a, **kw): pass
    def shell(self, *a, **kw): return types.SimpleNamespace(output="")
    def __getattr__(self, name): return lambda *a, **k: None


def test_second_job_is_judged_by_its_own_app():
    shopee = Phone("")
    pa.guard_taps(shopee)
    shopee.app_start("com.shopee.th")
    UiObject("โพสต์วิดีโอ").click()
    pa.reset_job_state()
    fb = Phone("")
    pa.guard_taps(fb)                       # a second job in the same process
    fb.app_start("com.facebook.katana")
    UiObject("ถัดไป").click()                # was: SystemExit "มีคนใช้มือถืออยู่" (judged by Shopee)
    assert UiObject.clicked[-2:] == ["โพสต์วิดีโอ", "ถัดไป"]
    fb.front = "com.android.chrome"         # someone really uses the phone: still stopped
    try:
        UiObject("ถัดไป").click()
        assert False, "a click with another app in front must stop the job"
    except SystemExit:
        pass


def test_a_device_guarded_twice_is_not_wrapped_twice():
    d = Phone("")
    pa.guard_taps(d)
    first = d.__dict__["_vf_real"]["click"]
    pa.guard_taps(d)
    assert d.__dict__["_vf_real"]["click"] is first


def test_each_job_starts_clean():
    pa._JOB.update(end=True, tapped=True, why="posted")
    pa._ACCT.update(platform="shopee", in_use=True, switched=True, was="a", want="b")
    pa._SHOP_PAGE["on"] = True
    pa.reset_job_state()
    assert pa._JOB == {"end": False, "tapped": False} and not pa._ACCT["in_use"] and not pa._ACCT["switched"]
    assert pa._ACCT["platform"] == "" and not pa._SHOP_PAGE["on"]
    src = open(pa.__file__, encoding="utf8").read()
    assert src.index("reset_job_state()\n    try:\n        COMMANDS[") > 0


if __name__ == "__main__":
    for k, fn in list(globals().items()):
        if k.startswith("test_"):
            fn()
    print("ok")
