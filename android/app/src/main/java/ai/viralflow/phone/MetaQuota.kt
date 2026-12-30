package ai.viralflow.phone

import java.util.Calendar

/** 30 Dec: Meta AI's free media quota used up ("โควต้าสร้างสื่อหมดสำหรับรอบนี้", "คุณใช้งานถึงขีดจำกัดแล้ว … รอจนถึงวันที่
 *  Jan 2", "You've reached your limit … until Jan 2"). Pure, for tests. */
object MetaQuota {
    class Hit(val until: String, val words: String) : Exception("QUOTA|$until|$words")
    private val signs = listOf("โควต้าสร้างสื่อหมด", "โควตาสร้างสื่อหมด", "ใช้งานถึงขีดจำกัด", "ถึงขีดจำกัดแล้ว", "reached your limit",
        "reached the limit", "media generation limit", "out of media", "limit for now", "reached your daily limit")
    private val en = listOf("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
    private val th = listOf("ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค.")
    private val thLong = listOf("มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม")

    /** The quota text on screen, or null. */
    fun words(texts: List<String>): String? = texts.firstOrNull { t -> t.lowercase().let { l -> signs.any { it in l } } }

    /** The date it comes back, yyyy-MM-dd (the next such day from today), or "" when the screen gives none. */
    fun until(texts: List<String>, today: Calendar = Calendar.getInstance()): String {
        val all = texts.joinToString(" ")
        var month = -1; var day = -1
        Regex("\\b(${en.joinToString("|")})[a-z]*\\.?\\s+(\\d{1,2})\\b", RegexOption.IGNORE_CASE).find(all)?.let {
            month = en.indexOf(it.groupValues[1].lowercase()); day = it.groupValues[2].toInt() }
        if (month < 0) Regex("\\b(\\d{1,2})\\s+(${en.joinToString("|")})[a-z]*\\b", RegexOption.IGNORE_CASE).find(all)?.let {
            month = en.indexOf(it.groupValues[2].lowercase()); day = it.groupValues[1].toInt() }
        if (month < 0) Regex("(\\d{1,2})\\s*(${(th + thLong).joinToString("|") { Regex.escape(it) }})").find(all)?.let {
            day = it.groupValues[1].toInt(); val m = it.groupValues[2]; month = th.indexOf(m).takeIf { i -> i >= 0 } ?: thLong.indexOf(m) }
        if (month < 0 || day !in 1..31) return ""
        val c = today.clone() as Calendar
        c.set(Calendar.MONTH, month); c.set(Calendar.DAY_OF_MONTH, day)
        val t0 = today.get(Calendar.YEAR) * 400 + today.get(Calendar.MONTH) * 32 + today.get(Calendar.DAY_OF_MONTH)
        if (c.get(Calendar.YEAR) * 400 + month * 32 + day < t0) c.add(Calendar.YEAR, 1)
        return "%04d-%02d-%02d".format(c.get(Calendar.YEAR), month + 1, day)
    }
}
