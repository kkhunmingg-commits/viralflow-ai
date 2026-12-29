"""Clip against product photo, measured only (29 Dec 2026).

Five clips were held by hand on 29 Dec for a product drawn in another shape or pack (CBG IPL, Jeffy noodles, Philips
foot massager, Tpartner Pro Trunk, Daeng Gi) and one got through (BioActive+ Kera). Nothing in the code compared a
finished clip with the product photo. This script measures how alike they are so that a limit can be chosen from real
right and wrong clips before anything holds a clip. It prints the scores and saves nothing.

For each clip it takes one frame per second: from the clip's picture sheet (video-assets/owner/<owner>/clip-sheets/
<final clip id>.jpg, 240 px tiles, six across) when there is one, else from the copy on this PC (flow_clips.local_path)
with ffmpeg; never from a signed link (Supabase egress). The product photo is the clip's own copy (image_paths[0]).
Scores: CLIP ViT-B-32 cosine of each frame with the product photo (the model photo_score.py already uses), and the
picture-hash distance of the best frame.

Run on the owner's PC (D:\\vf-photo\\venv, see README.md):
  D:\\vf-photo\\venv\\Scripts\\python.exe clip_check.py wrong=17b301cb-... right=<id> ...
Each id is a product_link_clips id or a final clip id (full uuid).
"""
from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import photo_score as ps  # noqa: E402

TILE_W = 240
ACROSS = 6


def sheet_frames(sheet: bytes) -> list:
    """The tiles of a picture sheet, left to right, top to bottom; blank tiles at the end are dropped."""
    from PIL import Image, ImageStat
    img = Image.open(io.BytesIO(sheet)).convert("RGB")
    w, h = img.size
    tile_w = w // ACROSS if w >= ACROSS * 100 else TILE_W
    tile_h = h // max(1, round(h / (tile_w * 16 / 9)))  # whole rows of 9:16 tiles (240 x 426)
    frames = []
    for top in range(0, h - tile_h + 1, tile_h):
        for left in range(0, tile_w * ACROSS, tile_w):
            tile = img.crop((left, top, left + tile_w, top + tile_h))
            if max(ImageStat.Stat(tile).stddev) < 3:  # an empty tile after the last second
                continue
            frames.append(tile)
    return frames


def local_frames(path: str) -> list:
    """One frame per second of a clip on this PC (ffmpeg reads the file once)."""
    from PIL import Image
    out = tempfile.mkdtemp(dir=os.path.join(ps.HOME, "tmp"))
    subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-vf", f"fps=1,scale={TILE_W}:-2", os.path.join(out, "f%03d.jpg")], check=True)
    frames = [Image.open(os.path.join(out, f)).convert("RGB") for f in sorted(os.listdir(out))]
    for f in os.listdir(out):
        os.remove(os.path.join(out, f))
    os.rmdir(out)
    return frames


def summarise(sims: list[float]) -> dict:
    s = sorted(sims)
    if not s:
        return {}
    return {"best": round(s[-1], 4), "median": round(s[len(s) // 2], 4), "top3": round(sum(s[-3:]) / len(s[-3:]), 4), "frames": len(s)}


def score_clip(model, preprocess, torch, photo, frames) -> dict:
    with torch.no_grad():
        x = torch.stack([preprocess(photo)] + [preprocess(f) for f in frames])
        f = model.encode_image(x)
        f = f / f.norm(dim=-1, keepdim=True)
        sims = [float((f[0] * f[i]).sum()) for i in range(1, len(frames) + 1)]
    return summarise(sims)


def main(args: list[str]) -> int:
    env = ps.parse_env(open(ps.ENV_FILE, encoding="utf-8").read())
    supa = ps.Supa(env["SUPABASE_URL"], env["SUPABASE_SERVICE_ROLE_KEY"])
    owner = supa.owners()[0]
    import torch
    import open_clip
    from PIL import Image
    import imagehash
    torch.set_num_threads(2)
    model, _, preprocess = open_clip.create_model_and_transforms("ViT-B-32", pretrained="laion2b_s34b_b79k", cache_dir=os.path.join(ps.HOME, "cache", "openclip"))
    model.eval()
    for arg in args:
        label, _, cid = arg.rpartition("=")
        rows = supa.rows("product_link_clips", f"select=id,final_clip_id,title,image_paths&owner_id=eq.{owner}&or=(id.eq.{cid},final_clip_id.eq.{cid})&limit=1")
        if not rows:
            print(json.dumps({"clip": cid, "label": label, "error": "not found"}), flush=True); continue
        row = rows[0]
        try:
            photo = Image.open(io.BytesIO(supa.download("video-assets", (row.get("image_paths") or [])[0]))).convert("RGB")
            try:
                frames = sheet_frames(supa.download("video-assets", f"owner/{owner}/clip-sheets/{row['final_clip_id']}.jpg"))
                source = "sheet"
            except Exception:
                local = supa.rows("flow_clips", f"select=local_path&owner_id=eq.{owner}&id=eq.{row['final_clip_id']}&limit=1")
                frames, source = local_frames(local[0]["local_path"]), "pc"
            out = score_clip(model, preprocess, torch, photo, frames)
            out.update({"phash_best": int(min(imagehash.phash(f) - imagehash.phash(photo) for f in frames)), "source": source})
        except Exception as e:
            out = {"error": f"{e.__class__.__name__}: {str(e)[:80]}"}
        print(json.dumps({"clip": row["id"][:8], "label": label, "title": (row.get("title") or "")[:40], **out}, ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
