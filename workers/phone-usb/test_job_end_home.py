"""31 Dec 14:47 (YouTube post b5902787): YouTube stayed open and the next job waited on "มีคนใช้มือถืออยู่". Every post
job ends on the home screen when one of our apps is in front; never when someone else's app is, or the phone is in use."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import phone_agent as pa


class Phone:
    def __init__(self, front):
        self.front, self.keys = front, []
    def app_current(self): return {"package": self.front}
    def press(self, k): self.keys.append(k)


def run(front, in_use=False):
    pa.reset_job_state()
    pa._ACCT["in_use"] = in_use
    d = Phone(front)
    pa._LAST_DEVICE["d"] = d
    pa.end_on_home()
    return d.keys


def test_our_app_left_open_goes_home():
    assert run("com.google.android.youtube") == ["home"]
    assert run("com.ss.android.ugc.trill") == ["home"] and run("com.shopee.th") == ["home"]


def test_never_when_someone_uses_the_phone():
    assert run("com.android.chrome") == [] and run("com.google.android.youtube", in_use=True) == []
    assert run("com.oppo.launcher") == []


def test_every_post_command_ends_so_and_youtube_itself():
    src = open(pa.__file__, encoding="utf8").read()
    assert "if sys.argv[1] in _POST_COMMANDS:\n            end_on_home()" in src
    yt = src[src.index("def cmd_yt_post("):src.index("def yt_short_id(")]
    assert yt.count('d.press("home")') >= 5


def test_create_now_means_already_in_the_showcase():
    xml = ('<hierarchy><node text="" content-desc="ลดลง" class="android.widget.ImageView" clickable="true" bounds="[510,264][570,324]" />'
           '<node text="สร้างตอนนี้เลย" content-desc="" class="android.widget.Button" clickable="true" bounds="[48,2016][1032,2160]" /></hierarchy>')
    assert pa.panel_unfolded(xml)
    label, at, done = pa.showcase_add_button(xml)
    assert done and label == "สร้างตอนนี้เลย"
    label, at, done = pa.showcase_add_button(xml.replace("สร้างตอนนี้เลย", "สำรวจสินค้าสำหรับคุณ →"))
    assert done and label.startswith("สำรวจสินค้าสำหรับคุณ")      # never pressed: other products


if __name__ == "__main__":
    for k, fn in list(globals().items()):
        if k.startswith("test_"):
            fn()
    print("ok")
