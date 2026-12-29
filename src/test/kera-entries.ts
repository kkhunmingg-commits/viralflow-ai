import { LISTED_DELETIONS, KERA_ROW_REV } from "@/features/phone-usb/service";

/** 29 Dec 23:40: Kera's post was deleted and its entries closed. The tests of the menu-first deletion (built for it)
 * put back the two entries it ran with, for the time of one test. */
export function withOldKera() {
  const saved = LISTED_DELETIONS.filter(e => e.job === "c49f2e1b");
  const at = LISTED_DELETIONS.findIndex(e => e.job === "c49f2e1b");
  const until = Date.parse("2026-12-30T17:00:00Z");
  LISTED_DELETIONS.splice(at, saved.length,
    { job: "c49f2e1b", exact: true, onVideo: ["Promotion Kera"], menuOnly: true, menuRun: 3, minRev: KERA_ROW_REV, until },
    { job: "c49f2e1b", exact: true, onVideo: ["Promotion Kera"], afterMenu: true, menuEye: true, rowTap: true, maxGoes: 4, minRev: KERA_ROW_REV, until });
  return () => { LISTED_DELETIONS.splice(at, 2, ...saved); };
}
