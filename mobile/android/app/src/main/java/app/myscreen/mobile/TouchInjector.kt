package app.myscreen.mobile

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.accessibilityservice.GestureDescription.StrokeDescription
import android.graphics.Path
import android.os.Handler
import android.os.Looper
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.roundToLong

/**
 * O botão esquerdo de quem controla vira um dedo na tela, ao vivo: aperta,
 * arrasta, segura e solta junto com a pessoa.
 *
 * O Android só injeta gestos prontos, um de cada vez. Aqui cada pedaço do
 * arrasto é um gesto que continua o anterior (`continueStroke`), e os
 * movimentos que chegam enquanto um pedaço toca se juntam no próximo.
 */
class TouchInjector(
    private val service: AccessibilityService,
    /** Um toque de verdade na tela derrubou o gesto: quem está com o aparelho manda. */
    private val onLocalTouch: () -> Unit,
) {
    private sealed interface Op {
        data class Down(val x: Float, val y: Float) : Op
        class Move(var x: Float, var y: Float) : Op
        data class Up(val x: Float, val y: Float) : Op
        class Scroll(val x: Float, val y: Float, var dx: Float, var dy: Float) : Op
    }

    private val main = Handler(Looper.getMainLooper())
    private val queue = ArrayDeque<Op>()
    private var busy = false
    private var stroke: StrokeDescription? = null
    private var x = 0f
    private var y = 0f

    val isDown: Boolean get() = stroke != null || queue.any { it is Op.Down }

    fun down(px: Float, py: Float) = push(Op.Down(px, py))

    fun move(px: Float, py: Float) {
        if (!isDown) return
        val last = queue.lastOrNull()
        if (last is Op.Move) {
            last.x = px
            last.y = py
        } else {
            push(Op.Move(px, py))
        }
    }

    fun up(px: Float, py: Float) {
        if (isDown) push(Op.Up(px, py))
    }

    /** `dx`/`dy` em pixels de conteúdo: positivo mostra o que está embaixo (ou à direita). */
    fun scroll(px: Float, py: Float, dx: Float, dy: Float) {
        if (isDown) return
        val last = queue.lastOrNull()
        if (last is Op.Scroll) {
            last.dx += dx
            last.dy += dy
        } else {
            push(Op.Scroll(px, py, dx, dy))
        }
    }

    /** Nada pode ficar apertado: solta onde o dedo está. */
    fun release() {
        queue.clear()
        if (stroke != null) push(Op.Up(x, y))
    }

    private fun push(op: Op) {
        queue.addLast(op)
        pump()
    }

    private fun pump() {
        if (busy) return
        val op = queue.removeFirstOrNull() ?: return
        when (op) {
            is Op.Down -> {
                if (stroke != null) {
                    // Um "apertar" sem o "soltar" de antes: solta primeiro.
                    queue.addFirst(op)
                    return finish(x, y)
                }
                x = op.x
                y = op.y
                dispatch(StrokeDescription(line(x, y, x, y), 0, TAP_MS, true))
            }
            is Op.Move -> {
                val s = stroke ?: return pump()
                val path = line(x, y, op.x, op.y)
                x = op.x
                y = op.y
                dispatch(s.continueStroke(path, 0, SEGMENT_MS, true))
            }
            is Op.Up -> if (stroke == null) pump() else finish(op.x, op.y)
            is Op.Scroll -> swipe(op)
        }
    }

    private fun finish(px: Float, py: Float) {
        val s = stroke ?: return
        val path = line(x, y, px, py)
        val ms = if (hypot(px - x, py - y) > 1) SEGMENT_MS else TAP_MS
        x = px
        y = py
        dispatch(s.continueStroke(path, 0, ms, false))
    }

    private fun swipe(op: Op.Scroll) {
        val bounds = service.resources.displayMetrics
        // O dedo vai para o lado contrário do conteúdo, sem sair da tela nem encostar na borda (gesto do sistema).
        val margin = EDGE_DP * bounds.density
        val dx = (-op.dx).coerceIn(margin - op.x, bounds.widthPixels - margin - op.x)
        val dy = (-op.dy).coerceIn(margin - op.y, bounds.heightPixels - margin - op.y)
        if (abs(dx) + abs(dy) < 2) return pump()
        val ms = (hypot(dx, dy) / bounds.density / SCROLL_DP_PER_MS).roundToLong().coerceIn(60, 350)
        dispatch(StrokeDescription(line(op.x, op.y, op.x + dx, op.y + dy), 0, ms, false))
    }

    private fun dispatch(next: StrokeDescription) {
        busy = true
        stroke = if (next.willContinue()) next else null
        val gesture = GestureDescription.Builder().addStroke(next).build()
        val ok = service.dispatchGesture(gesture, object : AccessibilityService.GestureResultCallback() {
            override fun onCompleted(g: GestureDescription) = done()

            override fun onCancelled(g: GestureDescription) {
                stroke = null
                queue.clear()
                done()
                onLocalTouch()
            }
        }, main)
        if (!ok) {
            stroke = null
            queue.clear()
            busy = false
        }
    }

    private fun done() {
        busy = false
        pump()
    }

    private companion object {
        const val TAP_MS = 20L
        /** Um pedaço de arrasto por ~2 quadros: liso, sem ficar para trás. */
        const val SEGMENT_MS = 24L
        const val EDGE_DP = 28f
        const val SCROLL_DP_PER_MS = 1.4f

        fun line(x0: Float, y0: Float, x1: Float, y1: Float) = Path().apply {
            moveTo(maxOf(0f, x0), maxOf(0f, y0))
            lineTo(maxOf(0f, x1), maxOf(0f, y1))
        }
    }
}
