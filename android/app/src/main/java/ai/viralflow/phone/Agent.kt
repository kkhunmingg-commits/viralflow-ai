package ai.viralflow.phone

import android.content.Context
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform

/** Runs one phone_agent.py command inside the app, its printout going to `say`. */
object Agent {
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
    private val OURS = setOf("https://viralflow-ai-ivory.vercel.app", "https://luck.tail831301.ts.net", "http://localhost:3000", "http://127.0.0.1:3000")
    fun ours(address: String) = address.trimEnd('/') in OURS

    fun paired(ctx: Context): Boolean = py(ctx).callAttr("paired").toBoolean()

    fun pair(ctx: Context, code: String, address: String, say: (String) -> Unit): Boolean =
        py(ctx).callAttr("pair", code, address, Say(say)).toBoolean()

    fun unpair(ctx: Context) { py(ctx).callAttr("unpair") }

    /** One ask for this phone's jobs (no polling: that waits for Lucky's approval). */
    fun jobsOnce(ctx: Context, say: (String) -> Unit): Int {
        say("ถามเว็บว่ามีงานไหม (1 ครั้ง)")
        return py(ctx).callAttr("jobs_once", Say(say)).toInt()
    }
}
