package ai.viralflow.phone

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Path
import android.graphics.Rect
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo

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

    private val watch = android.os.Handler(android.os.Looper.getMainLooper())
    /** 30 Dec: the accessibility service stays alive when the job loop is ended (an update, the system): every
     *  2 minutes it checks the loop's heartbeat and starts it again if switched on. No web call of its own. */
    private val watchdog = object : Runnable {
        override fun run() { try { JobService.ensure(applicationContext, "ระบบหยุดไว้") } catch (e: Exception) {}; watch.postDelayed(this, 120_000) }
    }

    override fun onServiceConnected() {
        me = this; Bridge.ctx = applicationContext; onChange?.invoke()
        watch.removeCallbacks(watchdog); watch.postDelayed(watchdog, 15_000)
    }

    override fun onDestroy() { watch.removeCallbacks(watchdog); if (me === this) me = null; super.onDestroy() }
    /** 30 Dec: a short pop-up message (toast) of the app in use, such as TikTok refusing a basket. Toasts are not in the
     *  window tree, so they are kept here for a few seconds and added to the screen dump. Other apps' notifications are
     *  ignored (they are not toasts). */
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val t = event?.eventType ?: return
        if (t == AccessibilityEvent.TYPE_VIEW_CLICKED || t == AccessibilityEvent.TYPE_VIEW_LONG_CLICKED || t == AccessibilityEvent.TYPE_VIEW_TEXT_CHANGED
            || t == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
            val now = System.currentTimeMillis()
            if (now - lastOwn > 3000 && event.packageName?.toString() != packageName) lastPerson = now
            return
        }
        if (t != AccessibilityEvent.TYPE_NOTIFICATION_STATE_CHANGED) return
        if (event.className?.toString()?.contains("Toast") != true) return
        val pkg = event.packageName?.toString() ?: return
        val text = event.text.joinToString(" ").trim()
        if (text.isNotEmpty()) toast = Triple(pkg, text, System.currentTimeMillis())
    }
    override fun onInterrupt() {}
    override fun onUnbind(intent: Intent?): Boolean { me = null; onChange?.invoke(); return super.onUnbind(intent) }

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

    /** 30 Dec: every tap, swipe, click or key sent, so a job can tell for certain that nothing was pressed after a point. */
    @Volatile var actions = 0
        set(v) { field = v; lastOwn = System.currentTimeMillis() }
    /** 30 Dec: when the app itself last pressed, typed or swiped. */
    @Volatile var lastOwn = 0L
    /** 30 Dec: when a person last tapped, typed or opened a page (an event more than 3 s after the app's own press). */
    @Volatile var lastPerson = 0L

    /** "" when nothing covers (x, y); else a plain reason. Another app's window or the notification shade lying over the
     *  app in front at that point (a dropped-down message). The status and navigation bars are not counted. The
     *  covering window's own words are never returned: a notification is private. */
    fun cover(x: Int, y: Int): Cover.Result {
        // 30 Dec: an "unsure" window (owner unreadable) is read again up to 3 times, 300 ms apart: a window that is
        // only redrawing reads as its app, or not over the point, on one of them.
        var c = coverOnce(x, y)
        var n = 0
        while (c.kind == Cover.Kind.UNSURE && n++ < 3) { Thread.sleep(300); c = coverOnce(x, y) }
        return c
    }

    private val knownPkg = java.util.concurrent.ConcurrentHashMap<Int, String>()

    private fun coverOnce(x: Int, y: Int): Cover.Result {
        val ws = try { windows } catch (e: Exception) { return Cover.Result(Cover.Kind.NONE, "", null) }
        val active = rootInActiveWindow ?: return Cover.Result(Cover.Kind.NONE, "", null)
        val front = active.packageName?.toString() ?: return Cover.Result(Cover.Kind.NONE, "", null)
        val r = Rect()
        val list = ws.map { w ->
            w.getBoundsInScreen(r)
            val title = if (android.os.Build.VERSION.SDK_INT >= 24) (w.title?.toString() ?: "") else ""
            val pkg = w.root?.packageName?.toString() ?: ""
            if (pkg.isNotEmpty()) knownPkg[w.id] = pkg
            Cover.Win(pkg, w.type, w.layer, title, r.left, r.top, r.right, r.bottom, w.id)
        }
        return Cover.judge(list, front, packageName, x, y, resources.displayMetrics.heightPixels, active.windowId, knownPkg)
    }

    /** "" when nothing covers (x, y); else "COVER|reason|window" or "UNSURE|reason|window" (window: package, type,
     *  layer and bounds only, never its words). */
    fun coverAt(x: Int, y: Int): String = cover(x, y).let { if (it.kind == Cover.Kind.NONE) "" else "${it.kind}|${it.reason}|${it.window?.describe() ?: ""}" }

    private fun refuseIfCovered(x: Float, y: Float) {
        val c = cover(x.toInt(), y.toInt())
        if (c.kind == Cover.Kind.COVER) throw Guard.Refused("COVERED: ${c.reason} ไม่แตะ (รอแล้วยังไม่หาย)")
        // Unsure: ordinary buttons go on (Python has waited once); a final post button never.
        if (c.kind == Cover.Kind.UNSURE && judgeAt(x.toInt(), y.toInt()).final) throw Guard.Refused("COVERED: ${c.reason} ไม่กดปุ่มโพสต์")
    }

    fun tapNode(n: AccessibilityNodeInfo): Boolean {
        Rect().also { n.getBoundsInScreen(it) }.let { refuseIfCovered(it.exactCenterX(), it.exactCenterY()) }
        Guard.check(Guard.label(n), n.packageName?.toString() ?: "")
        var c: AccessibilityNodeInfo? = n
        while (c != null && !c.isClickable) c = c.parent
        // 30 Dec: the button that really gets the click, and everything inside it, must not be a buy button.
        c?.let { b -> subtree(b).map { Guard.label(it) }.firstOrNull { Guard.buying(it) }?.let { throw Guard.Refused("ไม่กดปุ่มที่มี '$it'") } }
        if (c != null && c != n && !Guard.isFinal(Guard.label(n))) Guard.check(Guard.label(c), c.packageName?.toString() ?: "")
        actions++
        if (c != null && c.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
        val r = Rect().also { n.getBoundsInScreen(it) }
        return tapAt(r.exactCenterX(), r.exactCenterY())
    }

    private class Wrap(val n: AccessibilityNodeInfo) : HitNode {
        private val box = Rect().also { n.getBoundsInScreen(it) }
        override val l get() = box.left; override val t get() = box.top; override val r get() = box.right; override val b get() = box.bottom
        override val order get() = if (android.os.Build.VERSION.SDK_INT >= 24) n.drawingOrder else 0
        override val clickable get() = n.isClickable
        override val visible get() = n.isVisibleToUser
        override val label get() = Guard.label(n)
        override val pkg get() = n.packageName?.toString() ?: ""
        override val cls get() = n.className?.toString() ?: ""
        override fun kids() = (0 until n.childCount).mapNotNull { n.getChild(it)?.let(::Wrap) }
    }

    /** The element that really gets a tap at (x, y), judged by the guard (Hit). */
    fun judgeAt(x: Int, y: Int): Hit.Verdict {
        val front = rootInActiveWindow?.packageName?.toString() ?: ""
        val r = Rect()
        val tops = try {
            windows.filter { it.type != AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY }
                .filter { it.getBoundsInScreen(r); r.contains(x, y) }.sortedByDescending { it.layer }.mapNotNull { it.root?.let(::Wrap) }
        } catch (e: Exception) { emptyList() }
        val every = Hit.allAt(tops, x, y)
        return Hit.judge(tops, every, x, y, front).let { v ->
            if (v.refused != null) Hit.Verdict("${v.refused} at=$x,$y", v.final, v.certain) else v
        }
    }

    @Volatile var keyboardOk = false

    /** 30 Dec (TikTok "เปลี่ยนชื่อสินค้า"): a tap meant for the app behind the keyboard would hit a key (the space bar). */
    private fun refuseOnKeyboard(x: Float, y: Float) {
        if (keyboardOk) return
        val r = Rect()
        val ime = try { windows.firstOrNull { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD } } catch (e: Exception) { null } ?: return
        ime.getBoundsInScreen(r)
        if (r.contains(x.toInt(), y.toInt())) throw Guard.Refused("KEYBOARD: จุดที่จะแตะอยู่บนคีย์บอร์ด ไม่แตะ (ต้องซ่อนคีย์บอร์ดก่อน)")
    }

    fun tapAt(x: Float, y: Float): Boolean {
        refuseOnKeyboard(x, y)
        refuseIfCovered(x, y)  // first, so a notification's words never reach a refusal message
        val v = judgeAt(x.toInt(), y.toInt())
        v.refused?.let { throw Guard.Refused(it) }
        actions++
        if (v.final) Guard.finalPresses++
        if (v.delete) Guard.deletes++
        val p = Path().apply { moveTo(x, y) }
        return dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(p, 0, 80)).build(), null, null)
    }

    fun stroke(x1: Float, y1: Float, x2: Float, y2: Float, ms: Long): Boolean {
        // A stroke that barely moves is a tap (or a long press): checked like one.
        if (kotlin.math.hypot((x2 - x1).toDouble(), (y2 - y1).toDouble()) < 40) refuseOnKeyboard(x1, y1)
        refuseIfCovered(x1, y1)  // a swipe that starts on a notification would open or dismiss it
        actions++
        if (kotlin.math.hypot((x2 - x1).toDouble(), (y2 - y1).toDouble()) < 40) {
            val v = judgeAt(x1.toInt(), y1.toInt())
            v.refused?.let { throw Guard.Refused(it) }
            if (v.final) Guard.finalPresses++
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
    /** 30 Dec: deletion jobs (a wrong automatic post). "look": find the post, open its menu, press nothing that deletes
     *  (look-only and menu-only practice). "real": also the exact ลบ / Delete inside the job's own app, at most twice
     *  (the menu row, then the confirmation), set only for a live delete job with the server's phoneLive switch. */
    @Volatile var deleting = ""
        set(v) { field = v; deletes = 0 }
    @Volatile var deletes = 0
    private val deleteWords = setOf("ลบ", "Delete", "delete")
    private val appsOf = mapOf("tiktok" to setOf("com.zhiliaoapp.musically", "com.ss.android.ugc.trill"), "shopee" to setOf("com.shopee.th"))
    fun isDelete(label: String, pkg: String) = deleting == "real" && label.trim() in deleteWords && pkg in (appsOf[platform] ?: emptySet())

    private fun harmless(label: String, pkg: String): Boolean {
        if (buying(label)) return false
        val l = label.lowercase()
        // Deletion jobs: TikTok's own-video menu sits behind its share icon ("แชร์วิดีโอ"); no composer is open there.
        if (deleting.isNotEmpty() && platform == "tiktok" && pkg in appsOf.getValue("tiktok") && (l.contains("แชร์") || l.contains("share"))
            && label.trim() !in setOf("แชร์", "Share", "แชร์เลย", "Share now") && !l.startsWith("แชร์ไปยัง") && !l.startsWith("share to")) return true
        if (isDelete(label, pkg)) return deletes < 2
        if (platform in setOf("facebook", "instagram") && pkg == "com.shopee.th" && (l.contains("แชร์") || l.contains("share"))) return true
        if (platform == "instagram" && pkg == "com.instagram.android" && label.trim() in setOf("โพสต์", "POST", "Post")) return true
        return false
    }
    /** 30 Dec: Meta AI's paid offers (its quota screen): never pressed, in any mode. */
    private val metaApps = setOf("com.facebook.stella", "com.meta.ai", "com.facebook.metaai")
    private val paidWords = listOf("อัพเกรด", "อัปเกรด", "upgrade", "subscribe", "สมัครสมาชิก", "สมัคร meta", "meta one", "premium", "ทดลองใช้ฟรี", "free trial")
    fun paid(label: String, pkg: String) = pkg in metaApps && label.lowercase().let { l -> paidWords.any { it in l } }
    fun forbidden(label: String, pkg: String): Boolean = paid(label, pkg) || (if (isFinal(label)) finalPressed else !harmless(label, pkg) && forbidden(label))
    fun forbidden(label: String): Boolean = if (isFinal(label)) finalPressed else
        label in always || alwaysStarts.any { label.startsWith(it) } ||
        (!practice && live.isEmpty() && (label in outsidePractice || startsOutsidePractice.any { label.startsWith(it) })) || label.lowercase().let { l -> anywhere.any { it in l && !(it in shareWords && explains(l)) } }
    private val shareWords = setOf("แชร์", "share")
    /** 30 Dec: a long explanation that merely mentions sharing ("คนที่คุณแชร์เนื้อหานี้ด้วยจะมองเห็น…") is not a share
     *  button. Only for the sharing words: buying, paying and the rest stay contains-matched. Anything starting with
     *  a sharing word ("แชร์เพิ่มบน…", "Share to…") and any short label stay refused. */
    private fun explains(l: String): Boolean {
        val t = l.trim()
        return t.length > 25 && shareWords.none { t.startsWith(it) } && !t.contains("share_button") && !t.contains("ปุ่มแชร์")
    }
    fun check(label: String, pkg: String = "") {
        if (forbidden(label, pkg)) throw Refused(if (isFinal(label)) "ไม่กดปุ่ม '$label' ซ้ำในงานเดียวกัน" else "ไม่กดปุ่ม '$label' (รุ่นทดลองไม่โพสต์)")
        if (isFinal(label)) finalPresses++
    }
}
