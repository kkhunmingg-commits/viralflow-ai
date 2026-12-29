r"""29 Dec: one run of the central clip check (option 1 + 3) on labelled clips, by Lucky's standard: a clip is WRONG
only when the brand is wrong, the product is more than about half different (another product or model), or it would
mislead a buyer. Small drift is fine.

Per clip it makes two calls to Cloudflare Workers AI (free plan only), on the clip's 1 fps sheet (~0.2 MB, never the
whole clip) and the real listing photo:
  1. brand text: the model only reads the words and logos it sees; the code compares them with the listing's brand.
  2. verdict: SAME / DIFFERENT / UNSURE by Lucky's standard.
It prints wrong clips caught, good clips stopped, unsure, and the neurons measured per clip with the clips a day the
free 10,000 neurons allow for all users together. Nothing is written anywhere; the results go to a local JSON file.

Run (Python 3.10+, standard library only; Pillow is used when present to put both pictures in one):
  The key is read from D:\vf-host\cf.env (CF_ACCOUNT_ID= and CF_API_TOKEN= lines; --env <file> for another), or the
  environment. It is never printed. (A token with "Workers AI: Read" and "Billing: Read" only; Billing is for the Free-plan check.
  If the model call is refused (403), Cloudflare wants "Workers AI: Edit" for runs: add it, nothing else.)
  python clip_check_test.py cases.jsonl [--model @cf/meta/llama-3.2-11b-vision-instruct] [--tally-only]
  Meta AI, same clips: --meta-prompt [--v2: feature by feature from the listing name] prints each clip's question; its replies, one {"id","reply"} a line, are scored
  with --meta-answers meta-replies.jsonl

cases.jsonl, one clip a line:
  {"id": "216c093d", "label": "wrong" | "good", "why": "another bike", "title": "listing title", "brand": "DongC",
   "sheet": "D:/.../clip-sheets/<final clip id>.jpg or https url", "photo": "listing photo path or url",
   "kind": "e-bike", "packs": 1, "photoKind": "single | collage | lifestyle | variants", "prompt": "the Meta prompt"}
"""
import base64
import io
import json
import os
import re
import sys
import time
import unicodedata
import urllib.request
from collections import Counter, defaultdict

API = "https://api.cloudflare.com/client/v4"
# Neurons per million tokens, from developers.cloudflare.com/workers-ai/platform/pricing (29 Dec 2026).
PRICES = {"@cf/meta/llama-3.2-11b-vision-instruct": (4410, 61493), "@cf/google/gemma-4-26b-a4b-it": (9091, 27273)}
FREE_NEURONS_A_DAY = 10_000

BRAND_PROMPT = ("Read every brand name, logo word and model code you can see on the product or its box in this picture. "
                "Answer only with the words, separated by commas. If no text is readable, answer NONE.")
VERDICT_PROMPT = (
    "Left: frames of a short advertising video. Right: the real photo from the shop listing{title}.\n"
    "Is the product in the video the same product as in the listing photo? Small differences in angle, light, colour "
    "shade or background are fine. Answer DIFFERENT only if the brand or logo is different, or it is clearly another "
    "kind of product or another model (more than about half of its shape or parts differ), or a buyer would be misled "
    "about what they get (for example another pack count or missing parts).\n"
    "Answer with one word first: SAME, DIFFERENT or UNSURE. Then one short reason.")


KEY_FILE = r"D:\vf-host\cf.env"  # outside the repository; never printed, never committed


def read_key_file(path: str = "") -> None:
    """CF_ACCOUNT_ID= and CF_API_TOKEN= from the key file (a UTF-8 BOM, spaces and quotes allowed), unless already set."""
    path = path or os.environ.get("CF_ENV_FILE") or KEY_FILE
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8-sig") as f:
        text = f.read()
    for line in text.splitlines():
        line = line.strip().lstrip("\ufeff")
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = (x.strip() for x in line.split("=", 1))
        if k.upper() in ("CF_ACCOUNT_ID", "CF_API_TOKEN") and v and not os.environ.get(k.upper()):
            os.environ[k.upper()] = v.strip().strip('"').strip("'")


def fold(s: str) -> str:
    return re.sub(r"[^0-9a-z\u0e00-\u0e7f]+", "", unicodedata.normalize("NFKC", s or "").lower())


def load(src: str) -> bytes:
    if re.match(r"https://", src):
        with urllib.request.urlopen(urllib.request.Request(src, headers={"user-agent": "viralflow-clip-check"}), timeout=60) as r:
            return r.read()
    with open(src, "rb") as f:
        return f.read()


def side_by_side(sheet: bytes, photo: bytes) -> bytes | None:
    try:
        from PIL import Image
    except ImportError:
        return None
    a, b = Image.open(io.BytesIO(sheet)).convert("RGB"), Image.open(io.BytesIO(photo)).convert("RGB")
    h = 768
    a, b = a.resize((max(1, a.width * h // a.height), h)), b.resize((max(1, b.width * h // b.height), h))
    out = Image.new("RGB", (a.width + b.width + 16, h), "white")
    out.paste(a, (0, 0)); out.paste(b, (a.width + 16, 0))
    buf = io.BytesIO(); out.save(buf, "JPEG", quality=82)
    return buf.getvalue()


def call(model: str, prompt: str, images: list[bytes]) -> tuple[str, dict]:
    acct, token = os.environ["CF_ACCOUNT_ID"], os.environ["CF_API_TOKEN"]
    if len(images) == 1 and "llama-3.2" in model:
        body = {"prompt": prompt, "image": list(images[0]), "max_tokens": 120}
    else:
        parts = [{"type": "text", "text": prompt}] + [{"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(i).decode()}} for i in images]
        body = {"messages": [{"role": "user", "content": parts}], "max_tokens": 120}
    req = urllib.request.Request(f"{API}/accounts/{acct}/ai/run/{model}", data=json.dumps(body).encode(), method="POST",
                                 headers={"authorization": f"Bearer {token}", "content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        res = json.loads(r.read().decode())
    out = res.get("result") or {}
    return str(out.get("response") or out.get("description") or ""), out.get("usage") or {}


def plan_is_free() -> bool:
    """Stops unless the account is on Workers Free (on Paid, past 10,000 neurons it is billed)."""
    acct, token = os.environ["CF_ACCOUNT_ID"], os.environ["CF_API_TOKEN"]
    req = urllib.request.Request(f"{API}/accounts/{acct}/subscriptions", headers={"authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            subs = json.loads(r.read().decode()).get("result") or []
    except Exception as e:
        print(f"Could not read the account's plan ({e}); not running. Confirm Workers Free by hand and pass --free-confirmed.")
        return False
    paid = [s for s in subs if "workers" in json.dumps(s).lower() and "paid" in json.dumps(s).lower()]
    if paid:
        print("This account is on Workers Paid: calls past the free allowance would be billed. Not running.")
        return False
    return True


def tally(cases: list[dict]) -> None:
    print("\nWhat the wrong clips have in common (count wrong / all):")
    for key in ("kind", "photoKind", "packs"):
        both, bad = Counter(), Counter()
        for c in cases:
            v = str(c.get(key, "?")); both[v] += 1; bad[v] += c.get("label") == "wrong"
        print(f"  {key}: " + ", ".join(f"{v} {bad[v]}/{both[v]}" for v, _ in both.most_common()))
    words = defaultdict(lambda: [0, 0])
    for c in cases:
        for w in set(re.findall(r"[a-z]{4,}", (c.get("prompt") or "").lower())):
            words[w][0] += c.get("label") == "wrong"; words[w][1] += 1
    tops = sorted(((b / n, b, n, w) for w, (b, n) in words.items() if n >= 3), reverse=True)[:12]
    print("  prompt words most often in wrong clips: " + ", ".join(f"{w} {b}/{n}" for _, b, n, w in tops))


# 29 Dec 23:58 (Lucky: "ไม่ทำให้ meta ai ตรวจเองเลยไม่ได้หรอ"): the same question for Meta AI, which makes the clips. Both
# pictures are attached, this is sent, and the reply's RESULT- word is the verdict (the prompt itself has no such word).
META_PROMPT = ("Picture 1: frames of a short advertising video. Picture 2: the real photo from the shop listing{title}. "
               "Is the product in the video the same product as in the listing photo? Small differences in angle, light, "
               "colour shade or background are fine. It is different only if the brand or logo is different, or it is "
               "clearly another kind of product or another model (more than about half of its shape or parts differ), or a "
               "buyer would be misled (for example another pack count). Reply with RESULT- and then one word, which is "
               "SAME, DIFFERENT or UNSURE, then one short reason. Do not make a picture or a video.")


# 30 Dec 00:25 (first Meta run: 10 of 15 wrong caught, 12 of 28 good stopped; the five it let through were details read
# from the listing's name: corded vs cordless, a set of 2, open-heel vs loafer, a box with no brownies): the question
# goes feature by feature from the listing's name, and small look differences are said to pass.
META_PROMPT_V2 = (
    "Picture 1: frames of a short advertising video. Picture 2: the real photo from the shop listing. Listing name: "
    "\"{title}\".\n"
    "Step 1. From the listing name and photo, write the 3 features a buyer cares about most (for example: brand, kind "
    "of product, corded or cordless, how many pieces in the set, shoe style, what is in the box).\n"
    "Step 2. For each feature, does the video show the same? Answer YES, NO or NOT SHOWN.\n"
    "Step 3. Reply RESULT- and one word. DIFFERENT if the brand is different, or it is another kind of product or model, "
    "or a feature from step 1 is clearly NO (it would mislead a buyer). SAME if they match and only small things differ "
    "(colour shade, pattern, angle, light, background, button places, a slightly different bottle shape). UNSURE only if "
    "the pictures cannot tell. Do not make a picture or a video.")


def meta_word(reply: str) -> str:
    found = re.findall(r"RESULT-\s*(SAME|DIFFERENT|UNSURE)", (reply or "").upper())
    return found[-1] if found else "UNSURE"


def score(rows: list[dict], model: str, neurons: list[float]) -> None:
    errors = sum(r["verdict"] == "error" for r in rows)
    per = sum(neurons) / len(neurons) if neurons else 0
    print(f"\nModel {model}   Errors: {errors}")
    for group, part in (("CLEAR", [r for r in rows if not r.get("borderline")]), ("BORDERLINE", [r for r in rows if r.get("borderline")]), ("ALL", rows)):
        wrong = [r for r in part if r["label"] == "wrong"]; good = [r for r in part if r["label"] == "good"]
        print(f"{group} ({len(part)}: {len(wrong)} wrong, {len(good)} good)")
        for name, key in (("A: model's verdict", "verdict"), ("B: verdict + brand text", "verdict_b")):
            if not any(key in r for r in part):
                continue
            caught = sum(r.get(key) == "wrong" for r in wrong); stopped = sum(r.get(key) in ("wrong", "unsure") for r in good)
            unsure = sum(r.get(key) == "unsure" for r in part)
            print(f"  {name}: wrong clips caught {caught} of {len(wrong)} · good clips stopped (wrong or unsure) {stopped} of {len(good)} · unsure {unsure}")
    if per:
        print(f"Neurons per clip (measured): {per:.1f}   Clips a day on the free {FREE_NEURONS_A_DAY:,} (all users together): {int(FREE_NEURONS_A_DAY // per)}")


def score_meta(cases: list[dict], answers_path: str) -> None:
    """Meta AI's replies, one {"id": ..., "reply": "..."} a line, scored the same way."""
    with open(answers_path, encoding="utf-8") as f:
        replies = {a["id"]: a.get("reply", "") for a in (json.loads(l) for l in f if l.strip())}
    rows = []
    for c in cases:
        if c.get("id") not in replies:
            rows.append({"id": c.get("id"), "label": c.get("label"), "borderline": c.get("borderline"), "verdict": "error", "error": "no reply"}); continue
        w = meta_word(replies[c["id"]])
        rows.append({"id": c["id"], "label": c.get("label"), "borderline": c.get("borderline"), "verdict": "wrong" if w == "DIFFERENT" else "unsure" if w == "UNSURE" else "good", "said": replies[c["id"]][:200]})
    score(rows, "Meta AI (meta.ai)", [])


def main(argv: list[str]) -> None:
    path = argv[0]
    model = argv[argv.index("--model") + 1] if "--model" in argv else "@cf/meta/llama-3.2-11b-vision-instruct"
    with open(path, encoding="utf-8") as f:
        cases = [json.loads(l) for l in f if l.strip()]
    tally(cases)
    if "--tally-only" in argv:
        return
    if "--meta-prompt" in argv:
        v2 = "--v2" in argv
        for c in cases:
            title = f' ("{c.get("title", "")[:80]}")' if c.get("title") else ""
            prompt = META_PROMPT_V2.format(title=(c.get("title") or "")[:160]) if v2 else META_PROMPT.format(title=title)
            print(json.dumps({"id": c.get("id"), "sheet": c.get("sheet"), "photo": c.get("photo"), "prompt": prompt}, ensure_ascii=False))
        return
    if "--meta-answers" in argv:
        score_meta(cases, argv[argv.index("--meta-answers") + 1])
        return
    read_key_file(argv[argv.index("--env") + 1] if "--env" in argv else "")
    if not os.environ.get("CF_ACCOUNT_ID") or not os.environ.get("CF_API_TOKEN"):
        sys.exit(f"No CF_ACCOUNT_ID / CF_API_TOKEN (looked in {KEY_FILE} and the environment).")
    if "--free-confirmed" not in argv and not plan_is_free():
        sys.exit(2)
    if "llama-3.2" in model:  # Meta's licence is agreed to once per account, as Cloudflare asks
        try:
            call(model, "agree", [])
        except Exception:
            pass
    pin, pout = PRICES.get(model, (0, 0))
    rows, neurons = [], []
    for c in cases:
        try:
            sheet, photo = load(c["sheet"]), load(c["photo"])
            used = 0.0
            brand = fold(c.get("brand", ""))
            # A listing with no brand (unbranded shoes, the scooter): no brand step, so its text never stops the clip.
            seen, u1 = call(model, BRAND_PROMPT, [sheet]) if brand else ("", {})
            used += u1.get("prompt_tokens", 0) * pin / 1e6 + u1.get("completion_tokens", 0) * pout / 1e6
            both = side_by_side(sheet, photo)
            title = f' ("{c.get("title", "")[:80]}")' if c.get("title") else ""
            said, u2 = call(model, VERDICT_PROMPT.format(title=title), [both] if both else [sheet, photo])
            used += u2.get("prompt_tokens", 0) * pin / 1e6 + u2.get("completion_tokens", 0) * pout / 1e6
            # No readable logo ("none") never stops a clip; only readable text that is not the listing's brand does.
            brand_seen = "skipped" if not brand else "none" if not seen.strip() or seen.strip().upper().startswith("NONE") else ("match" if brand in fold(seen) else "other")
            word = (re.match(r"\W*(SAME|DIFFERENT|UNSURE)", said.upper()) or [None, "UNSURE"])[1]
            # Rule A: the model's word alone. Rule B: also wrong when text is readable and none of it is the listing's
            # brand (the clips' own caption text can trip this, so both are counted).
            verdict = "wrong" if word == "DIFFERENT" else "unsure" if word == "UNSURE" else "good"
            verdict_b = "wrong" if verdict == "wrong" or brand_seen == "other" else verdict
            neurons.append(used)
            rows.append({**{k: c.get(k) for k in ("id", "label", "why", "brand", "borderline")}, "verdict": verdict, "verdict_b": verdict_b, "model_word": word, "brand_seen": brand_seen,
                         "seen": seen[:120], "said": said[:200], "neurons": round(used, 1), "usage": [u1, u2]})
        except Exception as e:
            rows.append({"id": c.get("id"), "label": c.get("label"), "borderline": c.get("borderline"), "verdict": "error", "error": str(e)[:200]})
        print(f"  {rows[-1]['id']}: {rows[-1]['label']} -> {rows[-1]['verdict']}")
        time.sleep(1)
    score(rows, model, neurons)
    if not neurons:
        print("No token counts came back: neurons per clip not measured (see the Workers AI dashboard for today's use).")
    out = os.path.splitext(path)[0] + f".results.{model.split('/')[-1]}.json"
    with open(out, "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False, indent=1)
    print(f"Each clip's answers: {out}")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1:])
