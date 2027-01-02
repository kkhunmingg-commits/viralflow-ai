package ai.viralflow.phone

import android.Manifest
import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * Setup made for customers, not developers (29 Dec, Lucky): every step is one big button, the app checks each step
 * by itself and ticks it, and it says where the switch is on the customer's own phone brand.
 */
class MainActivity : Activity() {
    private lateinit var col: LinearLayout
    private lateinit var logView: TextView
    private lateinit var prompt: EditText
    @Volatile private var busy = false
    private val dp get() = resources.displayMetrics.density

    private val apps = listOf(
        "Meta AI" to listOf("com.facebook.stella", "com.meta.ai", "com.facebook.metaai"),
        "TikTok" to listOf("com.ss.android.ugc.trill", "com.zhiliaoapp.musically"),
        "Shopee" to listOf("com.shopee.th"),
        "Facebook" to listOf("com.facebook.katana"),
        "Instagram" to listOf("com.instagram.android"),
        "YouTube" to listOf("com.google.android.youtube"),
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Bridge.ctx = applicationContext
        col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding((16 * dp).toInt(), (16 * dp).toInt(), (16 * dp).toInt(), (16 * dp).toInt()) }
        logView = TextView(this).apply { textSize = 13f; setTextIsSelectable(true) }
        prompt = EditText(this).apply { setText("Create a vertical 9:16 video: a hand slowly lifts a white ceramic coffee mug from a wooden table, soft morning light, close-up"); minLines = 3 }
        setContentView(ScrollView(this).apply { addView(col) })
    }

    override fun onResume() {
        super.onResume(); JobService.ensure(applicationContext, "เปิดแอป")
        VfAccessibility.onChange = { runOnUiThread { draw() } }; draw(); pairFromLink(intent)
    }

    override fun onPause() { VfAccessibility.onChange = null; super.onPause() }

    override fun onNewIntent(i: Intent) { super.onNewIntent(i); setIntent(i); pairFromLink(i) }

    /** The QR or "เปิดในแอป" on the ViralFlow web opens viralflow://pair?code=...&a=...: any page can open such a link,
     *  so nothing is paired until the person sees the address and agrees, and only ViralFlow's own addresses are taken. */
    private fun pairFromLink(i: Intent?) {
        val u = i?.data ?: return
        if (u.scheme != "viralflow" || u.host != "pair") return
        setIntent(Intent(this, MainActivity::class.java))
        val code = u.getQueryParameter("code") ?: return
        val addrs = (u.getQueryParameter("a") ?: "").split(",").map { it.trim() }.filter { it.isNotEmpty() }
        val bad = addrs.filterNot { Agent.ours(it) }
        if (bad.isNotEmpty()) {
            android.app.AlertDialog.Builder(this).setTitle("ไม่จับคู่").setMessage("ลิงก์นี้ไม่ใช่ของ ViralFlow (${bad.joinToString()}) แอปไม่จับคู่ให้").setPositiveButton("ปิด", null).show()
            return
        }
        android.app.AlertDialog.Builder(this).setTitle("จับคู่มือถือกับ ViralFlow?")
            .setMessage("เว็บ: ${addrs.ifEmpty { listOf("ที่อยู่เดิม") }.joinToString("\n")}\nรหัส: $code\n\nกดจับคู่เฉพาะเมื่อคุณเพิ่งกดเพิ่มมือถือบนเว็บ ViralFlow ของคุณเอง")
            .setPositiveButton("จับคู่") { _, _ -> runTest { Agent.pair(this, code, addrs.joinToString(","), ::say) } }
            .setNegativeButton("ไม่", null).show()
    }

    // ---------------------------------------------------------------- the checks
    private fun videosAllowed() = checkSelfPermission(if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_VIDEO else Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED

    /** Switched on in Settings. Whether it is connected right now is shown separately (handsConnected). */
    private fun handsOn(): Boolean {
        if (VfAccessibility.me != null) return true
        val mine = ComponentName(this, VfAccessibility::class.java).flattenToString()
        val on = Settings.Secure.getString(contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
        return on.split(':').any { it.equals(mine, true) }
    }

    private fun neverSleeps() = (getSystemService(POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(packageName)

    private fun installed(pkgs: List<String>) = pkgs.any { packageManager.getLaunchIntentForPackage(it) != null }

    private fun whereIsAccessibility(): String {
        val b = Build.MANUFACTURER.lowercase()
        return when {
            b.contains("oppo") || b.contains("realme") || b.contains("oneplus") -> "ตั้งค่า > การตั้งค่าเพิ่มเติม > การช่วยเหลือพิเศษ > แอปที่ดาวน์โหลด > ViralFlow Phone"
            b.contains("samsung") -> "ตั้งค่า > การช่วยเหลือ > แอปที่ติดตั้ง > ViralFlow Phone"
            b.contains("xiaomi") || b.contains("redmi") || b.contains("poco") -> "ตั้งค่า > การตั้งค่าเพิ่มเติม > การช่วยเหลือพิเศษ > แอปที่ดาวน์โหลด > ViralFlow Phone"
            b.contains("vivo") || b.contains("iqoo") -> "ตั้งค่า > การจัดการทางลัดและการช่วยเหลือพิเศษ > การช่วยเหลือพิเศษ > ViralFlow Phone"
            b.contains("huawei") || b.contains("honor") -> "ตั้งค่า > คุณสมบัติการช่วยเหลือพิเศษ > การช่วยเหลือพิเศษ > ViralFlow Phone"
            else -> "ตั้งค่า > การช่วยเหลือพิเศษ > แอปที่ดาวน์โหลด (หรือ แอปที่ติดตั้ง) > ViralFlow Phone"
        }
    }

    // ---------------------------------------------------------------- the screen
    private fun draw() {
        col.removeAllViews()
        add(TextView(this).apply { text = "ตั้งค่า ViralFlow Phone"; textSize = 24f; setTypeface(null, Typeface.BOLD) })
        add(TextView(this).apply { text = "ทำตามทีละข้อ เสร็จแล้วจะขึ้น ✅ ให้เอง (ทำครั้งเดียว)"; textSize = 15f })

        step(1, "ให้แอปดูวิดีโอในเครื่องได้", "เพื่อเช็คว่าคลิปที่ทำเสร็จถูกบันทึกลงเครื่องแล้ว", videosAllowed(), "อนุญาต") {
            requestPermissions(arrayOf(if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_VIDEO else Manifest.permission.READ_EXTERNAL_STORAGE), 1)
        }
        val hands = handsOn()
        // 30 Dec: "บังคับหยุด" (or a cleaner app) switches the permission off; say so plainly instead of only un-ticking.
        val prefs = getSharedPreferences("vf", MODE_PRIVATE)
        if (hands) prefs.edit().putBoolean("handsWasOn", true).apply()
        else if (prefs.getBoolean("handsWasOn", false)) add(TextView(this).apply {
            text = "⚠️ สิทธิ์ผู้ช่วยกดหน้าจอถูกปิดไป (มักเกิดจากกด \"บังคับหยุด\" หรือแอปล้างเครื่อง/ประหยัดแบต) · เปิดใหม่ในข้อ 2 แล้วอย่าบังคับหยุด ViralFlow Phone และตั้งแอปล้างเครื่องไม่ให้ปิดแอปนี้"
            textSize = 15f; setTextColor(Color.rgb(190, 30, 30))
        })
        step(2, "เปิด \"ผู้ช่วยกดหน้าจอ\"", "ให้แอปกดปุ่มใน Meta AI, TikTok, Shopee แทนคุณ\nกดปุ่มด้านล่าง แล้วไปที่: ${whereIsAccessibility()} แล้วเปิดสวิตช์", hands, "ไปหน้าเปิดสิทธิ์") {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }
        if (!hands && Build.VERSION.SDK_INT >= 33) {
            add(TextView(this).apply { text = "ถ้าสวิตช์เป็นสีเทา กดเปิดไม่ได้: กดปุ่มนี้ แล้วกด ⋮ (มุมขวาบน) > \"อนุญาตการตั้งค่าที่จำกัด\" จากนั้นกลับไปเปิดสวิตช์อีกครั้ง"; textSize = 14f; setTextColor(Color.rgb(150, 80, 0)) })
            add(big("สวิตช์เป็นสีเทา กดตรงนี้") { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))) })
        }
        step(3, "ไม่ให้มือถือปิดแอปเอง", "ตอนทำงานนานๆ มือถือบางยี่ห้อจะปิดแอปเพื่อประหยัดแบต กด \"อนุญาต\" ในหน้าต่างที่ขึ้นมา", neverSleeps(), "ตั้งค่า") {
            try { startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))) }
            catch (e: Exception) { startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
        }
        val missing = apps.filter { !installed(it.second) }
        // 30 Dec: brands that close background apps by themselves. Shown as a hint (Android can't tell if it was done).
        val brand = Build.MANUFACTURER.lowercase()
        val autoStart = when {
            brand in listOf("oppo", "realme", "oneplus") -> "ตั้งค่า > แบตเตอรี่ > ViralFlow Phone > เปิด \"อนุญาตให้ทำงานเบื้องหลัง\" และ \"เริ่มอัตโนมัติ\" แล้วล็อกแอปในหน้าแอปล่าสุด (กดค้างที่แอป > ล็อก)"
            brand == "xiaomi" || brand == "redmi" || brand == "poco" -> "ตั้งค่า > แอป > ViralFlow Phone > เริ่มอัตโนมัติ: เปิด · ประหยัดแบตเตอรี่: ไม่จำกัด"
            brand == "vivo" -> "ตั้งค่า > แบตเตอรี่ > การใช้พลังงานพื้นหลังสูง > เปิด ViralFlow Phone"
            brand == "huawei" || brand == "honor" -> "ตั้งค่า > แบตเตอรี่ > เปิดแอป > ViralFlow Phone > จัดการด้วยตนเอง (เปิดทั้ง 3 ข้อ)"
            brand == "samsung" -> "ตั้งค่า > แบตเตอรี่ > ขีดจำกัดการใช้งานเบื้องหลัง > แอปที่ไม่ต้องสลีปเลย > เพิ่ม ViralFlow Phone"
            else -> null
        }
        if (autoStart != null) add(TextView(this).apply {
            text = "📌 สำหรับให้แอปเช็คงานเองตอนไม่ได้เปิดแอป (ทำครั้งเดียว): $autoStart\nและตั้งล็อกหน้าจอเป็น \"ปัด\" หรือ \"ไม่มี\" (แอปปลดรหัสเองไม่ได้)"
            textSize = 14f; setTextColor(Color.rgb(60, 60, 140))
        })
        if (autoStart != null) add(big("เปิดหน้าตั้งค่าของแอปนี้") { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))) })
        step(4, "แอปที่ต้องมีในเครื่อง", apps.joinToString("  ") { (n, p) -> (if (installed(p)) "✅" else "❌") + n } + "\nแอปที่มีแล้วต้องล็อกอินบัญชีของคุณไว้ด้วย", missing.isEmpty(),
            if (missing.isEmpty()) "" else "ติดตั้ง ${missing.first().first}") {
            val p = missing.first().second.first()
            try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$p"))) }
            catch (e: Exception) { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$p"))) }
        }

        if (hands && VfAccessibility.me == null) add(TextView(this).apply {
            text = "⚠️ สวิตช์เปิดอยู่ แต่ผู้ช่วยกดหน้าจอยังไม่ทำงาน: ถ้ามือถือเสียบสายใช้ระบบคอมอยู่ ให้ถอดสายก่อน หรือปิดแล้วเปิดสวิตช์ในข้อ 2 อีกครั้ง"
            textSize = 14f; setTextColor(Color.rgb(170, 60, 0))
        })
        val ready = videosAllowed() && hands
        add(TextView(this).apply {
            text = if (ready) "✅ พร้อมแล้ว" else "ทำข้อ 1 กับ 2 ให้ครบก่อน จึงจะทดสอบได้"
            textSize = 18f; setTypeface(null, Typeface.BOLD); setPadding(0, (20 * dp).toInt(), 0, (6 * dp).toInt())
        })
        if (ready) {
            add(TextView(this).apply { text = "ทดสอบ: ให้มือถือทำคลิปใน Meta AI เอง 1 คลิป (ไม่โพสต์อะไร)"; textSize = 15f })
            add(prompt)
            add(big("▶ เริ่มทดสอบ") { runTest { MetaClipTest(this, ::say).run(prompt.text.toString()) } })
            add(photoUrl); add(photoPrompt)
            add(checkQuestion); add(chosenClip)
            add(big("▶ ตรวจสินค้าคลิปล่าสุดที่ Meta AI ทำ (ส่งคำถามให้ Meta AI ไม่โพสต์)") {
                runTest { MetaClipTest(this, ::say).checkNewestMetaClip(checkQuestion.text.toString(), photoUrl.text.toString(), chosenClip.text.toString()) }
            })
            add(big("▶ ทำคลิปจากรูปสินค้า แล้วบันทึกลงเครื่อง (ไม่โพสต์)") {
                runTest { val t = MetaClipTest(this, ::say); t.run(photoPrompt.text.toString(), t.photoFrom(photoUrl.text.toString())) }
            })
            add(big("▶ แชร์รูปสินค้าให้ Meta AI แล้วพิมพ์คำสั่ง (หยุดก่อนส่ง)") { runTest { MetaClipTest(this, ::say).shareTest("a hand slowly lifts the mug, soft morning light, close-up") } })
            add(big("▶ ดูวิธีใส่รูปสินค้าใน Meta AI (ดูอย่างเดียว ไม่ส่ง)") { runTest { MetaClipTest(this, ::say).photoProbe() } })
            add(TextView(this).apply { text = "ทดสอบระบบโพสต์ตัวเดียวกับคอม (ดูอย่างเดียว ไม่โพสต์)"; textSize = 15f; setPadding(0, (12 * dp).toInt(), 0, 0) })
            add(TextView(this@MainActivity).apply { text = "ทดสอบการรอแจ้งเตือน: ตั้งเวลา (วินาที) แล้วกด จากนั้นส่งงานซ้อมจากเว็บ แอปจะขึ้นแจ้งเตือนทดสอบ 1 ครั้ง (ไม่มีอะไรต้องกด)" })
            add(notifyDelay)
            add(big("▶ ขึ้นแจ้งเตือนทดสอบ 1 ครั้งหลังเวลาที่ตั้ง") {
                val secs = notifyDelay.text.toString().toIntOrNull()?.coerceIn(5, 600) ?: 60
                TestNotice.later(applicationContext, secs); say("จะขึ้นแจ้งเตือนทดสอบใน $secs วินาที")
            })
            if (getSharedPreferences("vf", MODE_PRIVATE).getBoolean("noticeArmed", false))
                add(TextView(this@MainActivity).apply { text = "🔔 ตั้งแจ้งเตือนทดสอบไว้แล้ว รอแตะด้านบนในงานซ้อมครั้งถัดไป" })
            add(big("▶ ขึ้นแจ้งเตือนทดสอบก่อนแตะด้านบนครั้งถัดไป (เฉพาะงานซ้อม 1 ครั้ง)") {
                Bridge.armNotice(applicationContext); say("ตั้งไว้แล้ว: งานซ้อมงานถัดไป จะขึ้นแจ้งเตือนก่อนแตะในส่วนบน 300 พิกเซลครั้งแรก 1 ครั้ง")
            })
            val nightOn = Switches.nightTest(applicationContext)
            add(big(if (nightOn) "🌙 เปิดอยู่: ทดสอบกลางคืน (งานซ้อม/คลิป 00:00-06:00 ปิดเอง 06:00) · กดเพื่อปิด" else "ทดสอบกลางคืน: ให้งานซ้อมและงานคลิปทำได้ 00:00-06:00 (ปิดเอง 06:00) · กดเพื่อเปิด") {
                Switches.setNightTest(applicationContext, !nightOn); JobService.ensure(applicationContext, "สวิตช์ทดสอบกลางคืน")
                say(if (!nightOn) "เปิดแล้ว: คืนนี้งานซ้อมและงานคลิปทำได้ ปิดเองตอน 06:00 ไม่ใช้กับโพสต์จริง" else "ปิดแล้ว"); draw()
            })
            if (Switches.pcBusy(applicationContext))
                add(TextView(this@MainActivity).apply { text = "💻 คอมกำลังทำงานกับมือถือเครื่องนี้ แอปรอให้คอมเสร็จก่อน" })
            val unplug = getSharedPreferences("vf", MODE_PRIVATE).getBoolean("unplugOnly", false)
            add(big(if (unplug) "🔌 เปิดอยู่: เริ่มงานเมื่อถอดสายแล้วเท่านั้น (ทดสอบ) · กดเพื่อปิด" else "เริ่มงานเมื่อถอดสายแล้วเท่านั้น (ทดสอบ) · กดเพื่อเปิด") {
                getSharedPreferences("vf", MODE_PRIVATE).edit().putBoolean("unplugOnly", !unplug).apply()
                say(if (!unplug) "เปิดแล้ว: งานคลิปและงานซ้อมจะรอจนมือถือใช้แบต (ถอดสาย) แล้วปิดเองหลังรอบนั้น" else "ปิดแล้ว"); draw()
            })
            add(big("▶ เช็คมือถือ (check)") { runTest { Agent.run(this, arrayOf("check"), ::say) } })
            add(big("▶ อ่านหน้าจอแอปอื่นด้วยระบบคอม (สลับไปภายใน 10 วินาที)") { runTest { Thread.sleep(10_000); Agent.run(this, arrayOf("dump", "probe"), ::say) } })
            add(big("บันทึกหน้าจอแอปอื่น (สลับไปภายใน 10 วินาที)") {
                runTest { say("สลับไปแอปที่ต้องการภายใน 10 วินาที"); Thread.sleep(10_000); say("บันทึกแล้ว: " + MetaClipTest(this, ::say).saveDump("screen")) }
            })
        }
        if (ready) webSection()
        add(TextView(this).apply {
            text = "ViralFlow Phone ${packageManager.getPackageInfo(packageName, 0).versionName} · Android ${Build.VERSION.RELEASE} · ${Build.MANUFACTURER} ${Build.MODEL}"
            textSize = 12f; setTextColor(Color.GRAY); setPadding(0, (16 * dp).toInt(), 0, 0)
        })
        add(logView)
    }

    private fun step(n: Int, title: String, how: String, done: Boolean, button: String, action: () -> Unit) {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding((12 * dp).toInt(), (12 * dp).toInt(), (12 * dp).toInt(), (12 * dp).toInt())
            setBackgroundColor(if (done) Color.rgb(228, 245, 232) else Color.rgb(245, 245, 245))
        }
        box.addView(TextView(this).apply { text = "${if (done) "✅" else "⬜"}  $n. $title"; textSize = 18f; setTypeface(null, Typeface.BOLD) })
        if (!done) {
            box.addView(TextView(this).apply { text = how; textSize = 14f })
            if (button.isNotEmpty()) box.addView(big(button, action))
        }
        add(box, top = 10)
    }

    private val photoPrompt by lazy { EditText(this).apply { setText("The product stays exactly at the photo's angle and does not turn. Slow camera push-in, soft natural light, nothing else moves."); minLines = 2 } }
    private val notifyDelay by lazy { EditText(this).apply { isSingleLine = true; setText("60"); inputType = android.text.InputType.TYPE_CLASS_NUMBER } }
    private val homeIp by lazy { EditText(this).apply { isSingleLine = true; hint = "192.168.1.33" } }
    private val chosenClip by lazy { EditText(this).apply { hint = "ชื่อคลิปใน DCIM/ViralFlow (ว่าง = คลิปล่าสุดของ Meta AI)"; isSingleLine = true } }
    private val checkQuestion by lazy { EditText(this).apply { hint = "คำถามตรวจสินค้า (วางคำถามแบบรูปรวมจากระบบคลิป)"; minLines = 2 } }
    private val photoUrl by lazy { EditText(this).apply { hint = "ลิงก์รูปสินค้า https://… (ว่างไว้ = รูปแก้วทดสอบ)"; isSingleLine = true } }
    private val pairCode by lazy { EditText(this).apply { hint = "รหัส 8 ตัวจากหน้าเว็บ"; isSingleLine = true } }
    private val pairAddress by lazy { EditText(this).apply { hint = "ที่อยู่เว็บ (ไม่ต้องใส่ก็ได้)"; isSingleLine = true } }

    private fun webSection() {
        add(TextView(this).apply { text = "เชื่อมกับเว็บ ViralFlow"; textSize = 18f; setTypeface(null, Typeface.BOLD); setPadding(0, (20 * dp).toInt(), 0, 0) })
        val on = java.io.File(filesDir, "server.json").let { it.exists() && it.readText().contains("\"token\"") }
        if (!on) {
            add(TextView(this).apply { text = "บนเว็บ ViralFlow กด \"เพิ่มมือถือ\" แล้วสแกน QR ด้วยกล้องมือถือ หรือพิมพ์รหัส 8 ตัวตรงนี้"; textSize = 15f })
            add(pairCode); add(pairAddress)
            add(big("จับคู่มือถือ") { runTest { Agent.pair(this, pairCode.text.toString(), pairAddress.text.toString(), ::say) } })
        } else {
            val account = try { org.json.JSONObject(java.io.File(filesDir, "server.json").readText()).optString("account") } catch (e: Exception) { "" }
            add(TextView(this).apply { text = "✅ จับคู่แล้ว" + (if (account.isNotEmpty()) " กับบัญชี $account" else "") + " · รุ่นนี้ทำงานซ้อมและงานดูอย่างเดียว ยังไม่โพสต์จริง"; textSize = 15f })
            val auto = JobService.enabled(this)
            add(TextView(this).apply {
                val hm = java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US)
                val last = JobService.lastCheck(this@MainActivity); val next = JobService.nextCheck(this@MainActivity)
                text = if (auto) "🟢 เช็คงานเองอัตโนมัติ (ว่าง: ทุก 5 นาที · มีงาน: ทุก 1 นาที · พัก 00:00-06:00)\n" +
                    "เช็คล่าสุด: ${if (last > 0) hm.format(java.util.Date(last)) else "-"} · ครั้งต่อไป: ${if (next > 0) hm.format(java.util.Date(next)) else "-"}\n${JobService.lastStatus}"
                    else "⚪ ยังไม่ได้เปิดเช็คงานอัตโนมัติ"
                textSize = 15f
            })
            if (auto && !JobService.exactAllowed(this) && Build.VERSION.SDK_INT >= 31) {
                add(TextView(this).apply { text = "⚠️ ให้แอปตั้งเวลาปลุกเช็คงานได้ตรงเวลา (ตอนจอดับ): กดปุ่มด้านล่าง แล้วเปิด \"อนุญาต\""; textSize = 15f; setTextColor(Color.rgb(200, 0, 0)) })
                add(big("เปิดหน้าตั้งค่าการปลุก") { startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:$packageName"))) })
            }
            run {
                val hit = getSharedPreferences("vf", MODE_PRIVATE).getString("capHit", "") ?: ""
                val now = java.text.SimpleDateFormat("yyyyMMdd", java.util.Locale.US).format(java.util.Date()) +
                    if (java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY) < 6) "n" else "d"
                if (auto && hit == now) add(TextView(this).apply {
                    text = if (now.endsWith("n")) "⚠️ เช็คงานครบ ${JobService.NIGHT_CAP} ครั้งของกลางคืนแล้ว แอปเช็คต่อตอน 06:00" else "⚠️ เช็คงานครบ ${JobService.DAY_CAP} ครั้งของวันนี้แล้ว แอปเช็คต่อหลังเที่ยงคืน งานที่เหลือรออยู่ในคิว"
                    textSize = 15f; setTextColor(Color.rgb(200, 0, 0)) })
            }
            Bridge.metaQuota().let { q -> if (q.isNotEmpty()) add(TextView(this).apply {
                text = "⚠️ Meta AI โควต้าสร้างวิดีโอหมด ใช้ได้อีกครั้ง $q · งานทำคลิปรอในคิว (ตรวจซ้ำและโพสต์ยังทำต่อ) · รอบที่แล้วทำได้ ${getSharedPreferences("vf", MODE_PRIVATE).getInt("metaMadeLast", 0)} คลิป"
                textSize = 15f; setTextColor(Color.rgb(200, 0, 0)) }) }
            add(TextView(this).apply { text = "คลิปที่ Meta AI ทำให้ตั้งแต่โควต้ารอบนี้เริ่ม: ${Bridge.metaMade()} คลิป" })
            if (Build.VERSION.SDK_INT < 30) add(TextView(this).apply {
                text = "⚠️ มือถือเครื่องนี้เป็น Android ${Build.VERSION.RELEASE}: แอปถ่ายภาพหน้าจอเองไม่ได้ (ต้อง Android 11 ขึ้นไป) บางขั้นที่ต้องดูจากภาพ เช่น อ่านค่าที่ตั้งใน YouTube จะทำไม่ได้ แนะนำใช้มือถือ Android 11 ขึ้นไป"
                textSize = 15f; setTextColor(Color.rgb(200, 0, 0)) })
            add(TextView(this).apply { text = "อัปเดตตัวโพสต์จากส่วนกลาง: " + (if (AgentUpdate.enabled(applicationContext)) "เปิด" else "ปิดอยู่ (เปิดได้เมื่อ Lucky อนุญาต)") })
            if (JobService.overdue(this)) {
                add(TextView(this).apply { text = "⚠️ เลยเวลาเช็คงานแล้ว ระบบเช็คงานอาจหยุดไป กดปุ่มด้านล่างเพื่อเริ่มใหม่"; textSize = 15f; setTextColor(Color.rgb(200, 0, 0)) })
                add(big("▶ เริ่มเช็คงานอัตโนมัติใหม่") { JobService.beat = 0L; JobService.ensure(applicationContext, "กดเริ่มใหม่"); draw() })
            }
            add(big(if (auto) "ปิดเช็คงานอัตโนมัติ" else "▶ เปิดเช็คงานอัตโนมัติ") { JobService.setEnabled(this, !auto); draw() })
            add(big("📋 แผนโพสต์ของมือถือเครื่องนี้ (เริ่ม/หยุด)") { startActivity(Intent(this, PlanActivity::class.java)) })
            add(big("▶ รับงานจากเว็บ 1 รอบ") { runTest { synchronized(Agent.lock) { Agent.jobsOnce(this, ::say) } } })
            val ip = try { org.json.JSONObject(java.io.File(filesDir, "server.json").readText()).optString("homeIp") } catch (e: Exception) { "" }
            homeIp.setText(ip.ifEmpty { "192.168.1.33" })
            add(TextView(this).apply { text = "ไม่เสียบสาย: ต่อ Wi-Fi บ้านเดียวกับคอม แล้วใส่เลขเครื่องคอมในบ้าน" + (if (ip.isEmpty()) " (ยังไม่ได้ตั้ง)" else " (ตั้งไว้ $ip)"); textSize = 14f })
            add(homeIp)
            add(big("บันทึกเลขเครื่องคอมในบ้าน") { try { Agent.setHomeIp(this, homeIp.text.toString()); say("บันทึกแล้ว") } catch (e: Exception) { say("❌ ${e.message}") }; draw() })
            add(big("ส่ง log ของแอปขึ้นเว็บ") { runTest { Agent.sendLog(this); say("ส่ง log แล้ว") } })
            add(big("เลิกจับคู่") { Agent.unpair(this); draw() })
        }
    }

    private fun big(label: String, action: () -> Unit) = Button(this).apply { text = label; textSize = 17f; minHeight = (56 * dp).toInt(); setOnClickListener { action() } }

    private fun add(v: android.view.View, top: Int = 4) =
        col.addView(v, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = (top * dp).toInt() })

    private fun say(msg: String) { JobService.log(this, msg); runOnUiThread { logView.append("• $msg\n") } }

    private fun runTest(block: () -> Unit) {
        if (busy) { say("กำลังทำอยู่ รอให้เสร็จก่อน"); return }
        busy = true
        Thread {
            try { block() } catch (e: Exception) { say("❌ ${e.message ?: e}") } finally {
                busy = false
                startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_NEW_TASK))
            }
        }.start()
    }
}
