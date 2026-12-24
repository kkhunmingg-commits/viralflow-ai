/**
 * The one person who appears in every person take of a clip, described the same way word for word so Flow keeps them.
 * 23 Dec (Lucky: "สุ่มพรีเซนเตอร์ให้สวย-หล่อ อายุไม่เกิน 25"): every presenter is a good-looking Thai aged 21 to 24.
 * 23 Dec (Lucky: one clip showed several different people): each take is made from text alone, so a vague "pretty
 * young woman" came out as a new face in every take. Each presenter now carries fixed, easy-to-keep marks (face shape,
 * a beauty mark, glasses, a set haircut) so every take draws the same person. Kept under 220 characters and free of
 * ";" because the extension's short Meta prompt copies the PERSON line up to the first ";". Same six slots in the
 * same order (women 0-2 and 5, men 3-4), so an account that saved a presenter keeps a person of the same gender.
 */
export const PRESENTERS = [
  "a very pretty Thai woman aged 22, oval face, big round eyes, a small beauty mark under her left eye, straight black shoulder-length hair with see-through bangs, light makeup, wearing a cream ribbed knit top",
  "a beautiful Thai woman aged 23, heart-shaped face, almond eyes, dimples when she smiles, dark brown hair in a high ponytail, soft rosy makeup, wearing a pale blue linen shirt",
  "a gorgeous Thai woman aged 24, small V-shaped face, double eyelids, long wavy dark brown hair with a centre part, dewy makeup, wearing a white camisole under an open beige cardigan",
  "a handsome Thai man aged 23, clean-shaven, sharp jawline, thick straight eyebrows, short black hair swept up at the front, warm smile, wearing a plain heather-grey crew-neck t-shirt",
  "a handsome Thai man aged 24, clean-shaven, soft round face, round thin black-framed glasses, neat black hair with a side part, wearing a navy polo shirt",
  "a lovely Thai woman aged 21, round cute face, bright eyes, a small beauty mark above her lip, a black chin-length bob with a clip on one side, light makeup, wearing a soft white blouse",
];
/** What the owner sees when picking the account's own presenter (same order as PRESENTERS). */
export const PRESENTER_LABELS = [
  "ผู้หญิงสวย ~22 ผมตรงประบ่า หน้าม้า ไฝใต้ตา เสื้อไหมพรมครีม", "ผู้หญิงสวย ~23 ผมหางม้าสูง ลักยิ้ม เสื้อเชิ้ตลินินฟ้า", "ผู้หญิงสวย ~24 ผมยาวลอน คาร์ดิแกนเบจ",
  "ผู้ชายหล่อ ~23 ผมสั้นเสยขึ้น เสื้อยืดเทา", "ผู้ชายหล่อ ~24 ใส่แว่นกรอบกลม เสื้อโปโลกรมท่า", "ผู้หญิงสวย ~21 ผมบ็อบ ไฝเหนือปาก เสื้อเบลาส์ขาว",
] as const;
export const presenterIndexOk = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) < PRESENTERS.length;

/**
 * 23 Dec (Lucky: "ปรับให้ใช้คนเดิม"): an account with no choice saved keeps one fixed person for all its clips (picked
 * from its id, so it never changes by itself), instead of a new person per product. "สุ่ม" is now only a saved choice.
 */
export function defaultPresenterFor(accountId: string) {
  let h = 0;
  for (const ch of accountId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % PRESENTERS.length;
}
/** The account's presenter from the saved choices: a person's index, or null for "a new person per product". */
export const presenterChoiceFor = (saved: Record<string, number | null>, accountId: string): number | null =>
  accountId in saved ? saved[accountId] ?? null : defaultPresenterFor(accountId);

const isManText = (words: string) => /\bman\b/.test(words);
/** A take's prompt with one presenter put in place of another (their words, and the voice when the gender differs). */
export function swapPresenter(prompt: string, from: number, to: number) {
  return swapPresenterText(prompt, PRESENTERS[from], PRESENTERS[to]);
}
/** The same, by the presenters' words (24 Dec: a presenter made on the AI-girl page has no number). */
export function swapPresenterText(prompt: string, from: string, to: string) {
  let text = prompt.split(from).join(to);
  if (isManText(from) !== isManText(to)) text = text.replace(/\b(female|male)( (?:Thai )?voice)/g, (_, _g: string, rest: string) => `${isManText(to) ? "male" : "female"}${rest}`);
  // A made presenter keeps her own age; the built-in ones are 20 to 25.
  const age = (words: string) => Number(/\baged (\d{2})\b/.exec(words)?.[1] ?? 0);
  if ((age(from) > 25) !== (age(to) > 25)) {
    const wanted = age(to) > 25 ? `person aged about ${age(to)}` : "young person aged 20 to 25 (never older)";
    text = text.replace(/(good-looking )(?:young person (?:aged 20 to 25 \(never older\)|\(20 to 25 years old, never older\))|person aged about \d{2})/g, `$1${wanted}`);
  }
  return text;
}
