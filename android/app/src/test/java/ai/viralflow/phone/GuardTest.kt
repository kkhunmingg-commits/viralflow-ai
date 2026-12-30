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

    @Test fun practiceSteps() {
        Guard.practice = false; practiceOnly.forEach { assertTrue(it, Guard.forbidden(it)) }
        Guard.practice = true; practiceOnly.forEach { assertFalse(it, Guard.forbidden(it)) }
        Guard.practice = false
    }

    @Test fun buyingInsideAButton() = both {
        listOf("ซื้อ", "ซื้อเลย ฿199", "สั่งซื้อสินค้า", "Checkout (1)").forEach { assertTrue(it, Guard.buying(it)) }
        listOf("ซื้อ 1 แถม 1 แก้วกาแฟ", "เพิ่มสินค้า", "ขายแล้ว 1.2k").forEach { assertFalse(it, Guard.buying(it)) }
    }

    @Test fun ordinaryLabels() = both { fine.forEach { assertFalse(it, Guard.forbidden(it)) } }
}
