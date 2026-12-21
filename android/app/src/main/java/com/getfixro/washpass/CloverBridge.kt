package com.getfixro.washpass

import android.accounts.Account
import android.app.Activity
import android.content.Intent
import android.os.Build
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject
import java.lang.reflect.InvocationHandler
import java.lang.reflect.Proxy

/**
 * What the WashPass page can ask the Clover device to do. Exposed to the page
 * as window.CloverBridge; results come back through window.WashPassNative.on().
 *
 * Clover classes are reached by name at run time, so the app still opens on a
 * plain Android emulator (no Clover services) and the page simply sees
 * isClover() == false.
 */
class CloverBridge(private val activity: MainActivity) {

    private var pendingPayOrder: String? = null
    private var connector: Any? = null

    // ---------- Device info ----------

    private fun account(): Account? = try {
        val cls = Class.forName("com.clover.sdk.util.CloverAccount")
        cls.getMethod("getAccount", android.content.Context::class.java).invoke(null, activity) as? Account
    } catch (e: Throwable) { null }

    @JavascriptInterface
    fun isClover(): Boolean = account() != null

    /** What the Flex side button does here: "plate" (greeter) or "barcode" (counter, Clover's scanner) */
    @Volatile var sideMode: String = "plate"
    val sideButton: String get() = sideMode
    private val sideLogLines = java.util.concurrent.ConcurrentLinkedDeque<String>()
    fun addSideLog(msg: String) {
        val t = java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US).format(java.util.Date())
        sideLogLines.addLast("$t $msg"); while (sideLogLines.size > 8) sideLogLines.pollFirst()
    }
    @JavascriptInterface
    fun sideLog(): String = sideLogLines.joinToString("\n")

    @JavascriptInterface
    fun setSideButton(mode: String) { sideMode = if (mode == "barcode") "barcode" else "plate" }

    /** Leaves WashPass for the Clover home screen (WashPass keeps running behind it). */
    @JavascriptInterface
    fun exitApp() {
        activity.runOnUiThread {
            runCatching {
                activity.startActivity(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            }.onFailure { activity.moveTaskToBack(true) }
        }
    }

    @JavascriptInterface
    fun info(): String = JSONObject()
        .put("clover", isClover())
        .put("model", Build.MODEL)
        .put("manufacturer", Build.MANUFACTURER)
        .put("android", Build.VERSION.SDK_INT)
        .put("app", BuildConfig.VERSION_NAME)
        .toString()

    // ---------- Pay an existing WashPass ticket on Clover's payment screen ----------

    /** Opens Clover's own pay screen for the ticket (a Clover order). */
    @JavascriptInterface
    fun pay(orderId: String) {
        activity.runOnUiThread {
            try {
                val intents = Class.forName("com.clover.sdk.v1.Intents")
                val action = intents.getField("ACTION_CLOVER_PAY").get(null) as String
                val extraOrder = intents.getField("EXTRA_ORDER_ID").get(null) as String
                val i = Intent(action).putExtra(extraOrder, orderId)
                pendingPayOrder = orderId
                @Suppress("DEPRECATION")
                activity.startActivityForResult(i, REQ_PAY)
            } catch (e: Throwable) {
                activity.toPage("pay", fail(orderId, "Clover's payment screen isn't available on this device (${e.javaClass.simpleName})."))
            }
        }
    }

    /**
     * Opens the ticket in Clover's own Register to take payment (cash with the
     * drawer and change, card, split, tips, discounts). When staff come back to
     * WashPass the page is told so it can refresh the ticket.
     */
    @JavascriptInterface
    fun openInRegister(orderId: String) {
        activity.runOnUiThread {
            try {
                val intents = Class.forName("com.clover.sdk.v1.Intents")
                fun f(n: String) = intents.getField(n).get(null) as String
                val i = Intent(f("ACTION_START_REGISTER"))
                // Blank order id (offline mode): just open Register for a new sale
                if (orderId.isNotBlank()) i.putExtra(f("EXTRA_ORDER_ID"), orderId)
                pendingRegisterOrder = orderId
                activity.startActivity(i)
            } catch (e: Throwable) {
                activity.toPage("register", fail(orderId, "Clover Register isn't available on this device (${e.javaClass.simpleName})."))
            }
        }
    }
    private var pendingRegisterOrder: String? = null
    /** Called from MainActivity.onResume: staff are back from Register. */
    fun onBackFromRegister() {
        val id = pendingRegisterOrder ?: return
        pendingRegisterOrder = null
        activity.toPage("register", JSONObject().put("ok", true).put("orderId", id).toString())
    }

    /**
     * Card-present sale (tap/dip/swipe) on a given Clover order through the
     * payment connector. Used for the first month of a membership so it rings
     * as an in-store card sale. Answers on the "sale" channel; when Clover
     * returns a saved-card token with the payment it's included.
     */
    @JavascriptInterface
    fun saleOrder(orderId: String, amount: Long, externalId: String) {
        val acct = account()
        if (acct == null) { activity.toPage("sale", fail(orderId, "Not a Clover device.")); return }
        try {
            val reqCls = Class.forName("com.clover.sdk.v3.remotepay.SaleRequest")
            val req = reqCls.getConstructor().newInstance()
            reqCls.getMethod("setAmount", java.lang.Long::class.java).invoke(req, amount)
            reqCls.getMethod("setExternalId", String::class.java).invoke(req, externalId.take(32))
            reqCls.getMethod("setOrderId", String::class.java).invoke(req, orderId)
            runCatching {
                val entry = Class.forName("com.clover.connector.sdk.v3.CardEntryMethods").getField("DEFAULT").getInt(null)
                reqCls.getMethod("setCardEntryMethods", java.lang.Integer::class.java).invoke(req, entry)
            }
            pendingSaleOrder = orderId
            withConnector(acct, "sale", orderId) { c -> c.javaClass.getMethod("sale", reqCls).invoke(c, req) }
        } catch (e: Throwable) {
            activity.toPage("sale", fail(orderId, "Couldn't start the card reader: ${e.cause?.message ?: e.message}"))
        }
    }
    private var pendingSaleOrder: String? = null

    /**
     * Membership sign-up with ONE card tap: save the card first (tap/dip/swipe),
     * then charge the first month to that saved card on the given order, with no
     * second tap. Nothing is charged if the card can't be saved. Answers on the
     * "sale" channel with { ok, paymentId, last4, token }.
     */
    private var pendingJoin: Triple<String, Long, String>? = null
    private var joinToken: String? = null
    @JavascriptInterface
    fun joinCharge(orderId: String, amount: Long, externalId: String) {
        pendingJoin = Triple(orderId, amount, externalId)
        joinToken = null
        vaultCard()
    }
    private fun chargeVaulted(card: Any, j: Triple<String, Long, String>) {
        val acct = account() ?: run { activity.toPage("sale", fail(j.first, "Not a Clover device.")); return }
        try {
            val reqCls = Class.forName("com.clover.sdk.v3.remotepay.SaleRequest")
            val req = reqCls.getConstructor().newInstance()
            reqCls.getMethod("setAmount", java.lang.Long::class.java).invoke(req, j.second)
            reqCls.getMethod("setExternalId", String::class.java).invoke(req, j.third.take(32))
            reqCls.getMethod("setOrderId", String::class.java).invoke(req, j.first)
            reqCls.getMethod("setVaultedCard", Class.forName("com.clover.sdk.v3.payments.VaultedCard")).invoke(req, card)
            pendingSaleOrder = j.first
            withConnector(acct, "sale", j.first) { c -> c.javaClass.getMethod("sale", reqCls).invoke(c, req) }
        } catch (e: Throwable) {
            activity.toPage("sale", fail(j.first, "Card saved, but the first month couldn't be charged: ${e.cause?.message ?: e.message}"))
        }
    }

    private fun onSale(resp: Any?) {
        val orderId = pendingSaleOrder
        pendingSaleOrder = null
        try {
            if (resp == null) { activity.toPage("sale", fail(orderId, "No answer from the card reader.")); return }
            val success = resp.javaClass.getMethod("getSuccess").invoke(resp) as? Boolean ?: false
            if (!success) {
                val reason = runCatching { resp.javaClass.getMethod("getMessage").invoke(resp) as? String }.getOrNull()
                    ?: runCatching { resp.javaClass.getMethod("getReason").invoke(resp) as? String }.getOrNull()
                activity.toPage("sale", fail(orderId, reason ?: "The card wasn't charged.")); return
            }
            val pay = resp.javaClass.getMethod("getPayment").invoke(resp)
            fun g(o: Any?, m: String): Any? = runCatching { o?.javaClass?.getMethod(m)?.invoke(o) }.getOrNull()
            val ct = g(pay, "getCardTransaction")
            val vc = g(ct, "getVaultedCard")
            val out = JSONObject().put("ok", true).put("orderId", orderId)
                .put("paymentId", g(pay, "getId") as? String ?: "")
                .put("amount", g(pay, "getAmount") as? Long ?: 0L)
                .put("last4", g(ct, "getLast4") as? String ?: "")
                .put("token", (g(vc, "getToken") as? String)?.takeIf { it.isNotEmpty() } ?: joinToken ?: "")
            joinToken = null
            activity.toPage("sale", out.toString())
        } catch (e: Throwable) {
            activity.toPage("sale", fail(orderId, "Couldn't read the card reader's answer."))
        }
    }

    /**
     * Card payment straight on Clover's secure card screen for the ticket
     * (tap, dip or swipe), applied to that same Clover order.
     */
    @JavascriptInterface
    fun payCard(orderId: String, amount: Long) {
        activity.runOnUiThread {
            try {
                val intents = Class.forName("com.clover.sdk.v1.Intents")
                fun f(n: String) = intents.getField(n).get(null) as String
                val i = Intent(f("ACTION_SECURE_PAY"))
                    .putExtra(f("EXTRA_AMOUNT"), amount)
                    .putExtra(f("EXTRA_ORDER_ID"), orderId)
                runCatching {
                    val entry = intents.getField("CARD_ENTRY_METHOD_ALL").getInt(null)
                    i.putExtra(f("EXTRA_CARD_ENTRY_METHODS"), entry)
                }
                pendingPayOrder = orderId
                @Suppress("DEPRECATION")
                activity.startActivityForResult(i, REQ_PAY)
            } catch (e: Throwable) {
                activity.toPage("pay", fail(orderId, "Clover's card screen isn't available on this device (${e.javaClass.simpleName})."))
            }
        }
    }

    fun onPayResult(resultCode: Int, data: Intent?) {
        val orderId = pendingPayOrder ?: return
        pendingPayOrder = null
        val out = JSONObject().put("orderId", orderId).put("ok", resultCode == Activity.RESULT_OK)
        if (resultCode != Activity.RESULT_OK) {
            // Clover sometimes says why (declined, reader error)
            val why = data?.extras?.keySet()?.firstOrNull { it.contains("FAIL", true) || it.contains("REASON", true) || it.contains("MESSAGE", true) }
                ?.let { k -> data.extras?.get(k)?.toString() }
            out.put("cancelled", why == null).put("error", why ?: "Payment was cancelled.")
        }
        activity.toPage("pay", out.toString())
    }

    // ---------- Save a card with a tap or dip (new members) ----------

    /**
     * Asks the customer to tap, dip or swipe and returns a card token only.
     * WashPass then starts the membership on its server with that token.
     */
    @JavascriptInterface
    fun vaultCard() {
        val acct = account()
        if (acct == null) { activity.toPage("vault", fail(null, "Not a Clover device.")); return }
        try {
            // Default entry methods: tap, dip and swipe
            val entry = Class.forName("com.clover.connector.sdk.v3.CardEntryMethods").getField("DEFAULT").getInt(null)
            pendingVault = true
            withConnector(acct, "vault", null) { c -> c.javaClass.getMethod("vaultCard", Int::class.javaPrimitiveType).invoke(c, entry) }
        } catch (e: Throwable) {
            activity.toPage("vault", fail(null, "Couldn't start the card reader: ${e.cause?.message ?: e.message}"))
        }
    }

    private fun makeConnector(acct: Account): Any {
        val listenerCls = Class.forName("com.clover.sdk.v3.connector.IPaymentConnectorListener")
        val handler = InvocationHandler { proxy, method, args ->
            when (method.name) {
                "onDeviceConnected", "onDeviceReady" -> onConnected()
                "onDeviceDisconnected" -> { connected = false }
                "onVaultCardResponse" -> onVault(args?.getOrNull(0))
                "onSaleResponse" -> onSale(args?.getOrNull(0))
                "hashCode" -> System.identityHashCode(proxy)
                "equals" -> proxy === args?.getOrNull(0)
                "toString" -> "WashPassConnectorListener"
            }
            null
        }
        val listener = Proxy.newProxyInstance(listenerCls.classLoader, arrayOf(listenerCls), handler)
        val cls = Class.forName("com.clover.connector.sdk.v3.PaymentConnector")
        val ctor = cls.constructors.first { it.parameterTypes.size == 4 && it.parameterTypes[3] == String::class.java }
        val c = ctor.newInstance(activity, acct, listener, BuildConfig.CLOVER_RAID)
        // Bind to Clover's payment service; calls made before it's bound were
        // silently dropped (the "Dip or tap card" screen that never asked)
        runCatching { c.javaClass.getMethod("initializeConnection").invoke(c) }
        return c
    }

    private fun chan(c: String) = if (c == "vault" && pendingJoin != null) "sale" else c
    @Volatile private var connected = false
    @Volatile private var pendingVault = false
    private val waiting = mutableListOf<(Any) -> Unit>()
    private val mainH = android.os.Handler(android.os.Looper.getMainLooper())

    private fun onConnected() {
        connected = true
        val c = connector ?: return
        val todo = synchronized(waiting) { waiting.toList().also { waiting.clear() } }
        todo.forEach { f -> runCatching { f(c) }.onFailure { e -> activity.toPage("sale", fail(pendingSaleOrder, "Card reader error: ${e.cause?.message ?: e.message}")) } }
    }

    /** Runs fn once the payment connector is bound; gives up with an error after 20s. */
    private fun withConnector(acct: Account, channel: String, orderId: String?, fn: (Any) -> Unit) {
        val c = connector ?: makeConnector(acct).also { connector = it; connected = false }
        if (connected) { fn(c); return }
        synchronized(waiting) { waiting.add(fn) }
        // Some Clover builds don't announce the connection: try anyway after 3s
        mainH.postDelayed({
            if (!connected && synchronized(waiting) { waiting.remove(fn) }) {
                runCatching { fn(c) }.onFailure { e -> activity.toPage(chan(channel), fail(pendingJoin?.first ?: orderId, "Card reader error: ${e.cause?.message ?: e.message}")) }
                // Still no answer from the reader: let the screen go back
                mainH.postDelayed({
                    if ((if (channel == "sale") pendingSaleOrder != null else pendingVault) && activity.resumed) {
                        if (channel == "sale") pendingSaleOrder = null else pendingVault = false
                        runCatching { connector?.javaClass?.getMethod("dispose")?.invoke(connector) }
                        connector = null
                        val jj = pendingJoin; pendingJoin = null; if (jj != null) { activity.toPage("sale", fail(jj.first, "The card reader didn't start. Nothing was charged. Tap Try again; if it keeps happening, restart the Flex.")); return@postDelayed }
                        activity.toPage(chan(channel), fail(pendingJoin?.first ?: orderId, "The card reader didn't start. Tap Try again; if it keeps happening, restart the Flex."))
                    }
                }, 20000)
            }
        }, 3000)
    }

    private fun onVault(resp: Any?) {
        pendingVault = false
        val j = pendingJoin
        if (j != null) {
            pendingJoin = null
            try {
                val ok = resp != null && (resp.javaClass.getMethod("getSuccess").invoke(resp) as? Boolean ?: false)
                if (!ok) {
                    val reason = runCatching { resp?.javaClass?.getMethod("getMessage")?.invoke(resp) as? String }.getOrNull()
                    activity.toPage("sale", fail(j.first, "Card not read: ${reason ?: "try again"}. Nothing was charged.")); return
                }
                val card = resp!!.javaClass.getMethod("getCard").invoke(resp)
                joinToken = runCatching { card?.javaClass?.getMethod("getToken")?.invoke(card) as? String }.getOrNull()
                if (card == null || joinToken.isNullOrEmpty()) { activity.toPage("sale", fail(j.first, "Clover didn't return a saved card. Nothing was charged.")); return }
                chargeVaulted(card, j)
            } catch (e: Throwable) {
                activity.toPage("sale", fail(j.first, "Couldn't read the card reader's answer. Nothing was charged."))
            }
            return
        }
        try {
            if (resp == null) { activity.toPage("vault", fail(null, "No answer from the card reader.")); return }
            val success = resp.javaClass.getMethod("getSuccess").invoke(resp) as? Boolean ?: false
            if (!success) {
                val reason = runCatching { resp.javaClass.getMethod("getMessage").invoke(resp) as? String }.getOrNull()
                activity.toPage("vault", fail(null, reason ?: "The card wasn't saved.")); return
            }
            val card = resp.javaClass.getMethod("getCard").invoke(resp)
            fun str(name: String) = runCatching { card?.javaClass?.getMethod(name)?.invoke(card) as? String }.getOrNull()
            val out = JSONObject()
                .put("ok", true)
                .put("token", str("getToken") ?: "")
                .put("last4", str("getLast4") ?: "")
                .put("first6", str("getFirst6") ?: "")
            activity.toPage("vault", out.toString())
        } catch (e: Throwable) {
            activity.toPage("vault", fail(null, "Couldn't read the card reader's answer."))
        }
    }

    // ---------- Print on the device's own printer ----------

    /** lines: JSON array of strings. Prints right away, no cloud print queue. */
    @JavascriptInterface
    fun printLines(linesJson: String): Boolean {
        val acct = account() ?: return false
        return try {
            val arr = JSONArray(linesJson)
            val lines = (0 until arr.length()).map { arr.optString(it) }
            val builderCls = Class.forName("com.clover.sdk.v1.printer.job.TextPrintJob\$Builder")
            val builder = builderCls.getConstructor().newInstance()
            builderCls.getMethod("lines", List::class.java).invoke(builder, lines)
            val job = builderCls.getMethod("build").invoke(builder)
            job.javaClass.getMethod("print", android.content.Context::class.java, Account::class.java).invoke(job, activity, acct)
            true
        } catch (e: Throwable) {
            false
        }
    }

    /**
     * Prints the ticket slip with its barcode, drawn here as one picture so the
     * bars land on exact printer dots (2 dots per bar module on a 384-dot
     * Flex printer). The page sends: lines [{t, size, bold}], bars "1010…",
     * code "7…" (printed under the bars so it can be typed if a scan fails).
     */
    @JavascriptInterface
    fun printSlip(json: String): Boolean = printSlipWhy(json).isEmpty()

    /** The WashPass screen hands over the print key: start the background printer. */
    @JavascriptInterface
    fun setPrintKey(key: String, base: String) {
        PrintService.prefs(activity).edit().putString("printKey", key).putString("printBase", base.trimEnd('/')).apply()
        PrintService.start(activity)
    }

    /** Is the background printer set up? */
    @JavascriptInterface
    fun printServiceOn(): Boolean = !PrintService.prefs(activity).getString("printKey", null).isNullOrBlank()

    /** Same as printSlip, but returns "" when sent, or why it failed (shown on screen). */
    @JavascriptInterface
    fun printSlipWhy(json: String): String {
        val acct = account() ?: return "No Clover account on this device"
        val data = try { JSONObject(json) } catch (e: Throwable) { return "Bad slip data" }
        // The picture job (with the barcode). Clover's ImagePrintJob2 must NOT
        // run on the main thread: there it silently writes no image and
        // prints nothing (0.4.2). This bridge call already runs off the main
        // thread. If no image files were made, fall back to text.
        val image: String = try {
            val bmp = SlipImage.render(data)
            val job = com.clover.sdk.v1.printer.job.ImagePrintJob2.Builder(activity).bitmap(bmp).build()
            if (job.imageFiles == null || job.imageFiles.isEmpty()) "Clover made no image file for the slip"
            else { job.print(activity, acct); return "" }
        } catch (e: Throwable) { why(e) }
        // Picture job refused: print the slip as text (code printed so it can be typed)
        return try {
            val lines = mutableListOf<String>()
            val arr = data.optJSONArray("lines")
            if (arr != null) for (i in 0 until arr.length()) {
                val o = arr.opt(i)
                lines.add(if (o is JSONObject) o.optString("t") else o.toString())
            }
            (data.optString("ref").ifBlank { data.optString("code") }).takeIf { it.isNotBlank() }?.let { lines.add(""); lines.add("Ticket $it") }
            val builderCls = Class.forName("com.clover.sdk.v1.printer.job.TextPrintJob\$Builder")
            val builder = builderCls.getConstructor().newInstance()
            builderCls.getMethod("lines", List::class.java).invoke(builder, lines)
            val job = builderCls.getMethod("build").invoke(builder)
            job.javaClass.getMethod("print", android.content.Context::class.java, Account::class.java).invoke(job, activity, acct)
            "text-only ($image)"
        } catch (e: Throwable) { "image: $image; text: ${why(e)}" }
    }

    private fun why(e: Throwable): String {
        var t: Throwable = e
        while (t is java.lang.reflect.InvocationTargetException && t.cause != null) t = t.cause!!
        return "${t.javaClass.simpleName}: ${t.message ?: ""}".take(160)
    }

    /** Starts the device's built-in scanner (Flex camera, Mini/Duo scanner). Results arrive as the "scan" event. */
    @JavascriptInterface
    fun startScan(): Boolean = try {
        val cls = Class.forName("com.clover.sdk.v3.scanner.BarcodeScanner")
        val sc = cls.getConstructor(android.content.Context::class.java).newInstance(activity)
        val extras = android.os.Bundle().apply {
            putBoolean("com.clover.extra.LED_ON", false)
            putBoolean("com.clover.extra.SCAN_QR_CODE", true)
            putBoolean("com.clover.extra.SCAN_LINEAR", true)
        }
        cls.getMethod("startScan", android.os.Bundle::class.java).invoke(sc, extras) as? Boolean ?: true
    } catch (e: Throwable) { false }

    // ---------- Who is signed in on the Clover device ----------

    private var employees: Any? = null
    private var watching = false

    /**
     * Sends the page the employee signed in on this Clover device, plus a
     * Clover token for this app so the WashPass server can check it with
     * Clover (nobody can fake a sign-in by just sending a name).
     * Result arrives as the "who" event: { ok, id, name, role, owner, token, baseUrl, merchantId }.
     * Also re-sent whenever someone else signs in on the device.
     */
    @JavascriptInterface
    fun who() {
        val acct = account()
        if (acct == null) { activity.toPage("who", JSONObject().put("ok", false).put("error", "Not a Clover device.").toString()); return }
        Thread {
            val out = JSONObject()
            try {
                val connCls = Class.forName("com.clover.sdk.v3.employees.EmployeeConnector")
                val listenerCls = Class.forName("com.clover.sdk.v1.ServiceConnector\$OnServiceConnectedListener")
                val conn = employees ?: connCls.getConstructor(android.content.Context::class.java, Account::class.java, listenerCls)
                    .newInstance(activity, acct, null).also { employees = it }
                val emp = connCls.getMethod("getEmployee").invoke(conn)
                fun get(name: String): Any? = runCatching { emp?.javaClass?.getMethod(name)?.invoke(emp) }.getOrNull()
                out.put("id", get("getId") as? String)
                out.put("name", (get("getNickname") as? String)?.takeIf { it.isNotBlank() } ?: (get("getName") as? String) ?: "Staff")
                out.put("role", get("getRole")?.toString() ?: "EMPLOYEE")
                out.put("owner", get("getIsOwner") == true)
                // Tell the page when the signed-in person changes
                if (!watching) {
                    val changedCls = Class.forName("com.clover.sdk.v3.employees.EmployeeConnector\$OnActiveEmployeeChangedListener")
                    val proxy = Proxy.newProxyInstance(changedCls.classLoader, arrayOf(changedCls), InvocationHandler { _, m, _ ->
                        if (m.name == "onActiveEmployeeChanged") who()
                        null
                    })
                    connCls.getMethod("addOnActiveEmployeeChangedListener", changedCls).invoke(conn, proxy)
                    watching = true
                }
                // Token for this app on this merchant, checked by the WashPass server
                val authCls = Class.forName("com.clover.sdk.util.CloverAuth")
                val res = authCls.getMethod("authenticate", android.content.Context::class.java, Account::class.java).invoke(null, activity, acct)
                fun field(name: String): String? = runCatching { res?.javaClass?.getField(name)?.get(res) as? String }.getOrNull()
                out.put("token", field("authToken"))
                out.put("baseUrl", field("baseUrl"))
                out.put("merchantId", field("merchantId"))
                val err = field("errorMessage")
                out.put("ok", out.optString("id").isNotEmpty() && !field("authToken").isNullOrEmpty())
                if (!out.optBoolean("ok")) out.put("error", err ?: "Couldn't read who is signed in.")
            } catch (e: Throwable) {
                out.put("ok", false).put("error", "Couldn't read who is signed in: ${e.cause?.message ?: e.message}")
            }
            activity.toPage("who", out.toString())
        }.start()
    }

    fun close() {
        runCatching { connector?.javaClass?.getMethod("dispose")?.invoke(connector) }
        connector = null
        runCatching { employees?.javaClass?.getMethod("disconnect")?.invoke(employees) }
        employees = null; watching = false
    }

    private fun fail(orderId: String?, msg: String) = JSONObject()
        .put("ok", false).put("error", msg).apply { if (orderId != null) put("orderId", orderId) }
        .toString()

    companion object { const val REQ_PAY = 42 }
}
