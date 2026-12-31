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
        const val IDLE_S = 300L; const val BUSY_S = 60L; const val DAY_CAP = 300; const val NIGHT_CAP = 90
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
        @Volatile var me: JobService? = null
        /** Exact alarms: always on Android 11 and older; on 12+ only when the person allowed them. */
        fun exactAllowed(ctx: Context): Boolean = Build.VERSION.SDK_INT < 31 ||
            ctx.getSystemService(android.app.AlarmManager::class.java).canScheduleExactAlarms()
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
            if (!enabled(ctx) || Switches.resting(ctx)) return false
            val next = nextCheck(ctx)
            return next == 0L || System.currentTimeMillis() > next + 180_000 && !alive || !alive && System.currentTimeMillis() - beat > 180_000
        }
    }

    @Volatile private var running = false

    override fun onBind(i: Intent?): IBinder? = null

    override fun onCreate() { super.onCreate(); me = this }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, note("ViralFlow Phone รอรับงานจากเว็บ"), android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        else startForeground(1, note("ViralFlow Phone รอรับงานจากเว็บ"))
        if (!running) { running = true; Thread(::loop, "vf-jobs").start() }
        return START_STICKY
    }

    /** 31 Dec: a service type with a daily limit (Android 15+) is stopped cleanly; the next alarm starts it again. */
    override fun onTimeout(startId: Int, fgsType: Int) { log(this, "Android ขอให้หยุดบริการเช็คงานชั่วคราว (หมดเวลาของประเภทบริการ) จะเริ่มใหม่รอบถัดไป"); stopSelf() }

    override fun onDestroy() { running = false; beat = 0L; if (me === this) me = null; poke(); super.onDestroy() }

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

    /** 30 Dec: checks are counted apart for 00:00-06:00 (night test, at most NIGHT_CAP) and 06:00-24:00 (at most DAY_CAP),
     *  so a night of testing never eats into the next day's checks. */
    private fun night() = Calendar.getInstance().get(Calendar.HOUR_OF_DAY) < 6
    private fun asksToday(): Int {
        val p = getSharedPreferences("vf", MODE_PRIVATE); val day = SimpleDateFormat("yyyyMMdd", Locale.US).format(Date())
        if (p.getString("askDay", "") != day) p.edit().putString("askDay", day).putInt("asks", 0).putInt("nightAsks", 0).apply()
        return p.getInt(if (night()) "nightAsks" else "asks", 0)
    }
    private fun capOf() = if (night()) NIGHT_CAP else DAY_CAP
    private fun countAsk() { val p = getSharedPreferences("vf", MODE_PRIVATE); val k = if (night()) "nightAsks" else "asks"; p.edit().putInt(k, p.getInt(k, 0) + 1).apply() }
    /** Once per day and part: the cap reached is written to the log, sent to the web (one call) and kept for the page. */
    private fun capReached() {
        val p = getSharedPreferences("vf", MODE_PRIVATE)
        val key = SimpleDateFormat("yyyyMMdd", Locale.US).format(Date()) + if (night()) "n" else "d"
        if (p.getString("capHit", "") == key) return
        p.edit().putString("capHit", key).apply()
        log(this, "⚠️ เช็คงานครบ ${capOf()} ครั้งของ${if (night()) "ช่วงกลางคืน" else "วันนี้"}แล้ว แอปหยุดเช็คงาน${if (night()) "จนถึง 06:00" else "จนถึงเที่ยงคืน"} งานที่เหลือรออยู่ในคิว")
        try { Agent.sendLog(this) } catch (e: Exception) {}
    }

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
            waitUntil(System.currentTimeMillis() + planned)
        }
        while (running && enabled(this)) {
            beat = System.currentTimeMillis()
            var wait = IDLE_S
            val hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
            when {
                hour < 6 && !Switches.nightTest(this) -> status("พัก 00:00-06:00 ไม่เช็คงาน")
                Switches.pcBusy(this) -> status("คอมกำลังทำงานกับมือถือเครื่องนี้ รอให้คอมเสร็จก่อน")
                asksToday() >= capOf() -> { capReached(); status("⚠️ เช็คงานครบ ${capOf()} ครั้ง${if (night()) "ของกลางคืนแล้ว เช็คต่อ 06:00" else "ของวันนี้แล้ว เช็คต่อหลังเที่ยงคืน"}") }
                VfAccessibility.me == null -> status("⚠️ ผู้ช่วยกดหน้าจอปิดอยู่ เปิดแอปเพื่อดูวิธีแก้")
                else -> {
                    countAsk()
                    p.edit().putLong("lastCheck", System.currentTimeMillis()).apply()
                    // 30 Dec: awake from the check to its end (the whole job), with Wi-Fi kept up; always released.
                    val wl = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "vf:check")
                    @Suppress("DEPRECATION")
                    val wifi = (applicationContext.getSystemService(Context.WIFI_SERVICE) as android.net.wifi.WifiManager)
                        .createWifiLock(android.net.wifi.WifiManager.WIFI_MODE_FULL_HIGH_PERF, "vf:check")
                    var took = 0
                    try {
                        wl.acquire(25 * 60_000L); wifi.acquire()
                        took = try { synchronized(Agent.lock) { Agent.jobsOnce(this, say) } } catch (e: Exception) { say("❌ ${e.message}"); 0 }
                        if (took > 0) try { Agent.sendLog(this) } catch (e: Exception) { say("ส่ง log ไม่สำเร็จ: ${e.message}") }
                    } finally {
                        try { if (wifi.isHeld) wifi.release() } catch (e: Exception) {}
                        try { if (wl.isHeld) wl.release() } catch (e: Exception) {}
                    }
                    if (took < 0) {
                        setEnabled(this, false); status("⚠️ ต้องจับคู่มือถือกับเว็บใหม่ (เปิดแอป)"); break
                    }
                    if (took > 0) wait = BUSY_S
                    status(if (took > 0) "ทำงานเสร็จ $took งาน เช็คอีกครั้งใน 1 นาที" else "ไม่มีงาน เช็คอีกครั้งใน 5 นาที")
                }
            }
            val end = System.currentTimeMillis() + wait * 1000
            p.edit().putLong("nextCheck", end).apply()
            waitUntil(end)
        }
        running = false
        cancelAlarm()
        stopSelf()
    }

    private val tick = Object()

    /** 30 Dec: with the screen off and no cable the processor sleeps, and a sleeping thread doesn't count the time.
     *  An alarm that also fires in idle mode wakes the phone for each next check (Android may stretch it to about
     *  9-15 min in deep idle); planned and real times go to the log. */
    private fun waitUntil(end: Long) {
        setAlarm(end)
        while (running && enabled(this) && System.currentTimeMillis() < end) {
            beat = System.currentTimeMillis()
            synchronized(tick) { tick.wait(2000) }
        }
        val late = (System.currentTimeMillis() - end) / 1000
        val hm = SimpleDateFormat("HH:mm:ss", Locale.US)
        if (running && enabled(this)) log(this, "ปลุกเช็คงาน: ตั้งไว้ ${hm.format(Date(end))} · จริง ${hm.format(Date())}${if (late > 20) " (ช้า $late วินาที)" else ""}")
    }

    private fun alarmIntent(): PendingIntent =
        PendingIntent.getBroadcast(this, 7, Intent(this, AlarmReceiver::class.java), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

    private fun setAlarm(at: Long) {
        val am = getSystemService(android.app.AlarmManager::class.java)
        try {
            if (exactAllowed(this)) am.setExactAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP, at, alarmIntent())
            else am.setAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP, at, alarmIntent())
        } catch (e: SecurityException) {
            am.setAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP, at, alarmIntent())
        }
    }

    private fun cancelAlarm() { try { getSystemService(android.app.AlarmManager::class.java).cancel(alarmIntent()) } catch (e: Exception) {} }

    fun poke() { synchronized(tick) { tick.notifyAll() } }
}

/** The next-check alarm: wakes the loop (holding the phone awake for a moment), or starts it again if it was ended. */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, i: Intent) {
        ctx.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "vf:alarm").acquire(30_000)
        val svc = JobService.me
        if (svc != null && JobService.alive) svc.poke() else { JobService.beat = 0L; JobService.ensure(ctx, "นาฬิกาปลุก") }
    }
}

/** After a restart, starts checking for jobs again if it was switched on. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, i: Intent) {
        if (i.action == Intent.ACTION_BOOT_COMPLETED || i.action == Intent.ACTION_MY_PACKAGE_REPLACED)
            JobService.ensure(ctx, if (i.action == Intent.ACTION_BOOT_COMPLETED) "เปิดเครื่องใหม่" else "อัปเดตแอป")
    }
}
