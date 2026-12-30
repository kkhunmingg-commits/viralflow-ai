"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * 19 Dec (Lucky: "the page is a mess, menus are hard to find, make it follow the steps"): the Affiliate page shows one
 * step at a time. Every step stays in the page (hidden ones only get display:none, so the extension's hidden buttons
 * and forms keep working); the tabs only pick which one shows. The step comes from the address (#aff-…, which the
 * server actions already redirect to), else the step last open in this tab, else the step the server suggests.
 * Nothing polls: switching steps is local to the browser.
 */
export interface AffStep { key: string; title: string; hint: string; count?: number; alert?: boolean }

const LAST = "vf-aff-step";
/** Old anchors (and the ones redirects use) → the step that holds them. */
const ALIAS: Record<string, string> = {
  "aff-setup": "setup", "aff-device": "setup", "pl-autopost": "setup",
  "aff-rank": "products", "aff-pick": "products", "pl-new": "products",
  "aff-make": "make", "aff-working": "make",
  "aff-library": "check", "aff-check": "check",
  "aff-post": "post",
  "aff-scheduled": "track", "aff-history": "track", "aff-track": "track",
};
const HASH: Record<string, string> = { setup: "aff-setup", products: "aff-rank", make: "aff-make", check: "aff-library", post: "aff-post", track: "aff-scheduled" };

/** Shows one step and remembers it in this tab; scroll brings the tabs back into view. */
function remember(key: string) { try { sessionStorage.setItem(LAST, key); } catch { /* private mode */ } }

export function AffStepFlow({ steps, initial, children }: { steps: AffStep[]; initial: string; children: ReactNode }) {
  const [current, setCurrent] = useState(initial);
  const nav = useRef<HTMLElement>(null);
  const keys = steps.map(s => s.key);

  useEffect(() => {
    const valid = (key: string | null | undefined) => key && Object.values(ALIAS).includes(key) ? key : null;
    const fromHash = () => valid(ALIAS[location.hash.slice(1)]);
    let saved: string | null = null;
    try { saved = valid(sessionStorage.getItem(LAST)); } catch { /* private mode */ }
    const linked = fromHash();
    const first = linked ?? saved;
    if (first && first !== initial) queueMicrotask(() => setCurrent(first));
    // 30 Dec (Lucky): a link straight to a step (#aff-post) also brings that step into view, not only selects it.
    if (linked) requestAnimationFrame(() => requestAnimationFrame(() => nav.current?.scrollIntoView({ block: "start" })));
    const onHash = () => {
      const key = fromHash();
      if (!key) return;
      setCurrent(key); remember(key);
      requestAnimationFrame(() => nav.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [initial]);

  const index = Math.max(0, keys.indexOf(current));
  const go = (key: string) => {
    history.replaceState(null, "", `${location.pathname}${location.search}#${HASH[key] ?? `aff-${key}`}`);
    setCurrent(key); remember(key);
    requestAnimationFrame(() => nav.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };

  return <div className="aff-flow" data-step={current}>
    <nav ref={nav} className="aff-tabs" aria-label="ขั้นตอนทำคลิป Affiliate" style={{ ["--n" as string]: steps.length }}>
      {steps.map((s, i) => <button key={s.key} type="button" onClick={() => go(s.key)} aria-current={s.key === current ? "step" : undefined}
        className={`aff-tab${s.key === current ? " on" : ""}${i < index ? " past" : ""}`}>
        <span className="aff-tab-n">{i + 1}</span>
        <span className="aff-tab-body"><span className="aff-tab-title">{s.title}
          {s.count ? <b className={s.alert ? "aff-tab-count alert" : "aff-tab-count"}>{s.count}</b> : null}</span>
          <span className="aff-tab-hint">{s.hint}</span></span>
      </button>)}
    </nav>
    <div className="aff-panels">{children}</div>
    <div className="aff-step-nav">
      {index > 0 ? <button type="button" className="aff-btn ghost" onClick={() => go(keys[index - 1])}>← {steps[index - 1].title}</button> : <span />}
      {index < keys.length - 1 && <button type="button" className="aff-btn primary" onClick={() => go(keys[index + 1])}>ถัดไป: {steps[index + 1].title} →</button>}
    </div>
  </div>;
}
