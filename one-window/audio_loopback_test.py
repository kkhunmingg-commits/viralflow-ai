# Record what the Windows default speaker plays (the same "desktop audio" TikTok LIVE Studio captures) for N seconds and report
# how much of it is silent. Test helper, 2026-11-28 (TikTok "no audio detected" warning).
#   venv-tiktok\Scripts\python.exe audio_loopback_test.py out.wav [seconds]
import sys, json, numpy as np, soundcard as sc, soundfile as sf
out = sys.argv[1]; secs = float(sys.argv[2]) if len(sys.argv) > 2 else 60
spk = sc.default_speaker(); mic = sc.get_microphone(id=str(spk.name), include_loopback=True)
SR = 48000
with mic.recorder(samplerate=SR, channels=2) as r:
    data = r.record(numframes=int(SR * secs))
sf.write(out, data, SR)
mono = data.mean(axis=1); win = int(SR * 0.5)
rms = [float(np.sqrt(np.mean(mono[i:i + win] ** 2))) for i in range(0, len(mono) - win, win)]
db = [20 * np.log10(max(x, 1e-9)) for x in rms]
silent = [d < -50 for d in db]; longest = cur = 0
for s in silent:
    cur = cur + 1 if s else 0; longest = max(longest, cur)
print(json.dumps({"device": spk.name, "seconds": secs, "mean_db": round(20 * np.log10(max(float(np.sqrt(np.mean(mono ** 2))), 1e-9)), 1),
                  "silent_share": round(sum(silent) / max(1, len(silent)), 3), "longest_silence_s": longest * 0.5,
                  "voice_share": round(sum(d > -30 for d in db) / max(1, len(db)), 3)}))
