"""28 Dec 15:17 (9c0cddb1): the product search box after a banner and another search. Run: python workers/phone-usb/test_search_focus.py"""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.random.uniform = lambda a, b: 0
pa.time.sleep = lambda s: None
pa.human_pause = lambda *a, **k: None
pa.log = lambda *a, **k: None


class Sel:
    def __init__(self, phone, kind):
        self.phone, self.kind = phone, kind

    @property
    def exists(self):
        return self.kind == "clear" and self.phone.text != ""

    @property
    def info(self):
        if self.kind == "clear":
            return {"bounds": {"top": 100, "bottom": 160}}
        return {"text": self.phone.text, "bounds": {"top": 100, "bottom": 160}}

    def __getitem__(self, i):
        return self

    def click(self):
        if self.kind == "clear":
            self.phone.text = ""; self.phone.clears += 1
        else:
            self.phone.taps += 1
            self.phone.focused = self.phone.taps > self.phone.deaf
        if self.phone.banner:
            raise AssertionError("tapped while a banner was over the box")


class Phone:
    def __init__(self, text="", deaf=0, banner=0):
        self.text, self.deaf, self.banner, self.taps, self.clears, self.focused, self.swipes = text, deaf, banner, 0, 0, False, 0

    def window_size(self):
        return 1080, 2400

    def app_current(self):
        return {"package": "com.zhiliaoapp.musically"}

    def dump_hierarchy(self):
        return (f'<node class="android.widget.EditText" package="com.zhiliaoapp.musically" text="{self.text}" '
                f'focused="{"true" if self.focused else "false"}" bounds="[40,100][1000,160]">')

    def swipe(self, *a, **k):
        self.swipes += 1
        self.banner = max(0, self.banner - 1)

    def __call__(self, **kw):
        return Sel(self, "clear" if any("clear" in str(v).lower() for v in kw.values()) else "box")


pa._banner = lambda d, h: (0, 0, 10_000, 300) if d.banner else None

# A banner over the box: swiped away first, never tapped; the box then gets the focus.
p = Phone(banner=2)
assert pa.focus_search_box(p, Sel(p, "box")) and p.swipes == 2 and p.taps == 1
# Another search's word and a box that ignores the first tap: tapped again, its X clears the word.
p = Phone(text="หูฟังไร้สายบลูทูธ Jeep EW119 TWS", deaf=1)
assert pa.focus_search_box(p, Sel(p, "box")) and p.taps == 2 and p.clears == 1
# Never focused: False after a few tries (the typing guard then stops the job, as before).
p = Phone(deaf=9)
assert not pa.focus_search_box(p, Sel(p, "box")) and p.taps == 3
# The box must hold the word typed, not the other search.
p = Phone(text="หูฟังไร้สายบลูทูธ Jeep EW119 TWS"); p.focused = True
assert not pa.search_box_holds(p, "ปิ๊งปิ๊ง น้ำส้มสายชูชาเขียว")
p.text = "ปิ๊งปิ๊ง น้ำส้มสายชูชาเขียว"
assert pa.search_box_holds(p, "ปิ๊งปิ๊ง น้ำส้มสายชูชาเขียว")
print("search ok")
