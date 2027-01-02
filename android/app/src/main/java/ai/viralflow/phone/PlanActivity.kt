package ai.viralflow.phone

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject

/** 2 Jan (Lucky: "ทำให้จบในมือถือเลย"): start and stop this phone's own plan without the computer or the website.
 *  It reads the plan only while this screen is open, at most once a minute; nothing here runs in the background.
 *  A plan started here is practice unless the server's own switch for this phone (phoneLive) allows more. */
class PlanActivity : Activity() {
    private lateinit var col: LinearLayout
    private val dp by lazy { resources.displayMetrics.density }
    private val main = Handler(Looper.getMainLooper())
    private var shown = false
    private var busy = false
    private val again = Runnable { load() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding((16 * dp).toInt(), (16 * dp).toInt(), (16 * dp).toInt(), (16 * dp).toInt()) }
        setContentView(ScrollView(this).apply { addView(col) })
    }

    override fun onResume() { super.onResume(); shown = true; load() }
    override fun onPause() { shown = false; main.removeCallbacks(again); super.onPause() }

    private fun load() {
        main.removeCallbacks(again)
        if (!shown || busy) return
        busy = true
        Thread {
            val r = try { Result.success(Agent.planGet(applicationContext)) } catch (e: Exception) { Result.failure(e) }
            main.post {
                busy = false
                r.fold({ draw(it) }, { clear(); line("อ่านแผนไม่ได้: ${it.message ?: it}", red = true); button("ลองใหม่") { load() } })
                if (shown) main.postDelayed(again, 60_000)
            }
        }.start()
    }

    private fun act(body: JSONObject) {
        if (busy) return
        busy = true
        Thread {
            val r = try { Result.success(Agent.planDo(applicationContext, body)) } catch (e: Exception) { Result.failure(e) }
            main.post { busy = false; r.onFailure { line("❌ ${it.message ?: it}", red = true) }; load() }
        }.start()
    }

    private fun draw(data: JSONObject) {
        clear()
        title("แผนโพสต์ของมือถือเครื่องนี้")
        val plan = data.optJSONObject("plan")
        val running = plan != null && plan.optBoolean("running", plan.str("stoppedAt").isEmpty() && plan.str("finishedAt").isEmpty())
        if (plan != null) {
            line((if (running) "🟢 กำลังทำ" else "⚪ จบแล้ว") + (if (plan.optBoolean("live")) " · โพสต์จริง" else " · ซ้อม (ไม่โพสต์จริง)") +
                " · รอบ ${plan.optInt("roundsStarted")}/${plan.optInt("rounds")}" +
                (if (running && plan.str("nextRoundAt").isNotEmpty()) " · รอบต่อไป ${hm(plan.str("nextRoundAt"))}" else ""))
            plan.optJSONObject("counts")?.let { c ->
                val names = mapOf("MAKE" to "รอทำคลิป", "MAKING" to "กำลังทำคลิป", "READY" to "คลิปพร้อม", "POSTING" to "กำลังโพสต์", "DONE" to "เสร็จ", "STOPPED" to "หยุด")
                line(names.mapNotNull { (k, v) -> c.optInt(k).takeIf { it > 0 }?.let { "$v $it" } }.joinToString(" · ").ifEmpty { "ยังไม่มีคลิป" })
            }
            plan.optJSONArray("posts")?.let { ps -> for (i in 0 until ps.length()) ps.optJSONObject(i)?.let { p ->
                line("• ${p.str("platform")} ${p.str("account")}: ${p.str("status")}" + p.str("note").let { if (it.isEmpty()) "" else " ($it)" }, size = 14f)
            } }
            if (plan.str("quotaUntil").isNotEmpty()) line("Meta AI โควต้าทำคลิปหมด ทำต่อได้ ${plan.str("quotaUntil").take(10)}", size = 14f, red = true)
            plan.optJSONArray("places")?.let { ps -> for (i in 0 until ps.length()) ps.optJSONObject(i)?.let { p ->
                line("◦ ${p.str("account")}: ${p.str("product").take(40)} · ${p.str("state")}" + p.str("note").let { if (it.isEmpty()) "" else " ($it)" }, size = 14f)
            } }
            if (plan.str("note").isNotEmpty()) line(plan.str("note"), size = 14f)
            if (running) button("⏹ หยุดแผนนี้") { act(JSONObject().put("do", "stop").put("id", plan.str("id"))) }
        } else line("ยังไม่มีแผน")
        if (running) return
        val ch = data.optJSONObject("choices") ?: JSONObject()
        title("เริ่มแผนใหม่")
        val live = ch.optBoolean("live")
        if (live) line("⚠️ แผนนี้จะโพสต์จริง (สวิตช์โพสต์จริงของมือถือเครื่องนี้เปิดอยู่)", bold = true, red = true)
        else line("แผนนี้เป็นการซ้อม: ทำคลิป ตรวจสินค้า แล้วหยุดที่ปุ่มโพสต์ ไม่โพสต์จริง", size = 14f)
        line("บัญชี TikTok", bold = true)
        val accounts = checks(ch.optJSONArray("accounts")) { it.str("name") to it.str("id") }
        line("โพสต์ต่อที่", bold = true)
        val socials = checks(ch.optJSONArray("socials")) { it.optString("name", it.str("id")) to it.str("id") }
        val d = ch.optJSONObject("defaults") ?: JSONObject()
        val rounds = number("จำนวนรอบ", d.optInt("rounds", 1))
        val gap = number("TikTok ห่างกันกี่ชั่วโมง", d.optInt("gapHours", 2))
        val socialGap = number("แอปอื่นห่างกันกี่ชั่วโมง", d.optInt("socialGapHours", 3))
        val cap = number("โพสต์มากสุดต่อวัน", d.optInt("dailyCap", 10))
        button("▶ เริ่มแผน") {
            val a = accounts.filter { it.first.isChecked }.map { it.second }
            if (a.isEmpty()) { line("เลือกบัญชีอย่างน้อย 1 บัญชี", red = true); return@button }
            act(JSONObject().put("do", "start").put("live", live).put("socialGapHours", socialGap.text.toString().toIntOrNull() ?: 3)
                .put("dailyCap", cap.text.toString().toIntOrNull() ?: 10).put("accounts", JSONArray(a)).put("socials", JSONArray(socials.filter { it.first.isChecked }.map { it.second }))
                .put("rounds", rounds.text.toString().toIntOrNull() ?: 1).put("gapHours", gap.text.toString().toIntOrNull() ?: 2))
        }
    }

    /** Each choice is an object {id, name} or a plain string. */
    private fun checks(arr: JSONArray?, pick: (JSONObject) -> Pair<String, String>): List<Pair<CheckBox, String>> {
        val out = mutableListOf<Pair<CheckBox, String>>()
        if (arr == null || arr.length() == 0) { line("ไม่มี", size = 14f); return out }
        for (i in 0 until arr.length()) {
            val (name, id) = arr.optJSONObject(i)?.let(pick) ?: arr.optString(i).let { it to it }
            val box = CheckBox(this).apply { text = name; textSize = 16f; isChecked = true }
            add(box); out += box to id
        }
        return out
    }

    private fun number(label: String, value: Int): EditText {
        line(label, bold = true)
        return EditText(this).apply { inputType = InputType.TYPE_CLASS_NUMBER; setText(value.toString()) }.also { add(it) }
    }

    private fun hm(iso: String) = try {
        val utc = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", java.util.Locale.US).apply { timeZone = java.util.TimeZone.getTimeZone("UTC") }
        java.text.SimpleDateFormat("HH:mm", java.util.Locale.US).format(utc.parse(iso.take(19))!!)
    } catch (e: Exception) { iso }

    private fun clear() = col.removeAllViews()
    private fun title(t: String) = add(TextView(this).apply { text = t; textSize = 19f; setTypeface(null, Typeface.BOLD); setPadding(0, (14 * dp).toInt(), 0, 0) })
    private fun line(t: String, size: Float = 15f, bold: Boolean = false, red: Boolean = false) = add(TextView(this).apply {
        text = t; textSize = size; if (bold) setTypeface(null, Typeface.BOLD); if (red) setTextColor(Color.rgb(200, 0, 0)) })
    private fun button(t: String, f: () -> Unit) = add(Button(this).apply { text = t; textSize = 17f; minHeight = (56 * dp).toInt(); setOnClickListener { f() } })
    private fun add(v: android.view.View) = col.addView(v, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT).apply { topMargin = (4 * dp).toInt() })
}

/** A text field, "" when missing or JSON null (org.json gives "null" for null). */
private fun JSONObject.str(key: String): String = if (isNull(key)) "" else optString(key)
