"""30 Dec (Cheerlux practice): the product name on the video is the brand and model, no promo tag, never cut in a word."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import phone_agent as pa

CASES = {
    "[12.12 ดีลสุดพิเศษ]Cheerlux C10NE Pro 1080P 900ANSI โปรเจคเตอร์ Netflix MiNi Projector": "Cheerlux C10NE Pro",
    "Philips Water AWH1501 เครื่องทำน้ำอุ่น 4500W": "Philips AWH1501",
    "Duchess CM5810B เครื่องชงกาแฟ": "Duchess CM5810B",
    "Logitech MX Master 4 Ergonomic Wireless Mouse": "Logitech MX Master 4",
    "SOARFLY คูปอง 350฿ ลู่วิ่ง ลูวิ่งไฟฟ้า": "SOARFLY ลู่วิ่ง",
    # 30 Dec (Madame Fin practice: "NEW Package Madame"): sales words before the name go; a two-word brand stays whole.
    "**NEW Package** Madame Fin โปรโมชั่นน้ำหอมGlam ขนาด 15 ml. 3 ขวด": "Madame Fin Glam",
    "Madame Fin น้ำหอมมาดามฟินรุ่นคลาสสิคขนาด 10 ml. 2 ขวด": "Madame Fin",
    "ส่งด่วน!! Withat Parfum น้ำหอมวิทแทท หอมติดทนจนคนทัก": "Withat Parfum",
    "สีใหม่! Minx รุ่น Toby (palette2) รองเท้าโลฟเฟอร์": "Minx Toby",
    "(โปร 12.12) Korea King กระทะ โคเรียคิง ไดมอนด์": "Korea King",
    "PUMA Caven Mix รองเท้าผ้าใบ สีเทา - 39939811": "PUMA Caven Mix",
    "KULTHIRA รุ่น Clover leaf ผ้าแพรพรีเมี่ยม ทอลาย": "KULTHIRA Clover",
    "Tpartner Sport PP ทรงถัง PP100% ไม่เกิน 158 CM TSA Lock": "Tpartner Sport PP",
    "《BCD》 ORsen Eloop EW55 / EW40 CCC MagCharge": "ORsen EW55",
}
for title, want in CASES.items():
    got = pa.tiktok_video_name(title)
    assert got == want, (title, got)
for title in ["[12.12 ดีลสุดพิเศษ] หม้อทอดไร้น้ำมัน ขนาดใหญ่ ความจุ 12 ลิตร หน้าจอสัมผัส", "【HOT】 HAN RIVER หม้อทอดไร้น้ำมัน 12L เตาอบ 2in1"]:
    got = pa.tiktok_video_name(title)
    assert got and len(got) <= 30 and "[" not in got and "【" not in got and "12.12" not in got, got
    assert got in pa.tiktok_anchor_name(title, 200), got   # whole words of the cleaned title only
for title in ["NEW Package Madame Fin Glam", "พร้อมส่ง กระเป๋าเดินทางล้อลาก 20/26 นิ้ว", "ของแท้ HAN RIVER หม้อทอด", "HOT New Year Lamp"]:
    got = pa.tiktok_video_name(title)
    assert not got.lower().startswith(("new", "package", "พร้อมส่ง", "ของแท้", "hot")), (title, got)
print("ok")
