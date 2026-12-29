package ai.viralflow.phone

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** Test build 0.1: one screen to switch the phone's hands on and run the first proof (a Meta AI clip, nothing posted). */
class MainActivity : Activity() {
    private lateinit var status: TextView
    private lateinit var logView: TextView
    @Volatile private var busy = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val pad = (16 * resources.displayMetrics.density).toInt()
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, pad) }
        status = TextView(this).apply { textSize = 16f }
        val openA11y = Button(this).apply { text = "1) เปิดสิทธิ์ ViralFlow Phone (การช่วยเหลือพิเศษ)"; setOnClickListener { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) } }
        val prompt = EditText(this).apply { setText("Create a vertical 9:16 video: a hand slowly lifts a white ceramic coffee mug from a wooden table, soft morning light, close-up"); minLines = 3 }
        val metaBtn = Button(this).apply { text = "2) ทดสอบทำคลิปใน Meta AI (ไม่โพสต์)"; setOnClickListener { runTest { MetaClipTest(this@MainActivity, ::say).run(prompt.text.toString()) } } }
        val dumpBtn = Button(this).apply {
            text = "บันทึกหน้าจอแอปอื่น (สลับไปแอปนั้นภายใน 10 วินาที)"
            setOnClickListener { runTest { say("สลับไปแอปที่ต้องการภายใน 10 วินาที"); Thread.sleep(10_000); say("บันทึกแล้ว: " + MetaClipTest(this@MainActivity, ::say).saveDump("screen")) } }
        }
        logView = TextView(this).apply { textSize = 13f; setTextIsSelectable(true) }
        listOf(status, openA11y, prompt, metaBtn, dumpBtn, logView).forEach { col.addView(it, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)) }
        setContentView(ScrollView(this).apply { addView(col) })
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.READ_MEDIA_VIDEO), 1)
        else requestPermissions(arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE), 1)
        say("ViralFlow Phone ${packageManager.getPackageInfo(packageName, 0).versionName} · Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}) · ${Build.MANUFACTURER} ${Build.MODEL}")
    }

    override fun onResume() {
        super.onResume()
        status.text = if (VfAccessibility.me != null) "✅ เปิดสิทธิ์แล้ว พร้อมทดสอบ" else "⚠️ ยังไม่ได้เปิดสิทธิ์: กดปุ่ม 1 แล้วเปิด ViralFlow Phone"
    }

    private fun say(msg: String) = runOnUiThread { logView.append("• $msg\n") }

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
