package app.myscreen.mobile

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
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

    fun isHeadset(type: Int) = type in HEADSETS

    /** `picked` é o que a pessoa escolheu nas configurações; vazio, ou fora da lista, é o automático. */
    fun best(available: Collection<Int>, picked: String = ""): Int? =
        (KINDS[picked].orEmpty() + ORDER).firstOrNull(available::contains)
}

/**
 * Leva o som da chamada para o fone. Com o microfone aberto, o WebView põe o
 * Android em modo de comunicação e escolhe o aparelho uma vez só: o fone
 * Bluetooth conectado depois não é notado (o aviso exige uma permissão que ele
 * só confere ao abrir), e um canal de voz do Bluetooth que não abre deixa a
 * chamada muda. Aqui o fone que chega assume a chamada, e a escolha é conferida:
 * se o fone não responde, tenta de novo e por fim volta ao alto-falante.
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
    private var gaveUp = false
    private var claimed = false

    /** O aparelho escolhido nas configurações; vale até um fone chegar ou sair. */
    private var picked = ""

    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) {
            // O registro avisa também do que já estava conectado.
            val fresh = added.filter { it.isSink && it.id !in known }
            known = known + fresh.map { it.id }
            if (fresh.none { AudioRoute.isHeadset(it.type) }) return
            picked = ""
            restart(SOON_MS)
        }

        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) {
            val gone = removed.filter { it.isSink }
            known = known - gone.map { it.id }.toSet()
            if (gone.none { AudioRoute.isHeadset(it.type) }) return
            picked = ""
            restart(SOON_MS)
        }
    }

    private val modeChanged = AudioManager.OnModeChangedListener { restart(GRACE_MS) }

    /** O canal caiu no meio da chamada, ou o WebView escolheu de novo. */
    private val routeChanged = AudioManager.OnCommunicationDeviceChangedListener { device ->
        AppLog.info("Som da chamada: tipo ${device?.type ?: "nenhum"}")
        if (!gaveUp) schedule(GRACE_MS)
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
            release()
        }
    }

    fun pick(kind: String) {
        picked = kind
        if (active) restart(GRACE_MS)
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
        if (!active || audio.mode != AudioManager.MODE_IN_COMMUNICATION) return
        val options = audio.availableCommunicationDevices
        val best = AudioRoute.best(options.map { it.type }, picked) ?: return
        val target = options.first { it.type == best }
        if (audio.communicationDevice?.type == best) {
            tries = 0
            return
        }
        if (tries < MAX_TRIES) {
            tries++
            choose(target)
            schedule(CONNECT_MS)
            return
        }
        gaveUp = true
        if (!AudioRoute.isHeadset(best)) return
        AppLog.warn("O fone (tipo $best) não abriu o canal de voz; som no alto-falante")
        options.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }?.let(::choose)
        onHeadsetFailed()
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

    private companion object {
        /** O Bluetooth anuncia música e voz um atrás do outro. */
        const val SOON_MS = 300L

        /** O tempo de o WebView escolher sozinho e o canal dele abrir. */
        const val GRACE_MS = 3_000L

        /** O canal de voz do Bluetooth leva até alguns segundos para abrir. */
        const val CONNECT_MS = 4_000L
        const val MAX_TRIES = 2
    }
}
