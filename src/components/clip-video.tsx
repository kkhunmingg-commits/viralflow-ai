"use client";
import { useState } from "react";
import { localClipUrl, LOCAL_CLIP_PORT } from "@/features/affiliate/local-clip";

const cloudUrl = (clipId: string) => `/api/library/${clipId}/video`;

/** Asks the ViralFlow program on this computer whether it has the clip; gives up after `ms` (program off, Chrome asking). */
// Once the program did not answer, the rest of this page visit goes straight to the cloud (no second wait).
let localDown = false;
async function localHas(clipId: string, ms = 1200) {
  if (localDown) return false;
  const abort = new AbortController(), timer = setTimeout(() => abort.abort(), ms);
  try {
    const response = await fetch(localClipUrl(clipId), { method: "HEAD", signal: abort.signal, cache: "no-store" });
    return response.ok;
  } catch { localDown = true; return false; }
  finally { clearTimeout(timer); }
}

/**
 * A library clip's player. Nothing loads before ▶ is pressed.
 * 20 Dec (Lucky): the press first asks the ViralFlow program on this computer (127.0.0.1:${LOCAL_CLIP_PORT}) for the
 * clip and plays it from the local drive (no cloud traffic). If the program is off, does not have the clip, does not
 * answer within ~1 s, or the local file fails to play, the clip plays from the cloud as before. When this billing
 * cycle's cloud video budget is used up (Supabase free plan) the cloud answers 429: the player says so and offers the
 * MP4 download (never blocked).
 */
export function ClipVideo({ clipId, label, poster }: { clipId: string; label: string; poster?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  async function start() {
    if (busy) return;
    setBusy(true);
    const next = (await localHas(clipId)) ? localClipUrl(clipId) : cloudUrl(clipId);
    setBusy(false);
    setSrc(next);
  }
  function onError() {
    if (src && src !== cloudUrl(clipId)) setSrc(cloudUrl(clipId));
    else setFailed(true);
  }

  if (failed) return <div className="clip-video-paused" role="status" style={{ padding: 16, borderRadius: 12, background: "rgba(127,127,127,.12)", textAlign: "center" }}>
    <p style={{ margin: "0 0 8px" }}>ดูตัวอย่างในหน้าเว็บไม่ได้ตอนนี้ (อาจงดเล่นจากคลาวด์ชั่วคราวเพื่อไม่ให้เกินโควตาฟรี)</p>
    <a className="manual-secondary" href={`${cloudUrl(clipId)}?download=1`}>⬇ ดาวน์โหลด MP4 มาดูในเครื่อง</a>
  </div>;
  if (!src) return <button type="button" className="clip-video-start" onClick={start} aria-label={`เล่น ${label}`} disabled={busy}
    style={{ width: "100%", aspectRatio: "9 / 16", maxHeight: 420, border: 0, borderRadius: 12, background: poster ? `center / cover no-repeat url(${JSON.stringify(poster)})` : "#111", color: "#fff", fontSize: 40, cursor: "pointer" }}>
    {busy ? "…" : "▶"}
  </button>;
  return <video key={src} controls playsInline autoPlay preload="auto" poster={poster} src={src} aria-label={label} onError={onError} />;
}
