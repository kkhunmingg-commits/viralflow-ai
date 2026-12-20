"use client";
import { useState } from "react";

/**
 * A library clip's player. 20 Dec (Supabase free plan): when this billing cycle's video budget is used up the preview
 * link answers 429; the player then says so and offers the MP4 download (never blocked), to watch on the device.
 */
export function ClipVideo({ clipId, label, poster }: { clipId: string; label: string; poster?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <div className="clip-video-paused" role="status" style={{ padding: 16, borderRadius: 12, background: "rgba(127,127,127,.12)", textAlign: "center" }}>
    <p style={{ margin: "0 0 8px" }}>ดูตัวอย่างในหน้าเว็บไม่ได้ชั่วคราว (งดเล่นจากคลาวด์เพื่อไม่ให้เกินโควตาฟรี)</p>
    <a className="manual-secondary" href={`/api/library/${clipId}/video?download=1`}>⬇ ดาวน์โหลด MP4 มาดูในเครื่อง</a>
  </div>;
  return <video controls playsInline preload="none" poster={poster} src={`/api/library/${clipId}/video`} aria-label={label} onError={() => setFailed(true)} />;
}
