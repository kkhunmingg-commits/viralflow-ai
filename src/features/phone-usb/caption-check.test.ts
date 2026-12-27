import { describe, expect, it } from "vitest";
import { captionKindClash } from "./caption-check";

describe("a caption that sells another kind of product is held (27 Dec)", () => {
  it("RIFOAM exercise bike with a blender caption", () => {
    expect(captionKindClash("RIFOAM เครื่องปั่นจักรยาน Spinning Bike ออกกำลังกาย", "เครื่องปั่น RIFOAM 🥤 สายทำน้ำผลไม้และสมูทตี้ ต้องมี #เครื่องครัว #สมูทตี้")).toBe(true);
    expect(captionKindClash("RIFOAM เครื่องปั่นจักรยาน Spinning Bike ออกกำลังกาย", "RIFOAM จักรยานปั่นในบ้าน ออกกำลังกายสบาย #ฟิตเนส")).toBe(false);
    expect(captionKindClash("RIFOAM จักรยานออกกำลังกาย จักรยานฟิตเนส Spinning Bike SpinBike เครื่องปั่นจักรยาน จักรยานปั่นในบ้าน Spin Bike",
      "เครื่องปั่น RIFOAM 🥤\nสายทำน้ำผลไม้และสมูทตี้ จักรยานฟิตเนส ✨\nSpinning Bike SpinBike เครื่องปั่นจักรยาน จักรยานปั่นในบ้าน ปั่นได้หลายเมนูในเครื่องเดียว\n#RIFOAM #เครื่องปั่น #เครื่องครัว #สมูทตี้ #tiktokshop")).toBe(true);
    expect(captionKindClash("ชุดเครื่องนอน ขนาด 5/6 ฟุต รวมผ้านวมขนเป็ด … ทนต่อไรฝุ่นและขนสัตว์เลี้ยง ซักเครื่องได้",
      "ของใช้สัตว์เลี้ยง 🐾\nทาสหมาทาสแมวต้องมี …\n… ใช้กับน้อง ๆ ได้ทุกวัน\n#สัตว์เลี้ยง #ทาสแมว #ทาสหมา #ของใช้สัตว์เลี้ยง")).toBe(true);
    expect(captionKindClash("PLAYBOY นาฬิกาผู้ชาย 3026", "PLAYBOY นาฬิกาสุดหล่อ กันน้ำ #นาฬิกา")).toBe(false);
    expect(captionKindClash("Zinney ZNPAC-12A", "Zinney ของมันต้องมี")).toBe(false);
  });
});
