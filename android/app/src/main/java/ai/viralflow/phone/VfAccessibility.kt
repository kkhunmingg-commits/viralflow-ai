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
        @Volatile var toast: Triple<String, String, Long>? = null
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
    /** 30 Dec: a short pop-up message (toast) of the app in use, such as TikTok refusing a basket. Toasts are not in the
     *  window tree, so they are kept here for a few seconds and added to the screen dump. Other apps' notifications are
     *  ignored (they are not toasts). */
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType != AccessibilityEvent.TYPE_NOTIFICATION_STATE_CHANGED) return
        if (event.className?.toString()?.contains("Toast") != true) return
        val pkg = event.packageName?.toString() ?: return
        val text = event.text.joinToString(" ").trim()
        if (text.isNotEmpty()) toast = Triple(pkg, text, System.currentTimeMillis())
    }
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

    /** Every window's nodes (pop-ups included), for the guard: a tap lands on whatever is on top. */
    fun allNodes(): List<AccessibilityNodeInfo> {
        val out = ArrayList<AccessibilityNodeInfo>()
        val roots = windows.mapNotNull { it.root }.ifEmpty { listOfNotNull(rootInActiveWindow) }
        for (root in roots) {
            val stack = ArrayDeque<AccessibilityNodeInfo>().apply { add(root) }
            while (stack.isNotEmpty() && out.size < 8000) {
                val n = stack.removeLast(); out.add(n)
                for (i in n.childCount - 1 downTo 0) n.getChild(i)?.let { stack.add(it) }
            }
        }
        return out
    }

    private fun subtree(n: AccessibilityNodeInfo, max: Int = 300): List<AccessibilityNodeInfo> {
        val out = ArrayList<AccessibilityNodeInfo>(); val stack = ArrayDeque<AccessibilityNodeInfo>().apply { add(n) }
        while (stack.isNotEmpty() && out.size < max) { val c = stack.removeLast(); out.add(c); for (i in 0 until c.childCount) c.getChild(i)?.let { stack.add(it) } }
        return out
    }

    fun tapNode(n: AccessibilityNodeInfo): Boolean {
        Guard.check(Guard.label(n), n.packageName?.toString() ?: "")
        var c: AccessibilityNodeInfo? = n
        while (c != null && !c.isClickable) c = c.parent
        // 30 Dec: the button that really gets the click, and everything inside it, must not be a buy button.
        c?.let { b -> subtree(b).map { Guard.label(it) }.firstOrNull { Guard.buying(it) }?.let { throw Guard.Refused("ไม่กดปุ่มที่มี '$it'") } }
        if (c != null && c != n && !Guard.isFinal(Guard.label(n))) Guard.check(Guard.label(c), c.packageName?.toString() ?: "")
        if (c != null && c.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
        val r = Rect().also { n.getBoundsInScreen(it) }
        return tapAt(r.exactCenterX(), r.exactCenterY())
    }

    fun tapAt(x: Float, y: Float): Boolean {
        for (n in allNodes()) {  // never tap where a forbidden button is, in any window
            val r = Rect().also { n.getBoundsInScreen(it) }
            if (r.contains(x.toInt(), y.toInt()) && Guard.forbidden(Guard.label(n), n.packageName?.toString() ?: "")) throw Guard.Refused("แตะตรงปุ่ม '${Guard.label(n)}' ไม่ได้")
        }
        allNodes().firstOrNull { n -> Rect().also { n.getBoundsInScreen(it) }.contains(x.toInt(), y.toInt()) && Guard.isFinal(Guard.label(n)) }?.let { Guard.finalPresses++ }
        val p = Path().apply { moveTo(x, y) }
        return dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(p, 0, 80)).build(), null, null)
    }

    fun stroke(x1: Float, y1: Float, x2: Float, y2: Float, ms: Long): Boolean {
        // A stroke that barely moves is a tap (or a long press): checked like one.
        if (kotlin.math.hypot((x2 - x1).toDouble(), (y2 - y1).toDouble()) < 40) for (n in allNodes()) {
            val r = Rect().also { n.getBoundsInScreen(it) }
            if (r.contains(x1.toInt(), y1.toInt()) && Guard.forbidden(Guard.label(n))) throw Guard.Refused("แตะตรงปุ่ม '${Guard.label(n)}' ไม่ได้")
        }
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
    /** 30 Dec: set only while a live job of this platform runs (after Lucky's card and the server's live mark): the steps
     *  before posting and this platform's own final button may be pressed. Buying, following, liking, deleting never. */
    @Volatile var live = ""
        set(v) { field = v; finalPresses = 0 }
    /** The final button is pressed at most once per live job (Instagram twice: the Reel, then its Story); a further
     *  press is refused (never post twice). */
    @Volatile var finalPresses = 0
    private val maxFinals = mapOf("instagram" to 2)
    val finalPressed get() = finalPresses >= (maxFinals[live] ?: 1)
    /** The platform of the job running now (practice or live), for the few buttons that depend on it. */
    @Volatile var platform = ""
    private val finals = mapOf(
        "tiktok" to setOf("โพสต์", "Post", "โพสต์เลย", "Post now"),
        "shopee" to setOf("โพสต์", "Post", "โพสต์เลย", "Post now"),
        "facebook" to setOf("แชร์", "Share", "โพสต์", "Post", "แชร์เลย", "แชร์ตอนนี้", "Share now"),
        "instagram" to setOf("แชร์", "Share", "โพสต์", "Post"),
        "youtube" to setOf("อัปโหลด", "อัพโหลด", "Upload", "อัปโหลด Shorts", "Upload Shorts"),
    )
    private val always = setOf("โพสต์", "Post", "แชร์", "Share", "เผยแพร่", "Publish", "ซื้อ", "Buy", "Checkout", "ชำระ", "Pay",
        "อัปโหลด", "อัพโหลด", "Upload", "อัปโหลด Shorts", "Upload Shorts", "แชร์เลย", "แชร์ตอนนี้", "Share now")
    private val buyWords = listOf("ซื้อเลย", "ซื้อทันที", "ซื้อสินค้า", "ซื้อตอนนี้", "สั่งซื้อ", "ชำระเงิน", "จ่ายเงิน", "checkout", "check out", "buy now", "buynow", "place order", "order now", "add to cart", "รถเข็น", "cart")
    /** Buying, in any mode, also when it is inside the button that gets the click. */
    fun buying(label: String): Boolean = label.trim() in setOf("ซื้อ", "Buy", "ชำระ", "Pay") || label.lowercase().let { l -> buyWords.any { it in l } }
    private val outsidePractice = setOf("เพิ่ม", "Add", "ยืนยัน", "Confirm", "เสร็จ", "Done", "เลือก")
    private val alwaysStarts = listOf("โพสต์เลย", "Post now", "แชร์ไปยัง", "Share to")
    private val startsOutsidePractice = listOf("เพิ่มสินค้า (")
    fun label(n: AccessibilityNodeInfo): String = (n.text ?: n.contentDescription ?: "").toString().trim()
    // 30 Dec: Shopee's own buttons, some with English descriptions only ("click video product card buynow",
    // "click video share icon"). Buying, cart, following, liking and sharing are never pressed, in either language.
    private val anywhere = listOf("ลบ", "delete", "ซื้อเลย", "ซื้อทันที", "ซื้อสินค้า", "ซื้อตอนนี้", "สั่งซื้อ", "ชำระเงิน", "จ่ายเงิน", "checkout", "check out", "pay", "place order", "order now", "รถเข็น", "ติดตาม", "ถูกใจ", "แชร์", "buynow", "buy now", "buy", "cart", "follow", "like", "share", "heart")
    fun isFinal(label: String) = live.isNotEmpty() && !buying(label) && label.trim() in (finals[live] ?: emptySet())
    /** 30 Dec: harmless in these jobs: Facebook and Instagram jobs open the Shopee app's product page and press its
     *  แชร์ to copy the product link (คัดลอกลิงก์), and Instagram's camera has a "โพสต์" mode tab. */
    private fun harmless(label: String, pkg: String): Boolean {
        if (buying(label)) return false
        val l = label.lowercase()
        if (platform in setOf("facebook", "instagram") && pkg == "com.shopee.th" && (l.contains("แชร์") || l.contains("share"))) return true
        if (platform == "instagram" && pkg == "com.instagram.android" && label.trim() in setOf("โพสต์", "POST", "Post")) return true
        return false
    }
    fun forbidden(label: String, pkg: String): Boolean = if (isFinal(label)) finalPressed else !harmless(label, pkg) && forbidden(label)
    fun forbidden(label: String): Boolean = if (isFinal(label)) finalPressed else
        label in always || alwaysStarts.any { label.startsWith(it) } ||
        (!practice && live.isEmpty() && (label in outsidePractice || startsOutsidePractice.any { label.startsWith(it) })) || label.lowercase().let { l -> anywhere.any { it in l } }
    fun check(label: String, pkg: String = "") {
        if (forbidden(label, pkg)) throw Refused(if (isFinal(label)) "ไม่กดปุ่ม '$label' ซ้ำในงานเดียวกัน" else "ไม่กดปุ่ม '$label' (รุ่นทดลองไม่โพสต์)")
        if (isFinal(label)) finalPresses++
    }
}
