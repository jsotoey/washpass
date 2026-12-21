package com.getfixro.washpass

import android.accounts.Account
import android.content.Context
import org.json.JSONObject

/** Prints a WashPass slip on this Clover device's printer. Call off the main thread. */
object SlipPrinter {
    fun account(ctx: Context): Account? = try {
        val cls = Class.forName("com.clover.sdk.util.CloverAccount")
        cls.getMethod("getAccount", Context::class.java).invoke(null, ctx) as? Account
    } catch (e: Throwable) { null }

    /** "" when sent, or why it failed. */
    fun print(ctx: Context, data: JSONObject): String {
        val acct = account(ctx) ?: return "No Clover account on this device"
        // Picture job with the barcode (ImagePrintJob2 must not run on the main thread)
        val image: String = try {
            val bmp = SlipImage.render(data)
            val job = com.clover.sdk.v1.printer.job.ImagePrintJob2.Builder(ctx).bitmap(bmp).build()
            if (job.imageFiles == null || job.imageFiles.isEmpty()) "Clover made no image file for the slip"
            else { job.print(ctx, acct); return "" }
        } catch (e: Throwable) { why(e) }
        // Picture job refused: print the slip as text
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
            job.javaClass.getMethod("print", Context::class.java, Account::class.java).invoke(job, ctx, acct)
            "text-only ($image)"
        } catch (e: Throwable) { "image: $image; text: ${why(e)}" }
    }

    fun why(e: Throwable): String {
        var t: Throwable = e
        while (t is java.lang.reflect.InvocationTargetException && t.cause != null) t = t.cause!!
        return "${t.javaClass.simpleName}: ${t.message ?: ""}".take(160)
    }
}
