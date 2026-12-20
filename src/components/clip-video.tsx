"use client";
import { useState } from "react";
import { localClipUrl } from "@/features/affiliate/local-clip";

/**
 * A library clip's player.
 * 20 Dec (Lucky: "the page plays it, but loads it from the computer"): a clip is played from the ViralFlow program on
 * this computer first (127.0.0.1, its clip library on the local drive: no cloud traffic). When the program is not
 * running here or does not have the clip, the same press plays it from the cloud. Nothing loads before ▶ is pressed.
 * When this billing cycle's cloud video budget is used up (Supabase free plan) the cloud link answers 429: the player
 * then says so and offers the MP4 download (never blocked).
 */
export function ClipVideo({ clipId, label, poster }: { clipId: string; label: string; poster?: string }) {
  // With preload="none" the local file is only asked for after ▶, so a local error always means "play it from the cloud now".
  const [stage, setStage] = useState<"local" | "cloud" | "failed">("local");
  if (stage === "failed") return <div className="clip-video-paused" role="status" style={{ padding: 16, borderRadius: 12, background: "rgba(127,127,127,.12)", textAlign: "center" }}>
    <p style={{ margin: "0 0 8px" }}>ดูตัวอย่างในหน้าเว็บไม่ได้ชั่วคราว (งดเล่นจากคลาวด์เพื่อไม่ให้เกินโควตาฟรี)</p>
    <a className="manual-secondary" href={`/api/library/${clipId}/video?download=1`}>⬇ ดาวน์โหลด MP4 มาดูในเครื่อง</a>
  </div>;
  const src = stage === "local" ? localClipUrl(clipId) : `/api/library/${clipId}/video`;
  return <video key={stage} controls playsInline preload={stage === "cloud" ? "auto" : "none"} autoPlay={stage === "cloud"} poster={poster} src={src} aria-label={label}
    onError={() => setStage(stage === "local" ? "cloud" : "failed")} />;
}
