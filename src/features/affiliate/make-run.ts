/**
 * 28 Dec (Lucky pressed เริ่ม and got no clip: the few top products were skipped or failed): the button goes on down the
 * ranking until it has the number of clips asked for. Kept apart from the ranking itself, which the auto-post also uses.
 */
export const MAX_FAILED_TRIES = 5;

/** Why a clip could not be made, in the owner's words. */
export function clipFailReason(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  if (code === "FURNITURE_SIZE_MISSING") return "เฟอร์นิเจอร์ไม่มีขนาด ก×ย×ส";
  if (code === "NO_USABLE_IMAGE") return "รูปสินค้าโหลดไม่ได้";
  if (code === "SCRIPT_REJECTED") return "สคริปต์ไม่ผ่านกฎการโฆษณา";
  return "ระบบบันทึกคลิปไม่สำเร็จ";
}

/**
 * `make` is tried from the top until `count` clips are made. A skipped candidate costs nothing; after MAX_FAILED_TRIES
 * failures the run stops (each try loads photos on the server).
 */
export async function makeDownTheList<T>(candidates: T[], count: number, skip: (c: T) => boolean, make: (c: T) => Promise<void>) {
  const made: T[] = [], skipped: T[] = [], failed: { item: T; reason: string }[] = [];
  for (const c of candidates) {
    if (made.length >= count || failed.length >= MAX_FAILED_TRIES) break;
    if (skip(c)) { skipped.push(c); continue; }
    try { await make(c); made.push(c); }
    catch (error) { failed.push({ item: c, reason: clipFailReason(error) }); }
  }
  return { made, skipped, failed };
}

/** The box shown after เริ่ม; `warn` when not one clip was made. */
export function startMessage(r: { made: number; asked: number; titles: string[]; failed: string[]; skippedNoSize: number; detail: string }) {
  const text = [
    r.made ? `เข้าคิวทำคลิปแล้ว ${r.made} คลิป (${r.detail}): ${r.titles.join(", ")}` : "ยังไม่ได้ทำคลิปเลย",
    r.made && r.made < r.asked ? `ได้ไม่ครบ ขาดอีก ${r.asked - r.made} คลิป` : "",
    !r.made && !r.failed.length && !r.skippedNoSize ? "สินค้าในอันดับมีคลิปครบแล้ว" : "",
    r.failed.length ? `ทำไม่ได้ ${r.failed.length} ตัว: ${r.failed.join(", ")}` : "",
    r.skippedNoSize ? `ข้ามเฟอร์นิเจอร์ที่ไม่มีขนาด ก×ย×ส ${r.skippedNoSize} ตัว` : "",
    !r.made && (r.failed.length || r.skippedNoSize) ? "ลองติ๊กเลือกสินค้าเองในขั้นที่ 2" : "",
  ].filter(Boolean).join(" · ");
  return { text, warn: !r.made };
}
