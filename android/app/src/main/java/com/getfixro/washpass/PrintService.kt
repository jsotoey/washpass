package com.getfixro.washpass

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Background printer: every few seconds asks WashPass for slips started on a
 * phone or tablet and prints them here, whether or not the WashPass screen is
 * open. Runs as a foreground service so Android keeps it alive; starts again
 * after a restart (BootReceiver).
 */
class PrintService : Service() {
    @Volatile private var running = false
    private var worker: Thread? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startForeground(NOTE_ID, note())
        if (!running) {
            running = true
            worker = Thread({ loop() }, "washpass-print").also { it.isDaemon = true; it.start() }
        }
        return START_STICKY
    }

    override fun onDestroy() { running = false; worker?.interrupt(); super.onDestroy() }

    private fun loop() {
        var wait = 3000L
        while (running) {
            try {
                val p = prefs(this)
                val key = p.getString("printKey", null)
                val base = p.getString("printBase", null) ?: BuildConfig.WASHPASS_URL
                if (key.isNullOrBlank()) { wait = 15000L } else {
                    val c = (URL("$base/api/printq/device").openConnection() as HttpURLConnection).apply {
                        connectTimeout = 8000; readTimeout = 8000
                        setRequestProperty("x-print-key", key)
                    }
                    val code = c.responseCode
                    if (code == 200) {
                        val body = c.inputStream.bufferedReader().readText()
                        val jobs = JSONObject(body).optJSONArray("jobs")
                        if (jobs != null) for (i in 0 until jobs.length()) {
                            val j = jobs.optJSONObject(i) ?: continue
                            val why = SlipPrinter.print(this, j)
                            if (why.isNotEmpty()) android.util.Log.w("WashPass", "background print: $why")
                        }
                        wait = 3000L
                    } else wait = if (code == 401) 60000L else 10000L
                    c.disconnect()
                }
            } catch (e: InterruptedException) { return
            } catch (e: Throwable) { wait = 10000L }
            try { Thread.sleep(wait) } catch (e: InterruptedException) { return }
        }
    }

    private fun note(): Notification {
        val nm = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL, "WashPass printing", NotificationManager.IMPORTANCE_MIN))
        }
        val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(this)
        return b.setContentTitle("WashPass").setContentText("Ready to print ticket slips")
            .setSmallIcon(android.R.drawable.ic_menu_send).setOngoing(true).build()
    }

    companion object {
        private const val CHANNEL = "washpass-print"
        private const val NOTE_ID = 7101
        fun prefs(ctx: Context) = ctx.getSharedPreferences("washpass", Context.MODE_PRIVATE)
        fun start(ctx: Context) {
            if (prefs(ctx).getString("printKey", null).isNullOrBlank()) return
            val i = Intent(ctx, PrintService::class.java)
            try { if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i) } catch (e: Throwable) {}
        }
    }
}

/** Starts the background printer again after the device restarts. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) { PrintService.start(ctx) }
}
