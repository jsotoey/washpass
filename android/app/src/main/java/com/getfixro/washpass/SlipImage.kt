package com.getfixro.washpass

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import org.json.JSONObject

/** Draws the WashPass ticket slip (text + Code 128 barcode) for the receipt printer. */
object SlipImage {
    private const val WIDTH = 384      // Flex / Mini printable width in dots
    private const val MODULE = 2       // dots per barcode module
    private const val BAR_HEIGHT = 90

    fun render(o: JSONObject): Bitmap {
        val lines = o.optJSONArray("lines")
        val bars = o.optString("bars", "")
        val code = o.optString("ref", "").ifBlank { o.optString("code", "") }
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.BLACK; textAlign = Paint.Align.CENTER }

        // Measure first
        data class L(val text: String, val size: Float, val bold: Boolean)
        val items = mutableListOf<L>()
        if (lines != null) for (i in 0 until lines.length()) {
            val l = lines.optJSONObject(i) ?: JSONObject().put("t", lines.optString(i))
            val t = l.optString("t")
            if (t.isNotBlank()) items += L(t, l.optDouble("size", 24.0).toFloat(), l.optBoolean("bold", false))
        }
        var h = 12
        items.forEach { h += (it.size * 1.25f).toInt() }
        if (bars.isNotEmpty()) h += 16 + BAR_HEIGHT + 30
        h += 24

        val bmp = Bitmap.createBitmap(WIDTH, h, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        c.drawColor(Color.WHITE)
        var y = 12f
        for (it in items) {
            paint.textSize = it.size
            paint.typeface = if (it.bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
            val text = ellipsize(it.text, paint)
            y += it.size
            c.drawText(text, WIDTH / 2f, y, paint)
            y += it.size * 0.25f
        }
        if (bars.isNotEmpty()) {
            y += 16
            val total = bars.length * MODULE
            val x0 = (WIDTH - total) / 2
            val barPaint = Paint().apply { color = Color.BLACK; isAntiAlias = false }
            bars.forEachIndexed { i, ch ->
                if (ch == '1') c.drawRect((x0 + i * MODULE).toFloat(), y, (x0 + (i + 1) * MODULE).toFloat(), y + BAR_HEIGHT, barPaint)
            }
            y += BAR_HEIGHT + 24
            paint.textSize = 24f; paint.typeface = Typeface.MONOSPACE
            c.drawText("Ticket $code", WIDTH / 2f, y, paint)
        }
        return bmp
    }

    private fun ellipsize(t: String, p: Paint): String {
        if (p.measureText(t) <= WIDTH - 8) return t
        var s = t
        while (s.length > 1 && p.measureText("$s…") > WIDTH - 8) s = s.dropLast(1)
        return "$s…"
    }
}
