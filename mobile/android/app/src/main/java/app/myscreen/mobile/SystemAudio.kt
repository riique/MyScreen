package app.myscreen.mobile

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.os.Process
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.concurrent.thread

/**
 * O som do aparelho, menos o do próprio MyScreen: a voz da chamada não volta
 * para a chamada. Sai em pacotes de 10 ms, s16 estéreo a 48 kHz — o formato do
 * AudioWorklet que o app de Windows já usa.
 *
 * O Android deixa cada app recusar a captura do próprio som (chamadas de outros
 * apps e alguns serviços de música recusam); desses chega silêncio.
 */
class SystemAudio(private val context: Context, private val bridge: Bridge) {
    private class Session(val record: AudioRecord) {
        @Volatile
        var running = true
    }

    private var session: Session? = null

    @Volatile
    var normalize = true

    @Volatile
    var gain = 1f

    @Volatile
    var paused = false

    @SuppressLint("MissingPermission") // conferida por quem chama
    fun start(projection: MediaProjection, excludeDiscord: Boolean) {
        stop()
        paused = false
        val config = AudioPlaybackCaptureConfiguration.Builder(projection)
            .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
            .addMatchingUsage(AudioAttributes.USAGE_GAME)
            .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
            .excludeUid(Process.myUid())
            .apply { if (excludeDiscord) uidOf("com.discord")?.let(::excludeUid) }
            .build()
        val format = AudioFormat.Builder()
            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setSampleRate(AudioDsp.SAMPLE_RATE)
            .setChannelMask(AudioFormat.CHANNEL_IN_STEREO)
            .build()
        val record = AudioRecord.Builder()
            .setAudioFormat(format)
            .setBufferSizeInBytes(PACKET_BYTES * 20)
            .setAudioPlaybackCaptureConfig(config)
            .build()
        check(record.state == AudioRecord.STATE_INITIALIZED) { "o Android não abriu a captura de som" }
        record.startRecording()
        check(record.recordingState == AudioRecord.RECORDSTATE_RECORDING) { "o Android não começou a captura de som" }
        val next = Session(record)
        session = next
        thread(name = "MyScreen som") { pump(next) }
    }

    fun stop() {
        session?.running = false
        session = null
    }

    private fun pump(s: Session) {
        Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
        val dsp = AudioDsp()
        val input = ShortArray(PACKET_SAMPLES)
        val block = FloatArray(PACKET_SAMPLES)
        var packets = 0
        var peak = 0f
        try {
            while (s.running) {
                var at = 0
                while (at < input.size && s.running) {
                    val n = s.record.read(input, at, input.size - at)
                    if (n < 0) error("captura de som interrompida ($n)")
                    at += n
                }
                if (!s.running) break
                if (!paused) {
                    for (i in input.indices) block[i] = input[i] / 32768f
                    peak = maxOf(peak, dsp.process(block, normalize, gain))
                    val out = ByteBuffer.allocate(PACKET_BYTES).order(ByteOrder.LITTLE_ENDIAN)
                    for (v in block) out.putShort((v * 32767).toInt().toShort())
                    bridge.emitBytes("audio.pcm", JSONObject(), out.array())
                }
                if (++packets % 10 == 0) {
                    bridge.emit("audio.level", JSONObject().put("level", peak.toDouble()).put("agcDb", dsp.gainDb.toDouble()))
                    peak = 0f
                }
            }
        } catch (error: Exception) {
            AppLog.warn("O som do aparelho parou", error)
            if (s.running) bridge.emit("audio.lost", "O Android interrompeu a captura do som. A tela continua no ar sem ele.")
        } finally {
            runCatching { s.record.stop() }
            s.record.release()
        }
    }

    private fun uidOf(packageName: String): Int? =
        runCatching { context.packageManager.getPackageUid(packageName, 0) }.getOrNull()

    private companion object {
        const val PACKET_SAMPLES = AudioDsp.SAMPLE_RATE / 100 * AudioDsp.CHANNELS
        const val PACKET_BYTES = PACKET_SAMPLES * 2
    }
}
