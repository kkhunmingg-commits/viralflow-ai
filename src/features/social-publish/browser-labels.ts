/** Thai text for what the ViralFlow extension reports from the user's Chrome (codes come from extension.mjs). */
const LABELS: Array<[RegExp, string]> = [
  [/BROWSER_NOT_OPEN/, "ไม่มี Chrome ที่ติดตั้งส่วนขยาย ViralFlow เปิดอยู่ภายใน 1 วัน เปิด Chrome แล้วกด “ทำใหม่” หรือโพสต์เอง"],
  [/BROWSER_UNKNOWN/, "Chrome หยุดกลางทาง ไม่ทราบว่าโพสต์ขึ้นหรือยัง ตรวจในแอปก่อนโพสต์ซ้ำ"],
  [/BROWSER_LOGIN/, "ยังไม่ได้ล็อกอินแพลตฟอร์มนี้ใน Chrome ที่ติดตั้งส่วนขยาย ล็อกอินแล้วโพสต์ใหม่"],
  [/BROWSER_TIKTOK_NO_PRODUCT/, "ไม่พบสินค้าตัวนี้ในโชว์เคส TikTok ของบัญชีที่ล็อกอินอยู่ จึงยังไม่โพสต์ (เพิ่มสินค้าเข้าโชว์เคส หรือโพสต์จากมือถือแล้วปักตะกร้าเอง)"],
  [/BROWSER_TIKTOK_NO_LINK/, "หน้าอัปโหลด TikTok ของบัญชีนี้ไม่มีช่องเพิ่มสินค้า จึงยังไม่โพสต์ โพสต์จากมือถือแล้วปักตะกร้าเอง"],
  [/WARN_TIKTOK_AI_LABEL/, "โพสต์ขึ้นแล้ว แต่ส่วนขยายหาสวิตช์ “เนื้อหาที่สร้างด้วย AI” ไม่เจอ เปิดป้ายนี้เองในแอป TikTok (แก้ไขโพสต์)"],
  [/BROWSER_STOPPED/, "คุณกด STOP ระหว่างโพสต์"],
  [/BROWSER_NO_VIDEO/, "ส่วนขยายโหลดไฟล์คลิปไม่ได้ ลองใหม่"],
  [/BROWSER_UI/, "หน้าเว็บของแพลตฟอร์มเปลี่ยนไป ส่วนขยายหาปุ่มไม่เจอ ลองโพสต์เองหรืออัปเดตส่วนขยาย"],
  [/BROWSER_TIMEOUT/, "แพลตฟอร์มใช้เวลานานเกินไป ตรวจในแอปว่าโพสต์ขึ้นหรือยัง"],
];
export function browserErrorLabel(error: string) {
  const found = LABELS.find(([re]) => re.test(error));
  const detail = error.replace(/^(BROWSER|WARN)_[A-Z_]+:?\s*/, "").trim();
  return found ? `${found[1]}${detail && !/^BROWSER_(NOT_OPEN|UNKNOWN|STOPPED)/.test(error) ? ` (${detail.slice(0, 120)})` : ""}` : error;
}
