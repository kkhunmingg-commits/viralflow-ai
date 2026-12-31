package ai.viralflow.phone

import android.accessibilityservice.AccessibilityService
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.MediaStore
import android.view.Display
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** What phone_agent.py (run by Chaquopy) asks the phone to do. Every call comes from Python on a worker thread. */
object Bridge {
    @Volatile lateinit var ctx: Context
    private val svc get() = VfAccessibility.me ?: VfAccessibility.waitFor() ?: throw IllegalStateException("ผู้ช่วยกดหน้าจอของ ViralFlow Phone ไม่ทำงาน (ถ้าเสียบสายใช้ระบบคอมอยู่ ให้ถอดก่อน)")
    private val main = Handler(Looper.getMainLooper())

    /** The whole screen, status and navigation bars included (30 Dec: displayMetrics gave 2208 on a 2340 screen). */
    @JvmStatic fun size(): IntArray = android.util.DisplayMetrics().also {
        @Suppress("DEPRECATION") (ctx.getSystemService(Context.WINDOW_SERVICE) as android.view.WindowManager).defaultDisplay.getRealMetrics(it)
    }.let { intArrayOf(it.widthPixels, it.heightPixels) }

    @JvmStatic fun tap(x: Int, y: Int): Boolean = svc.tapAt(x.toFloat(), y.toFloat()).also { Thread.sleep(250) }

    @JvmStatic fun swipe(x1: Int, y1: Int, x2: Int, y2: Int, ms: Int): Boolean = svc.stroke(x1.toFloat(), y1.toFloat(), x2.toFloat(), y2.toFloat(), ms.toLong())

    @JvmStatic fun coverAt(x: Int, y: Int): String = svc.coverAt(x, y)
    @JvmStatic fun actions(): Int = svc.actions
    /** 30 Dec: a person touched the phone (tap, typing or a new page, not the app's own) after this time. Unknown: true. */
    @JvmStatic fun touchedSince(ms: Long): Boolean = VfAccessibility.me?.let { it.lastPerson > ms } ?: true

    @JvmStatic fun key(name: String): Boolean = run { svc.actions++ }.let { when (name) {
        "back" -> svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
        "home" -> svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_HOME)
        "recent", "app_switch" -> svc.performGlobalAction(AccessibilityService.GLOBAL_ACTION_RECENTS)
        "enter", "search" -> focused()?.let {
            if (Build.VERSION.SDK_INT >= 30) it.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id) else false
        } ?: false
        "wakeup", "power" -> { wake(); true }
        else -> false
    } }

    private fun focused(): AccessibilityNodeInfo? =
        svc.rootInActiveWindow?.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: svc.nodes().firstOrNull { it.isFocused && it.isEditable }

    /** send_keys: types into the box that has the focus (clear=false adds to what is there). Thai works. */
    @JvmStatic fun typeText(text: String, clear: Boolean): Boolean {
        val box = focused() ?: return false
        val now = if (clear) "" else (box.text?.toString() ?: "").let { if (box.isShowingHintText) "" else it }
        return svc.type(box, now + text)
    }

    @JvmStatic fun startApp(pkg: String, stop: Boolean): Boolean {
        val i = ctx.packageManager.getLaunchIntentForPackage(pkg) ?: return false
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or if (stop) Intent.FLAG_ACTIVITY_CLEAR_TASK else 0)
        ctx.startActivity(i); return true
    }

    @JvmStatic fun viewUrl(link: String, pkg: String) {
        val i = Intent(Intent.ACTION_VIEW, Uri.parse(link)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (pkg.isNotEmpty()) i.setPackage(pkg)
        ctx.startActivity(i)
    }

    @JvmStatic fun currentPackage(): String = svc.rootInActiveWindow?.packageName?.toString() ?: ""

    @JvmStatic fun installedApps(): Array<String> =
        ctx.packageManager.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0).map { it.activityInfo.packageName }.distinct().toTypedArray()

    @JvmStatic fun screenOn(): Boolean = (ctx.getSystemService(Context.POWER_SERVICE) as PowerManager).isInteractive

    private var awake: PowerManager.WakeLock? = null

    /** 30 Dec (cable-free): the screen is turned on and kept on for the whole job (released by stayAwake(false)), and a
     *  swipe-only lock screen is swiped away. A PIN or pattern can't be opened by an app: then the job stops and says so. */
    @Suppress("DEPRECATION")
    @JvmStatic fun wake() {
        val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
        if (awake?.isHeld != true) awake = pm.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP, "vf:wake").apply { acquire(25 * 60_000L) }
        val kg = ctx.getSystemService(Context.KEYGUARD_SERVICE) as android.app.KeyguardManager
        if (kg.isKeyguardLocked) {
            if (kg.isKeyguardSecure) throw IllegalStateException("มือถือล็อกด้วยรหัส/ลาย แอปปลดเองไม่ได้: ตั้งล็อกหน้าจอเป็น \"ปัด\" หรือ \"ไม่มี\"")
            Thread.sleep(800)
            val (w, h) = size().let { it[0] to it[1] }
            svc.stroke(w / 2f, h * 0.85f, w / 2f, h * 0.25f, 350); Thread.sleep(1200)
        }
    }

    @JvmStatic fun stayAwake(on: Boolean) { if (!on) { awake?.let { if (it.isHeld) it.release() }; awake = null } }

    @Volatile private var jobLock: PowerManager.WakeLock? = null
    /** 30 Dec: a fresh 25 minutes for each job (screen and processor), not one for the whole round. */
    @JvmStatic fun jobAwake(on: Boolean) {
        jobLock?.let { if (it.isHeld) it.release() }; jobLock = null
        if (!on) return
        val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
        jobLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "vf:job").apply { acquire(25 * 60_000L) }
        awake?.let { if (it.isHeld) it.release() }
        awake = pm.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP, "vf:wake").apply { acquire(25 * 60_000L) }
    }

    /** 30 Dec: the battery level in percent, or -1 when unknown. */
    @JvmStatic fun battery(): Int {
        val i = ctx.registerReceiver(null, android.content.IntentFilter(android.content.Intent.ACTION_BATTERY_CHANGED)) ?: return -1
        val l = i.getIntExtra(android.os.BatteryManager.EXTRA_LEVEL, -1); val sc = i.getIntExtra(android.os.BatteryManager.EXTRA_SCALE, -1)
        return if (l < 0 || sc <= 0) -1 else l * 100 / sc
    }
    /** "battery", "usb", "ac" or "wireless": what the phone is on now. */
    @JvmStatic fun power(): String {
        val i = ctx.registerReceiver(null, android.content.IntentFilter(android.content.Intent.ACTION_BATTERY_CHANGED)) ?: return "?"
        return when (i.getIntExtra(android.os.BatteryManager.EXTRA_PLUGGED, 0)) {
            android.os.BatteryManager.BATTERY_PLUGGED_USB -> "usb"; android.os.BatteryManager.BATTERY_PLUGGED_AC -> "ac"
            android.os.BatteryManager.BATTERY_PLUGGED_WIRELESS -> "wireless"; 0 -> "battery"; else -> "power"
        }
    }

    /** Test switch: take clip and practice jobs only once the phone runs on battery (survives restarts). */
    @JvmStatic fun nightTest(): Boolean = Switches.nightTest(ctx)
    @JvmStatic fun night(): Boolean = Switches.night()
    @JvmStatic fun pcBusy(): Boolean = Switches.pcBusy(ctx)
    @JvmStatic fun unplugOnly(): Boolean = ctx.getSharedPreferences("vf", Context.MODE_PRIVATE).getBoolean("unplugOnly", false)
    @JvmStatic fun setUnplugOnly(on: Boolean) { ctx.getSharedPreferences("vf", Context.MODE_PRIVATE).edit().putBoolean("unplugOnly", on).apply() }

    @JvmStatic fun keyboardShown(): Boolean = svc.windows.any { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }

    /** 30 Dec: the keyboard's box [l,t,r,b] and package, or an empty array when it isn't up. */
    @JvmStatic fun keyboardRect(): Array<String> {
        val w = svc.windows.firstOrNull { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD } ?: return arrayOf()
        val r = Rect().also { w.getBoundsInScreen(it) }
        return arrayOf(r.left.toString(), r.top.toString(), r.right.toString(), r.bottom.toString(), w.root?.packageName?.toString() ?: "")
    }

    /** A tap meant for the keyboard itself (a step that presses one of its keys). */
    @JvmStatic fun tapKeyboard(x: Int, y: Int): Boolean { svc.keyboardOk = true; return try { tap(x, y) } finally { svc.keyboardOk = false } }

    @JvmStatic fun isPractice(): Boolean = Guard.practice
    @JvmStatic fun showTestNotice() = TestNotice.showNow(ctx)
    /** The test page's "before the next top tap" option: kept (also across restarts and updates) until it has been
     *  shown once in a practice job. */
    fun armNotice(c: Context) { c.getSharedPreferences("vf", Context.MODE_PRIVATE).edit().putBoolean("noticeArmed", true).apply() }
    @JvmStatic fun noticeArmed(): Boolean = ctx.getSharedPreferences("vf", Context.MODE_PRIVATE).getBoolean("noticeArmed", false)
    @JvmStatic fun takeNoticeArm(): Boolean {
        val p = ctx.getSharedPreferences("vf", Context.MODE_PRIVATE)
        if (!p.getBoolean("noticeArmed", false)) return false
        p.edit().putBoolean("noticeArmed", false).apply(); return true
    }

    @JvmStatic fun deviceInfo(): Array<String> = arrayOf(Build.MANUFACTURER, Build.MODEL, Build.VERSION.SDK_INT.toString(), Build.VERSION.RELEASE)

    /** A web clip job: the job's own photo and prompt, word for word. Returns [clip, sheet, seconds, width, height]. */
    @JvmStatic fun metaClip(prompt: String, photoUrl: String, say: Agent.Say): Array<String> {
        val t = MetaClipTest(ctx) { say.say(it) }
        t.run(prompt, t.photoFrom(photoUrl), exact = true)
        val raw = t.copyNewestVideo(t.lastStarted)
        say.say("ตัด 0.75 วินาทีแรก (ภาพโปสเตอร์ร้าน) ออก")
        val clip = ClipTrim.trim(ctx, raw, File(ctx.cacheDir, "meta-clip-trimmed.mp4")).also { raw.delete() }
        ClipTrim.storedSize(clip).let { (w, h, r) -> say.say("ขนาดที่เก็บจริง: ${w}x$h หมุน $r") }
        prefs().edit().putInt("metaMade", metaMade() + 1).apply()
        return arrayOf(clip.path, *t.clipSheet(clip), File(ctx.cacheDir, "share/vf-product.jpg").path)
    }

    private fun prefs() = ctx.getSharedPreferences("vf", Context.MODE_PRIVATE)
    /** 30 Dec: clips Meta AI made since its quota last came back. */
    @JvmStatic fun metaMade(): Int = prefs().getInt("metaMade", 0)
    /** Meta AI's media quota used up: no clip job until this day (yyyy-MM-dd; "" = for 24 h from now). */
    @JvmStatic fun setMetaQuota(until: String) {
        val day = until.ifEmpty { java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(java.util.Date(System.currentTimeMillis() + 86_400_000L)) }
        prefs().edit().putString("metaQuotaUntil", day).putInt("metaMadeLast", metaMade()).putInt("metaMade", 0).apply()
    }
    /** The day Meta AI's quota comes back while it is still used up, else "". */
    @JvmStatic fun metaQuota(): String {
        val d = prefs().getString("metaQuotaUntil", "") ?: ""
        val today = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(java.util.Date())
        return if (d.isNotEmpty() && today < d) d else ""
    }
    /** 30 Dec (keepClip): the frames sheet of a clip made elsewhere: [sheet path, seconds, width, height]. */
    @JvmStatic fun clipSheet(path: String): Array<String> = MetaClipTest(ctx) {}.clipSheet(File(path))
    /** 30 Dec (keepClip): the shop photo from its https link, as the check uses it. */
    @JvmStatic fun shopPhoto(url: String): String = MetaClipTest(ctx) {}.photoFrom(url).path
    /** 31 Dec (central update, off by default): the switch, and marking a copy bad. */
    @JvmStatic fun agentUpdates(): Boolean = AgentUpdate.enabled(ctx)
    @JvmStatic fun agentCheck(bundledRev: Int, say: Agent.Say) {
        val code = ctx.packageManager.getPackageInfo(ctx.packageName, 0).let { if (Build.VERSION.SDK_INT >= 28) it.longVersionCode.toInt() else @Suppress("DEPRECATION") it.versionCode }
        AgentUpdate.check(ctx, code, bundledRev) { say.say(it) }
    }
    @JvmStatic fun agentMarkBad(key: String) = AgentUpdate.markBad(ctx, key)
    @JvmStatic fun agentBad(key: String): Boolean = key in (ctx.getSharedPreferences("vf", Context.MODE_PRIVATE).getStringSet("agentBad", emptySet()) ?: emptySet())
    @JvmStatic fun productCheck(question: String, sheet: String, photo: String, say: Agent.Say): String =
        MetaClipTest(ctx) { say.say(it) }.productCheck(question, sheet, photo)
    @JvmStatic fun setPractice(on: Boolean) { Guard.practice = on }
    @JvmStatic fun setLive(platform: String) { Guard.live = platform }
    @JvmStatic fun setPlatform(platform: String) { Guard.platform = platform }
    @JvmStatic fun setDeleting(mode: String) { Guard.deleting = mode }
    @JvmStatic fun deletes(): Int = Guard.deletes
    @JvmStatic fun finalPresses(): Int = Guard.finalPresses
    @JvmStatic fun filesDir(): String = ctx.filesDir.path
    @JvmStatic fun tempPath(name: String): String = File(ctx.cacheDir, name).path

    @JvmStatic fun getClipboard(): String {
        val latch = CountDownLatch(1); var text = ""
        main.post { try { text = (ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).primaryClip?.getItemAt(0)?.coerceToText(ctx)?.toString() ?: "" } finally { latch.countDown() } }
        latch.await(3, TimeUnit.SECONDS); return text
    }

    @Volatile private var lastClip = ""

    /** KEYCODE_PASTE (279): what phone_agent last put on the clipboard is added to the focused box. Taken from the app's
     *  own copy, since Android may refuse a background read of the clipboard. */
    @JvmStatic fun paste(): Boolean {
        val box = focused() ?: return false
        val now = (box.text?.toString() ?: "").let { if (box.isShowingHintText) "" else it }
        return svc.type(box, now + lastClip)
    }

    @JvmStatic fun setClipboard(text: String) {
        lastClip = text
        main.post { (ctx.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(ClipData.newPlainText("vf", text)) }
        Thread.sleep(300)
    }

    /** The screen as a PNG (Android 11+). */
    /** 30 Dec: the screen picture at the display's real size. Android allows one about every second: a picture asked
     *  for too soon is taken again after the wait (up to 4 tries), never left blank. */
    @JvmStatic fun screenshot(path: String): Boolean {
        if (Build.VERSION.SDK_INT < 30) { shotErrors = "android<11"; return false }
        val codes = ArrayList<Int>()
        repeat(4) {
            // spaced at least 1.1 s from the last picture, so Android doesn't refuse it as too soon
            val wait = lastShot + 1100 - System.currentTimeMillis()
            if (wait > 0) Thread.sleep(wait)
            val code = screenshotOnce(path); lastShot = System.currentTimeMillis()
            if (code != 0) codes.add(code)
            shotErrors = codes.joinToString(",")
            when (code) {
                0 -> return true
                AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT, -1 -> Thread.sleep(1100)
                else -> { if (code == AccessibilityService.ERROR_TAKE_SCREENSHOT_INTERNAL_ERROR) Thread.sleep(600) else return false }
            }
        }
        return false
    }

    @Volatile private var lastShot = 0L
    /** Android's failure codes of the last picture's tries (1 internal, 2 no access, 3 too soon, 4 bad display, -1 no answer). */
    @Volatile var shotErrors = ""
    @JvmStatic fun shotErrors(): String = shotErrors

    /** 0 = saved; else Android's failure code (-1 = no answer within 5 s or no picture). */
    private fun screenshotOnce(path: String): Int {
        if (Build.VERSION.SDK_INT < 30) return -2
        val latch = CountDownLatch(1); var ok = false; var fail = -1
        svc.takeScreenshot(Display.DEFAULT_DISPLAY, ctx.mainExecutor, object : AccessibilityService.TakeScreenshotCallback {
            override fun onSuccess(s: AccessibilityService.ScreenshotResult) {
                try {
                    val hw = Bitmap.wrapHardwareBuffer(s.hardwareBuffer, s.colorSpace)
                    val bmp = hw?.copy(Bitmap.Config.ARGB_8888, false)
                    s.hardwareBuffer.close()
                    FileOutputStream(path).use { bmp?.compress(Bitmap.CompressFormat.PNG, 100, it) }
                    ok = bmp != null
                } finally { latch.countDown() }
            }
            override fun onFailure(code: Int) { fail = code; latch.countDown() }
        })
        latch.await(5, TimeUnit.SECONDS); return if (ok) 0 else fail
    }

    /** The screen as uiautomator's XML, so phone_agent reads it as it does on the laptop. */
    private fun it_is_keyboard(r: AccessibilityNodeInfo): Boolean =
        svc.windows.any { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD && it.root?.packageName == r.packageName }

    /** 30 Dec: some notices (TikTok's "สินค้าไม่พร้อมจำหน่าย") were dumped with no words though the picture shows them.
     *  Read again after a short wait with every window (except the status bar); if the app in front still shows no words,
     *  the dump says so: <hierarchy vf-no-words="1"> and a node resource-id="vf:no-words", so phone_agent never takes an
     *  empty dump for an empty screen. */
    @JvmStatic fun dumpXml(): String {
        val first = dumpXmlOnce(false)
        // 30 Dec (IG "คลิป Reels ใหม่"): words only from y=1551 down while the preview and caption box were on screen.
        // When the top third of the screen has no words, read again the fuller way and keep the read with more words.
        val third = size()[1] / 3
        if (hasWords(first) && wordsTop(first) < third) return first
        Thread.sleep(if (hasWords(first)) 400 else 1500)
        val second = dumpXmlOnce(true)
        if (hasWords(first) && wordCount(first) >= wordCount(second)) return first
        if (hasWords(second)) return second
        return second.replaceFirst("<hierarchy rotation=\"0\">", "<hierarchy rotation=\"0\" vf-no-words=\"1\">")
            .replace("</hierarchy>", "<node index=\"0\" text=\"\" resource-id=\"vf:no-words\" class=\"vf.NoWords\" package=\"${svc.rootInActiveWindow?.packageName ?: ""}\" content-desc=\"\" checkable=\"false\" checked=\"false\" clickable=\"false\" enabled=\"true\" focusable=\"false\" focused=\"false\" scrollable=\"false\" long-clickable=\"false\" password=\"false\" selected=\"false\" bounds=\"[0,0][0,0]\"></node>\n</hierarchy>")
    }

    private val wordNode = Regex("<node [^>]*?(?:text|content-desc)=\"[^\"]*\\p{L}[^>]*bounds=\"\\[\\d+,(\\d+)\\]")
    private fun wordsTop(xml: String): Int = wordNode.findAll(xml).minOfOrNull { it.groupValues[1].toInt() } ?: Int.MAX_VALUE
    private fun wordCount(xml: String): Int = wordNode.findAll(xml).count()
    private fun hasWords(xml: String): Boolean = Regex("(?:text|content-desc)=\"[^\"]*\\p{L}[^\"]*\"").containsMatchIn(xml)

    private fun dumpXmlOnce(everyWindow: Boolean): String {
        val sb = StringBuilder("<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>\n<hierarchy rotation=\"0\">\n")
        // 30 Dec: the app in use, its pop-ups, the keyboard and system dialogs only. The status bar and notification
        // shade (systemui) and other apps' floating windows are left out, so their text never reaches notes on the web.
        val front = svc.rootInActiveWindow?.packageName?.toString()
        val roots = svc.windows.filter { it.type != AccessibilityWindowInfo.TYPE_ACCESSIBILITY_OVERLAY }.mapNotNull { it.root }
            .filter { r -> val p = r.packageName?.toString() ?: ""; p != "com.android.systemui" && (everyWindow || p == front || p == "android" || p == ctx.packageName || it_is_keyboard(r)) }
            .ifEmpty { listOfNotNull(svc.rootInActiveWindow) }
        val screenH = size()[1]
        var count = 0
        fun esc(s: CharSequence?) = (s ?: "").toString().replace("&", "&amp;").replace("\"", "&quot;").replace("<", "&lt;").replace(">", "&gt;").replace("\n", "&#10;")
        fun walk(n: AccessibilityNodeInfo, i: Int) {
            if (count++ > 6000) return
            val r = Rect().also { n.getBoundsInScreen(it) }
            // 30 Dec: Shopee keeps the next video's items below the screen (top larger than bottom). uiautomator leaves them out too.
            // Second read: nodes Android marks not visible are kept when they lie on the screen (some notices are).
            val skip = r.top >= r.bottom || r.left >= r.right ||
                (!n.isVisibleToUser && (!everyWindow || r.bottom <= 0 || r.top >= screenH || r.right <= 0))
            if (skip) {
                // 30 Dec (IG): a container with odd bounds or marked not visible used to drop everything inside it,
                // the caption box included. The node itself is left out, its children are still read one by one.
                for (c in 0 until n.childCount) n.getChild(c)?.let { walk(it, c) }
                return
            }
            sb.append("<node index=\"$i\" text=\"${esc(if (n.isShowingHintText) "" else n.text)}\" resource-id=\"${esc(n.viewIdResourceName)}\" class=\"${esc(n.className)}\" package=\"${esc(n.packageName)}\" ")
              .append("content-desc=\"${esc(n.contentDescription)}\" checkable=\"${n.isCheckable}\" checked=\"${n.isChecked}\" clickable=\"${n.isClickable}\" enabled=\"${n.isEnabled}\" ")
              .append("focusable=\"${n.isFocusable}\" focused=\"${n.isFocused}\" scrollable=\"${n.isScrollable}\" long-clickable=\"${n.isLongClickable}\" password=\"${n.isPassword}\" ")
              .append("visible-to-user=\"${n.isVisibleToUser}\" selected=\"${n.isSelected}\" bounds=\"[${r.left},${r.top}][${r.right},${r.bottom}]\">")
            for (c in 0 until n.childCount) n.getChild(c)?.let { walk(it, c) }
            sb.append("</node>\n")
        }
        roots.forEachIndexed { i, r -> walk(r, i) }
        VfAccessibility.toast?.let { (pkg, text, at) ->
            if (pkg == front && System.currentTimeMillis() - at < 6000) {
                val (w, h) = size().let { it[0] to it[1] }
                sb.append("<node index=\"0\" text=\"${esc(text)}\" resource-id=\"vf:toast\" class=\"android.widget.Toast\" package=\"${esc(pkg)}\" content-desc=\"\" ")
                  .append("checkable=\"false\" checked=\"false\" clickable=\"false\" enabled=\"true\" focusable=\"false\" focused=\"false\" scrollable=\"false\" long-clickable=\"false\" password=\"false\" ")
                  .append("selected=\"false\" bounds=\"[${w / 8},${h * 3 / 4}][${w * 7 / 8},${h * 3 / 4 + 120}]\"></node>\n")
            }
        }
        return sb.append("</hierarchy>").toString()
    }

    // ---------------------------------------------------------------- the gallery (what adb push/pull/find did)
    @JvmStatic fun saveVideoToGallery(local: String, name: String): String {
        val v = ContentValues().apply {
            put(MediaStore.Video.Media.DISPLAY_NAME, name); put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
            if (Build.VERSION.SDK_INT >= 29) put(MediaStore.Video.Media.RELATIVE_PATH, Environment.DIRECTORY_DCIM + "/ViralFlow")
        }
        val uri = ctx.contentResolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, v) ?: throw IllegalStateException("gallery refused the clip")
        ctx.contentResolver.openOutputStream(uri)!!.use { o -> File(local).inputStream().use { it.copyTo(o) } }
        return "/sdcard/DCIM/ViralFlow/$name"
    }

    /** Removes the clips this app put in DCIM/ViralFlow (all of them, or those older than `olderMin` minutes). */
    @JvmStatic fun deleteOurVideos(olderMin: Int): Int {
        val before = System.currentTimeMillis() / 1000 - olderMin * 60L
        return try {
            ctx.contentResolver.delete(MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                "${MediaStore.Video.Media.DISPLAY_NAME} LIKE 'vf\\_%' ESCAPE '\\' AND ${MediaStore.Video.Media.DATE_ADDED} <= ?", arrayOf(before.toString()))
        } catch (e: Exception) { 0 }
    }

    /** 30 Dec (rule): the app never reads or shares a customer's own photos or videos, only what Meta AI saved for a job
     *  or what the app itself made. On Android 10+ MediaStore says which app saved each file. */
    val META = listOf("com.facebook.stella", "com.meta.ai", "com.facebook.metaai")
    fun ownedBy(pkgs: List<String>): String =
        if (Build.VERSION.SDK_INT >= 29) " AND ${MediaStore.MediaColumns.OWNER_PACKAGE_NAME} IN (${pkgs.joinToString { "'$it'" }})" else ""
    val metaOnly get() = ownedBy(META)

    @JvmStatic fun newestVideoSince(epoch: Int): String {
        val cols = arrayOf(MediaStore.Video.Media._ID)
        return ctx.contentResolver.query(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, cols, "${MediaStore.Video.Media.DATE_ADDED} >= ?$metaOnly",
            arrayOf(epoch.toString()), "${MediaStore.Video.Media.DATE_ADDED} DESC")?.use { c ->
            if (c.moveToFirst()) ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, c.getLong(0)).toString() else ""
        } ?: ""
    }

    @JvmStatic fun copyMedia(from: String, to: String): Boolean = try {
        if (from.startsWith("content://")) {
            val owner = if (Build.VERSION.SDK_INT >= 29) ctx.contentResolver.query(Uri.parse(from), arrayOf(MediaStore.MediaColumns.OWNER_PACKAGE_NAME), null, null, null)
                ?.use { c -> if (c.moveToFirst()) c.getString(0) else null } else META[0]
            require(owner in META || owner == ctx.packageName) { "not a Meta AI or ViralFlow file" }
        } else {
            val p = File(from).canonicalPath
            require(listOf(ctx.filesDir, ctx.cacheDir).any { p.startsWith(it.canonicalPath) } || p.contains("/DCIM/ViralFlow/")) { "not our file" }
        }
        val input = if (from.startsWith("content://")) ctx.contentResolver.openInputStream(Uri.parse(from)) else File(from).inputStream()
        File(to).parentFile?.mkdirs()
        input!!.use { i -> FileOutputStream(to).use { i.copyTo(it) } }; true
    } catch (e: Exception) { false }
}
