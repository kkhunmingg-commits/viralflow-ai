/** The one person who appears in every person take of a clip, described the same way word for word so Flow keeps them. */
export const PRESENTERS = [
  "a Thai woman in her late twenties, natural everyday beauty, straight black hair just past the shoulders with soft see-through bangs, light natural makeup, wearing a cream ribbed knit top",
  "a Thai woman around thirty, warm friendly face, dark brown hair tied in a loose low ponytail, minimal makeup, wearing a pale blue linen shirt",
  "a Thai woman in her mid twenties, bright smile, long wavy dark hair, dewy natural makeup, wearing a white cotton camisole under an open beige cardigan",
  "a Thai man in his late twenties, clean short black hair, friendly relaxed face, wearing a plain heather-grey crew-neck t-shirt",
  "a Thai man in his early thirties, neat short side-parted black hair, thin black-framed glasses, light stubble, wearing a navy polo shirt",
  "a Thai woman in her late thirties, shoulder-length dark hair tucked behind the ears, kind confident face, light makeup, wearing a soft white blouse",
];
/** What the owner sees when picking the account's own presenter (same order as PRESENTERS). */
export const PRESENTER_LABELS = [
  "ผู้หญิง ~28 ผมตรงยาวประบ่า หน้าม้า เสื้อไหมพรมครีม", "ผู้หญิง ~30 ผมหางม้าต่ำ เสื้อเชิ้ตลินินฟ้า", "ผู้หญิง ~25 ผมยาวลอน คาร์ดิแกนเบจ",
  "ผู้ชาย ~28 ผมสั้นดำ เสื้อยืดเทา", "ผู้ชาย ~32 ใส่แว่น เสื้อโปโลกรมท่า", "ผู้หญิง ~38 ผมประบ่า เสื้อเบลาส์ขาว",
] as const;
export const presenterIndexOk = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) < PRESENTERS.length;
