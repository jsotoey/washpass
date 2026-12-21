package com.getfixro.washpass

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Bundle
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

/**
 * WashPass on Clover devices: the WashPass screens full screen, plus a small
 * bridge (window.CloverBridge) for the things only the device can do:
 * Clover's own payment screen, saving a card with a tap or dip, and printing.
 * Card numbers never pass through WashPass: Clover hands back tokens only.
 */
class MainActivity : AppCompatActivity() {

    lateinit var web: WebView
        private set
    private lateinit var bridge: CloverBridge
    private var pendingCamera: PermissionRequest? = null

    // Clover sends every barcode scan (built-in scanner or a USB scanner) as a broadcast
    private val scanReceiver = object : BroadcastReceiver() {
        override fun onReceive(ctx: Context, intent: Intent) {
            val code = intent.getStringExtra("Barcode") ?: runCatching {
                val cls = Class.forName("com.clover.sdk.v3.scanner.BarcodeResult")
                val r = cls.getConstructor(Intent::class.java).newInstance(intent)
                cls.getMethod("getBarcode").invoke(r) as? String
            }.getOrNull() ?: return
            toPage("scan", org.json.JSONObject().put("code", code).toString())
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        PrintService.start(this)
        super.onCreate(savedInstanceState)
        web = WebView(this)
        setContentView(web)

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true // the staff PIN and defaults live in localStorage
            mediaPlaybackRequiresUserGesture = false // live plate camera
            userAgentString = "$userAgentString WashPassClover/${BuildConfig.VERSION_NAME}"
        }

        bridge = CloverBridge(this)
        web.addJavascriptInterface(bridge, "CloverBridge")

        web.webViewClient = object : WebViewClient() {
            // Stay inside WashPass; anything else (the public website) opens in the browser
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url.toString()
                if (url.startsWith(BuildConfig.WASHPASS_URL)) return false
                startActivity(Intent(Intent.ACTION_VIEW, request.url))
                return true
            }

            // No internet and WashPass not saved on this device yet: a plain
            // screen that says what to do, instead of the browser's error page
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: android.webkit.WebResourceError) {
                if (!request.isForMainFrame) return
                val html = """<html><body style="font-family:sans-serif;background:#0c2236;color:#fff;padding:28px;text-align:center">
                    <h1 style="color:#ffb4a8">OFFLINE</h1>
                    <p style="font-size:20px">WashPass can't reach the internet.</p>
                    <p style="font-size:18px">Ring up washes in <b>Clover Register</b>. Members: Member Wash ${'$'}0. Write the plate in the order note.</p>
                    <p><button style="font-size:20px;padding:14px 26px;border-radius:12px;border:0" onclick="CloverBridge.exitApp()">Go to Clover</button>
                    <button style="font-size:20px;padding:14px 26px;border-radius:12px;border:0;margin-left:10px" onclick="location.href='${BuildConfig.WASHPASS_URL}/?device=clover'">Try again</button></p>
                    </body></html>"""
                view.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
            }
        }

        web.webChromeClient = object : WebChromeClient() {
            // The plate scanner asks for the camera through the web page
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE !in request.resources) {
                        request.deny(); return@runOnUiThread
                    }
                    if (hasCamera()) request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                    else {
                        pendingCamera = request
                        ActivityCompat.requestPermissions(this@MainActivity, arrayOf(Manifest.permission.CAMERA), REQ_CAMERA)
                    }
                }
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack() else finish()
            }
        })

        if (savedInstanceState != null) web.restoreState(savedInstanceState)
        else web.loadUrl("${BuildConfig.WASHPASS_URL}/?device=clover")
    }

    private fun hasCamera() =
        ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_CAMERA) {
            val req = pendingCamera ?: return
            pendingCamera = null
            if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) req.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
            else req.deny()
        }
    }

    @Deprecated("Clover's pay screen reports back through onActivityResult")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == CloverBridge.REQ_PAY) bridge.onPayResult(resultCode, data)
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        handler.removeCallbacks(poller); handler.postDelayed(poller, 600)
        if (::bridge.isInitialized) bridge.onBackFromRegister()
        // Always keep Clover's Back / Home buttons on screen so staff can leave WashPass
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = android.view.View.SYSTEM_UI_FLAG_VISIBLE
        @Suppress("DEPRECATION")
        window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_FULLSCREEN)
        if (!scanReceiverOn) {
            val f = IntentFilter("com.clover.BarcodeBroadcast")
            if (android.os.Build.VERSION.SDK_INT >= 33) registerReceiver(scanReceiver, f, Context.RECEIVER_EXPORTED)
            else @Suppress("UnspecifiedRegisterReceiverFlag") registerReceiver(scanReceiver, f)
            scanReceiverOn = true
        }
    }
    private var scanReceiverOn = false

    override fun onPause() {
        resumed = false
        handler.removeCallbacks(poller)
        super.onPause()
        if (::bridge.isInitialized && bridge.sideButton == "plate") { sideLog("WashPass paused"); handler.postDelayed({ pollScanner("pause") }, 250) }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) {
            if (::bridge.isInitialized && bridge.sideButton == "plate") { sideLog("WashPass lost focus"); handler.postDelayed({ pollScanner("focus") }, 250) }
        } else if (pendingPlateCam) handler.postDelayed({ firePlateCam() }, 350)
    }

    /**
     * The Flex's side button opens Clover's barcode scanner. At the greeter
     * (side button = plate) close it and open WashPass's plate camera
     * instead; at the counter leave it, so the slip barcode scans.
     * Clover's scanner screen doesn't always take focus from WashPass, so
     * also poll whether it's running while WashPass is on screen.
     */
    private val handler = android.os.Handler(android.os.Looper.getMainLooper())
    var resumed = false
    private var lastTake = 0L
    private var pendingPlateCam = false

    fun sideLog(msg: String) { if (::bridge.isInitialized) bridge.addSideLog(msg) }

    private val poller = object : Runnable {
        override fun run() {
            if (!resumed) return
            pollScanner("poll")
            handler.postDelayed(this, 600)
        }
    }

    private fun pollScanner(why: String) {
        if (!::bridge.isInitialized || bridge.sideButton != "plate") return
        if (System.currentTimeMillis() - lastTake < 3000) return
        Thread {
            val busy = runCatching { com.clover.sdk.v3.scanner.BarcodeScanner(this).isProcessing }
            runOnUiThread {
                if (busy.isFailure) { if (why != "poll") sideLog("can't ask Clover scanner: ${busy.exceptionOrNull()?.javaClass?.simpleName}"); return@runOnUiThread }
                if (busy.getOrNull() != true) { if (why != "poll") sideLog("Clover scanner not running ($why)"); return@runOnUiThread }
                takeOver(why)
            }
        }.start()
    }

    private fun takeOver(why: String) {
        lastTake = System.currentTimeMillis()
        sideLog("Clover scanner running ($why), closing it")
        Thread {
            val r = runCatching { com.clover.sdk.v3.scanner.BarcodeScanner(this).stopScan() }
            runOnUiThread { sideLog(if (r.isSuccess) "stopScan sent" else "stopScan failed: ${r.exceptionOrNull()?.javaClass?.simpleName}") }
        }.start()
        pendingPlateCam = true
        runCatching {
            startActivity(Intent(this, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        }
        runCatching {
            val am = getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager
            @Suppress("MissingPermission") am.moveTaskToFront(taskId, 0)
        }
        handler.postDelayed({
            Thread {
                val still = runCatching { com.clover.sdk.v3.scanner.BarcodeScanner(this).isProcessing }.getOrNull()
                runOnUiThread { sideLog("after: scanner running=$still, WashPass focused=${hasWindowFocus()}"); firePlateCam() }
            }.start()
        }, 1200)
    }

    private fun firePlateCam() {
        if (!pendingPlateCam) return
        pendingPlateCam = false
        sideLog("opening plate camera")
        toPage("hwkey", org.json.JSONObject().put("code", -1).put("name", "CLOVER_SCANNER").toString())
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onDestroy() {
        if (scanReceiverOn) runCatching { unregisterReceiver(scanReceiver) }
        bridge.close()
        super.onDestroy()
    }

    /** Send a result back to the page: window.WashPassNative?.on(event, data) */
    /**
     * Hardware buttons other than Back/volume/power (the Flex's side scan
     * button among them) go to the page, which can open the plate scanner.
     */
    override fun dispatchKeyEvent(event: android.view.KeyEvent): Boolean {
        val code = event.keyCode
        val skip = code == android.view.KeyEvent.KEYCODE_BACK || code == android.view.KeyEvent.KEYCODE_VOLUME_UP ||
            code == android.view.KeyEvent.KEYCODE_VOLUME_DOWN || code == android.view.KeyEvent.KEYCODE_POWER ||
            code == android.view.KeyEvent.KEYCODE_HOME || (event.isPrintingKey) || code == android.view.KeyEvent.KEYCODE_ENTER ||
            code == android.view.KeyEvent.KEYCODE_DEL || code == android.view.KeyEvent.KEYCODE_TAB ||
            (code in android.view.KeyEvent.KEYCODE_DPAD_UP..android.view.KeyEvent.KEYCODE_DPAD_CENTER) || code == android.view.KeyEvent.KEYCODE_SHIFT_LEFT || code == android.view.KeyEvent.KEYCODE_SHIFT_RIGHT
        if (!skip && event.action == android.view.KeyEvent.ACTION_UP) {
            toPage("hwkey", org.json.JSONObject().put("code", code).put("name", android.view.KeyEvent.keyCodeToString(code)).toString())
            return true
        }
        if (!skip && event.action == android.view.KeyEvent.ACTION_DOWN) return true
        return super.dispatchKeyEvent(event)
    }

    fun toPage(event: String, json: String) {
        val js = "window.WashPassNative && window.WashPassNative.on(${org.json.JSONObject.quote(event)}, $json)"
        runOnUiThread { web.evaluateJavascript(js, null) }
    }

    companion object { const val REQ_CAMERA = 41 }
}
