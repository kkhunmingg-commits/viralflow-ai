/**
 * 28 Dec (a 60 s clip lost 6 good takes to one that timed out): the 60-second Reels clip retries differently.
 * Shorter clips keep the old rules: 3 tries, 10 minutes apart, the same prompt.
 */

/** No 10-minute wait after Meta simply took too long (the rest between takes still applies). */
export const retryWait = (reels: boolean, error: string | null | undefined, usual: number) => reels && /^META_TIMEOUT/.test(error ?? "") ? 0 : usual;

/**
 * A take that has failed `tries` times: make it again, leave it for now, or give the clip up. Three tries; in a 60 s clip
 * the other takes finish first, and a take that is then the only one missing gets a fourth.
 */
export function failedTake(t: { reels: boolean; tries: number; max: number; othersUsedUp: boolean; othersPending: boolean }): "AGAIN" | "WAIT" | "GIVE_UP" {
  if (t.tries < t.max) return "AGAIN";
  if (!t.reels || t.othersUsedUp || t.tries > t.max) return "GIVE_UP";
  return t.othersPending ? "WAIT" : "AGAIN";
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
