package app.myscreen.mobile

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.Outline
import android.graphics.PixelFormat
import android.provider.Settings
import android.util.DisplayMetrics
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewOutlineProvider
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.widget.FrameLayout
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.roundToInt

/**
 * As janelas flutuantes de um quadro: a mesma página que o app de Windows monta
 * com `window.open`, aqui num WebView filho por cima de qualquer app. Um dedo
 * arrasta, dois mudam o tamanho, e quantas a pessoa quiser.
 */
class FloatingWindows(private val context: Context) {
    private val manager = context.getSystemService(WindowManager::class.java)
    private val open = LinkedHashMap<WebView, Frame>()

    val allowed: Boolean get() = Settings.canDrawOverlays(context)
    val any: Boolean get() = open.isNotEmpty()

    @SuppressLint("SetJavaScriptEnabled")
    fun create(): WebView {
        val web = WebView(context)
        web.settings.apply {
            javaScriptEnabled = true
            mediaPlaybackRequiresUserGesture = false
            setSupportZoom(false)
        }
        web.setBackgroundColor(Color.BLACK)
        web.webChromeClient = object : WebChromeClient() {
            override fun onCloseWindow(window: WebView) = close(window)
        }
        val metrics = screen()
        val w = (minOf(metrics.widthPixels, metrics.heightPixels) * 0.62f).roundToInt()
        val frame = Frame(context, web, w)
        val step = (24 * metrics.density).roundToInt() * open.size
        frame.params.x = metrics.widthPixels - w - (12 * metrics.density).roundToInt() - step
        frame.params.y = (96 * metrics.density).roundToInt() + step
        open[web] = frame
        manager.addView(frame, frame.params)
        return web
    }

    fun close(web: WebView) {
        val frame = open.remove(web) ?: return
        manager.removeView(frame)
        frame.removeAllViews()
        web.destroy()
    }

    fun closeAll() = open.keys.toList().forEach(::close)

    /** Girou: ninguém fica fora da tela. */
    fun keepInside() = open.values.forEach { it.place(0, 0) }

    /** Pelo aplicativo: com o app atrás de outro, a janela dele não fica sabendo que o aparelho girou. */
    private fun screen(): DisplayMetrics = context.applicationContext.resources.displayMetrics

    private inner class Frame(context: Context, web: WebView, width: Int) : FrameLayout(context) {
        val params = WindowManager.LayoutParams(
            width,
            width * 9 / 16,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            PixelFormat.OPAQUE,
        ).apply { gravity = Gravity.TOP or Gravity.START }

        private val slop = ViewConfiguration.get(context).scaledTouchSlop
        private var downX = 0f
        private var downY = 0f
        private var lastX = 0f
        private var lastY = 0f
        private var moving = false
        /** Distância entre os dois dedos da pinça; 0 fora dela. */
        private var spread = 0f

        /**
         * Pinça feita à mão: o `ScaleGestureDetector` só responde com os dedos a
         * 27 mm um do outro, e a janela inteira pode ter menos que isso.
         */
        private fun resize(factor: Float) {
            val screen = screen()
            val old = params.width
            val w = (old * factor).roundToInt().coerceIn((140 * screen.density).roundToInt(), screen.widthPixels)
            params.width = w
            params.height = w * 9 / 16
            // Cresce a partir do meio, onde estão os dedos.
            place((old - w) / 2, (old - w) * 9 / 32)
        }

        init {
            addView(web, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
            elevation = 12 * resources.displayMetrics.density
            clipToOutline = true
            outlineProvider = object : ViewOutlineProvider() {
                override fun getOutline(view: View, outline: Outline) =
                    outline.setRoundRect(0, 0, view.width, view.height, 10 * resources.displayMetrics.density)
            }
        }

        fun place(dx: Int, dy: Int) {
            val screen = screen()
            params.x = (params.x + dx).coerceIn(0, maxOf(0, screen.widthPixels - params.width))
            params.y = (params.y + dy).coerceIn(0, maxOf(0, screen.heightPixels - params.height))
            if (isAttachedToWindow) manager.updateViewLayout(this, params)
        }

        /** Toque parado é da página (Recarregar, Fechar); movimento é da janela. */
        override fun onInterceptTouchEvent(e: MotionEvent): Boolean {
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.rawX; downY = e.rawY; lastX = downX; lastY = downY
                    moving = false
                }
                MotionEvent.ACTION_POINTER_DOWN -> return true
                MotionEvent.ACTION_MOVE -> if (abs(e.rawX - downX) > slop || abs(e.rawY - downY) > slop) {
                    // Parte de onde o dedo encostou: num gesto rápido, a folga já é meio caminho.
                    moving = true
                    return true
                }
            }
            return false
        }

        @SuppressLint("ClickableViewAccessibility")
        override fun onTouchEvent(e: MotionEvent): Boolean {
            if (e.actionMasked == MotionEvent.ACTION_MOVE && e.pointerCount >= 2) {
                val now = hypot(e.getX(0) - e.getX(1), e.getY(0) - e.getY(1))
                if (spread > 0 && now > 0) resize(now / spread)
                spread = now
                moving = false
            } else if (e.actionMasked == MotionEvent.ACTION_MOVE) {
                if (moving) place((e.rawX - lastX).roundToInt(), (e.rawY - lastY).roundToInt())
                moving = true
            } else {
                // Trocou de dedo: recomeça daqui, sem pulo.
                moving = false
                spread = 0f
            }
            lastX = e.rawX
            lastY = e.rawY
            return true
        }
    }
}
