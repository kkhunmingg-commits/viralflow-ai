package ai.viralflow.phone

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

/** The phone's own hands: reads the screen of the app in front and taps or types in it. No root, no PC. */
class VfAccessibility : AccessibilityService() {
    companion object {
        @Volatile var me: VfAccessibility? = null
        /** The setup page redraws when the service connects or drops. */
        @Volatile var onChange: (() -> Unit)? = null

        /** 30 Dec: reading the screen over USB (uiautomator) cuts the service off for a moment; wait for it to come back. */
        fun waitFor(ms: Long = 15_000): VfAccessibility? {
            val end = System.currentTimeMillis() + ms
            while (me == null && System.currentTimeMillis() < end) Thread.sleep(500)
            return me
        }
    }

    override fun onServiceConnected() { me = this; Bridge.ctx = applicationContext; onChange?.invoke() }
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {}
    override fun onInterrupt() {}
    override fun onUnbind(intent: Intent?): Boolean { me = null; onChange?.invoke(); return super.onUnbind(intent) }
    override fun onDestroy() { me = null; super.onDestroy() }

    fun nodes(): List<AccessibilityNodeInfo> {
        val out = ArrayList<AccessibilityNodeInfo>()
        val root = rootInActiveWindow ?: return out
        val stack = ArrayDeque<AccessibilityNodeInfo>().apply { add(root) }
        while (stack.isNotEmpty() && out.size < 4000) {
            val n = stack.removeLast()
            out.add(n)
            for (i in n.childCount - 1 downTo 0) n.getChild(i)?.let { stack.add(it) }
        }
        return out
    }

    fun tapNode(n: AccessibilityNodeInfo): Boolean {
        Guard.check(Guard.label(n))
        var c: AccessibilityNodeInfo? = n
        while (c != null && !c.isClickable) c = c.parent
        if (c != null && c.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
        val r = Rect().also { n.getBoundsInScreen(it) }
        return tapAt(r.exactCenterX(), r.exactCenterY())
    }

    fun tapAt(x: Float, y: Float): Boolean {
        for (n in nodes()) {  // never tap where a forbidden button is
            val r = Rect().also { n.getBoundsInScreen(it) }
            if (r.contains(x.toInt(), y.toInt()) && Guard.forbidden(Guard.label(n))) throw Guard.Refused("แตะตรงปุ่ม '${Guard.label(n)}' ไม่ได้")
        }
        val p = Path().apply { moveTo(x, y) }
        return dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(p, 0, 80)).build(), null, null)
    }

    fun stroke(x1: Float, y1: Float, x2: Float, y2: Float, ms: Long): Boolean {
        val p = Path().apply { moveTo(x1, y1); lineTo(x2, y2) }
        return dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(p, 0, ms.coerceAtLeast(1))).build(), null, null)
    }

    fun swipeUp(w: Int, h: Int): Boolean {
        val p = Path().apply { moveTo(w * 0.5f, h * 0.8f); lineTo(w * 0.5f, h * 0.35f) }
        return dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(p, 0, 450)).build(), null, null)
    }

    fun type(n: AccessibilityNodeInfo, text: String): Boolean {
        n.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
        val b = Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) }
        return n.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, b)
    }

    fun back() = performGlobalAction(GLOBAL_ACTION_BACK)
    fun home() = performGlobalAction(GLOBAL_ACTION_HOME)

    /** One line per node, for calibrating a new app or phone. */
    fun dump(): String = buildString {
        for (n in nodes()) {
            val r = Rect().also { n.getBoundsInScreen(it) }
            if (!n.isVisibleToUser || r.top >= r.bottom) continue  // the next video's items, below the screen
            val t = n.text?.toString()?.replace("\n", " ") ?: ""
            val d = n.contentDescription?.toString()?.replace("\n", " ") ?: ""
            if (t.isEmpty() && d.isEmpty() && !n.isClickable && n.className?.contains("EditText") != true) continue
            append("${n.packageName} | ${n.className?.toString()?.substringAfterLast('.')} | t=$t | d=$d | id=${n.viewIdResourceName ?: ""} | $r${if (n.isClickable) " | click" else ""}\n")
        }
    }
}

/** Test builds never post or add anything: these buttons are refused, by label and by position. */
object Guard {
    class Refused(msg: String) : Exception(msg)
    /** 30 Dec: on only while a web job marked practice runs. Then the steps before posting (add, pick, done, confirm) may be
     *  pressed; posting, buying, sharing, following, liking and deleting never are. */
    @Volatile var practice = false
    private val always = setOf("โพสต์", "Post", "แชร์", "Share", "เผยแพร่", "Publish")
    private val outsidePractice = setOf("เพิ่ม", "Add", "ยืนยัน", "Confirm", "เสร็จ", "Done", "เลือก")
    private val alwaysStarts = listOf("โพสต์เลย", "Post now", "แชร์ไปยัง", "Share to")
    private val startsOutsidePractice = listOf("เพิ่มสินค้า (")
    fun label(n: AccessibilityNodeInfo): String = (n.text ?: n.contentDescription ?: "").toString().trim()
    // 30 Dec: Shopee's own buttons, some with English descriptions only ("click video product card buynow",
    // "click video share icon"). Buying, cart, following, liking and sharing are never pressed, in either language.
    private val anywhere = listOf("ลบ", "delete", "ซื้อเลย", "ซื้อทันที", "ซื้อสินค้า", "ซื้อตอนนี้", "สั่งซื้อ", "ชำระเงิน", "จ่ายเงิน", "checkout", "check out", "pay", "place order", "order now", "รถเข็น", "ติดตาม", "ถูกใจ", "แชร์", "buynow", "buy now", "buy", "cart", "follow", "like", "share", "heart")
    fun forbidden(label: String): Boolean = label in always || alwaysStarts.any { label.startsWith(it) } ||
        (!practice && (label in outsidePractice || startsOutsidePractice.any { label.startsWith(it) })) || label.lowercase().let { l -> anywhere.any { it in l } }
    fun check(label: String) { if (forbidden(label)) throw Refused("ไม่กดปุ่ม '$label' (รุ่นทดลองไม่โพสต์)") }
}
