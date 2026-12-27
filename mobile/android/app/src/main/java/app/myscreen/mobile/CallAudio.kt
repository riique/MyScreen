package app.myscreen.mobile

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.annotation.RequiresApi

/** Por onde a chamada fala e ouve, do mais específico ao alto-falante (a mesma ordem do WebView). */
object AudioRoute {
    private val KINDS = mapOf(
        "wired" to listOf(AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES),
        "usb" to listOf(AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_DEVICE),
        "bluetooth" to listOf(
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_HEARING_AID,
            AudioDeviceInfo.TYPE_BLE_SPEAKER,
        ),
        "speaker" to listOf(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER),
        "earpiece" to listOf(AudioDeviceInfo.TYPE_BUILTIN_EARPIECE),
    )
    private val HEADSETS = listOf("wired", "usb", "bluetooth").flatMap(KINDS::getValue)
    private val ORDER = HEADSETS + AudioDeviceInfo.TYPE_BUILTIN_SPEAKER

    /** Um fone que o modo de comunicação alcança. */
    fun isHeadset(type: Int) = type in HEADSETS

    /** O canal de música do Bluetooth; o de voz, quando existe, é outro aparelho na lista. */
    fun isMusicOnly(type: Int) = type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP

    /** `picked` é o que a pessoa escolheu nas configurações; vazio, ou fora da lista, é o automático. */
    fun best(available: Collection<Int>, picked: String = ""): Int? =
        (KINDS[picked].orEmpty() + ORDER).firstOrNull(available::contains)
}

/**
 * Leva o som da chamada para o fone. Com o microfone aberto, o WebView põe o
 * Android em modo de comunicação e escolhe o aparelho uma vez só: o fone
 * Bluetooth conectado depois não é notado (o aviso exige uma permissão que ele
 * só confere ao abrir), e um canal de voz do Bluetooth que não abre deixa a
 * chamada muda. Aqui o fone que chega assume a chamada, e a escolha é conferida.
 *
 * Fone sem canal de voz (só música, ou que não respondeu) fica fora do alcance
 * do modo de comunicação. Nele o som sai pelo canal de música, com o Android no
 * modo normal, e o microfone é o do aparelho.
 *
 * Com o microfone fechado o som é mídia comum e o Android já o leva ao fone:
 * pedir o canal de voz nessa hora é que o calaria.
 *
 * Antes do Android 12 o próprio WebView acompanha o fone, com a permissão
 * BLUETOOTH do manifesto.
 */
@RequiresApi(Build.VERSION_CODES.S)
class CallAudio(context: Context, private val onHeadsetFailed: () -> Unit) {
    // O do aplicativo, que é o do WebView: o Android guarda um pedido por AudioManager.
    private val audio = context.applicationContext.getSystemService(AudioManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private var active = false
    private var known = emptySet<Int>()
    private var tries = 0

    /** As tentativas acabaram; só um aparelho ou um microfone novo recomeça. */
    private var gaveUp = false

    /** O canal de voz deste fone não abriu: nem tenta de novo, até um fone chegar ou sair. */
    private var voiceFailed = false

    /** Há um pedido de aparelho feito por aqui. */
    private var claimed = false

    /** O som está no canal de música, com o modo de comunicação desligado por aqui. */
    private var asMusic = false

    /** O aparelho escolhido nas configurações; vale até um fone chegar ou sair. */
    private var picked = ""

    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) {
            // O registro avisa também do que já estava conectado.
            val fresh = added.filter { it.isSink && it.id !in known }
            known = known + fresh.map { it.id }
            when {
                fresh.any { AudioRoute.isHeadset(it.type) } -> reconsider(SOON_MS)
                // O canal de voz costuma vir logo depois do de música: espera por ele.
                fresh.any { AudioRoute.isMusicOnly(it.type) } -> reconsider(GRACE_MS)
            }
        }

        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) {
            val gone = removed.filter { it.isSink }
            known = known - gone.map { it.id }.toSet()
            if (gone.any { AudioRoute.isHeadset(it.type) || AudioRoute.isMusicOnly(it.type) }) reconsider(SOON_MS)
        }

        private fun reconsider(delay: Long) {
            picked = ""
            voiceFailed = false
            restart(delay)
        }
    }

    private val modeChanged = AudioManager.OnModeChangedListener { mode ->
        when {
            // O WebView abriu o microfone de novo e retomou o modo de comunicação.
            mode == AudioManager.MODE_IN_COMMUNICATION -> {
                asMusic = false
                restart(if (musicOnly() || voiceFailed) SOON_MS else GRACE_MS)
            }
            !asMusic -> restart(GRACE_MS)
        }
    }

    /** O canal caiu no meio da chamada, ou o WebView escolheu de novo. */
    private val routeChanged = AudioManager.OnCommunicationDeviceChangedListener { device ->
        AppLog.info("Som da chamada: tipo ${device?.type ?: "nenhum"}")
        if (!gaveUp && !asMusic) schedule(GRACE_MS)
    }

    private val step = Runnable(::settle)

    fun setActive(next: Boolean) {
        if (next == active) return
        active = next
        if (next) {
            known = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).map { it.id }.toSet()
            audio.registerAudioDeviceCallback(devices, main)
            audio.addOnModeChangedListener(main::post, modeChanged)
            audio.addOnCommunicationDeviceChangedListener(main::post, routeChanged)
            restart(GRACE_MS)
        } else {
            audio.unregisterAudioDeviceCallback(devices)
            audio.removeOnModeChangedListener(modeChanged)
            audio.removeOnCommunicationDeviceChangedListener(routeChanged)
            main.removeCallbacks(step)
            asMusic = false
            voiceFailed = false
            release()
        }
    }

    fun pick(kind: String) {
        if (kind == picked) return
        picked = kind
        voiceFailed = false
        if (active) restart(SOON_MS)
    }

    private fun restart(delay: Long) {
        tries = 0
        gaveUp = false
        // Não espera: o canal de voz aberto sem o microfone calaria o fone.
        if (audio.mode != AudioManager.MODE_IN_COMMUNICATION) release()
        schedule(delay)
    }

    private fun schedule(delay: Long) {
        main.removeCallbacks(step)
        if (active) main.postDelayed(step, delay)
    }

    private fun settle() {
        if (!active) return
        val options = audio.availableCommunicationDevices
        val best = AudioRoute.best(options.map { it.type }, picked) ?: return
        val canMusic = musicOutput() && (picked == "" || picked == "bluetooth")
        val music = canMusic && (voiceFailed || !AudioRoute.isHeadset(best))
        if (asMusic) {
            if (music) return
            // O fone saiu, ganhou canal de voz ou a pessoa escolheu outro aparelho.
            asMusic = false
            if (!micOpen()) return
            audio.mode = AudioManager.MODE_IN_COMMUNICATION
        }
        if (audio.mode != AudioManager.MODE_IN_COMMUNICATION) return
        if (music) return playAsMusic()
        if (audio.communicationDevice?.type == best) {
            tries = 0
            return
        }
        if (tries < MAX_TRIES) {
            tries++
            choose(options.first { it.type == best })
            schedule(CONNECT_MS)
            return
        }
        gaveUp = true
        if (!AudioRoute.isHeadset(best)) return
        AppLog.warn("O fone (tipo $best) não abriu o canal de voz")
        voiceFailed = true
        if (canMusic) return playAsMusic()
        options.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }?.let(::choose)
        onHeadsetFailed()
    }

    private fun playAsMusic() {
        AppLog.info("Som da chamada pelo canal de música do Bluetooth")
        asMusic = true
        claimed = false
        audio.clearCommunicationDevice()
        audio.mode = AudioManager.MODE_NORMAL
    }

    private fun choose(device: AudioDeviceInfo) {
        claimed = true
        try {
            val ok = audio.setCommunicationDevice(device)
            AppLog.info("Som da chamada para o tipo ${device.type}: ${if (ok) "pedido" else "recusado"}")
        } catch (error: IllegalArgumentException) {
            // Saiu entre a lista e o pedido; o aviso de remoção já vem.
            AppLog.warn("O aparelho de som saiu", error)
        }
    }

    private fun release() {
        if (!claimed) return
        claimed = false
        audio.clearCommunicationDevice()
    }

    private fun musicOutput() = audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { AudioRoute.isMusicOnly(it.type) }

    private fun musicOnly() = musicOutput() && audio.availableCommunicationDevices.none { AudioRoute.isHeadset(it.type) }

    /** O microfone do WebView; a captura do som do aparelho usa outra fonte. */
    private fun micOpen() =
        audio.activeRecordingConfigurations.any { it.clientAudioSource == MediaRecorder.AudioSource.VOICE_COMMUNICATION }

    private companion object {
        /** O fone acabou de aparecer: um instante para o Android terminar de montá-lo. */
        const val SOON_MS = 300L

        /** O tempo de o WebView escolher sozinho e o canal dele abrir. */
        const val GRACE_MS = 3_000L

        /** O canal de voz do Bluetooth leva até alguns segundos para abrir. */
        const val CONNECT_MS = 4_000L
        const val MAX_TRIES = 2
    }
}
