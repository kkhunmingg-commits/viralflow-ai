package ai.viralflow.phone

import android.content.Context
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform

/** Runs one phone_agent.py command inside the app, its printout going to `say`. */
object Agent {
    /** One job at a time, whether from a button or the background service. */
    val lock = Any()
    class Say(private val f: (String) -> Unit) { fun say(line: String) = f(line) }

    fun run(ctx: Context, argv: Array<String>, say: (String) -> Unit): Int {
        if (!Python.isStarted()) Python.start(AndroidPlatform(ctx.applicationContext))
        say("ระบบคอม: ${argv.joinToString(" ")}")
        val code = Python.getInstance().getModule("vf_phone").callAttr("run", argv, Say(say)).toInt()
        say(if (code == 0) "จบ (ไม่ได้โพสต์อะไร)" else "หยุด รหัส $code")
        return code
    }

    private fun py(ctx: Context) = run { if (!Python.isStarted()) Python.start(AndroidPlatform(ctx.applicationContext)); Python.getInstance().getModule("vf_phone") }

    /** ViralFlow's own addresses: the site, PC Luck's address, and the cable address (test builds). */
    private val OURS = setOf("https://nbtshqmtspgzrfzkqjxx.supabase.co/functions/v1/phone", "https://viralflow-ai-ivory.vercel.app", "https://luck.tail831301.ts.net", "http://localhost:3000", "http://127.0.0.1:3000")
    fun ours(address: String) = address.trimEnd('/') in OURS

    fun paired(ctx: Context): Boolean = py(ctx).callAttr("paired").toBoolean()

    fun pair(ctx: Context, code: String, address: String, say: (String) -> Unit): Boolean =
        py(ctx).callAttr("pair", code, address, Say(say)).toBoolean()

    fun setHomeIp(ctx: Context, ip: String) { py(ctx).callAttr("set_home_ip", ip) }

    fun unpair(ctx: Context) { py(ctx).callAttr("unpair") }

    /** 2 Jan: this phone's own plan (PlanActivity). */
    fun planGet(ctx: Context): org.json.JSONObject = org.json.JSONObject(py(ctx).callAttr("plan_get").toString())
    fun planDo(ctx: Context, body: org.json.JSONObject): org.json.JSONObject = org.json.JSONObject(py(ctx).callAttr("plan_do", body.toString()).toString())

    /** The app's log for the web (phone-dump), so a cable-free run can be read without adb. */
    fun sendLog(ctx: Context) {
        val f = java.io.File(ctx.filesDir, "app-log.txt")
        if (f.exists()) py(ctx).callAttr("send_log", f.readText().takeLast(60_000))
    }

    /** One ask for this phone's jobs. */
    fun jobsOnce(ctx: Context, say: (String) -> Unit): Int {
        say("ถามเว็บว่ามีงานไหม (1 ครั้ง)")
        return py(ctx).callAttr("jobs_once", Say(say)).toInt()
    }
}
