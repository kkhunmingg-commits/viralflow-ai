package ai.viralflow.phone

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.view.accessibility.AccessibilityNodeInfo
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Proof step 1 (29 Dec): make one clip in the Meta AI app, save it to the phone, post nothing. Mirrors phone_agent meta-clip. */
class MetaClipTest(private val ctx: Context, private val say: (String) -> Unit) {
    private val metaPackages = listOf("com.facebook.stella", "com.meta.ai", "com.facebook.metaai")
    private val svc get() = VfAccessibility.me ?: VfAccessibility.waitFor() ?: throw IllegalStateException("ผู้ช่วยกดหน้าจอไม่ทำงาน: ถ้ามือถือเสียบสายใช้ระบบคอมอยู่ ให้ถอดสายหรือปิดระบบคอมก่อน แล้วปิด-เปิดสวิตช์ในการช่วยเหลือพิเศษอีกครั้ง")
    private val w get() = Bridge.size()[0]
    private val h get() = Bridge.size()[1]

    private fun find(labels: List<String>, contains: Boolean = false): AccessibilityNodeInfo? =
        svc.nodes().firstOrNull { n -> val l = Guard.label(n); l.isNotEmpty() && labels.any { if (contains) l.contains(it) else l == it } }

    private fun waitFor(ms: Long, step: Long = 700, test: () -> AccessibilityNodeInfo?): AccessibilityNodeInfo? {
        val end = System.currentTimeMillis() + ms
        while (System.currentTimeMillis() < end) { test()?.let { return it }; Thread.sleep(step) }
        return null
    }

    /** 30 Dec: Meta AI's media quota used up: the screen is saved, nothing on it is pressed (never อัพเกรด or a
     *  subscription), the app leaves with Back, and MetaQuota.Hit carries the date it comes back. */
    private fun quotaCheck(ns: List<AccessibilityNodeInfo>) {
        val texts = ns.map { Guard.label(it) }.filter { it.isNotEmpty() }
        val w = MetaQuota.words(texts) ?: return
        val until = MetaQuota.until(texts)
        saveDump("meta-quota")
        say("⚠️ Meta AI แจ้งว่าโควต้าสร้างวิดีโอหมด" + (if (until.isNotEmpty()) " ใช้ได้อีกครั้ง $until" else " (ไม่บอกวันที่)") + " · ไม่กดอัพเกรดหรือสมัครอะไร")
        svc.back(); pause(); svc.back()
        throw MetaQuota.Hit(until, w.take(200))
    }

    private fun pause(lo: Long = 900, hi: Long = 1800) = Thread.sleep(lo + (Math.random() * (hi - lo)).toLong())

    private fun fail(step: String, msg: String): Nothing {
        val file = saveDump("meta-$step")
        throw IllegalStateException("$msg (บันทึกหน้าจอไว้ที่ $file)")
    }

    fun saveDump(name: String): String {
        val text = try { svc.dump() } catch (e: Exception) { "dump failed: $e" }
        val fname = "vf-$name-${SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US).format(Date())}.txt"
        return try {
            if (Build.VERSION.SDK_INT >= 29) {
                val v = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, fname); put(MediaStore.Downloads.MIME_TYPE, "text/plain")
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/ViralFlow")
                }
                val uri = ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v)!!
                ctx.contentResolver.openOutputStream(uri)!!.use { it.write(text.toByteArray()) }
                "Download/ViralFlow/$fname"
            } else {
                val f = File(ctx.getExternalFilesDir(null), fname); f.writeText(text); f.path
            }
        } catch (e: Exception) { "(save failed: $e)" }
    }

    private fun newestVideoSince(sec: Long): String? {
        val cols = arrayOf(MediaStore.Video.Media.DISPLAY_NAME, MediaStore.Video.Media.DATE_ADDED)
        return try {
            ctx.contentResolver.query(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, cols, "${MediaStore.Video.Media.DATE_ADDED} >= ?${Bridge.metaOnly}",
                arrayOf(sec.toString()), "${MediaStore.Video.Media.DATE_ADDED} DESC")?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
        } catch (e: SecurityException) { "(no permission to look at videos)" }
    }

    /** The product photo: downloaded from an https link (at most 10 MB), or the stand-in mug when the link is empty. */
    fun photoFrom(link: String): File {
        val l = link.trim()
        if (l.isEmpty()) return samplePhoto()
        require(l.startsWith("https://")) { "ลิงก์รูปต้องขึ้นต้นด้วย https://" }
        val f = File(File(ctx.cacheDir, "share").apply { mkdirs() }, "vf-product.jpg")
        val c = java.net.URL(l).openConnection().apply { connectTimeout = 20000; readTimeout = 30000 }
        c.getInputStream().use { i -> f.outputStream().use { o ->
            val buf = ByteArray(65536); var n = 0L
            while (true) { val k = i.read(buf); if (k < 0) break; n += k; require(n <= 10_000_000) { "รูปใหญ่เกิน 10 MB" }; o.write(buf, 0, k) }
        } }
        // A shop's own picture can be large: shrink it to at most 1600 px on the long side.
        val o = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
        android.graphics.BitmapFactory.decodeFile(f.path, o)
        require(o.outWidth > 0) { "ลิงก์นี้ไม่ใช่รูป" }
        var sample = 1; while (maxOf(o.outWidth, o.outHeight) / (sample * 2) >= 1600) sample *= 2
        val bmp = android.graphics.BitmapFactory.decodeFile(f.path, android.graphics.BitmapFactory.Options().apply { inSampleSize = sample })
        val scale = minOf(1f, 1600f / maxOf(bmp.width, bmp.height))
        val out = if (scale < 1f) android.graphics.Bitmap.createScaledBitmap(bmp, (bmp.width * scale).toInt(), (bmp.height * scale).toInt(), true) else bmp
        f.outputStream().use { out.compress(android.graphics.Bitmap.CompressFormat.JPEG, 90, it) }
        say("ได้รูปสินค้าแล้ว (${f.length() / 1024} KB)")
        return f
    }

    /** 30 Dec: the central product check on the phone. Picture 1 the clip's sheet, picture 2 the shop photo, the server's
     *  question word for word; returns Meta's whole answer, or "" when none came (the clip then stays unchecked). */
    fun productCheck(question0: String, sheetPath: String, photoPath: String): String {
        val question = CheckAnswer.clean(question0)  // 30 Dec: no Markdown marks (Meta AI shows **x** as bold, stars gone)
        val pkg = metaPackages.firstOrNull { ctx.packageManager.getLaunchIntentForPackage(it) != null }
            ?: throw IllegalStateException("ไม่พบแอป Meta AI ในมือถือ")
        // 30 Dec: Meta AI takes one picture per share, so one joined picture: the clip's frames on top (CLIP), the shop
        // photo below (SHOP PHOTO). The server sends the question written for this layout.
        val joined = joinForCheck(File(sheetPath), File(photoPath))
        sharePhoto(pkg, joined)
        say("ตรวจสินค้า: แชร์ภาพรวม (คลิปบน รูปร้านล่าง) ให้ Meta AI แล้ว")
        val box = waitFor(15000) { svc.nodes().firstOrNull { it.className?.contains("EditText") == true } } ?: fail("check-input", "หาช่องพิมพ์ไม่เจอ")
        svc.tapNode(box); pause()
        if (!svc.type(box, question)) fail("check-type", "พิมพ์คำถามไม่ได้")
        pause()
        val before = svc.nodes().map { Guard.label(it) }.toSet()
        val send = waitFor(6000) { find(listOf("ส่ง", "Send")) } ?: fail("check-send", "หาปุ่มส่งไม่เจอ")
        svc.tapNode(send)
        say("ส่งคำถามแล้ว รอคำตอบ (สูงสุด 3 นาที)")
        // 30 Dec: only Meta AI's answer, never our question (it holds RESULT- itself, is long, can scroll off or be
        // folded): see CheckAnswer. Done when the RESULT- answer has stayed the same for 3 reads (9 s). No answer in 3
        // minutes: asked once more; still none: "" (the job reports no answer, never UNSURE).
        fun waitAnswer(ms: Long): String {
            var answer = ""; var same = 0; var seen = ""
            val end = System.currentTimeMillis() + ms
            while (System.currentTimeMillis() < end) {
                Thread.sleep(3000)
                val ns = svc.nodes()
                val fresh = ns.map { Guard.label(it) }.filter { it.length > 8 && it !in before }.distinct()
                val now = CheckAnswer.pick(withBottoms(ns, before), question)
                if (now.isEmpty()) { CheckAnswer.partial(fresh, question).let { if (it.isNotEmpty() && it != seen) { seen = it } }; same = 0; answer = ""; continue }
                if (now == answer) same++ else same = 0
                answer = now
                if (same >= 2) return answer
            }
            return answer
        }
        var answer = waitAnswer(180_000)
        if (answer.isEmpty()) {
            say("ยังไม่เห็นคำตอบของ Meta AI (มีแต่คำถามของเรา) ถามอีกครั้ง")
            val box2 = svc.nodes().firstOrNull { it.className?.contains("EditText") == true }
            val again = "Please answer the question above now: the RESULT- line and the one short reason line. Do not make a picture or a video."
            if (box2 != null) {
                svc.tapNode(box2); pause()
                if (svc.type(box2, again)) {
                    pause()
                    val before2 = svc.nodes().map { Guard.label(it) }
                    find(listOf("ส่ง", "Send"))?.let { svc.tapNode(it) }
                    val q2 = question + "\n" + again
                    val end2 = System.currentTimeMillis() + 120_000; var same = 0; var last = ""
                    while (System.currentTimeMillis() < end2) {
                        Thread.sleep(3000)
                        val now = CheckAnswer.pick(withBottoms(svc.nodes(), before + before2), q2)
                        if (now.isNotEmpty() && now == last) same++ else same = 0
                        last = now
                        if (now.isNotEmpty() && same >= 2) { answer = now; break }
                    }
                }
            }
        }
        saveDump("meta-check")
        svc.back(); pause(); svc.back()
        say(if (answer.isEmpty()) "Meta AI ไม่ตอบ (ถามซ้ำแล้ว 1 ครั้ง)" else "ได้คำตอบแล้ว (${answer.length} ตัวอักษร)")
        return answer.take(8000)
    }

    /** New texts on screen with their bottom edge (for "the lowest on the screen"). */
    private fun withBottoms(ns: List<android.view.accessibility.AccessibilityNodeInfo>, before: Collection<String>): List<Pair<String, Int>> {
        val r = android.graphics.Rect()
        return ns.mapNotNull { n -> Guard.label(n).takeIf { it.length > 8 && it !in before }?.let { n.getBoundsInScreen(r); it to r.bottom } }.distinctBy { it.first }
    }

    fun joinForCheck(sheet: File, photo: File): File {
        val a = android.graphics.BitmapFactory.decodeFile(sheet.path) ?: throw IllegalStateException("อ่านภาพคลิปไม่ได้")
        val b0 = android.graphics.BitmapFactory.decodeFile(photo.path) ?: throw IllegalStateException("อ่านรูปร้านไม่ได้")
        val w = a.width; val bh = b0.height * w / b0.width
        val b = android.graphics.Bitmap.createScaledBitmap(b0, w, bh, true)
        val band = 70
        val out = android.graphics.Bitmap.createBitmap(w, band + a.height + band + bh, android.graphics.Bitmap.Config.RGB_565)
        val c = android.graphics.Canvas(out); c.drawColor(android.graphics.Color.WHITE)
        val p = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply { color = android.graphics.Color.BLACK; textSize = 52f; isFakeBoldText = true }
        c.drawText("CLIP", 16f, band - 16f, p); c.drawBitmap(a, 0f, band.toFloat(), null)
        c.drawText("SHOP PHOTO", 16f, band + a.height + band - 16f, p); c.drawBitmap(b, 0f, (band + a.height + band).toFloat(), null)
        val f = File(File(ctx.cacheDir, "share").apply { mkdirs() }, "vf-check.jpg")
        f.outputStream().use { out.compress(android.graphics.Bitmap.CompressFormat.JPEG, 85, it) }
        return f
    }

    private fun waitUploaded() {
        waitFor(20000) { find(listOf("รูปภาพ, รายการที่", "Image, item", "Photo, item"), contains = true) } ?: fail("share", "Meta AI ไม่แสดงรูปที่แชร์")
        val done = waitFor(90_000, 1000) {
            val ns = svc.nodes()
            val ring = ns.any { it.className?.contains("ProgressBar") == true }
            val uploaded = ns.any { Guard.label(it).let { l -> l.contains("อัพโหลดรูปภาพแล้ว") || l.contains("อัปโหลดรูปภาพแล้ว") || l.lowercase().contains("image uploaded") } }
            if (!ring && uploaded) ns.first() else null
        }
        if (done == null) fail("upload", "รูปยังอัปโหลดไม่เสร็จใน 90 วินาที")
        say("อัปโหลดรูปเสร็จแล้ว")
    }

    /** Shares one photo to Meta AI and waits until its upload is done (the loading ring gone). */
    private fun sharePhoto(pkg: String, photo: File) {
        val u = ShareFiles.uri(photo)
        ctx.grantUriPermission(pkg, u, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        ctx.startActivity(Intent(Intent.ACTION_SEND).apply {
            type = "image/jpeg"; setPackage(pkg); putExtra(Intent.EXTRA_STREAM, u)
            clipData = android.content.ClipData.newRawUri("product", u)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        })
        say("แชร์รูปสินค้าให้ Meta AI แล้ว รออัปโหลด")
        waitUploaded()
    }

    /** `exact`: a web job's own prompt (the clip thread's), sent word for word. Otherwise a photo always gets the
     *  keep-the-product line, and a plain test gets "Create a vertical video:" unless it already starts that way. */
    fun run(prompt: String, photo: File? = null, exact: Boolean = false) {
        val started = System.currentTimeMillis() / 1000 - 5
        val pkg = metaPackages.firstOrNull { ctx.packageManager.getLaunchIntentForPackage(it) != null }
            ?: throw IllegalStateException("ไม่พบแอป Meta AI ในมือถือ")
        if (photo != null) sharePhoto(pkg, photo) else {
            say("เปิดแอป Meta AI ($pkg)")
            ctx.startActivity(ctx.packageManager.getLaunchIntentForPackage(pkg)!!.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            Thread.sleep(9000)
            if (find(listOf("เข้าสู่ระบบ", "Log in")) != null) fail("login", "แอป Meta AI ยังไม่ได้ล็อกอิน")
            find(listOf("แชทใหม่", "New chat"))?.let { svc.tapNode(it); pause() }
        }
        val box = waitFor(15000) { svc.nodes().firstOrNull { it.className?.contains("EditText") == true } } ?: fail("no-input", "หาช่องพิมพ์ไม่เจอ")
        svc.tapNode(box); pause()
        val text = when {
            exact -> prompt
            photo != null -> "Animate this product photo into a vertical 9:16 video. Keep the product exactly as in the photo. $prompt"
            prompt.lowercase().startsWith("create") || prompt.lowercase().startsWith("animate") || prompt.startsWith("สร้าง") -> prompt
            else -> "Create a vertical video: $prompt"
        }
        if (!svc.type(box, text)) fail("type", "พิมพ์คำสั่งไม่ได้")
        say("พิมพ์คำสั่งแล้ว"); pause()
        val send = waitFor(6000) { find(listOf("ส่ง", "Send")) } ?: fail("send", "หาปุ่มส่งไม่เจอ")
        svc.tapNode(send)
        say("ส่งคำสั่งแล้ว รอวิดีโอ (สูงสุด 5 นาที)")
        // 30 Dec: Meta AI reopens the keyboard over the finished video (as phone_agent's hide_keyboard notes); close it
        // with Back, only while it shows, and look again.
        val label = waitFor(5 * 60_000, 5000) {
            if (try { Bridge.keyboardShown() } catch (e: Exception) { false }) { svc.back(); Thread.sleep(800) }
            val ns = svc.nodes()
            quotaCheck(ns)
            ns.firstOrNull { Regex("^\\d:\\d\\d$").matches(Guard.label(it)) }
        }
            ?: fail("timeout", "รอนานแล้วยังไม่ได้วิดีโอ (Meta AI อาจตอบเป็นรูปหรือข้อความ)")
        say("ได้วิดีโอแล้ว เปิดดู"); pause(2000, 3500)
        if (try { Bridge.keyboardShown() } catch (e: Exception) { false }) { svc.back(); pause() }
        val r = android.graphics.Rect().also { label.getBoundsInScreen(it) }
        svc.tapAt(maxOf(w * 0.2f, r.left - w * 0.25f), maxOf(h * 0.3f, r.top - h * 0.35f)); pause(2500, 4000)
        var save = find(listOf("บันทึก", "Save", "ดาวน์โหลด", "Download"))
        if (save == null) {  // newer app: Menu > Save
            find(listOf("เมนู", "Menu", "ตัวเลือกเพิ่มเติม", "More options", "More"))?.let { svc.tapNode(it); pause(1500, 2500) }
            save = waitFor(6000) { find(listOf("บันทึก", "Save", "ดาวน์โหลด", "Download", "บันทึกวิดีโอ", "Save video")) }
        }
        if (save == null) fail("save", "เปิดวิดีโอแล้วหาปุ่มบันทึกไม่เจอ")
        svc.tapNode(save); say("กดบันทึกแล้ว"); Thread.sleep(7000)
        val file = newestVideoSince(started)
        saveDump("meta-done")
        svc.back(); pause(); svc.back()
        if (file == null) throw IllegalStateException("กดบันทึกแล้วแต่ไม่พบวิดีโอใหม่ในเครื่อง")
        say("สำเร็จ: วิดีโอใหม่ในเครื่องชื่อ $file (ไม่ได้โพสต์อะไร)")
        lastStarted = started
    }

    var lastStarted = 0L

    /** The clip just saved, copied into the app's own folder (for the upload). */
    fun copyNewestVideo(since: Long): File {
        val cols = arrayOf(MediaStore.Video.Media._ID)
        val id = ctx.contentResolver.query(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, cols, "${MediaStore.Video.Media.DATE_ADDED} >= ?${Bridge.metaOnly}",
            arrayOf(since.toString()), "${MediaStore.Video.Media.DATE_ADDED} DESC")?.use { c -> if (c.moveToFirst()) c.getLong(0) else null }
            ?: throw IllegalStateException("ไม่พบคลิปใหม่ในเครื่อง")
        val f = File(ctx.cacheDir, "meta-clip.mp4")
        ctx.contentResolver.openInputStream(android.content.ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id))!!
            .use { i -> f.outputStream().use { i.copyTo(it) } }
        return f
    }

    /** One frame per second, 240 px wide, 6 across: the clip can be checked without downloading it. Returns
     *  [sheet path, seconds, width, height]. */
    fun clipSheet(clip: File): Array<String> {
        val r = android.media.MediaMetadataRetriever().apply { setDataSource(clip.path) }
        try {
            val ms = r.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLong() ?: 0
            var w = r.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toInt() ?: 0
            var h = r.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toInt() ?: 0
            val rot = r.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toInt() ?: 0
            if (rot == 90 || rot == 270) { val t = w; w = h; h = t }
            val n = maxOf(1, (ms / 1000).toInt()); val cw = 240; val ch = if (w > 0) cw * h / w else 427
            val cols = minOf(6, n); val rows = (n + 5) / 6
            val sheet = android.graphics.Bitmap.createBitmap(cw * cols, ch * rows, android.graphics.Bitmap.Config.RGB_565)
            val c = android.graphics.Canvas(sheet)
            val looks = mutableListOf<IntArray>()
            for (i in 0 until n) {
                // 30 Dec: OPTION_CLOSEST, never CLOSEST_SYNC: Meta AI clips have one key frame (the shop poster at 0 s), so
                // CLOSEST_SYNC gave that same frame ten times. Frames from 0.5 s on also skip the poster's first 0.2 s.
                val fr = r.getFrameAtTime(i * 1_000_000L + 500_000L, SheetFrames.OPTION) ?: continue
                looks += SheetFrames.look(fr)
                c.drawBitmap(fr, null, android.graphics.Rect((i % 6) * cw, (i / 6) * ch, (i % 6 + 1) * cw, (i / 6 + 1) * ch), null)
                fr.recycle()
            }
            check(SheetFrames.varied(looks)) { "ภาพจากคลิปเหมือนกันทุกภาพ: ไม่ใช้ตรวจสินค้า" }
            val out = File(ctx.cacheDir, "meta-clip-sheet.jpg")
            out.outputStream().use { sheet.compress(android.graphics.Bitmap.CompressFormat.JPEG, 80, it) }
            return arrayOf(out.path, ((ms + 500) / 1000).toString(), w.toString(), h.toString())
        } finally { r.release() }
    }

    /** 30 Dec, look-only: how Meta AI takes a product photo. Opens a new chat, saves the screen, taps the button that
     *  looks like "add a photo" (gallery before camera), saves the screens that follow, then backs out. Sends nothing. */
    fun photoProbe() {
        val pkg = metaPackages.firstOrNull { ctx.packageManager.getLaunchIntentForPackage(it) != null }
            ?: throw IllegalStateException("ไม่พบแอป Meta AI ในมือถือ")
        say("เปิดแอป Meta AI ($pkg) แบบดูอย่างเดียว")
        ctx.startActivity(ctx.packageManager.getLaunchIntentForPackage(pkg)!!.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        Thread.sleep(9000)
        find(listOf("แชทใหม่", "New chat"))?.let { svc.tapNode(it); pause() }
        say("หน้าแชท: " + saveDump("meta-chat"))
        val words = listOf("แกลเลอรี", "gallery", "รูปภาพ", "photo", "image", "ภาพ", "รูป", "แนบ", "attach", "สื่อ", "media", "กล้อง", "camera")
        fun rank(n: AccessibilityNodeInfo): Int { val l = Guard.label(n).lowercase(); return words.indexOfFirst { l.contains(it) }.let { if (it < 0) 99 else it } }
        val pick = svc.nodes().filter { (it.isClickable || it.parent?.isClickable == true) && rank(it) < 99 && !Guard.forbidden(Guard.label(it)) }.minByOrNull(::rank)
        if (pick == null) { say("ไม่เห็นปุ่มเพิ่มรูปที่มีชื่อ: ดูไฟล์ meta-chat"); svc.back(); return }
        say("กด '${Guard.label(pick)}'"); svc.tapNode(pick); Thread.sleep(3500)
        say("หลังกด: " + saveDump("meta-attach"))
        Thread.sleep(2500)
        say("อีก 2 วินาที: " + saveDump("meta-attach2"))
        svc.back(); pause(); svc.back(); pause(); svc.back()
        say("จบ (ไม่ได้ส่งหรือโพสต์อะไร)")
    }

    /** A stand-in product photo made in the app (white mug on wood), until web jobs bring the real one. */
    fun samplePhoto(): File {
        val dir = File(ctx.cacheDir, "share").apply { mkdirs() }
        val f = File(dir, "vf-product.jpg")
        val b = android.graphics.Bitmap.createBitmap(1080, 1080, android.graphics.Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(b); val p = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
        c.drawColor(android.graphics.Color.rgb(150, 105, 70))
        p.color = android.graphics.Color.WHITE; c.drawRoundRect(340f, 330f, 700f, 800f, 40f, 40f, p)
        p.style = android.graphics.Paint.Style.STROKE; p.strokeWidth = 50f; c.drawCircle(730f, 560f, 110f, p)
        f.outputStream().use { b.compress(android.graphics.Bitmap.CompressFormat.JPEG, 90, it) }
        return f
    }

    /** 30 Dec test: share one product photo straight to Meta AI (no access to the customer's photos), type the prompt,
     *  save the screens, and stop before Send: nothing is sent. */
    fun shareTest(prompt: String, photo: File = samplePhoto()) {
        val pkg = metaPackages.firstOrNull { ctx.packageManager.getLaunchIntentForPackage(it) != null }
            ?: throw IllegalStateException("ไม่พบแอป Meta AI ในมือถือ")
        val u = ShareFiles.uri(photo)
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "image/jpeg"; setPackage(pkg)
            putExtra(Intent.EXTRA_STREAM, u)
            clipData = android.content.ClipData.newRawUri("product", u)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        }
        val handlers = ctx.packageManager.queryIntentActivities(send, 0).map { it.activityInfo.name }
        say("Meta AI รับรูปทางแชร์: ${if (handlers.isEmpty()) "ไม่รับ" else handlers.joinToString { it.substringAfterLast('.') }}")
        if (handlers.isEmpty()) throw IllegalStateException("Meta AI ไม่รับรูปทางแชร์")
        ctx.grantUriPermission(pkg, u, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        ctx.startActivity(send)
        Thread.sleep(8000)
        say("หลังแชร์: " + saveDump("meta-share"))
        find(listOf("อนุญาต", "Allow"))?.let { say("⚠️ Meta AI ถามสิทธิ์ ('${Guard.label(it)}') ไม่ได้กด") }
        val box = waitFor(10000) { svc.nodes().firstOrNull { it.className?.contains("EditText") == true } }
        if (box == null) { say("ไม่เห็นช่องพิมพ์หลังแชร์ (ดูไฟล์ meta-share)"); return }
        svc.tapNode(box); pause()
        val text = if (prompt.lowercase().startsWith("animate") || prompt.lowercase().startsWith("create")) prompt else "Animate this product photo into a vertical 9:16 video: $prompt"
        svc.type(box, text); pause()
        say("พิมพ์คำสั่งแล้ว: " + saveDump("meta-share-typed"))
        say("หยุดก่อนกดส่ง (ไม่ได้ส่งอะไร) · เห็นปุ่มส่ง: " + (if (find(listOf("ส่ง", "Send")) != null) "ใช่" else "ไม่"))
    }

    /** 30 Dec test: two pictures in one share, in order (1: the clip's sheet, 2: the shop photo), as the central product
     *  check needs. Types a stand-in question, saves the screens and stops before Send. */
    fun twoPictureTest(photoLink: String) {
        val pkg = metaPackages.firstOrNull { ctx.packageManager.getLaunchIntentForPackage(it) != null }
            ?: throw IllegalStateException("ไม่พบแอป Meta AI ในมือถือ")
        val shareDir = File(ctx.cacheDir, "share").apply { mkdirs() }
        val sheet = File(shareDir, "vf-1-sheet.jpg")
        // Only a sheet of a clip the app made itself (its own storage), never the customer's gallery.
        val own = File(ctx.filesDir, "clips").listFiles { f -> f.name.endsWith("-sheet.jpg") }?.maxByOrNull { it.lastModified() }
        if (own != null) { own.copyTo(sheet, overwrite = true); say("ภาพที่ 1: ภาพรวมของคลิปที่แอปทำเอง") }
        else { samplePhoto().copyTo(sheet, overwrite = true); say("ยังไม่มีคลิปที่แอปทำเอง ใช้รูปแก้วแทนภาพที่ 1") }
        val photo = File(shareDir, "vf-2-photo.jpg"); photoFrom(photoLink).copyTo(photo, overwrite = true)
        val uris = arrayListOf(ShareFiles.uri(sheet), ShareFiles.uri(photo))
        val send = Intent(Intent.ACTION_SEND_MULTIPLE).apply {
            type = "image/jpeg"; setPackage(pkg)
            putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
            clipData = android.content.ClipData.newRawUri("sheet", uris[0]).apply { addItem(android.content.ClipData.Item(uris[1])) }
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        }
        val handlers = ctx.packageManager.queryIntentActivities(send, 0).map { it.activityInfo.name.substringAfterLast('.') }
        say("Meta AI รับหลายรูปทางแชร์: ${if (handlers.isEmpty()) "ไม่รับ" else handlers.joinToString()}")
        if (handlers.isEmpty()) throw IllegalStateException("Meta AI ไม่รับหลายรูปในการแชร์ครั้งเดียว")
        uris.forEach { ctx.grantUriPermission(pkg, it, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
        ctx.startActivity(send)
        Thread.sleep(10000)
        val items = svc.nodes().map { Guard.label(it) }.filter { it.contains("รายการที่") || it.lowercase().contains(", item") }
        say("เห็นรูปแนบ: ${if (items.isEmpty()) "ไม่เห็น" else items.joinToString(" | ")}")
        say("หลังแชร์: " + saveDump("meta-two"))
        val box = waitFor(10000) { svc.nodes().firstOrNull { it.className?.contains("EditText") == true } }
        if (box == null) { say("ไม่เห็นช่องพิมพ์ (ดูไฟล์ meta-two)"); return }
        svc.tapNode(box); pause()
        svc.type(box, "Picture 1 is frames of a clip. Picture 2 is the real shop photo. Is it the same product? (test, not sent)"); pause(4000, 6000)
        say("พิมพ์แล้ว: " + saveDump("meta-two-typed"))
        say("หยุดก่อนกดส่ง (ไม่ได้ส่งอะไร)")
    }

    /** 30 Dec test of the check itself: the newest clip that Meta AI saved (never the customer's own videos), its sheet
     *  and the shop photo joined, the question pasted in the box. Sends the question to Meta AI, posts nothing. */
    fun checkNewestMetaClip(question: String, photoLink: String, chosen: String = ""): String {
        require(question.isNotBlank()) { "ใส่คำถามตรวจสินค้าก่อน" }
        val clip = if (chosen.isNotBlank()) {
            // A clip we chose, put in DCIM/ViralFlow (the app's own folder); used as it is, no trim.
            val f = File(Environment.getExternalStorageDirectory(), "DCIM/ViralFlow/" + chosen.trim().substringAfterLast('/'))
            require(f.exists()) { "ไม่พบ DCIM/ViralFlow/${f.name}" }
            File(ctx.cacheDir, "chosen.mp4").also { f.copyTo(it, overwrite = true); say("ใช้คลิปที่เลือก: ${f.name}") }
        } else {
            val raw = copyNewestVideo(System.currentTimeMillis() / 1000 - 3 * 86400)
            ClipTrim.trim(ctx, raw, File(ctx.cacheDir, "meta-clip-trimmed.mp4"))
        }
        ClipTrim.storedSize(clip).let { (w, h, r) -> say("ขนาดที่เก็บจริง: ${w}x$h หมุน $r") }
        val sheet = clipSheet(clip)
        say("ภาพจากคลิป: ${sheet[1]} วิ ${sheet[2]}x${sheet[3]} (ภาพไม่ซ้ำกัน)")
        val photo = File(ctx.cacheDir, "vf-check-photo.jpg"); photoFrom(photoLink).copyTo(photo, overwrite = true)
        val answer = productCheck(question, sheet[0], photo.path)
        say("คำตอบ Meta AI:\n$answer")
        return answer
    }
}

/** The clip sheet's frame rules, kept apart so they are unit-tested. */
object SheetFrames {
    const val OPTION = android.media.MediaMetadataRetriever.OPTION_CLOSEST

    /** A 16x16 grey picture of the frame. */
    fun look(b: android.graphics.Bitmap): IntArray {
        val s = android.graphics.Bitmap.createScaledBitmap(b, 16, 16, true)
        return IntArray(256) { val px = s.getPixel(it % 16, it / 16); ((px shr 16 and 255) + (px shr 8 and 255) + (px and 255)) / 3 }
    }

    /** False when half the frames or more repeat an earlier one exactly, e.g. one key frame given again and again. */
    fun varied(looks: List<IntArray>): Boolean {
        if (looks.size < 3) return false
        fun diff(x: IntArray, y: IntArray) = x.indices.sumOf { kotlin.math.abs(x[it] - y[it]) } / x.size.toDouble()
        // A repeated key frame decodes to the very same picture (difference near 0); real seconds of a clip never do.
        val repeats = (1 until looks.size).count { i -> (0 until i).any { diff(looks[i], looks[it]) < 0.5 } }
        return repeats < looks.size / 2
    }
}
