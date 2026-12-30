package ai.viralflow.phone

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import java.util.Calendar

/** 30 Dec: test and hand-over switches kept in prefs, settable on the page or over the cable (adb shell, which holds
 *  android.permission.DUMP; no other app can send these). */
object Switches {
    private fun p(ctx: Context) = ctx.getSharedPreferences("vf", Context.MODE_PRIVATE)
    /** Night test: practice and clip jobs may run 00:00-06:00; it ends by itself at the next 06:00. Never live posts. */
    fun nightTest(ctx: Context) = System.currentTimeMillis() < p(ctx).getLong("nightUntil", 0L)
    fun setNightTest(ctx: Context, on: Boolean) {
        val c = Calendar.getInstance()
        if (c.get(Calendar.HOUR_OF_DAY) >= 6) c.add(Calendar.DAY_OF_MONTH, 1)
        c.set(Calendar.HOUR_OF_DAY, 6); c.set(Calendar.MINUTE, 0); c.set(Calendar.SECOND, 0); c.set(Calendar.MILLISECOND, 0)
        p(ctx).edit().putLong("nightUntil", if (on) c.timeInMillis else 0L).apply()
    }
    fun night() = Calendar.getInstance().get(Calendar.HOUR_OF_DAY) < 6
    /** Resting now: night hours without the night test. */
    fun resting(ctx: Context) = night() && !nightTest(ctx)
    /** The computer is running a job on this phone over the cable: the app starts nothing until this time. */
    fun pcBusyUntil(ctx: Context) = p(ctx).getLong("pcBusyUntil", 0L)
    fun pcBusy(ctx: Context) = System.currentTimeMillis() < pcBusyUntil(ctx)
    fun setPcBusy(ctx: Context, seconds: Long) {
        p(ctx).edit().putLong("pcBusyUntil", if (seconds > 0) System.currentTimeMillis() + seconds.coerceAtMost(3600) * 1000 else 0L).apply()
    }
}

/** adb shell am broadcast -a ai.viralflow.phone.PC_JOB --el seconds 1200   (0 = the computer's job ended)
 *  adb shell am broadcast -a ai.viralflow.phone.NIGHT_TEST --ez on true
 *  (with -n ai.viralflow.phone/.ControlReceiver) */
class ControlReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, i: Intent) {
        when (i.action) {
            "ai.viralflow.phone.PC_JOB" -> {
                val s = i.getLongExtra("seconds", i.getIntExtra("seconds", 0).toLong())
                Switches.setPcBusy(ctx, s)
                JobService.log(ctx, if (s > 0) "คอมกำลังทำงานกับมือถือเครื่องนี้ แอปไม่เริ่มงานจนกว่าคอมจะเสร็จ (สูงสุด ${s.coerceAtMost(3600)} วินาที)" else "คอมทำงานเสร็จแล้ว แอปรับงานต่อได้")
            }
            "ai.viralflow.phone.NIGHT_TEST" -> {
                val on = i.getBooleanExtra("on", false)
                Switches.setNightTest(ctx, on)
                JobService.log(ctx, if (on) "เปิดสวิตช์ทดสอบกลางคืนแล้ว: งานซ้อมและงานคลิปทำได้ช่วง 00:00-06:00 ปิดเองตอน 06:00 (ไม่ใช้กับโพสต์จริง)" else "ปิดสวิตช์ทดสอบกลางคืนแล้ว")
                JobService.ensure(ctx, "สวิตช์ทดสอบกลางคืน")
            }
        }
    }
}
