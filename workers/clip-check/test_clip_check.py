"""Offline run of clip_check_test.py with the Workers AI calls faked. Run: python workers/clip-check/test_clip_check.py"""
import importlib.util
import json
import os
import pathlib
import tempfile

spec = importlib.util.spec_from_file_location("cc", pathlib.Path(__file__).with_name("clip_check_test.py"))
cc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cc)
cc.time.sleep = lambda s: None
cc.load = lambda src: b"jpeg"
cc.side_by_side = lambda a, b: b"both"
cc.plan_is_free = lambda: True
answers = {"wrong-1": ("DongC, X5", "DIFFERENT: another frame"), "good-1": ("PUMA", "SAME: same shoe"), "good-2": ("ลดราคา", "SAME: same jar"),
           "good-3": ("SALE 50%", "SAME: same shoe"), "good-4": ("NONE", "SAME")}
brand_calls = []
now = {"id": None}


def fake_call(model, prompt, images):
    if prompt == "agree":
        return "", {}
    seen, said = answers[now["id"]]
    if prompt == cc.BRAND_PROMPT:
        brand_calls.append(now["id"])
    return (seen if prompt == cc.BRAND_PROMPT else said), {"prompt_tokens": 2000, "completion_tokens": 100}


cc.call = fake_call
os.environ.setdefault("CF_ACCOUNT_ID", "test"); os.environ.setdefault("CF_API_TOKEN", "test")
real_load = cc.load
cc.load = lambda src: (now.__setitem__("id", src) or b"jpeg")
cases = [{"id": i, "label": i.split("-")[0], "brand": b, "sheet": i, "photo": i} for i, b in (("wrong-1", "MINX"), ("good-1", "PUMA"), ("good-2", "Nivea"), ("good-3", ""), ("good-4", "Lefant"))]
cases[2]["borderline"] = True
with tempfile.TemporaryDirectory() as d:
    p = os.path.join(d, "cases.jsonl")
    open(p, "w", encoding="utf-8").write("\n".join(json.dumps(c, ensure_ascii=False) for c in cases))
    cc.main([p, "--free-confirmed"])
    rows = json.load(open(os.path.join(d, "cases.results.llama-3.2-11b-vision-instruct.json"), encoding="utf-8"))
by = {r["id"]: r for r in rows}
assert by["wrong-1"]["verdict"] == "wrong" and by["good-1"]["verdict"] == "good" and by["good-1"]["brand_seen"] == "match"
assert by["good-2"]["verdict"] == "good" and by["good-2"]["verdict_b"] == "wrong"  # caption text trips rule B, counted apart
assert by["good-3"]["brand_seen"] == "skipped" and by["good-3"]["verdict_b"] == "good" and "good-3" not in brand_calls  # no brand: no step
assert by["good-4"]["brand_seen"] == "none" and by["good-4"]["verdict_b"] == "good"  # no logo seen: not stopped
assert by["good-2"]["borderline"] is True
n = 2 * (2000 * 4410 / 1e6 + 100 * 61493 / 1e6)
assert abs(by["good-1"]["neurons"] - round(n, 1)) < 0.2, by["good-1"]["neurons"]
print("clip check ok")

# The key file: BOM, spaces, quotes; values never printed.
with tempfile.TemporaryDirectory() as d:
    f = os.path.join(d, "cf.env")
    open(f, "w", encoding="utf-8-sig").write(' CF_ACCOUNT_ID = abc123 \n# note\nCF_API_TOKEN="tok-secret"\n')
    os.environ.pop("CF_ACCOUNT_ID", None); os.environ.pop("CF_API_TOKEN", None)
    cc.read_key_file(f)
    assert os.environ["CF_ACCOUNT_ID"] == "abc123" and os.environ["CF_API_TOKEN"] == "tok-secret"
assert "tok-secret" not in pathlib.Path(__file__).with_name("clip_check_test.py").read_text(encoding="utf-8")
print("key file ok")

assert cc.meta_word("RESULT- DIFFERENT: another bike") == "DIFFERENT" and cc.meta_word("result-same") == "SAME"
assert cc.meta_word(cc.META_PROMPT) == "UNSURE"  # the question itself never reads as an answer
with tempfile.TemporaryDirectory() as d:
    a = os.path.join(d, "meta.jsonl")
    open(a, "w", encoding="utf-8").write('{"id": "wrong-1", "reply": "RESULT-DIFFERENT the frame differs"}\n{"id": "good-1", "reply": "RESULT-SAME"}\n')
    cc.score_meta(cases, a)
print("meta ok")
assert cc.meta_word(cc.META_PROMPT_V2.format(title="x")) == "UNSURE"
assert "RESULT-" in cc.META_PROMPT_V2 and "{title}" not in cc.META_PROMPT_V2.format(title="หวีไฟฟ้าไร้สาย")
print("v2 ok")
