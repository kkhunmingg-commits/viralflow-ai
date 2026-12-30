"use client";

/** Any page that failed: in Thai, and opened anew by a plain GET, so nothing that was pressed is sent again. */
export default function PageError() {
  return <main role="alert" style={{ minHeight: "60vh", display: "grid", placeContent: "center", justifyItems: "center", gap: 12, padding: 24, textAlign: "center" }}>
    <h1 style={{ fontSize: 22 }}>หน้านี้เปิดไม่สำเร็จ</h1>
    <p>กดโหลดหน้าใหม่ แล้วดูก่อนว่าสิ่งที่เพิ่งกดทำงานไปแล้วหรือยัง ค่อยกดซ้ำ</p>
    <button type="button" onClick={() => window.location.replace(window.location.pathname + window.location.search)}
      style={{ padding: "12px 20px", border: 0, borderRadius: 12, background: "#ffd34d", color: "#1a1400", fontWeight: 700 }}>โหลดหน้าใหม่</button>
  </main>;
}
