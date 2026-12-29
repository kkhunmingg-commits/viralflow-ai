"""ViralFlow Shopee picker: the shared filters (multi-piece names, blocked products, no repeats) used by shopee_offers.py.

Its own command ranks a Shopee Affiliate feed CSV; that feed has no commission and is not used now (29 Dec, Lucky).

Runs on PC Luck only (no Vercel, no Supabase). Reads one feed CSV that is already on disk and writes a small daily
list to D:. Fetching the feed is a separate step and is not done here.

  python shopee_pick.py <feed.csv> [--out D:\\vf-shopee-picks] [--top 10] [--today 2026-12-29]

Exit codes: 0 ok, 2 bad input, 3 the feed has no commission column (we never guess commission).
"""
from __future__ import annotations

import csv
import json
import math
import re
import sys
from datetime import date, timedelta
from pathlib import Path

DEFAULTS = {
    "top": 10,
    "rating_floor": 4.5,
    "min_sold": 50,
    "no_repeat_days": 30,
    # Lucky does not want these posted (29 Dec).
    "blocked_words": ["rifoam", "ไรโฟม", "เครื่องสั่น", "เครื่องสั่นสลายไขมัน", "vibration", "vibrating"],
}

# Feed column names differ between feeds: accept the usual spellings.
COLUMNS = {
    "item_id": ["itemid", "item_id", "item id", "product_id"],
    "title": ["title", "item_name", "product_name", "name"],
    "price": ["sale_price", "price", "item_price", "price_min"],
    "sold": ["item_sold", "itemsold", "sold", "historical_sold", "sales"],
    "rating": ["item_rating", "rating", "rating_star", "item rating"],
    "commission_rate": ["commission_rate", "commission rate", "comm_rate", "commission(%)", "commission %"],
    "commission": ["commission", "commission_amount", "est_commission"],
    "image": ["image_link", "image", "image_url", "imageurl"],
    "images": ["additional_image_link", "image_link_2", "images"],
    "link": ["product_link", "item_link", "link", "productlink", "product_short link", "offer_link"],
    "shop_id": ["shopid", "shop_id"],
    "shop": ["shop_name", "seller_name", "shopname"],
    "stock": ["stock"],
}

_PIECE = r"(?:กล่อง|ชิ้น|แพ็ค|แพ็ก|แพค|ขวด|ซอง|ถุง|หลอด|ม้วน|คู่|ตลับ|กระปุก|pcs|pc|packs?|bottles?|boxes?)"
MULTI_PACK = [
    re.compile(r"(?<![\d.,])([2-9]|\d{2,})\s*" + _PIECE, re.I),   # "5 กล่อง", "2ขวด", "10 pcs"
    re.compile(r"(?:แพ็ค|แพ็ก|แพค|pack|set|เซ็ต|เซต)\s*(?:x\s*)?([2-9]|\d{2,})(?!\s*(?:ml|g|กรัม|มล|w|cm|mm|นิ้ว))", re.I),
    re.compile(r"แถม"),                                           # "10 แถม 2", "ซื้อ 1 แถม 1"
    re.compile(r"(?<![a-z])x\s*([2-9]|\d{2,})(?!\s*(?:ml|g|cm|mm))\b", re.I),  # "x3"
    re.compile(r"ยกลัง|ยกโหล|ยกแพ็ค"),
]


class FeedError(Exception):
    def __init__(self, msg: str, code: int = 2):
        super().__init__(msg)
        self.code = code


def _num(v) -> float | None:
    if v is None:
        return None
    s = str(v).strip().replace(",", "").replace("฿", "").replace("%", "")
    m = re.search(r"-?\d+(?:\.\d+)?", s)
    if not m:
        return None
    n = float(m.group())
    k = s.lower()
    if re.search(r"\d\s*k\b", k):
        n *= 1000
    elif re.search(r"\d\s*m\b", k) or "ล้าน" in k:
        n *= 1_000_000
    elif "พัน" in k:
        n *= 1000
    return n


def map_columns(header: list[str]) -> dict[str, str]:
    norm = {h.strip().lower(): h for h in header}
    found = {}
    for key, names in COLUMNS.items():
        for n in names:
            if n in norm:
                found[key] = norm[n]
                break
    return found


def is_multi_pack(title: str) -> bool:
    return any(p.search(title) for p in MULTI_PACK)


def is_blocked(title: str, words: list[str]) -> bool:
    t = title.lower()
    return any(w.lower() in t for w in words)


def commission_rate(raw: str | None) -> float | None:
    """'12%' -> 0.12, '0.12' -> 0.12, '12' -> 0.12."""
    n = _num(raw)
    if n is None or n < 0:
        return None
    return n / 100 if (n > 1 or "%" in str(raw)) else n


def read_feed(path: Path) -> tuple[list[dict], dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        if not reader.fieldnames:
            raise FeedError("ไฟล์ฟีดว่าง")
        cols = map_columns(reader.fieldnames)
        missing = [k for k in ("item_id", "title", "price", "sold") if k not in cols]
        if missing:
            raise FeedError(f"ฟีดไม่มีคอลัมน์ {missing} (มีแค่ {reader.fieldnames[:30]})")
        if "commission_rate" not in cols and "commission" not in cols:
            raise FeedError(f"ฟีดไม่มีคอลัมน์ค่าคอม จึงไม่คัดให้ (ไม่เดาค่าคอมเอง). คอลัมน์ที่มี: {reader.fieldnames[:40]}", code=3)
        return list(reader), cols


def to_product(row: dict, cols: dict[str, str]) -> dict | None:
    g = lambda k: (row.get(cols[k]) or "").strip() if k in cols else ""
    item_id, title = g("item_id"), g("title")
    price, sold = _num(g("price")), _num(g("sold"))
    if not item_id or not title or not price or price <= 0 or sold is None:
        return None
    rate = commission_rate(g("commission_rate")) if "commission_rate" in cols else None
    baht = _num(g("commission")) if "commission" in cols else None
    if baht is None and rate is not None:
        baht = price * rate
    if rate is None and baht is not None and price:
        rate = baht / price
    if baht is None:
        return None
    images = [u for u in [g("image")] + re.split(r"[,\s|]+", g("images")) if u.startswith("https://")]
    stock = _num(g("stock"))
    return {
        "itemId": item_id, "shopId": g("shop_id"), "title": title, "shop": g("shop"),
        "price": round(price, 2), "sold": int(sold), "rating": _num(g("rating")),
        "commissionRate": round(rate, 4) if rate is not None else None, "commissionBaht": round(baht, 2),
        "images": images[:5], "link": g("link") if g("link").startswith("https://") else "",
        "stock": int(stock) if stock is not None else None,
    }


def score(p: dict) -> float:
    """Estimated baht per sale, weighted by how much it sells (log, so one giant seller does not win alone)."""
    return p["commissionBaht"] * math.log10(1 + p["sold"])


def load_history(path: Path) -> dict[str, str]:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return {}


def _title_key(t: str) -> str:
    return re.sub(r"[^0-9a-zก-๙]+", "", t.lower())[:40]


def pick(products: list[dict], cfg: dict, history: dict[str, str], today: date) -> tuple[list[dict], dict]:
    cutoff = (today - timedelta(days=cfg["no_repeat_days"])).isoformat()
    why = {"blocked": 0, "multi_pack": 0, "low_rating": 0, "low_sold": 0, "repeat": 0, "no_stock": 0, "no_photo": 0}
    ok = []
    for p in products:
        if is_blocked(p["title"], cfg["blocked_words"]):
            why["blocked"] += 1
        elif is_multi_pack(p["title"]):
            why["multi_pack"] += 1
        elif p["rating"] is None or p["rating"] < cfg["rating_floor"]:
            why["low_rating"] += 1
        elif p["sold"] < cfg["min_sold"]:
            why["low_sold"] += 1
        elif p["stock"] is not None and p["stock"] <= 0:
            why["no_stock"] += 1
        elif not p["images"]:
            why["no_photo"] += 1
        elif history.get(p["itemId"], "") >= cutoff:
            why["repeat"] += 1
        else:
            ok.append(p)
    ok.sort(key=score, reverse=True)
    chosen, seen_titles, seen_shops = [], set(), {}
    for p in ok:
        k = _title_key(p["title"])
        if k in seen_titles or seen_shops.get(p["shopId"] or p["shop"], 0) >= 2:  # same item listed twice / one shop at most 2
            continue
        seen_titles.add(k)
        seen_shops[p["shopId"] or p["shop"]] = seen_shops.get(p["shopId"] or p["shop"], 0) + 1
        chosen.append({**p, "score": round(score(p), 2)})
        if len(chosen) >= cfg["top"]:
            break
    return chosen, why


def main(argv: list[str]) -> int:
    args, opts = [], {}
    it = iter(argv)
    for a in it:
        if a.startswith("--"):
            opts[a[2:]] = next(it, "")
        else:
            args.append(a)
    if not args:
        print(__doc__)
        return 2
    cfg = dict(DEFAULTS)
    out = Path(opts.get("out", r"D:\vf-shopee-picks"))
    if (out / "config.json").exists():
        cfg.update(json.loads((out / "config.json").read_text(encoding="utf-8")))
    if "top" in opts:
        cfg["top"] = int(opts["top"])
    today = date.fromisoformat(opts["today"]) if "today" in opts else date.today()
    try:
        rows, cols = read_feed(Path(args[0]))
    except FeedError as e:
        print(str(e), file=sys.stderr)
        return e.code
    products = [p for p in (to_product(r, cols) for r in rows) if p]
    hist_file = out / "history.json"
    history = load_history(hist_file)
    chosen, why = pick(products, cfg, history, today)
    out.mkdir(parents=True, exist_ok=True)
    result = {"date": today.isoformat(), "source": Path(args[0]).name, "rows": len(rows), "usable": len(products),
              "skipped": why, "picks": chosen}
    (out / f"picks-{today.isoformat()}.json").write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
    for p in chosen:
        history[p["itemId"]] = today.isoformat()
    hist_file.write_text(json.dumps(history, ensure_ascii=False), encoding="utf-8")
    print(f"picked {len(chosen)} of {len(products)} usable ({len(rows)} rows); skipped {why}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
