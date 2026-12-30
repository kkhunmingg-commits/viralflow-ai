package ai.viralflow.phone

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper

/** 30 Dec: one harmless drop-down notification after a chosen delay, from a high-importance channel, to test that
 *  jobs wait while a notification covers a button. It opens nothing (no tap action) and goes away by itself. */
object TestNotice {
    fun later(ctx: Context, secs: Int) {
        Handler(Looper.getMainLooper()).postDelayed({ show(ctx) }, secs * 1000L)
    }

    fun showNow(ctx: Context) = show(ctx)

    private fun show(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(NotificationChannel("test-drop", "ทดสอบการแจ้งเตือน", NotificationManager.IMPORTANCE_HIGH))
        @Suppress("DEPRECATION")
        val b = if (Build.VERSION.SDK_INT >= 26) android.app.Notification.Builder(ctx, "test-drop") else android.app.Notification.Builder(ctx)
        val n = b.setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("ViralFlow ทดสอบ")
            .setContentText("แจ้งเตือนทดสอบ ไม่มีอะไรต้องทำ")
            .setAutoCancel(true)
            .setTimeoutAfter(15_000)
            .apply { @Suppress("DEPRECATION") if (Build.VERSION.SDK_INT < 26) setPriority(android.app.Notification.PRIORITY_HIGH) }
            .build()
        nm.notify(4242, n)
    }
}
