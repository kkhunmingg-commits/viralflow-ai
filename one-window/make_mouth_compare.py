# mouth-sharpness.jpg: zoomed mouth crops, v3 (before) vs v4 (after), idle face of the same clip as the reference. Test helper.
import subprocess, numpy as np, cv2
from PIL import Image, ImageDraw, ImageFont
T = r"D:\ViralFlowAI\tmp"
def grab(video, t, crop):
    out = f"{T}\\mc_{abs(hash((video, t)))}.png"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", str(t), "-i", video, "-frames:v", "1", "-vf", crop, out], check=True)
    return cv2.imread(out)
v3 = r"D:\ViralFlowAI\one-window\motion-test-v3.mp4"; v4 = rf"{T}\v4c_engine.mp4"
c3 = "crop=iw*0.26:ih*0.13:iw*0.37:ih*0.36"          # canvas 720x1280, v3 framing
c4 = "crop=170:150:285:430"                          # engine 704x1280, v4 framing
tiles = [("v3 ตอนพูด (ก่อนแก้)", grab(v3, 15.2, c3)), ("v4 หน้าเดิม (ไม่ลิปซิงก์)", grab(v4, 1.0, c4)),
         ("v4 ตอนพูด", grab(v4, 11.0, c4)), ("v4 ตอนพูด", grab(v4, 31.5, c4))]
W = 360; font = ImageFont.truetype(r"C:\Windows\Fonts\LeelawUI.ttf", 26)
canvas = Image.new("RGB", (W * len(tiles), W + 50), (20, 20, 20)); d = ImageDraw.Draw(canvas)
for k, (lab, im) in enumerate(tiles):
    h, w = im.shape[:2]; s = W / max(h, w); im = cv2.resize(im, (int(w * s), int(h * s)), interpolation=cv2.INTER_CUBIC)
    canvas.paste(Image.fromarray(cv2.cvtColor(im, cv2.COLOR_BGR2RGB)), (k * W + (W - im.shape[1]) // 2, 50 + (W - im.shape[0]) // 2))
    d.text((k * W + 10, 10), lab, font=font, fill=(255, 255, 255))
canvas.save(r"D:\ViralFlowAI\one-window\mouth-sharpness.jpg", quality=92); print("saved")
