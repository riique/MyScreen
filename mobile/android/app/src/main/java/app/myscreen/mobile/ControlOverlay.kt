package app.myscreen.mobile

import android.accessibilityservice.AccessibilityService
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.SystemClock
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.min

/**
 * O que quem está com o aparelho vê durante um controle: o cursor rosa da outra
 * pessoa, com a animação do clique, e a barra "Fulano está controlando · Parar"
 * no topo. A barra só obedece a um dedo de verdade.
 */
class ControlOverlay(private val service: AccessibilityService, name: String, onStop: () -> Unit) {
    private val manager = service.getSystemService(WindowManager::class.java)
    private val cursor = CursorView(service, name)
    private val bar = bar(name, onStop)

    init {
        manager.addView(
            cursor,
            params(WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT).apply {
                flags = flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            },
        )
        manager.addView(
            bar,
            params(WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT).apply {
                gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
                y = dp(36)
            },
        )
    }

    fun pointer(x: Float, y: Float, click: Boolean) = cursor.pointer(x, y, click)

    fun remove() {
        runCatching { manager.removeView(cursor) }
        runCatching { manager.removeView(bar) }
    }

    private fun params(w: Int, h: Int) = WindowManager.LayoutParams(
        w,
        h,
        WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
            WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
        PixelFormat.TRANSLUCENT,
    ).apply {
        gravity = Gravity.TOP or Gravity.START
        layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun bar(name: String, onStop: () -> Unit): View {
        val row = LinearLayout(service).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = rounded(Color.argb(235, 30, 31, 34), 12f)
            setPadding(dp(12), dp(4), dp(4), dp(4))
        }
        row.addView(TextView(service).apply {
            text = "$name está controlando"
            setTextColor(Color.WHITE)
            textSize = 13f
            maxWidth = dp(220)
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
        })
        row.addView(TextView(service).apply {
            text = "Parar"
            contentDescription = "Parar o controle remoto"
            setTextColor(Color.WHITE)
            textSize = 13f
            typeface = Typeface.DEFAULT_BOLD
            background = rounded(Color.rgb(180, 35, 24), 9f)
            gravity = Gravity.CENTER
            minHeight = dp(40)
            setPadding(dp(16), 0, dp(16), 0)
            isClickable = true
            // Vale ao encostar: um gesto remoto em andamento cancela o toque da
            // pessoa antes de ela soltar, e este botão não pode falhar.
            setOnTouchListener { _, event ->
                if (event.actionMasked == MotionEvent.ACTION_DOWN) onStop()
                true
            }
            // Leitor de tela e teclado chegam por aqui.
            setOnClickListener { onStop() }
        }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
            marginStart = dp(10)
        })
        return row
    }

    private fun rounded(color: Int, radius: Float) = GradientDrawable().apply {
        setColor(color)
        cornerRadius = radius * service.resources.displayMetrics.density
    }

    private fun dp(v: Int) = (v * service.resources.displayMetrics.density).toInt()

    private class CursorView(context: Context, private val name: String) : View(context) {
        private class Click(val x: Float, val y: Float, val at: Long)

        private val density = resources.displayMetrics.density
        private var px = -1f
        private var py = -1f
        private var movedAt = 0L
        private val clicks = ArrayList<Click>()
        private val origin = IntArray(2)
        private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = PEER }
        private val edge = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = DARK
            style = Paint.Style.STROKE
            strokeWidth = 1.4f * density
            strokeJoin = Paint.Join.ROUND
        }
        private val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 3 * density
        }
        private val label = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = DARK
            textSize = 12 * density
            typeface = Typeface.DEFAULT_BOLD
        }
        private val arrow = Path().apply {
            // O cursor de `ControlOverlay.tsx`, numa caixa de 22×26.
            moveTo(2f, 2f); lineTo(2f, 21f); lineTo(7f, 16.4f); lineTo(10.4f, 23.8f)
            lineTo(14f, 22.1f); lineTo(10.6f, 14.8f); lineTo(17f, 14.8f); close()
        }

        fun pointer(x: Float, y: Float, click: Boolean) {
            px = x
            py = y
            movedAt = SystemClock.uptimeMillis()
            if (click) clicks += Click(x, y, movedAt)
            invalidate()
        }

        override fun onDraw(canvas: Canvas) {
            val now = SystemClock.uptimeMillis()
            getLocationOnScreen(origin)
            canvas.translate(-origin[0].toFloat(), -origin[1].toFloat())
            clicks.removeAll { now - it.at > RIPPLE_MS }
            for (c in clicks) {
                val t = (now - c.at) / RIPPLE_MS.toFloat()
                ring.color = PEER
                ring.alpha = ((1 - t) * 255).toInt()
                canvas.drawCircle(c.x, c.y, 22 * density * min(1f, 0.2f + t * 1.6f), ring)
            }
            val idle = now - movedAt
            if (px >= 0 && idle < IDLE_MS) {
                canvas.save()
                canvas.translate(px, py)
                canvas.scale(density, density)
                canvas.drawPath(arrow, fill)
                canvas.restore()
                canvas.save()
                canvas.translate(px, py)
                canvas.scale(density, density)
                edge.strokeWidth = 1.4f
                canvas.drawPath(arrow, edge)
                canvas.restore()
                val w = label.measureText(name)
                val left = px + 16 * density
                val top = py + 20 * density
                canvas.drawRoundRect(left, top, left + w + 12 * density, top + 18 * density, 5 * density, 5 * density, fill)
                canvas.drawText(name, left + 6 * density, top + 13 * density, label)
            }
            if (clicks.isNotEmpty()) postInvalidateOnAnimation() else if (idle < IDLE_MS) postInvalidateDelayed(IDLE_MS - idle + 16)
        }

        private companion object {
            const val PEER = 0xFFF47FB0.toInt()
            const val DARK = 0xFF1A0F14.toInt()
            const val RIPPLE_MS = 550L
            const val IDLE_MS = 4000L
        }
    }
}
