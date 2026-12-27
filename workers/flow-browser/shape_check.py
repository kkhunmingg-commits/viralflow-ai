"""
27 Dec (Acer OSK221: a soundbar came out as a short portable speaker held in one hand): does a finished clip show the
product of its listing photo? Report only: it never changes, remakes or holds a clip.

Runs only on this computer, free, with a small open image model (CLIP ViT-B-32). Everything it installs or keeps
(packages, the model, caches, temp files) goes under D:\\ViralFlowAI\\shape-check: never on C:.

    python shape_check.py setup                       install into D: (once, about 1 GB with the CPU-only torch)
    python shape_check.py test clip.mp4 photo.jpg [clip2.mp4 photo2.jpg ...]
                                                     prints, for each pair, how alike the clip's frames are to the photo

A low score (the frames look less like the photo than the product's own kind) means the shape or look is off.
"""
import ctypes
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(r"D:\ViralFlowAI\shape-check")
VENV = ROOT / "venv"


def need_d() -> None:
    if not Path("D:/").exists():
        sys.exit("NO_D: ไม่มีไดรฟ์ D: จึงไม่ติดตั้ง (ห้ามลง C:)")
    free = shutil.disk_usage("D:/").free
    if free < 3 * 1024 ** 3:
        sys.exit(f"NO_SPACE: ไดรฟ์ D: เหลือ {free / 1024 ** 3:.1f} GB ต้องมีอย่างน้อย 3 GB จึงไม่ติดตั้ง")


def keep_on_d() -> dict:
    """Every cache and temp folder a package may write to, on D:."""
    ROOT.mkdir(parents=True, exist_ok=True)
    env = dict(os.environ)
    for key, sub in (("PIP_CACHE_DIR", "pip-cache"), ("HF_HOME", "hf"), ("HUGGINGFACE_HUB_CACHE", "hf/hub"), ("TORCH_HOME", "torch"),
                     ("XDG_CACHE_HOME", "cache"), ("TMP", "tmp"), ("TEMP", "tmp"), ("TMPDIR", "tmp")):
        (ROOT / sub).mkdir(parents=True, exist_ok=True)
        env[key] = str(ROOT / sub)
    return env


def low_priority() -> None:
    try:
        if os.name == "nt":
            ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), 0x00004000)  # BELOW_NORMAL
        else:
            os.nice(10)
    except Exception:
        pass


def venv_python() -> Path:
    return VENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def setup() -> None:
    need_d()
    env = keep_on_d()
    if not venv_python().exists():
        subprocess.run([sys.executable, "-m", "venv", str(VENV)], check=True, env=env)
    py = str(venv_python())
    subprocess.run([py, "-m", "pip", "install", "--upgrade", "pip"], check=True, env=env)
    subprocess.run([py, "-m", "pip", "install", "torch", "--index-url", "https://download.pytorch.org/whl/cpu"], check=True, env=env)
    subprocess.run([py, "-m", "pip", "install", "open_clip_torch", "pillow"], check=True, env=env)
    subprocess.run([py, __file__, "_warm"], check=True, env=env)  # downloads the model once, into D:
    print("SETUP_OK")


def frames(clip: Path, ffmpeg: str, tmp: Path) -> list[Path]:
    """Three frames, at about 2, 5 and 8 seconds (past the opening, before the end)."""
    out = []
    for i, at in enumerate((2.0, 5.0, 8.0)):
        f = tmp / f"{clip.stem}-{i}.jpg"
        subprocess.run([ffmpeg, "-loglevel", "error", "-y", "-ss", str(at), "-i", str(clip), "-frames:v", "1", "-q:v", "3", str(f)], check=False)
        if f.exists():
            out.append(f)
    return out


def run_test(pairs: list[str]) -> None:
    low_priority()
    import open_clip
    import torch
    from PIL import Image
    torch.set_num_threads(2)
    model, _, prep = open_clip.create_model_and_transforms("ViT-B-32", pretrained="laion2b_s34b_b79k")
    model.eval()
    ffmpeg = os.environ.get("VF_FFMPEG") or shutil.which("ffmpeg") or "ffmpeg"
    with tempfile.TemporaryDirectory(dir=str(ROOT / "tmp")) as t:
        tmp = Path(t)
        results = []
        for clip, photo in zip(pairs[0::2], pairs[1::2]):
            shots = frames(Path(clip), ffmpeg, tmp)
            if not shots:
                results.append({"clip": clip, "error": "no frames"}); continue
            with torch.no_grad():
                imgs = torch.stack([prep(Image.open(p).convert("RGB")) for p in [Path(photo), *shots]])
                emb = model.encode_image(imgs)
                emb = emb / emb.norm(dim=-1, keepdim=True)
                sims = (emb[1:] @ emb[0]).tolist()
            results.append({"clip": Path(clip).name, "photo": Path(photo).name, "frames": [round(s, 3) for s in sims],
                            "best": round(max(sims), 3), "mean": round(sum(sims) / len(sims), 3)})
        print(json.dumps(results, ensure_ascii=False, indent=1))


def main() -> None:
    args = sys.argv[1:]
    if not args:
        sys.exit(__doc__)
    if args[0] == "setup":
        setup(); return
    if args[0] == "_warm":
        import open_clip
        open_clip.create_model_and_transforms("ViT-B-32", pretrained="laion2b_s34b_b79k"); return
    if args[0] == "test":
        need_d()
        os.environ.update(keep_on_d())
        if Path(sys.executable).resolve() != venv_python().resolve() and venv_python().exists():
            sys.exit(subprocess.run([str(venv_python()), __file__, *args], env=os.environ.copy()).returncode)
        if len(args[1:]) < 2 or len(args[1:]) % 2:
            sys.exit("test needs clip and photo pairs")
        run_test(args[1:]); return
    sys.exit(__doc__)


if __name__ == "__main__":
    main()
