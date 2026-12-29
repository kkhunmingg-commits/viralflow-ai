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
}
