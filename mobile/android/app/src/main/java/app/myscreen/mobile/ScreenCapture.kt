package app.myscreen.mobile

import android.app.Activity
import android.content.Intent
import android.graphics.Point
import android.graphics.Rect
import android.graphics.SurfaceTexture
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.Process
import android.view.Display
import android.view.Surface
import org.json.JSONObject

/**
 * A tela deste aparelho, entregue à interface como quadros crus (NV12), que
 * viram uma trilha de vídeo comum e saem pelo mesmo caminho do app de Windows
 * (o WebView do Android não tem `getDisplayMedia`).
 *
 * Cru, e não em H.264: o codificador do WebRTC no Android só recebe quadros na
 * memória. Um vídeo comprimido teria de ser decodificado na placa de vídeo e
 * lido de volta antes de ser codificado de novo.
 *
 * Um consentimento vale para uma captura só: girar o aparelho ou trocar a
 * qualidade muda o tamanho na mesma tela virtual, sem perguntar de novo.
 */
class ScreenCapture(private val activity: Activity, private val bridge: Bridge) {
    data class Quality(val shortSide: Int, val fps: Int)

    private val manager = activity.getSystemService(MediaProjectionManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private val thread = HandlerThread("MyScreen tela", Process.THREAD_PRIORITY_DISPLAY).apply { start() }
    private val worker = Handler(thread.looper)

    var projection: MediaProjection? = null
        private set
    private var display: VirtualDisplay? = null
    private var stream: Stream? = null
    private var quality = Quality(1080, 60)
    /** Tamanho do que está sendo capturado (a tela, ou o app escolhido). */
    private var source = Rect()
    private var sent = 0 to 0
    private var singleApp = false

    val active: Boolean get() = projection != null
    /** Só a tela inteira pode ser controlada: num app só, as coordenadas não batem. */
    val controllable: Boolean get() = active && !singleApp

    fun consentIntent(oneApp: Boolean): Intent {
        singleApp = oneApp
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return manager.createScreenCaptureIntent()
        // Tela inteira pedida é tela inteira dada: sem isto a pessoa poderia escolher um app.
        val config = if (oneApp) MediaProjectionConfig.createConfigForUserChoice() else MediaProjectionConfig.createConfigForDefaultDisplay()
        return manager.createScreenCaptureIntent(config)
    }

    /** O serviço em primeiro plano já precisa estar no ar com o tipo `mediaProjection`. */
    fun start(resultCode: Int, data: Intent, wanted: Quality): JSONObject {
        val p = manager.getMediaProjection(resultCode, data) ?: error("o Android não liberou a captura")
        projection = p
        quality = wanted
        source = screenBounds()
        p.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                // Parada pela barra do sistema, tela bloqueada ou outro app pegando a captura.
                if (projection !== p) return
                stop()
                bridge.emit("capture.ended")
            }

            override fun onCapturedContentResize(width: Int, height: Int) {
                if (projection !== p || !singleApp || width <= 0 || height <= 0) return
                source = Rect(0, 0, width, height)
                rebuild()
            }
        }, main)
        try {
            rebuild()
        } catch (error: Exception) {
            stop()
            throw error
        }
        return size()
    }

    fun configure(wanted: Quality): JSONObject {
        check(active) { "nenhuma tela no ar" }
        if (wanted != quality) {
            quality = wanted
            rebuild()
        }
        return size()
    }

    /** Girou, abriu o dobrável ou mudou a resolução: o quadro acompanha. */
    fun displayChanged() {
        if (!active || singleApp) return
        val now = screenBounds()
        if (now == source) return
        source = now
        rebuild()
    }

    /** A interface já usou o quadro mais antigo: o espaço dele serve para o próximo. */
    fun delivered(id: Int) {
        stream?.takeIf { it.id == id }?.delivered()
    }

    fun stop() {
        val p = projection
        projection = null
        display?.release()
        display = null
        stream?.close()
        stream = null
        runCatching { p?.stop() }
    }

    fun size(): JSONObject = JSONObject()
        .put("width", sent.first)
        .put("height", sent.second)
        .put("fps", quality.fps)
        .put("singleApp", singleApp)

    /**
     * O tamanho do visor agora. Pelo aplicativo, e não pela janela: com o app
     * atrás de outro, tudo que vem da janela para no tamanho de quando ela saiu.
     */
    fun screenBounds(): Rect {
        val size = Point()
        val screen = activity.applicationContext.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY)
        @Suppress("DEPRECATION")
        screen.getRealSize(size)
        return Rect(0, 0, size.x, size.y)
    }

    private fun rebuild() {
        val p = projection ?: return
        val (w, h) = fitCapture(source.width(), source.height(), quality.shortSide)
        sent = w to h
        val dpi = activity.resources.displayMetrics.densityDpi
        // O antigo solta a placa de vídeo antes de o novo pegar: a thread é a mesma.
        val current = display
        current?.surface = null
        stream?.close()
        // A tela virtual é do tamanho da de verdade: a única redução é a do FrameReader.
        val next = Stream(w, h, quality.fps, source.width(), source.height())
        stream = next
        if (current == null) {
            display = p.createVirtualDisplay(
                "MyScreen", source.width(), source.height(), dpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, next.surface, null, null,
            )
        } else {
            current.resize(source.width(), source.height(), dpi)
            current.surface = next.surface
        }
        AppLog.info("Tela capturada em ${w}x$h a ${quality.fps} FPS")
    }

    /**
     * Os quadros de um tamanho. No máximo dois viajam para a interface ao mesmo
     * tempo: se ela atrasa, o que se perde são quadros velhos, nunca o último.
     */
    private inner class Stream(private val w: Int, private val h: Int, fps: Int, sourceW: Int, sourceH: Int) {
        val id = ++lastStream
        private val texture = SurfaceTexture(false).apply { setDefaultBufferSize(sourceW, sourceH) }
        val surface = Surface(texture)
        private val every = 1_000_000_000L / fps
        private val head = Bridge.header("capture.frame", JSONObject().put("id", id).put("w", w).put("h", h))
        private val free = ArrayDeque(List(2) { head.copyOf(head.size + w * h * 3 / 2) })
        private val busy = ArrayDeque<ByteArray>()
        private var reader: FrameReader? = null
        private var changed = false
        private var due = 0L
        private var closed = false
        private val later = Runnable { guard(::pump) }

        init {
            worker.post {
                guard {
                    reader = FrameReader(texture)
                    texture.setOnFrameAvailableListener({ guard(::arrived) }, worker)
                    // O primeiro quadro pode ter chegado antes do aviso ser ligado.
                    arrived()
                }
            }
        }

        fun delivered() {
            worker.post {
                free.add(busy.removeFirstOrNull() ?: return@post)
                later.run()
            }
        }

        fun close() {
            worker.post {
                closed = true
                worker.removeCallbacks(later)
                reader?.release()
                surface.release()
                texture.release()
            }
        }

        private fun arrived() {
            reader?.latch()
            changed = true
            pump()
        }

        private fun pump() {
            if (!changed || free.isEmpty()) return
            val now = System.nanoTime()
            // A tela pode ir a 120 Hz: sai um quadro por vez da taxa pedida, com folga para o compasso das duas.
            if (due - now > SLACK_NS) {
                worker.removeCallbacks(later)
                worker.postDelayed(later, (due - now) / 1_000_000)
                return
            }
            due = if (now - due < every) due + every else now + every
            changed = false
            val message = free.removeFirst()
            reader!!.read(w, h, message, head.size)
            busy.add(message)
            bridge.sendRaw(message)
        }

        private fun guard(block: () -> Unit) {
            if (closed) return
            try {
                block()
            } catch (error: Exception) {
                AppLog.warn("A leitura da tela falhou", error)
                closed = true
                main.post {
                    if (stream !== this) return@post
                    stop()
                    bridge.emit("capture.ended", "A placa de vídeo deste aparelho recusou a captura.")
                }
            }
        }
    }

    private var lastStream = 0

    private companion object {
        const val SLACK_NS = 2_000_000L
    }
}

/**
 * Tamanho do quadro enviado: o lado menor pedido, sem ampliar. Múltiplos de 32
 * porque o codificador por hardware corta o que passa de múltiplos de 16, e a
 * camada leve sai com metade do tamanho.
 */
fun fitCapture(width: Int, height: Int, shortSide: Int): Pair<Int, Int> {
    fun round(v: Float) = maxOf(1, Math.round(v / 32)) * 32
    val small = minOf(width, height)
    val large = maxOf(width, height)
    val short = round(minOf(small, shortSide).toFloat())
    val long = minOf(round(large.toFloat() * short / small), round(large.toFloat()))
    return if (width <= height) short to long else long to short
}
