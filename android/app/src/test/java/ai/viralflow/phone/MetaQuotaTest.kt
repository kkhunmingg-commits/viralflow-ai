package ai.viralflow.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.Calendar

class MetaQuotaTest {
    private val dec30 = Calendar.getInstance().apply { set(2026, Calendar.DECEMBER, 31, 1, 19) }
    @Test fun thaiScreenFromTheOppo() {
        val t = listOf("โควต้าสร้างสื่อหมดสำหรับรอบนี้", "คุณใช้งานถึงขีดจำกัดแล้ว สมัคร Meta One Premium เพื่อใช้งานเพิ่ม หรือรอจนถึงวันที่ Jan 2", "อัพเกรด")
        assertEquals("โควต้าสร้างสื่อหมดสำหรับรอบนี้", MetaQuota.words(t))
        assertEquals("2027-01-02", MetaQuota.until(t, dec30))
    }
    @Test fun englishAndThaiDates() {
        assertEquals("2027-01-02", MetaQuota.until(listOf("You've reached your limit. Try again on January 2."), dec30))
        assertEquals("2027-01-05", MetaQuota.until(listOf("รอจนถึงวันที่ 5 ม.ค."), dec30))
        assertEquals("2026-12-31", MetaQuota.until(listOf("until 31 Dec"), dec30))
        assertEquals("", MetaQuota.until(listOf("คุณใช้งานถึงขีดจำกัดแล้ว"), dec30))
    }
    @Test fun ordinaryScreensAreNotTheQuota() {
        assertNull(MetaQuota.words(listOf("Create a vertical video", "0:05", "ส่ง")))
    }
}
