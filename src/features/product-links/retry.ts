/**
 * 28 Dec (a 60 s clip lost 6 good takes to one that timed out): the 60-second Reels clip retries differently.
 * Shorter clips keep the old rules: 3 tries, 10 minutes apart, the same prompt.
 */

/** No 10-minute wait after Meta simply took too long, or made a video that did not download (the rest between takes still applies). */
export const retryWait = (reels: boolean, error: string | null | undefined, usual: number) => reels && /^META_(TIMEOUT|DOWNLOAD)/.test(error ?? "") ? 0 : usual;

/** 28 Dec (Meta made the take but the extension could not read it): twice per take of a 60 s clip this is no try. */
export const FREE_DOWNLOADS = 2;
export const freeDownload = (reels: boolean, error: string | null | undefined, used: number) => reels && /^META_DOWNLOAD/.test(error ?? "") && used < FREE_DOWNLOADS;

/** Only one take of a 60 s clip is missing: the other six are too much to throw away. */
export const onlyOneMissing = (reels: boolean, statuses: Array<string | undefined>) => reels && statuses.filter(s => s !== "READY").length === 1;

/** The take a 60 s clip waits on the owner for: the only one missing, failed past its last try. */
export function parkedShot(reels: boolean, statuses: Array<string | undefined>, attempts: number[], max: number) {
  if (!onlyOneMissing(reels, statuses)) return null;
  const i = statuses.findIndex(s => s !== "READY");
  return statuses[i] === "FAILED" && (attempts[i] ?? 1) > max ? i : null;
}

/**
 * A take that has failed `tries` times: make it again, leave it for now, or give the clip up. Three tries; in a 60 s clip
 * the other takes finish first, and a take that is then the only one missing gets a fourth. After that the clip is not
 * given up: it waits for the owner's retry button (PARK).
 */
export function failedTake(t: { reels: boolean; tries: number; max: number; othersUsedUp: boolean; othersPending: boolean }): "AGAIN" | "WAIT" | "PARK" | "GIVE_UP" {
  if (t.tries < t.max) return "AGAIN";
  if (!t.reels || t.othersUsedUp) return "GIVE_UP";
  if (t.othersPending) return "WAIT";
  return t.tries > t.max ? "PARK" : "AGAIN";
}

/**
 * From the second try a shorter prompt: the words, the product with its size and shape, the person, the place and the
 * shot stay; the finer direction goes.
 */
export function simplePrompt(prompt: string) {
  return prompt.split("\n").flatMap(line => {
    if (/^(PRINT:|Part \d|AVOID:)/.test(line)) return [];
    if (line.startsWith("ONE PLACE: ")) return ["ONE PLACE: this exact same place in every shot."];
    if (line.startsWith("HANDS: ")) return ["HANDS: only the presenter's own hands and sleeves."];
    if (line.startsWith("PLACE: ")) return [`${line.split(/[;.]/)[0]}; tidy, uncluttered.`];
    if (line.startsWith("PERSON: ")) return [line.replace(/; a real, good-looking [^.]*\./, ".")];
    return [line];
  }).concat(/^AVOID:/m.test(prompt) ? ["AVOID: on-screen text, a second product, any change to the product."] : []).join("\n");
}
