"""python3 workers/photo-score/test_photo_score.py: the pair rules (no network, no model)."""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
os.environ.setdefault("VF_PHOTO_HOME", "/tmp/vf-photo-test")
import photo_score as ps

IMG = "https://down-th.img.susercontent.com/file/abc"
pre = {"items": {
    "matcha": {"at": "2026-12-28T05:00:00Z", "ok": False, "refused": {"itemId": "53621052048", "title": "Llamito matcha", "image": IMG}},
    "cacao": {"at": "2026-12-28T05:00:00Z", "ok": True, "match": {"itemId": "222", "title": "Llamito cacao", "image": IMG}},
    "noimg": {"at": "2026-12-28T05:00:00Z", "ok": True, "match": {"itemId": "333", "title": "x"}},
    "lamp": {"at": "2026-12-28T05:00:00Z", "ok": False, "refused": {"itemId": "444", "title": "lamp", "image": IMG}},
}}
pairs = ps.precheck_pairs(pre)
kinds = {p["product"]: p["kind"] for p in pairs}
assert kinds == {"matcha": "wrong", "cacao": "confirmed", "lamp": "refusedByName"}, kinds

clips = [
    {"final_clip_id": "c1", "external_id": "p1", "shopee": {"itemId": "1", "image": IMG, "title": "a"}},
    {"final_clip_id": "c2", "external_id": "p2", "shopee": {"itemId": "2", "image": IMG, "title": "b"}},
    {"final_clip_id": "c3", "external_id": "p3", "shopee": {"itemId": "3", "image": IMG, "title": "c"}},
]
got = {p["product"]: p["kind"] for p in ps.clip_pairs(clips, {"c1": "right", "c2": "deleted"})}
assert got == {"p1": "right", "p2": "wrong"}, got

todo = ps.to_score(pairs + ps.clip_pairs(clips, {"c1": "right", "c2": "deleted"}), {"items": {ps.pair_key("cacao", "222"): {}}})
assert [p["kind"] for p in todo][:2] == ["wrong", "wrong"] and all(p["product"] != "cacao" for p in todo), todo

items = {f"k{i}": {"kind": "confirmed", "at": f"2026-12-28T{i % 24:02d}:00:00Z"} for i in range(400)}
items["bad"] = {"kind": "wrong", "at": "2026-12-01T00:00:00Z"}
kept = ps.prune(items)
assert len(kept) == ps.MAX_ENTRIES and "bad" in kept

s = ps.summary({"a": {"kind": "wrong", "clip": 0.41, "phash": 30}, "b": {"kind": "right", "clip": 0.9, "phash": 4}, "c": {"kind": "right", "error": "x"}})
assert s["wrong"] == {"n": 1, "clip": [0.41], "phash": [30]} and s["right"]["n"] == 2, s
assert ps.parse_env('A=1\n# x\nB="two"\n') == {"A": "1", "B": "two"}
print("photo ok")

# 28 Dec 12:47: the read window starts an hour before the last run; the model is loaded only with something to score.
assert ps.since_of({}) == ps.CLIPS_FROM
assert ps.since_of({"since": "2026-12-28T09:00:00Z"}) == "2026-12-28T08:00:00Z"
class FakeSupa:
    def __init__(self): self.saved = []
    def read_state(self, path): return {"items": {}} if path.endswith("shopee-precheck.json") else None
    def rows(self, table, query): return []
    def save_state(self, path, value): self.saved.append(path)
loads = []
assert ps.run_owner(FakeSupa(), "o1", lambda: loads.append(1)) == 0 and not loads
print("window ok")
