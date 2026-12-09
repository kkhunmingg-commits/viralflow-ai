/** TikTok Shop Thailand's own pages the extension reads: the home page and every category (each lists its best-sellers). */
export const TIKTOK_CATEGORIES: Array<[string, string]> = [
  ["womenswear-underwear/601152", "เสื้อผ้าผู้หญิง"], ["phones-electronics/601739", "มือถือ/อิเล็กทรอนิกส์"], ["fashion-accessories/605248", "เครื่องประดับแฟชั่น"],
  ["menswear-underwear/824328", "เสื้อผ้าผู้ชาย"], ["home-supplies/600001", "ของใช้ในบ้าน"], ["beauty-personal-care/601450", "ความงาม"], ["shoes/601352", "รองเท้า"],
  ["sports-outdoor/603014", "กีฬา/กลางแจ้ง"], ["luggage-bags/824584", "กระเป๋า"], ["toys-hobbies/604206", "ของเล่น"], ["automotive-motorcycle/605196", "ยานยนต์"],
  ["kids-fashion/802184", "เสื้อผ้าเด็ก"], ["kitchenware/600024", "เครื่องครัว"], ["computers-office-equipment/601755", "คอม/สำนักงาน"], ["baby-maternity/602284", "แม่และเด็ก"],
  ["tools-hardware/604579", "เครื่องมือช่าง"], ["textiles-soft-furnishings/600154", "เครื่องนอน/ผ้า"], ["pet-supplies/602118", "สัตว์เลี้ยง"], ["home-improvement/604968", "ปรับปรุงบ้าน"],
  ["food-beverages/700437", "อาหาร/เครื่องดื่ม"], ["household-appliances/600942", "เครื่องใช้ไฟฟ้า"], ["health/700645", "สุขภาพ"], ["furniture/604453", "เฟอร์นิเจอร์"],
];
export const TIKTOK_CATEGORY_TH = new Map(TIKTOK_CATEGORIES.map(([path, th]) => [path.split("/")[0], th]));
export const TIKTOK_PULL_URLS = ["https://shop.tiktok.com/th", ...TIKTOK_CATEGORIES.map(([path]) => `https://shop.tiktok.com/th/c/${path}`)];
