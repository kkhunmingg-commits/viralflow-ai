package ai.viralflow.phone

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import java.io.File
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/** 30 Dec: asks the web for this phone's jobs by itself, cable-free, while switched on (after Lucky's card).
 *  Every 5 min when nothing waits, every 60 s while jobs come, never 00:00-06:00, at most 250 asks a day. */
class JobService : Service() {
    companion object {
        const val IDLE_S = 300L; const val BUSY_S = 60L; const val DAY_CAP = 250
        fun enabled(ctx: Context) = ctx.getSharedPreferences("vf", MODE_PRIVATE).getBoolean("autoJobs", false)
        fun setEnabled(ctx: Context, on: Boolean) {
            ctx.getSharedPreferences("vf", MODE_PRIVATE).edit().putBoolean("autoJobs", on).apply()
            val i = Intent(ctx, JobService::class.java)
            if (on) { if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i) } else ctx.stopService(i)
        }
        /** The app's own log, kept on the phone and sent to the web after each job round (no cable needed). */
        fun log(ctx: Context, line: String) {
            val f = File(ctx.filesDir, "app-log.txt")
            if (f.length() > 400_000) f.writeText(f.readText().takeLast(200_000))
            f.appendText("${SimpleDateFormat("MM-dd HH:mm:ss", Locale.US).format(Date())} $line\n")
        }
        @Volatile var lastStatus = ""
        /** The loop's heartbeat (ms): every 2 s while it waits or works. 0 = not running in this process. */
        @Volatile var beat = 0L
        /** True while the loop's thread lives in this process (a long job doesn't beat). */
        @Volatile var alive = false
        fun lastCheck(ctx: Context) = ctx.getSharedPreferences("vf", MODE_PRIVATE).getLong("lastCheck", 0L)
        fun nextCheck(ctx: Context) = ctx.getSharedPreferences("vf", MODE_PRIVATE).getLong("nextCheck", 0L)
        /** 30 Dec: started again after an update, a restart, opening the app, or the system ending it, when switched
         *  on. It never asks sooner than its own next time, so restarts don't add checks. */
        fun ensure(ctx: Context, why: String) {
            if (!enabled(ctx) || alive || System.currentTimeMillis() - beat < 30_000) return
            log(ctx, "เริ่มเช็คงานอัตโนมัติอีกครั้ง ($why)")
            try {
                val i = Intent(ctx, JobService::class.java)
                if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i)
            } catch (e: Exception) { log(ctx, "เริ่มเช็คงานไม่ได้ ($why): ${e.message}") }
        }
        /** For the page: overdue when switched on and the next check is more than 3 minutes late (not 00:00-06:00). */
        fun overdue(ctx: Context): Boolean {
            if (!enabled(ctx) || Calendar.getInstance().get(Calendar.HOUR_OF_DAY) < 6) return false
            val next = nextCheck(ctx)
            return next == 0L || System.currentTimeMillis() > next + 180_000 && !alive || !alive && System.currentTimeMillis() - beat > 180_000
        }
    }

    @Volatile private var running = false

    override fun onBind(i: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(1, note("ViralFlow Phone รอรับงานจากเว็บ"))
        if (!running) { running = true; Thread(::loop, "vf-jobs").start() }
        return START_STICKY
    }

    override fun onDestroy() { running = false; beat = 0L; super.onDestroy() }

    private fun note(text: String): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(NotificationChannel("jobs", "รับงานจากเว็บ", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, "jobs") else @Suppress("DEPRECATION") Notification.Builder(this)
        return b.setContentTitle("ViralFlow Phone").setContentText(text).setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentIntent(open).setOngoing(true).build()
    }

    private fun status(text: String) {
        lastStatus = text
        getSystemService(NotificationManager::class.java).notify(1, note(text))
    }

    private fun asksToday(): Int {
        val p = getSharedPreferences("vf", MODE_PRIVATE); val day = SimpleDateFormat("yyyyMMdd", Locale.US).format(Date())
        if (p.getString("askDay", "") != day) p.edit().putString("askDay", day).putInt("asks", 0).apply()
        return p.getInt("asks", 0)
    }
    private fun countAsk() { val p = getSharedPreferences("vf", MODE_PRIVATE); p.edit().putInt("asks", p.getInt("asks", 0) + 1).apply() }

    private fun loop() {
        alive = true
        try { loopBody() } finally { alive = false; beat = 0L }
    }

    private fun loopBody() {
        val say: (String) -> Unit = { log(this, it) }
        val p = getSharedPreferences("vf", MODE_PRIVATE)
        // After a restart: wait for the time already planned (at most 5 min), never an extra check.
        val planned = nextCheck(this) - System.currentTimeMillis()
        if (planned in 1..IDLE_S * 1000) {
            status("เช็คงานครั้งต่อไป ${SimpleDateFormat("HH:mm", Locale.US).format(Date(nextCheck(this)))}")
            val end = System.currentTimeMillis() + planned
            while (running && enabled(this) && System.currentTimeMillis() < end) { beat = System.currentTimeMillis(); Thread.sleep(2000) }
        }
        while (running && enabled(this)) {
            beat = System.currentTimeMillis()
            var wait = IDLE_S
            val hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
            when {
                hour < 6 -> status("พัก 00:00-06:00 ไม่เช็คงาน")
                asksToday() >= DAY_CAP -> status("วันนี้เช็คงานครบ $DAY_CAP ครั้งแล้ว พรุ่งนี้เช็คต่อ")
                VfAccessibility.me == null -> status("⚠️ ผู้ช่วยกดหน้าจอปิดอยู่ เปิดแอปเพื่อดูวิธีแก้")
                else -> {
                    countAsk()
                    p.edit().putLong("lastCheck", System.currentTimeMillis()).apply()
                    val took = try { synchronized(Agent.lock) { Agent.jobsOnce(this, say) } } catch (e: Exception) { say("❌ ${e.message}"); 0 }
                    if (took < 0) {
                        setEnabled(this, false); status("⚠️ ต้องจับคู่มือถือกับเว็บใหม่ (เปิดแอป)"); break
                    }
                    if (took > 0) {
                        wait = BUSY_S
                        try { Agent.sendLog(this) } catch (e: Exception) { say("ส่ง log ไม่สำเร็จ: ${e.message}") }
                    }
                    status(if (took > 0) "ทำงานเสร็จ $took งาน เช็คอีกครั้งใน 1 นาที" else "ไม่มีงาน เช็คอีกครั้งใน 5 นาที")
                }
            }
            val end = System.currentTimeMillis() + wait * 1000
            p.edit().putLong("nextCheck", end).apply()
            while (running && enabled(this) && System.currentTimeMillis() < end) { beat = System.currentTimeMillis(); Thread.sleep(2000) }
        }
        running = false
        stopSelf()
    }
}

/** After a restart, starts checking for jobs again if it was switched on. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, i: Intent) {
        if (i.action == Intent.ACTION_BOOT_COMPLETED || i.action == Intent.ACTION_MY_PACKAGE_REPLACED)
            JobService.ensure(ctx, if (i.action == Intent.ACTION_BOOT_COMPLETED) "เปิดเครื่องใหม่" else "อัปเดตแอป")
    }
}
