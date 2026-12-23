/**
 * The one person who appears in every person take of a clip, described the same way word for word so Flow keeps them.
 * 23 Dec (Lucky: "สุ่มพรีเซนเตอร์ให้สวย-หล่อ อายุไม่เกิน 25"): every presenter is a good-looking Thai aged 20 to 25. Same six slots in the same order (women 0-2 and 5, men 3-4),
 * so an account that saved a presenter keeps a person of the same gender.
 */
export const PRESENTERS = [
  "a very pretty Thai woman aged 22, fresh youthful face, glowing skin, straight black hair just past the shoulders with soft see-through bangs, light makeup, wearing a cream ribbed knit top",
  "a beautiful Thai woman aged 23, sweet youthful face, charming smile, dark brown hair in a loose high ponytail, soft rosy makeup, wearing a pale blue linen shirt",
  "a gorgeous Thai woman aged 24, youthful face, bright smile, long wavy dark hair, dewy natural makeup, wearing a white camisole under an open beige cardigan",
  "a handsome Thai man aged 23, youthful clean-shaven face, sharp jawline, warm smile, styled short black hair, wearing a plain heather-grey crew-neck t-shirt",
  "a handsome Thai man aged 24, youthful good-looking clean-shaven face, neat textured black hair, wearing a navy polo shirt",
  "a lovely Thai woman aged 21, cute youthful face, clear skin, gentle smile, shoulder-length dark hair tucked behind the ears, light makeup, wearing a soft white blouse",
];
/** What the owner sees when picking the account's own presenter (same order as PRESENTERS). */
export const PRESENTER_LABELS = [
  "ผู้หญิงสวย ~22 ผมตรงยาวประบ่า หน้าม้า เสื้อไหมพรมครีม", "ผู้หญิงสวย ~23 ผมหางม้า เสื้อเชิ้ตลินินฟ้า", "ผู้หญิงสวย ~24 ผมยาวลอน คาร์ดิแกนเบจ",
  "ผู้ชายหล่อ ~23 ผมสั้นดำ เสื้อยืดเทา", "ผู้ชายหล่อ ~24 ผมเท็กซ์เจอร์ เสื้อโปโลกรมท่า", "ผู้หญิงสวย ~21 ผมประบ่า เสื้อเบลาส์ขาว",
] as const;
export const presenterIndexOk = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) < PRESENTERS.length;
