"""29 Dec 18:25: the look-only Shopee list survey. Run: python workers/phone-usb/test_shopee_survey.py"""
import ast
import importlib.util
import pathlib

src_path = pathlib.Path(__file__).with_name("phone_agent.py")
spec = importlib.util.spec_from_file_location("pa", src_path)
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.log = lambda *a, **k: None
pa.snap = lambda *a, **k: None
pa.time.sleep = lambda s: None


class Phone:
    """A "me" list of `total` videos (six on screen) that opens a video page when a tile is tapped."""
    def __init__(self, total, missing=()):
        self.total, self.top, self.open, self.missing, self.taps = total, 0, None, set(missing), []

    def shown(self):
        return {i: (0, 400 + (i - self.top) * 300, 300, 680 + (i - self.top) * 300) for i in range(self.top, min(self.total, self.top + 6))}

    def swipe(self, x1, y1, x2, y2, duration=0):
        moved = max(1, round(3 * abs(y2 - y1) / 840))
        self.top = max(0, min(self.total - 6, self.top + (moved if y2 < y1 else -moved)))

    def click(self, x, y):
        self.taps.append((x, y))
        if self.open is None:
            self.open = next(i for i, b in self.shown().items() if b[0] <= x <= b[2] and b[1] <= y <= b[3])

    def press(self, key):
        assert key == "back"; self.open = None

    def dump_hierarchy(self):
        if self.open is not None:
            i = self.open
            return (f'<node text="Lefant M3 หุ่นยนต์ดูดฝุ่น {i}" bounds="[0,1500][900,1600]" />'
                    f'<node text="{i % 3 + 1} วันที่แล้ว" bounds="[0,1620][300,1660]" />'
                    f'<node text="฿1,290 Lefant ร้าน" bounds="[0,900][700,960]" /><node text="1.2K" bounds="[950,900][1050,960]" />')
        return "".join(f'<node content-desc="{"" if i in self.missing else "click video %d" % i}" clickable="true" bounds="[{b[0]},{b[1]}][{b[2]},{b[3]}]" />'
                       for i, b in self.shown().items())


def walk(phone, first, last):
    rows = []
    tiles = lambda: [n["box"] for n in pa._nodes(phone.dump_hierarchy()) if n["tap"]]
    out = pa.open_by_number(phone, 1080, 2400, first, last - first + 1, 900, pa.time.time(),
                            lambda i, box, shots: pa.survey_open(phone, 2400, box, first + i, rows),
                            lambda: pa.survey_back(phone, 2400, tiles), grid_of=tiles, age_past=lambda: False)
    return out, rows


def test_reads_every_number():
    (found, box, opened, ended), rows = walk(Phone(100), 40, 90)
    assert not found and not ended and [r["n"] for r in rows] == list(range(40, 91))
    r = rows[0]
    assert r["age"] == "2 วันที่แล้ว" and r["s"] == 2 * 86400 and r["caption"] == "Lefant M3 หุ่นยนต์ดูดฝุ่น 40" and r["strip"].startswith("฿1,290")


def test_stops_at_the_end_of_the_list():
    (found, box, opened, ended), rows = walk(Phone(60), 40, 90)
    assert ended and [r["n"] for r in rows] == list(range(40, 60))


def test_no_way_to_the_menu():
    """Nothing the survey runs names the delete or menu buttons."""
    tree = ast.parse(src_path.read_text(encoding="utf-8"))
    names = {"cmd_shopee_survey", "survey_open", "survey_back", "survey_line", "open_by_number", "video_numbers"}
    seen = set()
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name in names:
            seen.add(node.name)
            text = ast.get_source_segment(src_path.read_text(encoding="utf-8"), node)
            for word in ("ลบ", "Delete", "delete_", "เพิ่มเติม\"]", "more", "tap_exact", "share"):
                assert word not in text.replace("nothing deleted", ""), (node.name, word)
            calls = {c.func.id for c in ast.walk(node) if isinstance(c, ast.Call) and isinstance(c.func, ast.Name)}
            assert not calls & {"cmd_shopee_delete", "_tap_exact", "tap_exact_once", "own_video_menu"}, (node.name, calls)
    assert seen == names


def test_line_without_age():
    r = pa.survey_line(5, "click video 5 | สินค้าดีมาก ราคาถูก | 12")
    assert r == {"n": 5, "age": "", "s": None, "caption": "สินค้าดีมาก ราคาถูก", "strip": ""}


if __name__ == "__main__":
    test_reads_every_number(); test_stops_at_the_end_of_the_list(); test_no_way_to_the_menu(); test_line_without_age(); print("survey ok")
