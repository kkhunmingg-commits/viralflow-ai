import { DOG, thaiText } from "@/features/creative/made-for";
import type { SetStyle } from "@/features/creative/flow-native";

/**
 * 21 Dec (Lucky: "บางครั้งเครื่องซักผ้าแต่ฉากเป็นที่ทำงาน ... เครื่องซักผ้าในห้องน้ำ เครื่องครัวอยู่ในครัว ของสำนักงานอยู่ที่ทำงาน
 * ครีมกันแดดอยู่ริมทะเล ให้ทำให้สอดคล้องกันทุกชิ้น"): the place of a product clip is read from what the product is, not
 * picked from a mixed list. Each kind of product has the places where people really use it; a clip picks one of those
 * places and every take stays in it, moving only between spots of that place. The sets never show a second object of
 * the product's own kind (a laundry corner has no washing machine in it), so the product is the only one in frame.
 */
export type RoomId =
  | "LAUNDRY" | "BATHROOM" | "KITCHEN" | "DINING" | "OFFICE" | "GAMING" | "BEDROOM" | "LIVING" | "BEACH" | "POOL"
  | "HOME_GYM" | "FITNESS" | "HOTEL" | "CAR" | "GARAGE" | "GARDEN" | "CAMPING" | "TRAVEL" | "DRESSING" | "VANITY" | "NURSERY" | "PET_HOME" | "CAFE";

export interface Room { id: RoomId; nameTh: string; spots: SetStyle[]; poses: string[] }

const HANDS = "natural hands with short clean nails";
const spot = (id: string, nameTh: string, set: string, props: string, lighting: string, palette: string, mood: string): SetStyle =>
  ({ id, nameTh, set, props, lighting, palette, hands: HANDS, mood });

export const ROOMS: Record<RoomId, Room> = {
  LAUNDRY: { id: "LAUNDRY", nameTh: "มุมซักผ้าในห้องน้ำ", spots: [
    spot("bath-laundry", "มุมซักผ้าในห้องน้ำ", "a bright tiled bathroom with a laundry corner, open floor space against the wall, a shower glass softly out of focus behind", "a woven laundry basket with folded towels, a small shelf with a plant", "soft daylight from a frosted window", "white tiles, light wood and soft grey", "fresh, clean, everyday home"),
    spot("bath-laundry-shelf", "ชั้นวางของซักผ้าในห้องน้ำ", "a bright tiled bathroom wall, with a wooden shelf of laundry things above open floor space, a frosted window beside it", "neatly folded towels, a glass jar of clothes pegs, a small plant", "warm daylight from the frosted window", "white tiles, light wood and soft green", "tidy, fresh, everyday home"),
    spot("bath-towels", "ชั้นผ้าขนหนูในห้องน้ำ", "a white bathroom wall, with a wooden towel shelf and a hanging rail", "rolled white towels, a small glass jar of soap", "soft daylight from a frosted window", "white, light wood and pale aqua", "fresh, clean"),
  ], poses: [
    "standing in the bathroom laundry corner beside the product, putting a few folded clothes into a basket and glancing at the product with a small satisfied smile",
    "crouching beside the product in the laundry corner, a basket of clean folded towels on the floor, using the product naturally",
  ] },
  BATHROOM: { id: "BATHROOM", nameTh: "ห้องน้ำ", spots: [
    spot("bath-basin", "อ่างล้างหน้าห้องน้ำ", "a bright bathroom basin counter, of white stone with a round mirror, the shower softly out of focus behind", "a rolled white towel, a small plant, a glass soap dish", "bright fresh morning light from a frosted window", "white, pale aqua and silver", "fresh, clean, morning routine"),
    spot("bath-shower", "มุมฝักบัวห้องน้ำ", "a modern tiled bathroom, beside a clear glass shower screen with a few water droplets", "a wooden bath stool, a folded towel on a rail", "soft bright daylight", "white, light grey and wood", "fresh, calm"),
    spot("bath-towels", "ชั้นผ้าขนหนูในห้องน้ำ", "a white bathroom wall, with a wooden towel shelf and a hanging rail", "rolled white towels, a small glass jar of soap", "soft daylight from a frosted window", "white, light wood and pale aqua", "fresh, clean"),
  ], poses: [
    "standing at the bathroom basin in a soft bathrobe, using the product as part of the morning routine and smiling into the mirror",
    "standing in the bright bathroom by the towel shelf, a towel over the shoulder, using the product naturally",
  ] },
  KITCHEN: { id: "KITCHEN", nameTh: "ห้องครัว", spots: [
    spot("kitchen-counter", "เคาน์เตอร์ครัว", "a tidy home kitchen counter, of light wood and white tiles, cabinets softly out of focus behind", "a bowl of lemons, a linen towel, a small potted herb", "bright natural daylight from a kitchen window", "white, light wood and fresh green", "fresh, homey, everyday cooking"),
    spot("kitchen-stove", "ข้างเตาในครัว", "a home kitchen beside the stove area, white tiled backsplash and a wooden shelf of jars out of focus", "a wooden cutting board with a few fresh vegetables, a small bottle of oil", "warm daylight with a soft fill", "white, warm wood and green", "warm, homey, cooking"),
    spot("kitchen-island", "เกาะกลางครัว", "a bright kitchen island with bar stools, the kitchen softly out of focus behind", "a fruit bowl, a glass of water, a folded napkin", "bright soft daylight", "white marble, wood and soft green", "bright, modern home"),
  ], poses: [
    "standing at the kitchen counter in a casual apron, using the product while preparing food and smiling at the result of the moment",
    "leaning a hip against the kitchen counter, using the product in an easy, unposed way, a few vegetables on the board beside it",
  ] },
  DINING: { id: "DINING", nameTh: "โต๊ะกินข้าว", spots: [
    spot("dining-table", "โต๊ะกินข้าวในบ้าน", "a wooden dining table, by a window in a bright home, chairs and the kitchen softly out of focus behind", "a ceramic plate, a glass of iced tea with condensation, a linen napkin", "warm side light with a soft backlight glow", "warm wood, cream and green", "warm, appetising, homey"),
    spot("kitchen-island", "เกาะกลางครัว", "a bright kitchen island with bar stools, the kitchen softly out of focus behind", "a fruit bowl, a glass of water, a folded napkin", "bright soft daylight", "white marble, wood and soft green", "bright, modern home"),
  ], poses: [
    "sitting at the dining table, trying the product with a happy, genuine reaction",
    "sitting at the kitchen island on a bar stool, enjoying the product casually",
  ] },
  OFFICE: { id: "OFFICE", nameTh: "ที่ทำงาน", spots: [
    spot("office-desk", "โต๊ะออฟฟิศ", "a bright modern office desk, colleagues' desks far out of focus behind", "a water bottle, a few sticky notes, a small plant", "bright even office daylight from large windows", "white, light grey and wood with a touch of green", "clean, practical, everyday"),
    spot("office-lounge", "มุมพักออฟฟิศ", "a bright office lounge corner, with a low sofa and a big window, desks far out of focus behind", "a small side table with a plant and a coffee cup", "bright even office daylight from large windows", "white, light grey and wood with a touch of green", "clean, practical, everyday"),
    spot("meeting-room", "ห้องประชุมเล็ก", "a small glass-walled office meeting room, with a white table", "a closed notebook, a glass of water", "bright even daylight", "white, light grey and soft blue", "professional, calm"),
  ], poses: [
    "sitting at the office desk, turning sideways on the chair toward the camera, using the product as part of the work day",
    "standing by the office desk with a coffee cup, using the product naturally between tasks",
  ] },
  GAMING: { id: "GAMING", nameTh: "มุมเกมมิ่ง", spots: [
    spot("gaming-desk", "โต๊ะเกมมิ่งไฟนีออน", "a gamer's desk, in a bedroom with soft RGB strip light on the wall and shelves out of focus behind", "a felt desk mat, a small figurine, a can of soda", "soft key light with a cyan and purple rim glow", "charcoal, walnut and neon accents", "fun, focused, gamer vibe"),
    spot("gaming-sofa", "โซฟาเล่นเกม", "a cosy living room sofa, facing a big screen glowing softly out of focus", "a bowl of snacks, a cushion", "dim warm room light with a cool screen glow", "dark grey, warm wood and blue glow", "relaxed, fun evening"),
  ], poses: [
    "sitting in a gaming chair at the desk, turning toward the camera, using the product with an excited grin",
    "sitting cross-legged on the sofa in front of the glowing screen, using the product with focus and a happy smile",
  ] },
  BEDROOM: { id: "BEDROOM", nameTh: "ห้องนอน", spots: [
    spot("bedroom-bed", "เตียงในห้องนอน", "a calm bedroom, with a made bed of white linen and a wooden headboard", "a bedside table with a small lamp and a book", "soft morning daylight through sheer curtains", "white, beige and light wood", "calm, cosy, restful"),
    spot("bedroom-window", "มุมริมหน้าต่างห้องนอน", "a cushioned window seat in a cosy bedroom, the bed softly out of focus behind", "a knitted throw, a small plant", "soft daylight through sheer curtains", "cream, beige and soft green", "cosy, calm"),
    spot("bedroom-dresser", "ตู้ลิ้นชักห้องนอน", "a light wooden chest, of drawers in a tidy bedroom, the bed out of focus behind", "a small vase, a framed photo", "soft warm lamp light with daylight fill", "light wood, white and beige", "homey, calm"),
  ], poses: [
    "sitting on the edge of the made bed, using the product calmly with a relaxed smile",
    "leaning back against the headboard with a pillow behind the back, legs under a light blanket, using the product calmly",
  ] },
  LIVING: { id: "LIVING", nameTh: "ห้องนั่งเล่น", spots: [
    spot("condo-living", "ห้องนั่งเล่นคอนโด", "a bright modern condo living room, a sofa and a big window with city view softly out of focus behind", "a coffee table with a small plant and a magazine", "soft afternoon daylight from the window", "warm white, light wood and soft grey", "relaxed, homey"),
    spot("living-rug", "พรมห้องนั่งเล่น", "an open living room floor, with a soft rug beside a sofa", "a low wooden shelf with plants, a woven basket", "warm soft daylight", "beige, warm wood and green", "homey, relaxed"),
    spot("living-shelf", "ชั้นวางห้องนั่งเล่น", "a living room corner, with a low white shelf and a rattan basket, the sofa out of focus", "a folded throw blanket, a small plant, a scented candle", "soft afternoon window light", "white, rattan and sage", "calm, tidy"),
  ], poses: [
    "sitting cross-legged on a soft beige sofa with a cushion on the lap, using the product naturally and glancing at it with a small satisfied smile",
    "standing in the open living room beside the product, using it in an easy, unposed way",
  ] },
  BEACH: { id: "BEACH", nameTh: "ริมทะเล", spots: [
    spot("beach-sand", "ชายหาดทรายขาว", "a sunny white-sand beach, with turquoise sea and gentle waves softly out of focus behind", "a striped beach towel, a straw hat, a pair of flip-flops", "bright tropical midday sun with soft fill from the sand", "white sand, turquoise and warm skin tones", "bright, fresh, summer holiday"),
    spot("beach-umbrella", "ใต้ร่มชายหาด", "a beach umbrella and lounger on the sand, the sea sparkling out of focus behind", "a coconut drink, a beach bag", "bright sun with soft shade under the umbrella", "turquoise, sand and coral", "relaxed, summer"),
    spot("beach-bar", "บาร์ไม้ริมหาด", "a wooden beach bar counter facing the sea, palm leaves at the edge of the frame", "a glass of fruit juice, a pair of sunglasses", "warm late-afternoon sun", "wood, turquoise and gold", "easy, holiday"),
  ], poses: [
    "sitting on a beach towel on the sand in summer clothes, the sea behind, using the product with a bright smile",
    "standing on the beach in the sun, a straw hat on, using the product naturally while the waves roll in behind",
  ] },
  POOL: { id: "POOL", nameTh: "ริมสระว่ายน้ำ", spots: [
    spot("pool-side", "ขอบสระว่ายน้ำ", "the edge of a bright blue swimming pool, with sunlight rippling on the water", "a rolled towel, a pair of sunglasses", "bright sun with water reflections", "blue, white and warm skin tones", "fresh, summer"),
    spot("pool-lounger", "เก้าอี้อาบแดดริมสระ", "a sun lounger beside a hotel pool, palm trees softly out of focus", "a cold drink, a magazine", "bright sun with soft shade", "blue, white and green", "relaxed, holiday"),
  ], poses: [
    "sitting on the pool edge with feet in the water, using the product with a relaxed smile",
    "lying back on a sun lounger by the pool, propped up on one elbow, using the product naturally",
  ] },
  HOME_GYM: { id: "HOME_GYM", nameTh: "มุมออกกำลังกายในบ้าน", spots: [
    spot("home-gym", "มุมออกกำลังกายในบ้าน", "a bright home workout corner, with a yoga mat on a wooden floor and a big mirror", "a water bottle, a small towel", "bright soft daylight", "white, light wood and fresh green", "energetic, healthy"),
    spot("home-gym-window", "พื้นห้องริมหน้าต่างสำหรับออกกำลัง", "an open wooden floor, by a big window in a bright condo, a sofa pushed back out of focus", "a rolled yoga mat, a water bottle", "bright morning daylight", "white, wood and soft green", "fresh, active"),
  ], poses: [
    "in sportswear on the yoga mat, using the product between exercises with a little out-of-breath smile",
    "standing in sportswear with a towel around the neck, using the product naturally after a workout",
  ] },
  FITNESS: { id: "FITNESS", nameTh: "ฟิตเนส", spots: [
    spot("gym-floor", "ฟิตเนส", "a clean modern gym floor, with machines far out of focus behind", "a water bottle, a towel on a bench", "bright even gym light", "black, grey and a touch of neon", "energetic, motivated"),
    spot("gym-bench", "ม้านั่งในฟิตเนส", "a padded bench, in a modern gym beside a mirror wall", "a gym bag, a towel", "bright even gym light", "black, grey and warm wood", "focused, motivated"),
  ], poses: [
    "in sportswear in the gym, using the product between sets with a confident smile",
    "sitting on the gym bench with a towel around the neck, using the product naturally after a workout",
  ] },
  CAR: { id: "CAR", nameTh: "ในรถ", spots: [
    spot("car-inside", "ในรถยนต์", "the inside of a clean modern car, dashboard and windscreen with a soft street view out of focus", "nothing else on the dashboard", "soft daylight through the windscreen", "black, grey and warm daylight", "practical, everyday driving"),
    spot("car-garage", "รถจอดในโรงรถ", "a clean car parked in a bright home garage", "a folded microfibre cloth", "bright even daylight from the garage door", "grey concrete, silver and white", "practical, tidy"),
    spot("car-driveway", "หน้าบ้านข้างรถ", "a sunny driveway, beside a clean car in front of a Thai house", "a bucket and a sponge out of focus", "bright morning sun", "white, silver and green", "fresh, weekend"),
  ], poses: [
    "sitting in the driver's seat with the door open, using the product naturally and glancing at the camera with a smile",
    "standing beside the car in the driveway, using the product as part of a weekend routine",
  ] },
  GARAGE: { id: "GARAGE", nameTh: "มุมช่าง", spots: [
    spot("workbench", "โต๊ะช่างในโรงรถ", "a sturdy wooden workbench, in a tidy home garage, a pegboard wall out of focus behind", "a few wood offcuts, a measuring tape", "bright even daylight from the garage door", "warm wood, grey and orange accents", "handy, practical"),
    spot("diy-wall", "ผนังบ้านกำลังซ่อม", "a home wall being fixed up, a step ladder and a dust sheet on the floor", "a pencil and a small level", "bright daylight", "white, wood and grey", "handy, DIY"),
  ], poses: [
    "standing at the workbench in a work shirt, using the product on a small DIY job with focus",
    "kneeling by the wall on a dust sheet, using the product on a home repair and looking satisfied",
  ] },
  GARDEN: { id: "GARDEN", nameTh: "สวนหน้าบ้าน", spots: [
    spot("garden-bed", "แปลงต้นไม้หน้าบ้าน", "a green home garden, with flower beds and potted plants", "a watering can, a pair of garden gloves on the ground", "bright soft morning sun", "fresh green, terracotta and warm light", "fresh, calm, weekend"),
    spot("balcony-plants", "ระเบียงต้นไม้คอนโด", "a condo balcony, full of potted plants with a city view out of focus", "a small stool, a watering can", "soft morning sun", "green, terracotta and white", "fresh, calm"),
  ], poses: [
    "crouching by the flower bed in the garden, using the product with a calm smile",
    "standing among the potted plants on the balcony, using the product naturally",
  ] },
  CAMPING: { id: "CAMPING", nameTh: "ลานแคมป์", spots: [
    spot("campsite", "ลานกางเต็นท์", "a grassy campsite, with pine trees and mountains softly out of focus behind", "a folding camp chair, a lantern", "warm late-afternoon sun", "green, khaki and warm orange", "adventurous, relaxed"),
    spot("camp-table", "โต๊ะแคมป์", "a folding camp table, beside a tent in the forest", "an enamel mug, a small kettle", "soft dappled light through trees", "khaki, wood and green", "outdoorsy, cosy"),
  ], poses: [
    "sitting in a camp chair outside the tent, using the product with a relaxed smile",
    "standing at the campsite in outdoor clothes, using the product naturally",
  ] },
  TRAVEL: { id: "TRAVEL", nameTh: "จัดกระเป๋าเที่ยว", spots: [
    spot("packing-bed", "จัดกระเป๋าบนเตียง", "a bedroom bed, with neatly folded clothes being packed for a trip", "a straw hat, a pair of sneakers", "soft morning daylight", "white, beige and soft blue", "excited, getting ready"),
    spot("ready-door", "หน้าประตูห้องพร้อมออกเดินทาง", "a bright home entrance by the front door, ready to leave for a trip", "a pair of sneakers, a straw hat on a hook", "bright morning daylight", "white, wood and soft blue", "excited, on the way"),
  ], poses: [
    "sitting on the bed packing for a trip, using the product with an excited smile",
    "standing by the front door dressed for a trip, using the product and smiling at the camera",
  ] },
  HOTEL: { id: "HOTEL", nameTh: "ห้องพักโรงแรม", spots: [
    spot("hotel-room", "ห้องพักโรงแรม", "a bright hotel room, with a made bed and a big window with a city view", "a pair of sunglasses, a passport on the bed", "bright soft daylight", "white, beige and blue", "exciting, holiday"),
    spot("hotel-balcony", "ระเบียงห้องโรงแรม", "a hotel room balcony, with a view of the sea or the city", "a small table with a cold drink", "warm late-afternoon sun", "white, blue and gold", "relaxed, holiday"),
  ], poses: [
    "sitting on the hotel bed with an open suitcase, using the product with an excited smile",
    "standing on the hotel balcony, turning to the camera, using the product naturally",
  ] },
  DRESSING: { id: "DRESSING", nameTh: "มุมแต่งตัว", spots: [
    spot("mirror-room", "มุมกระจกห้องแต่งตัว", "a bedroom dressing corner, beside a tall arched mirror, a clothes rail out of focus", "a small tray of accessories", "soft window light with a warm fill", "cream, beige and soft pink", "stylish, personal"),
    spot("walk-in-closet", "ห้องเสื้อผ้า", "a tidy walk-in closet, with neatly hung clothes and shelves of shoes", "a round ottoman, a small vase", "soft warm closet light with daylight fill", "white, light wood and beige", "stylish, getting ready"),
  ], poses: [
    "standing in front of the tall mirror, checking the look with the product and turning slightly with a confident smile",
    "sitting on the ottoman in the closet, trying the product and looking up at the camera with a smile",
  ] },
  VANITY: { id: "VANITY", nameTh: "โต๊ะเครื่องแป้ง", spots: [
    spot("vanity-table", "โต๊ะเครื่องแป้ง", "a warm white vanity table, with a round mirror in a cosy bedroom", "a mushroom table lamp glowing softly, pink tulips in a glass vase", "soft warm lamp light with daylight fill", "white, blush pink and gold", "soft, feminine, getting ready"),
    spot("bath-basin", "อ่างล้างหน้าห้องน้ำ", "a bright bathroom basin counter, of white stone with a round mirror, the shower softly out of focus behind", "a rolled white towel, a small plant, a glass soap dish", "bright fresh morning light from a frosted window", "white, pale aqua and silver", "fresh, clean, morning routine"),
  ], poses: [
    "sitting at the vanity table in front of the mirror, using the product as part of getting ready",
    "standing at the bathroom basin, using the product as part of the morning routine and smiling into the mirror",
  ] },
  NURSERY: { id: "NURSERY", nameTh: "ห้องเด็ก", spots: [
    spot("nursery-mat", "เพลย์แมตห้องเด็ก", "a soft pastel play mat on a light floor, in a bright kids' room", "stacked wooden blocks and a small plush toy out of focus", "soft even daylight", "butter yellow, mint and white", "gentle, playful, safe"),
    spot("nursery-crib", "มุมเปลเด็ก", "a calm nursery, with a white crib and a soft rug", "a folded baby blanket, a mobile out of focus", "soft morning daylight", "white, mint and beige", "gentle, calm"),
  ], poses: [
    "sitting on the play mat in the kids' room, using the product gently with a warm parent smile",
    "standing by the crib in the nursery, using the product with care",
  ] },
  PET_HOME: { id: "PET_HOME", nameTh: "บ้านที่มีน้อง", spots: [
    spot("pet-living", "พื้นห้องนั่งเล่นบ้านมีน้อง", "a cozy living-room rug by a sofa", "a soft pet bed and a small toy ball out of focus", "warm soft daylight", "beige, warm wood and soft green", "warm, playful, homey"),
    spot("pet-corner", "มุมของน้องในบ้าน", "a tidy pet corner, of a bright home with a cat tree by the window", "a pet bowl, a small blanket", "soft afternoon daylight", "white, beige and wood", "cosy, caring"),
  ], poses: [
    "sitting on the living-room rug, using the product for the pet with a gentle smile",
    "crouching by the pet corner, using the product naturally and smiling",
  ] },
  CAFE: { id: "CAFE", nameTh: "คาเฟ่", spots: [
    spot("cafe-work", "โต๊ะคาเฟ่ทำงาน", "a marble cafe table by a big window", "an iced latte, an open notebook, a pen", "bright soft daylight with a warm cafe glow behind", "white marble, coffee brown and green", "relaxed, everyday"),
    spot("cafe-window", "ที่นั่งริมกระจกคาเฟ่", "a window seat in a bright city cafe, street softly out of focus outside", "an iced drink and a small plate", "bright soft daylight through the glass", "warm wood, cream and green", "relaxed, everyday"),
  ], poses: [
    "sitting at the cafe table by the window, using the product with a relaxed smile",
    "sitting on the cafe window seat, turning toward the camera and using the product naturally",
  ] },
};

/**
 * What the product is -> the places it belongs. Read in order: the more specific kinds come first (a car's sun film is
 * a car product, not sunscreen; a razor is a bathroom product, not a kitchen knife; an iron is laundry, not a stove).
 */
const RULES: Array<[RegExp, RoomId[]]> = [
  [/ในรถ|ติดรถ|กล้องหน้ารถ|dash\s*cam|รถยนต์|car\s|ฟิล์มกรองแสง|ฟิล์มกันแดด|ล้างรถ|เคลือบสีรถ|น้ำยาเคลือบ|ที่วางโทรศัพท์ในรถ|เบาะรถ|พวงมาลัย|ยางรถ|ที่ชาร์จในรถ|มอเตอร์ไซค์|หมวกกันน็อค/i, ["CAR"]],
  [/เครื่องซักผ้า|washing\s*machine|เครื่องอบผ้า|clothes\s*dryer|ผงซักฟอก|น้ำยาซักผ้า|ซักผ้า|น้ำยาปรับผ้านุ่ม|ปรับผ้านุ่ม|ตะกร้าผ้า|ตะกร้าใส่ผ้า|ราวตากผ้า|ที่ตากผ้า|ไม้หนีบผ้า|เตารีด|เครื่องรีดผ้า|รีดผ้าไอน้ำ|steam\s*iron|laundry/i, ["LAUNDRY"]],
  [/ฝักบัว|shower|ก๊อกน้ำ|สุขภัณฑ์|ชักโครก|toilet|อ่างล้างหน้า|ผ้าเช็ดตัว|ผ้าขนหนู|towel|แปรงสีฟัน|ยาสีฟัน|ไหมขัดฟัน|น้ำยาบ้วนปาก|เครื่องโกนหนวด|มีดโกน|razor|ครีมอาบน้ำ|เจลอาบน้ำ|สบู่|soap|แชมพู|shampoo|ครีมนวดผม|conditioner|น้ำยาล้างห้องน้ำ|ห้องน้ำ|bathroom|ไดร์เป่าผม|hair\s*dryer|เครื่องเป่าผม|ที่หนีบผม|เครื่องม้วนผม|ดีโอ|โรลออน/i, ["BATHROOM"]],
  [/ม่าน|curtain|มู่ลี่/i, ["LIVING", "BEDROOM"]],
  [/กันแดด|sunscreen|sun\s*screen|sunblock|spf\s*\d|ชุดว่ายน้ำ|swimsuit|swimwear|บิกินี่|bikini|ห่วงยาง|ร่มชายหาด|แว่นตาว่ายน้ำ|snorkel|ชายหาด|beach|แว่นกันแดด|sunglasses|หมวกปีกกว้าง|รองเท้าแตะ/i, ["BEACH", "POOL"]],
  [/เต็นท์|tent\b|แคมป์|camping|ถุงนอน|sleeping\s*bag|เก้าอี้สนาม|เก้าอี้แคมป์|ตะเกียง|lantern|ไฟฉาย|flashlight/i, ["CAMPING"]],
  [/กระเป๋าเดินทาง|luggage|suitcase|หมอนรองคอ|ถุงจัดระเบียบกระเป๋า|travel/i, ["TRAVEL", "HOTEL"]],
  [/ดัมเบล|dumbbell|บาร์เบล|เสื่อโยคะ|yoga|ลู่วิ่ง|treadmill|จักรยานออกกำลัง|เครื่องปั่นจักรยาน|spinning\s*bike|exercise\s*bike|เครื่องสั่น|vibration\s*plate|ยางยืดออกกำลัง|resistance\s*band|เชือกกระโดด|ออกกำลังกาย|ฟิตเนส|fitness|workout|สปอร์ตบรา|sports?\s*bra|ชุดกีฬา|เลกกิ้ง|ฮูลาฮูป|ปืนนวด|massage\s*gun|ลูกบอลโยคะ|กระบอกเชค|shaker/i, ["HOME_GYM", "FITNESS"]],
  [/สว่าน|drill|ไขควง|screwdriver|ประแจ|wrench|เครื่องมือช่าง|กล่องเครื่องมือ|tool\s*box|ค้อน|hammer|เลื่อย|เครื่องเจียร|ปืนกาว|ตลับเมตร|บันได|ladder/i, ["GARAGE"]],
  [/กระถาง|ต้นไม้|plant\s*pot|ปุ๋ย|ดินปลูก|เมล็ดพันธุ์|สายยาง|บัวรดน้ำ|กรรไกรตัดกิ่ง|เครื่องตัดหญ้า|สปริงเกอร์|garden/i, ["GARDEN"]],
  [new RegExp(`แมว|${DOG}|สุนัข|\\bcats?\\b|\\bdogs?\\b|\\bpets?\\b|สัตว์เลี้ยง|ทรายแมว|ปลอกคอ|คอนโดแมว|ที่ลับเล็บ`, "i"), ["PET_HOME"]],
  [/ผ้าอ้อม|diaper|ขวดนม|จุกนม|รถเข็นเด็ก|stroller|เปลเด็ก|เด็กอ่อน|ทารก|baby|ของเล่น|toy|ตุ๊กตา|lego|เลโก้|เด็ก/i, ["NURSERY"]],
  [/จอย|controller|gaming|เกมมิ่ง|เก้าอี้เกม|คอนโซล|console|playstation|nintendo|xbox/i, ["GAMING"]],
  [/ปากกา|\bpen\b|ดินสอ|สมุด|เครื่องเขียน|stationery|แฟ้ม|ที่เย็บกระดาษ|stapler|กระดาษ\s*a4|เครื่องปริ้น|printer|เครื่องพิมพ์|เครื่องคิดเลข|calculator|เก้าอี้สำนักงาน|เก้าอี้ทำงาน|office\s*chair|โต๊ะทำงาน|โต๊ะคอม|คีย์บอร์ด|keyboard|เมาส์|mouse|แผ่นรองเมาส์|จอคอม|monitor|มอนิเตอร์|โน้ตบุ๊ก|โน๊ตบุ๊ค|laptop|ขาตั้งโน้ตบุ๊ก|แท่นวางโน้ตบุ๊ก|webcam|เว็บแคม|usb\s*hub|ฮับ|post-?it|โพสต์อิท|กระเป๋าใส่โน้ตบุ๊ก|ที่วางเอกสาร|สำนักงาน|office/i, ["OFFICE"]],
  [/หม้อทอด|air\s*fryer|ไมโครเวฟ|microwave|เตาแม่เหล็ก|เตาไฟฟ้า|เตาแก๊ส|เตาอบ|oven|เครื่องปั่น(?!จักรยาน)|blender|เครื่องบด|กาต้มน้ำ|kettle|หม้อหุงข้าว|rice\s*cooker|หม้อ|กระทะ|\bpan\b|มีดทำครัว|มีด|เขียง|ตะหลิว|ทัพพี|จาน|ชาม|ช้อนส้อม|ตะเกียบ|เครื่องชงกาแฟ|coffee\s*maker|ตู้เย็น|fridge|กล่องถนอมอาหาร|กล่องข้าว|น้ำยาล้างจาน|ฟองน้ำล้างจาน|ที่คว่ำจาน|เครื่องครัว|ครัว|kitchen|ซิงค์|เครื่องปรุง|ขวดน้ำมัน/i, ["KITCHEN"]],
  [/ขนม|snack|อาหาร|กาแฟ|coffee|ชาเขียว|ชานม|ชาไทย|ใบชา|ครีมเทียม|เครื่องดื่ม|น้ำพริก|ซอส|บะหมี่|มาม่า|ข้าว|ช็อกโกแลต|chocolate|ผลไม้|เบเกอรี่|คุกกี้/i, ["DINING", "KITCHEN"]],
  [/ที่นอน|mattress|ฟูก|หมอน|pillow|ผ้าปู|ผ้าห่ม|ผ้านวม|เครื่องนอน|ห่มอุ่น|ผ้าแพร|tencel|เทนเซล|กันไรฝุ่น|ผ้าคลุมเตียง|bed\s*sheet|bedding|duvet|comforter|blanket|เตียง|\bbed\b|ชุดนอน|pajama|โคมไฟหัวเตียง|ตู้เสื้อผ้า|wardrobe|แอร์เคลื่อนที่|เครื่องทำความชื้น|humidifier|เครื่องพ่นอโรม่า|diffuser/i, ["BEDROOM"]],
  [/ลิป|\blip|เครื่องสำอาง|makeup|make-up|รองพื้น|คุชชั่น|แป้ง|มาสคาร่า|อายไลเนอร์|ครีม|cream|เซรั่ม|serum|โลชั่น|lotion|โทนเนอร์|น้ำหอม|perfume|หวี|แปรงแต่งหน้า|กระจกแต่งหน้า|สกินแคร์|skincare/i, ["VANITY"]],
  [/เสื้อ|กางเกง|กระโปรง|เดรส|dress|ชุด|รองเท้า|shoe|sneaker|หมวก|เข็มขัด|ถุงเท้า|ชุดชั้นใน|เครื่องประดับ|สร้อย|แหวน|ต่างหู/i, ["DRESSING"]],
  [/กระเป๋า|\bbag\b/i, ["DRESSING", "OFFICE", "CAFE"]],
  [/ทีวี|โทรทัศน์|\btv\b|โปรเจคเตอร์|projector|ลำโพง|speaker|soundbar|ซาวด์บาร์|เครื่องดูดฝุ่น|vacuum|หุ่นยนต์ดูดฝุ่น|ไม้ถูพื้น|mop|พรม|\brug\b|เครื่องฟอกอากาศ|purifier|พัดลม|\bfan\b|โซฟา|sofa|แจกัน|โต๊ะกลาง|ชั้นวางรองเท้า|เฟอร์นิเจอร์|furniture/i, ["LIVING"]],
  [/แก้วน้ำ|แก้วเก็บความ|ขวดน้ำ|กระบอกน้ำ|tumbler|bottle/i, ["OFFICE", "FITNESS", "CAFE"]],
  [/หูฟัง|earbud|headphone|มือถือ|smartphone|แท็บเล็ต|tablet|ipad|power\s*bank|พาวเวอร์แบงค์|สายชาร์จ|ที่ชาร์จ|charger|smart\s*watch|นาฬิกา|watch/i, ["OFFICE", "CAFE", "LIVING"]],
];

/** The places this product belongs, read from its name and then its marketplace category; empty when unknown. */
/** "สีครีม" is a colour (bags, clothes), not a cream. */
const COLOUR = /สี\s*ครีม|cream\s*colou?r/gi;
export function roomsFor(title: string, category?: string | null): Room[] {
  const text = thaiText(title).replace(COLOUR, " ");
  for (const source of [text, (category ?? "").normalize("NFC")]) {
    if (!source.trim()) continue;
    const hit = RULES.find(([re]) => re.test(source));
    if (hit) return hit[1].map(id => ROOMS[id]);
  }
  return [];
}

const at = <T>(items: readonly T[], seed: number) => items[((seed % items.length) + items.length) % items.length];

/** One place for the whole clip, picked by seed among the places that suit the product (null: no rule matched). */
export function roomFor(title: string, category: string | null | undefined, seed: number): Room | null {
  const rooms = roomsFor(title, category);
  return rooms.length ? at(rooms, seed) : null;
}

/** The spot of every take inside one room: the main spot first, then the room's other spots in turn. */
export function roomSpots(room: Room, main: SetStyle, total: number, seed: number): SetStyle[] {
  const others = room.spots.filter(s => s.id !== main.id);
  const start = others.length ? ((seed % others.length) + others.length) % others.length : 0;
  const order = [...others.slice(start), ...others.slice(0, start)];
  return Array.from({ length: total }, (_, i) => i === 0 || !order.length ? main : order[(i - 1) % order.length]);
}

export const roomPose = (room: Room, seed: number) => at(room.poses, seed);
export const roomSpot = (room: Room, seed: number) => at(room.spots, seed);
