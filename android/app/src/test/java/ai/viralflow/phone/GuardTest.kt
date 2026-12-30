package ai.viralflow.phone

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class GuardTest {
    private val never = listOf(
        "โพสต์", "Post", "โพสต์เลย", "แชร์", "Share", "click video share icon", "เผยแพร่", "Publish",
        "ซื้อ", "Buy", "ซื้อเลย", "ซื้อสินค้า", "ซื้อตอนนี้", "ชำระเงิน", "สั่งซื้อ", "click video product card buynow", "Buy now", "Add to cart", "รถเข็น",
        "ติดตาม", "Follow", "ถูกใจ", "Like", "ลบ", "Delete",
    )
    private val practiceOnly = listOf("เพิ่ม", "Add", "เลือก", "Done", "เสร็จ", "ยืนยัน", "Confirm", "เพิ่มสินค้า (1)")
    private val fine = listOf("ซื้อ 1 แถม 1 แก้วกาแฟ", "สินค้าขายดี", "ค้นหา", "ถัดไป", "Next", "ค่าคอมสูงสุด 10%")

    private fun both(f: () -> Unit) { Guard.practice = false; f(); Guard.practice = true; f(); Guard.practice = false }

    @Test fun neverPressed() = both { never.forEach { assertTrue("$it practice=${Guard.practice}", Guard.forbidden(it)) } }

    // 30 Dec (rev 192): switching accounts taps these; never a final button, so finalPresses stays 0.
    @Test fun accountSwitchTaps() = both {
        listOf("เปิดตัวสลับโปรไฟล์", "บัญชี", "สลับบัญชี", "เปลี่ยนบัญชี", "my_shop_th", "ViralFlow Shop").forEach {
            assertFalse(it, Guard.forbidden(it)); assertFalse(it, Guard.isFinal(it))
        }
    }

    @Test fun practiceSteps() {
        Guard.practice = false; practiceOnly.forEach { assertTrue(it, Guard.forbidden(it)) }
        Guard.practice = true; practiceOnly.forEach { assertFalse(it, Guard.forbidden(it)) }
        Guard.practice = false
    }

    @Test fun buyingInsideAButton() = both {
        listOf("ซื้อ", "ซื้อเลย ฿199", "สั่งซื้อสินค้า", "Checkout (1)").forEach { assertTrue(it, Guard.buying(it)) }
        listOf("ซื้อ 1 แถม 1 แก้วกาแฟ", "เพิ่มสินค้า", "ขายแล้ว 1.2k").forEach { assertFalse(it, Guard.buying(it)) }
    }

    @Test fun liveJobOnlyItsOwnFinalButton() {
        Guard.live = "tiktok"
        assertFalse(Guard.forbidden("โพสต์")); assertFalse(Guard.forbidden("เพิ่ม")); assertFalse(Guard.forbidden("Done"))
        listOf("แชร์", "ซื้อเลย", "ติดตาม", "ลบ", "Buy", "Checkout").forEach { assertTrue(it, Guard.forbidden(it)) }
        Guard.check("โพสต์"); assertTrue("second press refused", Guard.forbidden("โพสต์"))
        Guard.live = "instagram"
        assertFalse(Guard.forbidden("แชร์")); assertTrue(Guard.forbidden("ซื้อเลย")); assertTrue(Guard.forbidden("Like"))
        Guard.live = ""
        assertTrue(Guard.forbidden("โพสต์")); assertTrue(Guard.forbidden("แชร์"))
    }

    @Test fun shopeeLinkCopyInFacebookJobsOnly() {
        Guard.platform = "facebook"
        assertFalse(Guard.forbidden("แชร์", "com.shopee.th")); assertTrue(Guard.forbidden("แชร์", "com.facebook.katana"))
        assertTrue(Guard.forbidden("ซื้อเลย", "com.shopee.th"))
        Guard.platform = "tiktok"; assertTrue(Guard.forbidden("แชร์", "com.shopee.th"))
        Guard.platform = "instagram"; assertFalse(Guard.forbidden("POST", "com.instagram.android")); assertTrue(Guard.forbidden("แชร์", "com.instagram.android"))
        Guard.platform = ""
    }

    @Test fun youtubeUploadNeverInPractice() = both { assertTrue(Guard.forbidden("อัปโหลด Shorts")) }

    @Test fun instagramReelAndStory() {
        Guard.live = "instagram"; Guard.check("แชร์"); Guard.check("แชร์"); assertTrue(Guard.forbidden("แชร์")); Guard.live = ""
    }

    @Test fun ordinaryLabels() = both { fine.forEach { assertFalse(it, Guard.forbidden(it)) } }

    // 30 Dec: deletion jobs. Look-only and menu-only practice never press ลบ; a real one (live + phoneLive) presses the
    // exact ลบ inside the job's app at most twice; buying and posting stay refused in every deletion mode.
    @Test fun deletionModes() {
        val tt = "com.zhiliaoapp.musically"
        Guard.practice = true; Guard.platform = "tiktok"
        Guard.deleting = "look"
        assertTrue(Guard.forbidden("ลบ", tt)); assertFalse(Guard.forbidden("แชร์วิดีโอ", tt))
        listOf("แชร์", "Share", "แชร์ไปยัง Facebook", "โพสต์", "ซื้อเลย", "ลบและแก้ไขอีกครั้ง").forEach { assertTrue(it, Guard.forbidden(it, tt)) }
        Guard.deleting = "real"
        assertFalse(Guard.forbidden("ลบ", tt)); assertTrue(Guard.isDelete("ลบ", tt))
        assertTrue(Guard.forbidden("ลบ", "com.instagram.android")); assertFalse(Guard.isDelete("ลบ", "com.instagram.android"))
        listOf("ลบและแก้ไขอีกครั้ง", "โพสต์", "ซื้อเลย", "ชำระเงิน").forEach { assertTrue(it, Guard.forbidden(it, tt)) }
        Guard.deletes = 2
        assertTrue(Guard.forbidden("ลบ", tt))
        Guard.deleting = ""
        assertTrue(Guard.forbidden("ลบ", tt)); assertTrue(Guard.forbidden("แชร์วิดีโอ", tt))
        Guard.practice = false; Guard.platform = ""
    }
}
