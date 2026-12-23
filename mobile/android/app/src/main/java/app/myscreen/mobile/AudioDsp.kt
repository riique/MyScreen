package app.myscreen.mobile

import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.log10
import kotlin.math.pow
import kotlin.math.sign
import kotlin.math.tanh

/**
 * O mesmo tratamento do som do PC no Windows (`app/native/src/dsp.rs`):
 * normalização para -16 dBFS, ganho manual e limitador suave. Mudou lá, muda aqui.
 */
class AudioDsp {
    private var env = 0f

    var gainDb = 0f
        private set

    /** Pico (0..1) do bloco depois de tudo, para o medidor. */
    fun process(block: FloatArray, normalize: Boolean, gain: Float): Float {
        if (normalize) agc(block)
        var peak = 0f
        for (i in block.indices) {
            val v = softLimit(block[i] * gain)
            block[i] = v
            peak = maxOf(peak, abs(v))
        }
        return peak
    }

    private fun agc(block: FloatArray) {
        if (block.isEmpty()) return
        val frames = block.size / CHANNELS
        val blockMs = frames * 1000f / SAMPLE_RATE
        var sum = 0f
        for (v in block) sum += v * v
        val a = exp(-blockMs / 300f)
        env = env * a + (sum / block.size) * (1 - a)

        val old = gainDb
        if (env > SILENCE) {
            val want = (TARGET_DB - 10 * log10(env)).coerceIn(MIN_DB, MAX_DB)
            val c = exp(-blockMs / if (want < old) 80f else 1500f)
            gainDb = old * c + want * (1 - c)
        }
        // Interpola o ganho dentro do bloco: sem degrau a cada 10 ms.
        val g0 = dbToLinear(old)
        val g1 = dbToLinear(gainDb)
        for (f in 0 until frames) {
            val g = g0 + (g1 - g0) * (f + 1) / frames
            for (c in 0 until CHANNELS) block[f * CHANNELS + c] *= g
        }
    }

    companion object {
        const val SAMPLE_RATE = 48_000
        const val CHANNELS = 2
        const val TARGET_DB = -16f
        const val MIN_DB = -6f
        const val MAX_DB = 24f
        private const val SILENCE = 1e-6f
        private const val KNEE = 0.8f

        fun dbToLinear(db: Float): Float = 10f.pow(db / 20f)

        fun softLimit(x: Float): Float {
            val a = abs(x)
            return if (a <= KNEE) x else sign(x) * (KNEE + (1 - KNEE) * tanh((a - KNEE) / (1 - KNEE)))
        }
    }
}
