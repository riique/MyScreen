package app.myscreen.mobile

import android.media.AudioDeviceInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin

class PureLogicTest {
    private var phase = 0

    /** 10 ms de um tom de 440 Hz, estéreo. */
    private fun tone(level: Float) = FloatArray(AudioDsp.SAMPLE_RATE / 100 * AudioDsp.CHANNELS) { i ->
        if (i % 2 == 0) phase++
        level * sin(2 * PI * 440 * phase / AudioDsp.SAMPLE_RATE).toFloat()
    }

    @Test
    fun `som baixo sobe aos poucos, sem passar do teto`() {
        val dsp = AudioDsp()
        repeat(1000) { dsp.process(tone(0.02f), normalize = true, gain = 1f) }
        assertTrue("ganho ${dsp.gainDb}", dsp.gainDb in 15f..AudioDsp.MAX_DB)
    }

    @Test
    fun `silencio nao e amplificado`() {
        val dsp = AudioDsp()
        repeat(200) { dsp.process(FloatArray(960), normalize = true, gain = 1f) }
        assertEquals(0f, dsp.gainDb, 0f)
    }

    @Test
    fun `nem o ganho maximo estoura`() {
        val block = tone(1f)
        val peak = AudioDsp().process(block, normalize = false, gain = 4f)
        assertTrue(peak <= 1f)
        assertTrue(block.all { abs(it) <= 1f })
    }

    @Test
    fun `sem ajuste, som normal passa intacto`() {
        val block = tone(0.5f)
        val before = block.copyOf()
        AudioDsp().process(block, normalize = false, gain = 1f)
        assertTrue(before.contentEquals(block))
    }

    @Test
    fun `registro nao guarda token nem senha`() {
        val jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2VjcmV0"
        val line = AppLog.redact("""wss://x/rtc?access_token=$jwt&v=1 {"password":"segredo"} Authorization: Bearer abc""")
        for (secret in listOf(jwt, "segredo", "abc")) assertFalse(line, line.contains(secret))
        assertTrue(line.contains("v=1"))
    }

    @Test
    fun `o som da chamada prefere o fone ao alto-falante`() {
        val speaker = AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
        val earpiece = AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
        val bluetooth = AudioDeviceInfo.TYPE_BLUETOOTH_SCO
        val wired = AudioDeviceInfo.TYPE_WIRED_HEADSET
        assertEquals(bluetooth, AudioRoute.best(listOf(earpiece, speaker, bluetooth)))
        assertEquals(wired, AudioRoute.best(listOf(speaker, bluetooth, wired)))
        assertEquals(speaker, AudioRoute.best(listOf(earpiece, speaker)))
        assertEquals(null, AudioRoute.best(emptyList()))
        // A escolha da pessoa vem antes, enquanto o aparelho escolhido existir.
        assertEquals(speaker, AudioRoute.best(listOf(speaker, bluetooth), "speaker"))
        assertEquals(bluetooth, AudioRoute.best(listOf(speaker, bluetooth, wired), "bluetooth"))
        assertEquals(speaker, AudioRoute.best(listOf(speaker), "bluetooth"))
        // O canal de música não serve ao modo de comunicação: tem caminho próprio.
        assertFalse(AudioRoute.isHeadset(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP))
        assertTrue(AudioRoute.isMusicOnly(AudioDeviceInfo.TYPE_BLUETOOTH_A2DP))
        assertFalse(AudioRoute.isMusicOnly(bluetooth))
    }

    @Test
    fun `quadro cabe no codificador, inteiro e pela metade`() {
        for ((w, h) in listOf(1080 to 2400, 1440 to 3120, 1600 to 2560, 720 to 1280, 1812 to 2176, 2400 to 1080)) {
            for (side in listOf(720, 1080, 1440)) {
                val (a, b) = fitCapture(w, h, side)
                assertTrue("$a x $b", a % 32 == 0 && b % 32 == 0)
                // Não amplia e não deforma a ponto de se notar.
                assertTrue("$w x $h em $side: $a x $b", a <= w + 16 && b <= h + 16)
                assertEquals(1f, (a.toFloat() / b) / (w.toFloat() / h), 0.025f)
            }
        }
    }
}
