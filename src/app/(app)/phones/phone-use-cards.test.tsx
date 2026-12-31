import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("./actions", () => ({ phoneUseAction: async () => {} }));
import { PhoneUseCards } from "./phone-use-cards";

it("31 Dec: a new phone gets two buttons, a refused one can be taken back, an allowed one no card", () => {
  const at = "2026-12-31T18:00:00Z", html = renderToStaticMarkup(<PhoneUseCards names={{}} uses={{ NEW1: { at, model: "CPH1969" }, NO2: { use: false, at }, YES3: { use: true, at } }} />);
  expect(html).toContain("พบมือถือเครื่องใหม่"); expect(html).toContain("CPH1969"); expect(html).toContain("ตั้งไว้ว่าไม่ต้องยุ่ง");
  expect(html.match(/value="1"/g)).toHaveLength(2); expect(html.match(/value="0"/g)).toHaveLength(1); expect(html).not.toContain("YES3");
});
