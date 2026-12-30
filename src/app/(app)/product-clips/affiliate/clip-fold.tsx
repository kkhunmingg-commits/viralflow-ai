"use client";

import { useState, type ReactNode } from "react";

/**
 * 30 Dec (Lucky: steps 4–6 were very long on the phone, a full-height video per clip): on a phone each clip is one
 * short row (shop photo, name, status) and opens when tapped. The PC shows the whole card as before (CSS only, by
 * width), so nothing changes there. A closed card loads no video: players only start when ▶ is pressed.
 */
export function AffClipFold({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <article className="aff-clip" data-open={open ? "1" : "0"}>
    <button type="button" className="aff-clip-sum" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      {summary}<span className="aff-clip-sum-arrow" aria-hidden="true">{open ? "▴" : "▾"}</span>
    </button>
    {children}
  </article>;
}
