"""Record-only photo scores for TikTok / Shopee product pairs (28 Dec 2026).

The Shopee search ahead and the clip lookups match a TikTok product to a Shopee item by name and price only. A listing
can copy a product's name word for word and show another product (Llamito matcha 250 g against a matcha whisk set,
item 53621052048). This script compares the two product photos and SAVES THE SCORES ONLY; nothing reads them to decide
anything yet. After a day or two the scores of the right and the wrong pairs tell whether a limit is safe.

Two scores for each pair:
- phash: perceptual-hash distance (0 = the same picture, 64 = nothing alike). Only a small distance means something.
- clip: cosine likeness of the two photos in a small CLIP model (open_clip ViT-B-32), 1.0 = the same; left out when the
  model is not installed.

It runs on the owner's PC only (a Windows scheduled task every 3 hours, see README.md), at low priority, one pair at a time, apart
from the posting host: a slow or failed score delays nothing. Off when D:\\vf-photo\\OFF exists. Every file it makes is on
D:. It reads the precheck file and a few rows, downloads the two photos of each new pair (kept in memory, never saved)
and writes one small file per run: owner/<owner>/photo-scores.json in the state bucket.
"""
from __future__ import annotations

import ctypes
import io
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

HOME = os.environ.get("VF_PHOTO_HOME", r"D:\vf-photo")
ENV_FILE = os.environ.get("VF_PHOTO_ENV", r"D:\vf-host\post.env")
STATE_BUCKET = "flow-farm-state"
PRECHECK = "shopee-precheck.json"
SCORES = "photo-scores.json"
MAX_PAIRS_PER_RUN = 30
MAX_ENTRIES = 180  # the state bucket takes files of at most 64 KB (about 230 bytes an entry)
MAX_IMAGE_BYTES = 6_000_000
# Shopee items known to show another product (also REFUSED_ITEMS in src/features/product-links/shopee-match.ts).
KNOWN_WRONG_ITEMS = {"53621052048"}
CLIPS_FROM = "2026-12-26T00:00:00Z"

# Every cache and temp file on D: (C: is nearly full), set before torch / open_clip are imported.
for name, sub in (("HF_HOME", "cache\\hf"), ("TORCH_HOME", "cache\\torch"), ("XDG_CACHE_HOME", "cache"), ("TMP", "tmp"), ("TEMP", "tmp"), ("PIP_CACHE_DIR", "cache\\pip")):
    os.environ.setdefault(name, os.path.join(HOME, sub))


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def low_priority() -> None:
    """Below-normal CPU priority on Windows (the posting host and the phone come first)."""
    try:
        if os.name == "nt":
            ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x00004000)  # BELOW_NORMAL
        else:
            os.nice(10)
    except Exception:
        pass


def parse_env(text: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        out[key.strip()] = value.strip().strip('"').strip("'")
    return out


# ---------------------------------------------------------------- Pairs (pure: tested in test_photo_score.py)

def pair_key(product_id: str, item_id: str) -> str:
    return f"{product_id}:{item_id}"


def precheck_pairs(precheck: dict) -> list[dict]:
    """Confirmed pairs and refused ones (with the photo the lookup saw) from the search ahead's file."""
    pairs = []
    for product_id, item in (precheck or {}).get("items", {}).items():
        match = item.get("match") if item.get("ok") else item.get("refused")
        if not match or not match.get("itemId") or not match.get("image"):
            continue
        wrong = str(match["itemId"]) in KNOWN_WRONG_ITEMS
        kind = "wrong" if wrong else ("confirmed" if item.get("ok") else "refusedByName")
        pairs.append({"product": product_id, "item": str(match["itemId"]), "image": match["image"], "kind": kind,
                      "shopeeTitle": (match.get("title") or "")[:30]})
    return pairs


def clip_pairs(clips: list[dict], verdicts: dict[str, str]) -> list[dict]:
    """Pairs saved on made clips, labelled by what the phone read on the post: right, or wrong (its Shopee post was
    found to carry another product, or the item is a known wrong one). Clips with no reading are left out."""
    pairs = []
    for clip in clips:
        shopee = clip.get("shopee") or {}
        if not clip.get("external_id") or not shopee.get("itemId") or not shopee.get("image"):
            continue
        verdict = verdicts.get(clip.get("final_clip_id") or "")
        kind = "wrong" if str(shopee["itemId"]) in KNOWN_WRONG_ITEMS or verdict in ("wrong", "deleted") else "right" if verdict == "right" else None
        if not kind:
            continue
        pairs.append({"product": clip["external_id"], "item": str(shopee["itemId"]), "image": shopee["image"], "kind": kind,
                      "shopeeTitle": (shopee.get("title") or "")[:30], "paths": clip.get("image_paths") or []})
    return pairs


def to_score(pairs: list[dict], scores: dict) -> list[dict]:
    """New pairs first, wrong ones before the rest (there are few of them); one entry per product and item."""
    seen, out = set(), []
    for p in sorted(pairs, key=lambda p: (p["kind"] != "wrong", p["kind"] != "right")):
        key = pair_key(p["product"], p["item"])
        if key in seen or key in scores.get("items", {}):
            continue
        seen.add(key)
        out.append(p)
    return out


def prune(items: dict) -> dict:
    """Keeps the file small: every wrong pair, then the newest of the others."""
    wrong = {k: v for k, v in items.items() if v.get("kind") == "wrong"}
    rest = sorted(((k, v) for k, v in items.items() if v.get("kind") != "wrong"), key=lambda kv: kv[1].get("at", ""), reverse=True)
    return {**dict(rest[: max(0, MAX_ENTRIES - len(wrong))]), **wrong}


def summary(items: dict) -> dict:
    """The scores by kind, so they can be read at a glance."""
    out: dict[str, dict] = {}
    for v in items.values():
        group = out.setdefault(v.get("kind", "?"), {"n": 0, "clip": [], "phash": []})
        group["n"] += 1
        if isinstance(v.get("clip"), (int, float)):
            group["clip"].append(round(v["clip"], 3))
        if isinstance(v.get("phash"), int):
            group["phash"].append(v["phash"])
    for g in out.values():
        g["clip"].sort()
        g["phash"].sort()
    return out


# ---------------------------------------------------------------- Supabase (REST, the host's own secrets)

class Supa:
    def __init__(self, url: str, key: str):
        self.url, self.key = url.rstrip("/"), key

    def _req(self, method: str, path: str, body: bytes | None = None, headers: dict | None = None, timeout: int = 20):
        req = urllib.request.Request(self.url + path, data=body, method=method,
                                     headers={"apikey": self.key, "Authorization": f"Bearer {self.key}", **(headers or {})})
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return res.read()

    def rows(self, table: str, query: str) -> list[dict]:
        return json.loads(self._req("GET", f"/rest/v1/{table}?{query}"))

    def read_state(self, path: str):
        try:
            return json.loads(self._req("GET", f"/storage/v1/object/{STATE_BUCKET}/{path}"))
        except urllib.error.HTTPError as e:
            if e.code in (400, 404):
                return None
            raise

    def save_state(self, path: str, value) -> None:
        body = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self._req("POST", f"/storage/v1/object/{STATE_BUCKET}/{path}", body, {"Content-Type": "application/json", "x-upsert": "true"})

    def owners(self) -> list[str]:
        listed = json.loads(self._req("POST", f"/storage/v1/object/list/{STATE_BUCKET}", json.dumps({"prefix": "owner/", "limit": 100}).encode(),
                                      {"Content-Type": "application/json"}))
        return [o["name"] for o in listed if o.get("name") and not o.get("id")]  # folders have no id

    def download(self, bucket: str, path: str) -> bytes:
        return self._req("GET", f"/storage/v1/object/{bucket}/{urllib.parse.quote(path)}", timeout=20)


def fetch(url: str) -> bytes:
    if not url.startswith("https://"):
        raise ValueError("not https")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=15) as res:
        data = res.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise ValueError("too large")
    return data


# ---------------------------------------------------------------- Scores

class Scorer:
    def __init__(self):
        from PIL import Image  # noqa: F401  (pillow is needed for both scores)
        import imagehash  # noqa: F401
        self.model = None
        try:
            import torch
            import open_clip
            torch.set_num_threads(2)
            model, _, preprocess = open_clip.create_model_and_transforms("ViT-B-32", pretrained="laion2b_s34b_b79k",
                                                                         cache_dir=os.path.join(HOME, "cache", "openclip"))
            model.eval()
            self.model, self.preprocess, self.torch = model, preprocess, torch
        except Exception as e:  # no model: the hash alone is recorded
            print(f"[photo-score] no CLIP model ({e.__class__.__name__}: {str(e)[:120]}); hash only", flush=True)

    def score(self, a: bytes, b: bytes) -> dict:
        from PIL import Image
        import imagehash
        ia, ib = Image.open(io.BytesIO(a)).convert("RGB"), Image.open(io.BytesIO(b)).convert("RGB")
        out: dict = {"phash": int(imagehash.phash(ia) - imagehash.phash(ib))}
        if self.model is not None:
            with self.torch.no_grad():
                x = self.torch.stack([self.preprocess(ia), self.preprocess(ib)])
                f = self.model.encode_image(x)
                f = f / f.norm(dim=-1, keepdim=True)
                out["clip"] = round(float((f[0] * f[1]).sum()), 4)
        return out


def tiktok_photo(supa: Supa, owner: str, pair: dict, products: dict[str, str]) -> bytes:
    url = products.get(pair["product"])
    if url:
        try:
            return fetch(url)
        except Exception:
            pass
    for path in pair.get("paths") or []:  # the clip's own copy of the product photo
        try:
            return supa.download("video-assets", path)
        except Exception:
            continue
    raise ValueError("no TikTok photo")


def since_of(scores: dict) -> str:
    """Where this run's reads start: an hour before the last run began (a row written during it is read again), or
    CLIPS_FROM the first time."""
    last = scores.get("since")
    if not last:
        return CLIPS_FROM
    t = datetime.strptime(last, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc).timestamp() - 3600
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def hours_ago(h: float) -> str:
    return datetime.fromtimestamp(time.time() - h * 3600, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def run_owner(supa: Supa, owner: str, scorer_of) -> int:
    started = now_iso()
    precheck = supa.read_state(f"owner/{owner}/{PRECHECK}")
    if precheck is None:
        return 0
    scores = supa.read_state(f"owner/{owner}/{SCORES}") or {"items": {}}
    # 28 Dec (Supabase's free quota): only the Shopee posts the phone judged since the last run, and their clips.
    since = since_of(scores)
    verdicts: dict[str, str] = {}
    for j in supa.rows("phone_post_jobs", f"select=clip_id,pin:product->>pinCheck&owner_id=eq.{owner}&platform=eq.shopee&updated_at=gte.{since}"
                       "&product->>pinCheck=in.(right,wrong,deleted)&limit=500"):
        if verdicts.get(j["clip_id"]) not in ("wrong", "deleted"):
            verdicts[j["clip_id"]] = j["pin"]
    clips: list[dict] = []
    ids = sorted(verdicts)
    for i in range(0, len(ids), 80):
        clips += supa.rows("product_link_clips", "select=final_clip_id,external_id,image_paths,shopee:script->shopee"
                           f"&owner_id=eq.{owner}&final_clip_id=in.({','.join(ids[i:i + 80])})&script->shopee->>image=not.is.null&limit=200")
    todo = to_score(precheck_pairs(precheck) + clip_pairs(clips, verdicts), scores)[:MAX_PAIRS_PER_RUN]
    if not todo:
        # Nothing new: the file is written only to move the read window on, at most every 6 hours.
        if since_of(scores) < since_of({"since": started}) and (not scores.get("since") or since < hours_ago(6)):
            scores["since"] = started
            supa.save_state(f"owner/{owner}/{SCORES}", scores)
        return 0
    scorer = scorer_of()  # the picture model is loaded only when there is something to score
    wanted = ",".join(sorted({p["product"] for p in todo}))
    products = {r["product_id"]: r.get("image_url") for r in supa.rows("tiktok_shop_products", f"select=product_id,image_url&owner_id=eq.{owner}&product_id=in.({wanted})&limit=200")}
    done = 0
    for pair in todo:
        entry = {"at": now_iso(), "kind": pair["kind"], "item": pair["item"], "product": pair["product"], "shopeeTitle": pair["shopeeTitle"]}
        try:
            entry.update(scorer.score(tiktok_photo(supa, owner, pair, products), fetch(pair["image"])))
        except Exception as e:
            entry["error"] = f"{e.__class__.__name__}: {str(e)[:60]}"
        scores["items"][pair_key(pair["product"], pair["item"])] = entry
        done += 1
        time.sleep(1)  # one pair at a time, gently
    scores["items"] = prune(scores["items"])
    scores.update({"at": now_iso(), "since": started, "model": "ViT-B-32 laion2b_s34b_b79k" if scorer.model is not None else None, "summary": summary(scores["items"])})
    supa.save_state(f"owner/{owner}/{SCORES}", scores)
    return done


def main() -> int:
    if os.path.exists(os.path.join(HOME, "OFF")):
        print("[photo-score] off (D:\\vf-photo\\OFF)", flush=True)
        return 0
    low_priority()
    for sub in ("cache", "tmp"):
        os.makedirs(os.path.join(HOME, sub), exist_ok=True)
    try:
        env = parse_env(open(ENV_FILE, encoding="utf-8").read())
    except OSError:
        print(f"[photo-score] no {ENV_FILE}; skipped", flush=True)
        return 0
    url, key = env.get("NEXT_PUBLIC_SUPABASE_URL") or env.get("SUPABASE_URL"), env.get("SUPABASE_SECRET_KEY") or env.get("SUPABASE_SERVICE_ROLE_KEY")
    if not url or not key:
        print("[photo-score] no Supabase address or key in post.env; skipped", flush=True)
        return 0
    try:
        import PIL  # noqa: F401
        import imagehash  # noqa: F401
    except ImportError as e:
        print(f"[photo-score] not installed ({e}); skipped", flush=True)
        return 0
    loaded: list[Scorer] = []
    scorer_of = lambda: loaded[0] if loaded else (loaded.append(Scorer()) or loaded[0])  # noqa: E731
    supa = Supa(url, key)
    for owner in supa.owners():
        try:
            print(f"[photo-score] {owner[:8]}: {run_owner(supa, owner, scorer_of)} pairs scored", flush=True)
        except Exception as e:
            print(f"[photo-score] {owner[:8]}: {e.__class__.__name__}: {str(e)[:120]}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
