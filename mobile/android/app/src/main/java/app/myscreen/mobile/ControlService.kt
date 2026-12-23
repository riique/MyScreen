package app.myscreen.mobile

import android.accessibilityservice.AccessibilityService
import android.content.ComponentName
import android.content.Context
import android.graphics.Rect
import android.media.AudioManager
import android.os.Build
import android.provider.Settings
import android.view.KeyEvent
import android.view.accessibility.AccessibilityEvent
import android.view.inspector.WindowInspector
import org.json.JSONObject

/**
 * O lado controlado: transforma em toques e teclas o que `RemoteGate` (o mesmo
 * portão do app de Windows, com sessão, identidade e limites) já aprovou.
 *
 * Duas travas moram aqui, e não na interface: fora de uma sessão nada entra, e
 * nada toca nem digita numa janela do próprio MyScreen — quem controla não pode
 * se dar permissões, trocar a senha de acesso direto nem falar pela pessoa.
 */
class ControlService : AccessibilityService() {
    private lateinit var touch: TouchInjector
    private lateinit var keys: KeyInjector
    private var overlay: ControlOverlay? = null

    override fun onServiceConnected() {
        super.onServiceConnected()
        touch = TouchInjector(this) { listener?.onLocalTouch() }
        keys = KeyInjector(this)
        instance = this
        listener?.onServiceChanged(true)
    }

    override fun onUnbind(intent: android.content.Intent?): Boolean {
        gone()
        return super.onUnbind(intent)
    }

    override fun onDestroy() {
        gone()
        super.onDestroy()
    }

    private fun gone() {
        if (instance !== this) return
        instance = null
        overlay?.remove()
        overlay = null
        listener?.onServiceChanged(false)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) = Unit

    override fun onInterrupt() = Unit

    private fun begin(name: String) {
        overlay?.remove()
        overlay = ControlOverlay(this, name) { listener?.onStopRequested() }
    }

    private fun end() {
        touch.release()
        overlay?.remove()
        overlay = null
    }

    private fun inject(cmd: JSONObject) {
        val o = overlay ?: return
        val x = cmd.optDouble("x", 0.0).toFloat()
        val y = cmd.optDouble("y", 0.0).toFloat()
        when (cmd.getString("t")) {
            "down" -> {
                o.pointer(x, y, true)
                if (ownWindowAt(x, y)) blocked() else touch.down(x, y)
            }
            "move" -> {
                o.pointer(x, y, false)
                touch.move(x, y)
            }
            "up" -> touch.up(x, y)
            "scroll" ->
                if (ownWindowAt(x, y)) blocked()
                else touch.scroll(x, y, cmd.optDouble("dx", 0.0).toFloat(), cmd.optDouble("dy", 0.0).toFloat())
            "text" -> typing { keys.text(cmd.getString("text")) }
            "key" -> typing {
                keys.key(cmd.getString("key"), cmd.optBoolean("shift"), cmd.optBoolean("ctrl"), cmd.optBoolean("alt"))
            }
            "edit" -> typing { keys.editing(cmd.getString("action")) }
            "global" -> global(cmd.getString("action"))
            "release" -> touch.release()
        }
    }

    private fun global(action: String) {
        when (action) {
            // Voltar dentro do MyScreen fecharia um diálogo da pessoa; Início e Recentes tiram dele.
            "back" -> if (ownAppInFront()) blocked() else performGlobalAction(GLOBAL_ACTION_BACK)
            "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
            "recents" -> performGlobalAction(GLOBAL_ACTION_RECENTS)
            "notifications" -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS)
            "quickSettings" -> performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS)
            "screenshot" -> performGlobalAction(GLOBAL_ACTION_TAKE_SCREENSHOT)
            "volumeUp", "volumeDown", "volumeMute" -> {
                val direction = when (action) {
                    "volumeUp" -> AudioManager.ADJUST_RAISE
                    "volumeDown" -> AudioManager.ADJUST_LOWER
                    else -> AudioManager.ADJUST_TOGGLE_MUTE
                }
                getSystemService(AudioManager::class.java)
                    .adjustStreamVolume(AudioManager.STREAM_MUSIC, direction, AudioManager.FLAG_SHOW_UI)
            }
            "playPause" -> media(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)
            "nextTrack" -> media(KeyEvent.KEYCODE_MEDIA_NEXT)
            "previousTrack" -> media(KeyEvent.KEYCODE_MEDIA_PREVIOUS)
        }
    }

    private fun media(code: Int) {
        val audio = getSystemService(AudioManager::class.java)
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, code))
        audio.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, code))
    }

    private inline fun typing(block: () -> Unit) {
        if (ownAppInFront()) blocked() else block()
    }

    private fun blocked() {
        listener?.onBlocked()
    }

    /**
     * As janelas deste processo (o app, diálogos, flutuantes e a barra "Parar"),
     * perguntadas a ele mesmo. Perguntar a cada janela da tela de quem ela é
     * (`window.root`) espera o app dela responder, com o controle todo parado.
     */
    private fun ownWindows(): Set<Int> =
        WindowInspector.getGlobalWindowViews().mapTo(HashSet()) { it.createAccessibilityNodeInfo().windowId }

    private fun ownAppInFront(): Boolean {
        val own = ownWindows()
        return windows.any { (it.isActive || it.isFocused) && it.id in own }
    }

    /** A janela mais de cima naquele ponto é nossa (o app, uma flutuante ou a barra "Parar")? */
    private fun ownWindowAt(x: Float, y: Float): Boolean {
        val own = ownWindows()
        val bounds = Rect()
        // De cima para baixo. A camada do cursor não recebe toque e não aparece aqui.
        for (window in windows) {
            window.getBoundsInScreen(bounds)
            if (bounds.contains(x.toInt(), y.toInt())) return window.id in own
        }
        return false
    }

    interface Listener {
        fun onServiceChanged(connected: Boolean)
        fun onLocalTouch()
        fun onBlocked()
        fun onStopRequested()
    }

    companion object {
        private var instance: ControlService? = null
        var listener: Listener? = null

        val connected: Boolean get() = instance != null

        fun begin(name: String) = instance?.begin(name)

        fun end() = instance?.end()

        fun inject(cmd: JSONObject) = instance?.inject(cmd)

        /** Ligado em Acessibilidade, mesmo que o Android ainda não tenha conectado o serviço. */
        fun enabled(context: Context): Boolean {
            val wanted = ComponentName(context, ControlService::class.java)
            val list = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
            return list.split(':').any { ComponentName.unflattenFromString(it) == wanted }
        }

        /** Do Android 13 em diante, app instalado fora da loja precisa de "Permitir configurações restritas". */
        val mayBeRestricted: Boolean get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
    }
}
