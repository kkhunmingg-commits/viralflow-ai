# Photo scores (record only, 28 Dec 2026)

Compares the TikTok product photo with the Shopee item photo of each matched pair and saves two scores in
`owner/<owner>/photo-scores.json` (state bucket). Nothing acts on them yet: after a day or two the right and the wrong
pairs show whether a limit is safe. See `photo_score.py`.

## Install on the owner's PC (once; everything on D:)

```
mkdir D:\vf-photo
mkdir D:\vf-photo\tmp
mkdir D:\vf-photo\cache
set TMP=D:\vf-photo\tmp
set TEMP=D:\vf-photo\tmp
set PIP_CACHE_DIR=D:\vf-photo\cache\pip
py -3 -m venv D:\vf-photo\venv
D:\vf-photo\venv\Scripts\python.exe -m pip install --upgrade pip
D:\vf-photo\venv\Scripts\python.exe -m pip install torch --index-url https://download.pytorch.org/whl/cpu
D:\vf-photo\venv\Scripts\python.exe -m pip install open_clip_torch pillow imagehash
for /f "delims=" %d in (D:\vf-host\current.txt) do copy /y "%d\workers\photo-score\run.cmd" D:\vf-photo\run.cmd
schtasks /Create /TN "ViralFlow Photo Score" /SC HOURLY /MO 3 /TR "D:\vf-photo\run.cmd" /F
```

The first run downloads the CLIP model (about 600 MB) into `D:\vf-photo\cache`. Without torch / open_clip only the
picture hash is recorded. What it did: `D:\vf-photo\photo-score.log`.

- **Off:** create an empty file `D:\vf-photo\OFF` (or `schtasks /Change /TN "ViralFlow Photo Score" /DISABLE`).
- **Remove:** `schtasks /Delete /TN "ViralFlow Photo Score" /F`, then delete `D:\vf-photo`.

It runs at low priority every 3 hours, at most 30 pairs a run. It reads only the Shopee posts the phone judged since
the last run (and their clips) plus the precheck file, and loads the picture model only when there is a new pair, one at a time, and never touches the posting host,
the phone or Vercel. It reads its Supabase address and key from `D:\vf-host\post.env`.
