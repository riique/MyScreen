package app.myscreen.mobile

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.content.ContextCompat

/**
 * Mantém a chamada viva com o app em segundo plano, e é a notificação dela:
 * microfone, câmera, parar a tela, parar um controle remoto e sair — o que a
 * bandeja e os atalhos globais fazem no Windows.
 */
class CallService : Service() {
    data class State(
        val inRoom: Boolean = false,
        val micOn: Boolean = false,
        val camOn: Boolean = false,
        val sharing: Boolean = false,
        /** Quem está controlando este aparelho agora. */
        val controlledBy: String? = null,
    )

    private var wake: PowerManager.WakeLock? = null
    private val actions = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            onAction?.invoke(intent.action?.removePrefix(ACTION_PREFIX) ?: return)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        val filter = IntentFilter().apply { ACTIONS.forEach { addAction(ACTION_PREFIX + it) } }
        ContextCompat.registerReceiver(this, actions, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
        wake = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "MyScreen:chamada")
            .apply { setReferenceCounted(false); acquire(12 * 60 * 60 * 1000L) }
        instance = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        promote()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        instance = null
        projecting = false
        unregisterReceiver(actions)
        wake?.release()
        super.onDestroy()
    }

    /**
     * Cada tipo só pode ser pedido com a permissão dele já dada, e microfone e
     * câmera só com o app à vista: se um não puder entrar agora, os outros seguem.
     */
    private fun promote() {
        val base = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK or
            (if (projecting) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION else 0)
        var full = base
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            if (granted(Manifest.permission.RECORD_AUDIO)) full = full or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            if (granted(Manifest.permission.CAMERA)) full = full or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
        }
        val note = notification(this, state)
        try {
            startForeground(NOTE_CALL, note, full)
        } catch (error: Exception) {
            AppLog.warn("Serviço da chamada sem microfone ou câmera em segundo plano", error)
            startForeground(NOTE_CALL, note, base)
        }
        // Solto antes de chamar: quem espera pode pedir os tipos de novo lá de dentro.
        val waiting = onPromoted
        onPromoted = null
        waiting?.invoke()
    }

    private fun granted(permission: String) = checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    companion object {
        private const val ACTION_PREFIX = "app.myscreen.mobile.call."
        private val ACTIONS = listOf("mic", "cam", "stop-share", "stop-control", "leave")
        private const val NOTE_CALL = 1
        private const val CHANNEL_CALL = "chamada"
        const val CHANNEL_CHAT = "chat"
        const val CHANNEL_CONTROL = "controle"

        private var instance: CallService? = null
        private var projecting = false
        private var onPromoted: (() -> Unit)? = null
        private var state = State()

        /** Um botão da notificação foi tocado. */
        var onAction: ((String) -> Unit)? = null

        fun createChannels(context: Context) {
            context.getSystemService(NotificationManager::class.java).createNotificationChannels(
                listOf(
                    NotificationChannel(CHANNEL_CALL, "Chamada em andamento", NotificationManager.IMPORTANCE_LOW),
                    NotificationChannel(CHANNEL_CHAT, "Mensagens do chat", NotificationManager.IMPORTANCE_HIGH),
                    NotificationChannel(CHANNEL_CONTROL, "Pedidos de controle", NotificationManager.IMPORTANCE_HIGH),
                ),
            )
        }

        fun update(context: Context, next: State) {
            val before = state
            state = next
            if (!next.inRoom) {
                context.stopService(Intent(context, CallService::class.java))
                return
            }
            val running = instance
            when {
                running == null -> startSafely(context)
                // Permissão nova (ligou a câmera na chamada) pede os tipos de novo.
                next.micOn != before.micOn || next.camOn != before.camOn -> running.promote()
                next != before -> context.getSystemService(NotificationManager::class.java)
                    .notify(NOTE_CALL, notification(context, next))
            }
        }

        /** Põe o serviço no tipo `mediaProjection`, que o Android exige ANTES da captura. */
        fun withProjection(context: Context, then: () -> Unit) {
            projecting = true
            onPromoted = then
            val running = instance
            if (running != null) running.promote() else startSafely(context)
        }

        fun projectionEnded() {
            if (!projecting) return
            projecting = false
            instance?.promote()
        }

        private fun startSafely(context: Context) {
            try {
                context.startForegroundService(Intent(context, CallService::class.java))
            } catch (error: Exception) {
                // O app já saiu da frente: a chamada segue enquanto o Android deixar.
                AppLog.warn("O serviço da chamada não subiu", error)
            }
        }

        fun openApp(context: Context): PendingIntent = PendingIntent.getActivity(
            context,
            0,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )

        private fun notification(context: Context, s: State): Notification {
            fun action(name: String, label: String): Notification.Action {
                val intent = Intent(ACTION_PREFIX + name).setPackage(context.packageName)
                val pending = PendingIntent.getBroadcast(context, name.hashCode(), intent, PendingIntent.FLAG_IMMUTABLE)
                return Notification.Action.Builder(null, label, pending).build()
            }
            val text = when {
                s.controlledBy != null -> "${s.controlledBy} está controlando este aparelho"
                s.sharing -> "Sua tela está no ar"
                else -> "Em chamada"
            }
            return Notification.Builder(context, CHANNEL_CALL)
                .setSmallIcon(R.drawable.ic_status)
                .setColor(context.getColor(R.color.brand))
                .setContentTitle("MyScreen")
                .setContentText(text)
                .setContentIntent(openApp(context))
                .setOngoing(true)
                .setCategory(Notification.CATEGORY_CALL)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .apply {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                    }
                    // Só três botões aparecem: o mais urgente vem primeiro.
                    if (s.controlledBy != null) addAction(action("stop-control", "Parar controle"))
                    if (s.sharing) addAction(action("stop-share", "Parar tela"))
                    addAction(action("mic", if (s.micOn) "Silenciar" else "Ativar microfone"))
                    if (s.controlledBy == null && !s.sharing) {
                        addAction(action("cam", if (s.camOn) "Desligar câmera" else "Ligar câmera"))
                    }
                    if (s.controlledBy == null || !s.sharing) addAction(action("leave", "Sair"))
                }
                .build()
        }
    }
}
