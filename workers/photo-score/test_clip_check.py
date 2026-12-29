"""Run: python workers/photo-score/test_clip_check.py"""
import io
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image, ImageDraw  # noqa: E402
import clip_check as cc  # noqa: E402


def sheet(seconds):
    rows = -(-seconds // 6)
    img = Image.new("RGB", (240 * 6, 426 * rows), "black")
    d = ImageDraw.Draw(img)
    for i in range(seconds):
        x, y = (i % 6) * 240, (i // 6) * 426
        d.rectangle([x + 20, y + 40, x + 200, y + 380], fill=(30 + i * 10, 120, 200))
        d.text((x + 30, y + 50), str(i), fill="white")
    out = io.BytesIO(); img.save(out, "JPEG"); return out.getvalue()


def test_tiles():
    assert len(cc.sheet_frames(sheet(15))) == 15
    assert len(cc.sheet_frames(sheet(12))) == 12
    assert cc.sheet_frames(sheet(7))[0].size == (240, 426)


def test_summary():
    assert cc.summarise([0.2, 0.9, 0.5, 0.7]) == {"best": 0.9, "median": 0.7, "top3": 0.7, "frames": 4}


if __name__ == "__main__":
    test_tiles(); test_summary(); print("clip check ok")
