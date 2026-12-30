package ai.viralflow.phone

/** 30 Dec: is a point covered by another window? Pure code (no Android), tested on its own.
 *  A cover: the notification shade or a dropped-down notification (systemui, taller than the status bar), or a window
 *  of another ordinary app. Other system windows (ColorOS's full-screen helpers, bars, the keyboard) are not covers.
 *  A window whose owner can't be read is judged by its type and title; when that still can't tell, the answer is
 *  "unsure": wait once, then go on for ordinary buttons, never for a final post button. */
object Cover {
    const val APP = 1; const val IME = 2; const val SYSTEM = 3; const val OVERLAY = 4

    class Win(val pkg: String, val type: Int, val layer: Int, val title: String, val l: Int, val t: Int, val r: Int, val b: Int, val id: Int = -1) {
        fun has(x: Int, y: Int) = x in l until r && y in t until b
        /** For the log only: never the window's words. */
        fun describe() = "package=${pkg.ifEmpty { "?" }} type=$type layer=$layer bounds=[$l,$t][$r,$b]"
    }

    enum class Kind { NONE, COVER, UNSURE }
    class Result(val kind: Kind, val reason: String, val window: Win?)

    private fun shadeTitle(t: String) = listOf("NotificationShade", "StatusBar", "HeadsUp", "Heads-up", "NotificationPanel").any { t.contains(it, true) }

    /** activeId: the id of the window in front (rootInActiveWindow's). known: the package last read for a window id,
     *  for a window whose root can't be read this moment (YouTube redrawing its own window). */
    fun judge(raw: List<Win>, front: String, me: String, x: Int, y: Int, screenH: Int, activeId: Int = -1, known: Map<Int, String> = emptyMap()): Result {
        val ws = raw.map { w -> if (w.pkg.isEmpty() && (w.id == activeId && activeId >= 0)) Win(front, w.type, w.layer, w.title, w.l, w.t, w.r, w.b, w.id)
            else if (w.pkg.isEmpty() && known[w.id] != null) Win(known.getValue(w.id), w.type, w.layer, w.title, w.l, w.t, w.r, w.b, w.id) else w }
        val target = ws.filter { it.pkg == front && it.has(x, y) }.maxByOrNull { it.layer } ?: return Result(Kind.NONE, "", null)
        var unsure: Win? = null
        for (w in ws) {
            if (w.layer <= target.layer || w.type == OVERLAY || w.type == IME || !w.has(x, y)) continue
            if (w.pkg == front || w.pkg == me || w.pkg == "android") continue
            val tall = (w.b - w.t) >= screenH * 0.08
            val shade = w.pkg == "com.android.systemui" || (w.pkg.isEmpty() && shadeTitle(w.title))
            when {
                shade -> if (tall) return Result(Kind.COVER, "มีการแจ้งเตือนเลื่อนลงมาบังปุ่ม", w)
                w.pkg.isNotEmpty() && w.type == APP -> return Result(Kind.COVER, "มีหน้าต่างของแอปอื่นบังปุ่ม", w)
                w.pkg.isNotEmpty() -> {}                       // another system window (ColorOS helpers): not a cover
                w.type == SYSTEM -> {}                         // owner unknown, a system window: not a cover
                else -> if (unsure == null) unsure = w         // owner unknown, an app-type window: can't tell
            }
        }
        return unsure?.let { Result(Kind.UNSURE, "มีหน้าต่างที่อ่านไม่ได้ว่าเป็นของแอปไหน", it) } ?: Result(Kind.NONE, "", null)
    }
}
