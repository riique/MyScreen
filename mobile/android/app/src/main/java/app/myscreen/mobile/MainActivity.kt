package app.myscreen.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.hardware.display.DisplayManager
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Message
import android.provider.Settings
import android.view.Display
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewFeature
import org.json.JSONObject

/**
 * A janela do app: um WebView com a interface do MyScreen (a mesma do Windows)
 * e, por baixo, o que só o Android faz. A interface fala com tudo isso por
 * `Bridge`; o contrato do outro lado está em `app/src/mobile`.
 */
class MainActivity : ComponentActivity(), ControlService.Listener {
    /**
     * O Chromium congela a página de um WebView escondido. Na chamada ela
     * precisa seguir viva em segundo plano (a voz, a tela no ar), então o
     * WebView não fica sabendo que saiu da frente.
     */
    private class CallWebView(context: Context) : WebView(context) {
        var keepAlive = false

        override fun onWindowVisibilityChanged(visibility: Int) {
            super.onWindowVisibilityChanged(if (keepAlive) View.VISIBLE else visibility)
        }
    }

    private lateinit var root: FrameLayout
    private lateinit var web: CallWebView
    private lateinit var fullscreenHost: FrameLayout
    private val bridge = Bridge()
    private lateinit var capture: ScreenCapture
    private lateinit var audio: SystemAudio
    private var callAudio: CallAudio? = null
    private lateinit var storage: Storage
    private lateinit var floating: FloatingWindows
    private lateinit var updater: Updater

    private var fullscreenCallback: WebChromeClient.CustomViewCallback? = null
    private var pendingRoom: String? = null
    private var pageReady = false
    private var call = CallService.State()
    private var chatNote = 100
    private var darkTheme = true

    private var permissionDone: ((Map<String, Boolean>) -> Unit)? = null
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        permissionDone?.invoke(it)
        permissionDone = null
    }

    private var projectionDone: ((Int, Intent?) -> Unit)? = null
    private val projection = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        projectionDone?.invoke(it.resultCode, it.data)
        projectionDone = null
    }

    private var chooserDone: ValueCallback<Array<Uri>>? = null
    private val chooser = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        chooserDone?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(it.resultCode, it.data) ?: clipUris(it.data))
        chooserDone = null
    }

    private val screenOff = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = bridge.emit("device.locked")
    }

    // ---------------------------------------------------------------- ciclo de vida

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        systemBars()
        AppLog.open(this)
        CallService.createChannels(this)
        capture = ScreenCapture(this, bridge)
        audio = SystemAudio(this, bridge)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            callAudio = CallAudio(this) {
                Toast.makeText(this, "O fone não respondeu. O som voltou para o alto-falante.", Toast.LENGTH_LONG).show()
            }
        }
        storage = Storage(this, bridge)
        floating = FloatingWindows(this)
        updater = Updater(this, bridge)
        ControlService.listener = this
        CallService.onAction = { action ->
            if (action == "stop-control") onStopRequested() else bridge.emit("call.action", action)
        }

        root = FrameLayout(this)
        fullscreenHost = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
        }
        setContentView(FrameLayout(this).apply {
            addView(root, MATCH)
            addView(fullscreenHost, MATCH)
        })
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime(),
            )
            root.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            fullscreenHost.setPadding(0, 0, 0, insets.getInsets(WindowInsetsCompat.Type.ime()).bottom)
            WindowInsetsCompat.CONSUMED
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            // Quem sabe o que fechar é a interface; ela devolve "leave" quando não há nada.
            override fun handleOnBackPressed() {
                if (pageReady) bridge.emit("app.back") else finish()
            }
        })
        registerReceiver(screenOff, IntentFilter(Intent.ACTION_SCREEN_OFF))
        getSystemService(DisplayManager::class.java).registerDisplayListener(displays, null)
        registerMethods()
        openPage()
        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        bridge.emit("app.visible", true)
        // A pessoa pode ter voltado de Acessibilidade ou de "Aparecer sobre outros apps".
        bridge.emit("remote.status", controlStatus())
    }

    override fun onStop() {
        bridge.emit("app.visible", false)
        super.onStop()
    }

    /** Girou, dobrou ou mudou a resolução, com o app na frente ou não (a tela no ar é a de qualquer app). */
    private val displays = object : DisplayManager.DisplayListener {
        private var last = ""

        override fun onDisplayChanged(id: Int) {
            if (id != Display.DEFAULT_DISPLAY) return
            // O visor também avisa de brilho e taxa de quadros: só o tamanho interessa.
            val now = displayInfo()
            if (now.toString() == last) return
            last = now.toString()
            capture.displayChanged()
            floating.keepInside()
            bridge.emit("device.display", now)
        }

        override fun onDisplayAdded(id: Int) = Unit

        override fun onDisplayRemoved(id: Int) = Unit
    }

    override fun onDestroy() {
        unregisterReceiver(screenOff)
        getSystemService(DisplayManager::class.java).unregisterDisplayListener(displays)
        endEverything()
        ControlService.listener = null
        CallService.onAction = null
        bridge.detach()
        root.removeAllViews()
        web.destroy()
        super.onDestroy()
    }

    /** A sala acabou ou a página caiu: nada continua capturando nem controlando. */
    private fun endEverything() {
        ControlService.end()
        audio.stop()
        capture.stop()
        storage.closeAll()
        floating.closeAll()
        call = CallService.State()
        CallService.update(this, call)
        applyCall()
    }

    private fun handleIntent(intent: Intent?) {
        val uri = intent?.takeIf { it.action == Intent.ACTION_VIEW }?.data ?: return
        // A interface valida o código (`parseRoomInput`), como no Windows.
        if (pageReady) bridge.emit("app.navigate", uri.toString()) else pendingRoom = uri.toString()
        intent.data = null
    }

    // ---------------------------------------------------------------- página

    @SuppressLint("SetJavaScriptEnabled")
    private fun openPage() {
        check(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)) {
            "O Android System WebView deste aparelho é antigo demais. Atualize-o na Play Store."
        }
        pageReady = false
        web = CallWebView(this)
        web.setBackgroundColor(getColor(R.color.bar))
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(true)
            setSupportZoom(false)
            allowFileAccess = false
            allowContentAccess = false
            textZoom = 100
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        // Com a chamada em segundo plano, o processo da página não é o primeiro a morrer por memória.
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false)
        val assets = WebViewAssetLoader.AssetsPathHandler(this)
        val loader = WebViewAssetLoader.Builder().setDomain(HOST).addPathHandler("/", assets).build()
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val response = loader.shouldInterceptRequest(request.url) ?: return null
                if (request.isForMainFrame) {
                    response.responseHeaders = (response.responseHeaders ?: emptyMap()) + ("Content-Security-Policy" to CSP)
                }
                return response
            }

            /** Nada navega dentro do app: link vai para o navegador. */
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                openUrl(request.url.toString())
                return true
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                AppLog.warn("A página caiu (crash=${detail.didCrash()}); abrindo de novo")
                bridge.detach()
                endEverything()
                exitFullscreen()
                root.removeAllViews()
                view.destroy()
                openPage()
                return true
            }
        }
        web.webChromeClient = Chrome()
        bridge.attach(web, ORIGIN)
        root.addView(web, MATCH)
        web.loadUrl("$ORIGIN/www/index.html")
    }

    private inner class Chrome : WebChromeClient() {
        override fun onPermissionRequest(request: PermissionRequest) {
            if (request.origin.toString().trimEnd('/') != ORIGIN) return request.deny()
            val wanted = request.resources.mapNotNull { RESOURCES[it]?.let { p -> it to p } }
            ask(wanted.map { it.second }) {
                val ok = wanted.filter { (_, permission) -> has(permission) }.map { it.first }
                if (ok.isEmpty()) request.deny() else request.grant(ok.toTypedArray())
            }
        }

        override fun onShowFileChooser(
            view: WebView,
            callback: ValueCallback<Array<Uri>>,
            params: FileChooserParams,
        ): Boolean {
            chooserDone?.onReceiveValue(null)
            chooserDone = callback
            val intent = params.createIntent().apply {
                if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            }
            return try {
                chooser.launch(intent)
                true
            } catch (_: ActivityNotFoundException) {
                chooserDone = null
                false
            }
        }

        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (fullscreenCallback != null) return callback.onCustomViewHidden()
            fullscreenCallback = callback
            fullscreenHost.addView(view, MATCH)
            fullscreenHost.visibility = View.VISIBLE
            WindowCompat.getInsetsController(window, window.decorView).apply {
                systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                hide(WindowInsetsCompat.Type.systemBars())
            }
        }

        override fun onHideCustomView() = exitFullscreen()

        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            if (!floating.allowed) {
                startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
                return false
            }
            (resultMsg.obj as WebView.WebViewTransport).webView = floating.create()
            resultMsg.sendToTarget()
            return true
        }

        override fun onConsoleMessage(message: ConsoleMessage): Boolean {
            val line = "${message.message()} (${message.sourceId().substringAfterLast('/')}:${message.lineNumber()})"
            when (message.messageLevel()) {
                ConsoleMessage.MessageLevel.ERROR, ConsoleMessage.MessageLevel.WARNING -> AppLog.warn("[tela] $line")
                else -> if (BuildConfig.DEBUG) AppLog.info("[tela] $line")
            }
            return true
        }
    }

    private fun exitFullscreen() {
        val callback = fullscreenCallback ?: return
        fullscreenCallback = null
        fullscreenHost.removeAllViews()
        fullscreenHost.visibility = View.GONE
        callback.onCustomViewHidden()
        WindowCompat.getInsetsController(window, window.decorView).show(WindowInsetsCompat.Type.systemBars())
    }

    // ---------------------------------------------------------------- métodos da interface

    private fun registerMethods() {
        bridge.on("app.ready") { c ->
            pageReady = true
            c.reply(
                JSONObject()
                    .put("version", BuildConfig.VERSION_NAME)
                    .put("debug", BuildConfig.DEBUG)
                    .put("sdk", Build.VERSION.SDK_INT)
                    .put("model", "${Build.MANUFACTURER.replaceFirstChar(Char::uppercase)} ${Build.MODEL}")
                    .put("pending", pendingRoom ?: JSONObject.NULL)
                    .put("settings", prefs().getString("settings", null) ?: JSONObject.NULL)
                    .put("remote", controlStatus())
                    .put("display", displayInfo()),
            )
            pendingRoom = null
        }
        bridge.on("app.leave") { c ->
            // Em chamada, "voltar" guarda o app; fora dela, fecha.
            if (call.inRoom) moveTaskToBack(true) else finish()
            c.reply()
        }
        bridge.on("app.background") { c -> c.reply(moveTaskToBack(true)) }
        bridge.on("app.theme") { c -> applyTheme(c.args); c.reply() }
        bridge.on("app.openUrl") { c -> openUrl(c.args.getString("url")); c.reply() }
        bridge.on("app.openSettings") { c -> openSettings(c.args.getString("page")); c.reply() }
        bridge.on("app.shareLogs") { c -> shareLogs(); c.reply() }
        bridge.on("app.share") { c ->
            val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, c.args.getString("text"))
            startActivity(Intent.createChooser(send, null))
            c.reply()
        }
        bridge.on("app.orientation") { c ->
            requestedOrientation = when (c.args.optString("lock")) {
                "landscape" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                "portrait" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
            c.reply()
        }
        bridge.on("settings.save") { c ->
            prefs().edit().putString("settings", c.args.getString("json")).apply()
            c.reply()
        }
        bridge.onWorker("http", ServerClient::request)

        bridge.on("call.state", ::onCallState)
        bridge.on("call.audioDevice") { c ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) callAudio?.pick(c.args.getString("kind"))
            c.reply()
        }
        bridge.on("call.notify") { c -> notifyChat(c.args.getString("title"), c.args.getString("body")); c.reply() }

        bridge.on("capture.start", ::startCapture)
        bridge.on("capture.configure") { c -> c.reply(capture.configure(quality(c.args))) }
        bridge.on("capture.delivered") { c -> capture.delivered(c.args.getInt("id")) }
        bridge.on("capture.stop") { c -> stopCapture(); c.reply() }

        bridge.on("audio.start") { c ->
            val p = capture.projection ?: return@on c.fail("A tela não está no ar.")
            ask(listOf(Manifest.permission.RECORD_AUDIO)) {
                if (!has(Manifest.permission.RECORD_AUDIO)) {
                    return@ask c.fail("O Android só captura o som do aparelho com a permissão de microfone.")
                }
                try {
                    setAudio(c.args)
                    audio.start(p, c.args.optBoolean("excludeDiscord"))
                    c.reply()
                } catch (error: Exception) {
                    AppLog.warn("O som do aparelho não abriu", error)
                    c.fail(error.message ?: "o Android recusou a captura de som")
                }
            }
        }
        bridge.on("audio.update") { c -> setAudio(c.args) }
        bridge.on("audio.stop") { audio.stop() }

        bridge.on("recording.open", storage::openRecording)
        bridge.on("recording.write", storage::writeRecording)
        bridge.on("recording.close", storage::closeRecording)
        bridge.on("recording.reveal") { c ->
            open(storage.revealIntent(if (c.args.isNull("file")) null else c.args.optString("file")))
            c.reply()
        }
        bridge.onWorker("files.save") { c ->
            val where = storage.saveDownload(c.args.getString("name"), c.args.optString("type"), c.body)
            runOnUiThread { Toast.makeText(this, "Salvo em $where", Toast.LENGTH_SHORT).show() }
            c.reply(where)
        }
        bridge.on("clipboard.setText") { c -> storage.setText(c.args.getString("text")); c.reply() }
        bridge.on("clipboard.getText") { c -> c.reply(storage.getText()) }
        bridge.onWorker("clipboard.setImage") { c -> storage.setImage(c.body); c.reply() }
        bridge.onWorker("clipboard.setFiles") { c -> storage.setFiles(files(c)); c.reply() }
        bridge.onWorker("clipboard.readRich", storage::readRich)

        bridge.on("remote.status") { c -> c.reply(controlStatus()) }
        bridge.on("remote.begin") { c ->
            check(capture.controllable && ControlService.connected) { "este aparelho não pode ser controlado agora" }
            ControlService.begin(c.args.getString("name"))
            call = call.copy(controlledBy = c.args.getString("name"))
            CallService.update(this, call)
            c.reply()
        }
        bridge.on("remote.inject") { c -> if (capture.controllable) ControlService.inject(c.args) }
        bridge.on("remote.end") { c ->
            ControlService.end()
            call = call.copy(controlledBy = null)
            CallService.update(this, call)
            c.reply()
        }
        bridge.on("remote.askAttention") { c -> notifyControl(c.args.getString("title"), c.args.getString("body")); c.reply() }

        bridge.onWorker("update.download", updater::download)
        bridge.on("update.install") { c -> updater.install(); c.reply() }
    }

    private fun onCallState(c: Bridge.Call) {
        val before = call
        call = call.copy(
            inRoom = c.args.optBoolean("inRoom"),
            micOn = c.args.optBoolean("micOn"),
            camOn = c.args.optBoolean("camOn"),
            sharing = c.args.optBoolean("sharing"),
        )
        if (call.inRoom && !before.inRoom && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            // Sem ela a chamada segue igual, só sem os botões na barra de notificações.
            ask(listOf(Manifest.permission.POST_NOTIFICATIONS)) { CallService.update(this, call) }
        }
        CallService.update(this, call)
        applyCall()
        c.reply()
    }

    private fun applyCall() {
        web.keepAlive = call.inRoom
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) callAudio?.setActive(call.inRoom)
        volumeControlStream = if (call.inRoom) AudioManager.STREAM_VOICE_CALL else AudioManager.USE_DEFAULT_STREAM_TYPE
        if (call.inRoom) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        // Os vídeos vão no máximo a 60: um visor de 90 ou 120 Hz só dobraria o trabalho da placa de vídeo.
        window.attributes = window.attributes.apply { preferredRefreshRate = if (call.inRoom) 60f else 0f }
    }

    private fun quality(a: JSONObject) = ScreenCapture.Quality(
        a.optInt("shortSide", 1080).coerceIn(360, 1440),
        a.optInt("fps", 30).coerceIn(10, 60),
    )

    private fun startCapture(c: Bridge.Call) {
        if (capture.active) return c.reply(capture.configure(quality(c.args)))
        if (projectionDone != null) return c.fail("busy")
        projectionDone = { code, data ->
            if (code != RESULT_OK || data == null) {
                c.fail("denied")
            } else {
                // O Android 14 exige o serviço no ar com este tipo antes de liberar a captura.
                CallService.withProjection(this) {
                    try {
                        c.reply(capture.start(code, data, quality(c.args)))
                    } catch (error: Exception) {
                        AppLog.warn("A captura da tela não abriu", error)
                        CallService.projectionEnded()
                        c.fail(error.message ?: "o Android recusou a captura da tela")
                    }
                }
            }
        }
        projection.launch(capture.consentIntent(c.args.optBoolean("oneApp")))
    }

    private fun stopCapture() {
        audio.stop()
        capture.stop()
        CallService.projectionEnded()
    }

    private fun setAudio(a: JSONObject) {
        if (a.has("normalize")) audio.normalize = a.getBoolean("normalize")
        if (a.has("gainPct")) audio.gain = a.getDouble("gainPct").coerceIn(0.0, 400.0).toFloat() / 100
        if (a.has("paused")) audio.paused = a.getBoolean("paused")
    }

    /** Vários arquivos num corpo só: `files` diz o nome e o tamanho de cada um. */
    private fun files(c: Bridge.Call): List<Pair<String, ByteArray>> {
        val meta = c.args.getJSONArray("files")
        var at = 0
        return (0 until meta.length()).map { i ->
            val f = meta.getJSONObject(i)
            val size = f.getInt("size")
            (f.getString("name") to c.body.copyOfRange(at, at + size)).also { at += size }
        }
    }

    // ---------------------------------------------------------------- controle remoto

    private fun controlStatus() = JSONObject()
        .put("enabled", ControlService.enabled(this))
        .put("connected", ControlService.connected)
        .put("mayBeRestricted", ControlService.mayBeRestricted)

    override fun onServiceChanged(connected: Boolean) = bridge.emit("remote.status", controlStatus())

    override fun onLocalTouch() = bridge.emit("remote.localTouch")

    override fun onBlocked() = bridge.emit("remote.blocked")

    override fun onStopRequested() {
        // Para já, sem esperar a interface; ela encerra a sessão e avisa quem controlava.
        ControlService.end()
        bridge.emit("remote.stop")
    }

    // ---------------------------------------------------------------- sistema

    private fun displayInfo(): JSONObject {
        val b = capture.screenBounds()
        return JSONObject().put("width", b.width()).put("height", b.height())
    }

    private fun prefs() = getSharedPreferences("myscreen", MODE_PRIVATE)

    private fun has(permission: String) = checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    private fun ask(wanted: List<String>, then: () -> Unit) {
        val missing = wanted.filterNot(::has)
        if (missing.isEmpty()) return then()
        val before = permissionDone
        if (before != null) {
            // Já há um pedido na tela: este espera a vez.
            permissionDone = { result ->
                before(result)
                root.post { ask(wanted, then) }
            }
            return
        }
        permissionDone = { then() }
        permissions.launch(missing.toTypedArray())
    }

    private fun applyTheme(a: JSONObject) {
        val bar = runCatching { Color.parseColor(a.getString("bar")) }.getOrDefault(getColor(R.color.bar))
        darkTheme = a.optBoolean("dark", true)
        root.setBackgroundColor(bar)
        systemBars()
    }

    /** Os ícones do sistema seguem o tema do app, e não o do aparelho (também depois de girar). */
    private fun systemBars() {
        val style = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) { darkTheme }
        enableEdgeToEdge(style, style)
    }

    private fun openUrl(url: String) {
        val uri = Uri.parse(url)
        if (uri.scheme != "https" && uri.scheme != "http") return
        open(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
    }

    private fun open(intent: Intent) {
        try {
            startActivity(intent)
        } catch (error: ActivityNotFoundException) {
            AppLog.warn("Nenhum app abre isto", error)
        }
    }

    private fun openSettings(page: String) {
        val own = Uri.parse("package:$packageName")
        open(
            when (page) {
                "accessibility" -> Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
                "overlay" -> Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, own)
                else -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, own)
            },
        )
    }

    private fun shareLogs() {
        val file = AppLog.current() ?: return
        val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        startActivity(Intent.createChooser(send, "Registros do MyScreen"))
    }

    private fun notifyChat(title: String, body: String) = show(chatNote++, CallService.CHANNEL_CHAT, title, body)

    private fun notifyControl(title: String, body: String) = show(2, CallService.CHANNEL_CONTROL, title, body)

    private fun show(id: Int, channel: String, title: String, body: String) {
        val note = Notification.Builder(this, channel)
            .setSmallIcon(R.drawable.ic_status)
            .setColor(getColor(R.color.brand))
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setContentIntent(CallService.openApp(this))
            .setAutoCancel(true)
            .build()
        getSystemService(NotificationManager::class.java).notify(id, note)
    }

    private fun clipUris(data: Intent?): Array<Uri>? {
        val clip = data?.clipData ?: return null
        return Array(clip.itemCount) { clip.getItemAt(it).uri }
    }

    private companion object {
        const val HOST = WebViewAssetLoader.DEFAULT_DOMAIN
        const val ORIGIN = "https://$HOST"
        val MATCH = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        val RESOURCES = mapOf(
            PermissionRequest.RESOURCE_VIDEO_CAPTURE to Manifest.permission.CAMERA,
            PermissionRequest.RESOURCE_AUDIO_CAPTURE to Manifest.permission.RECORD_AUDIO,
        )

        /** A mesma política do app de Windows (`main/protocol.ts`), com o servidor local de testes. */
        const val CSP = "default-src 'self'; script-src 'self'; " +
            "connect-src 'self' blob: https: wss: ws://localhost:* ws://127.0.0.1:* http://localhost:*; " +
            "media-src 'self' blob: mediastream:; img-src 'self' data: blob:; font-src 'self' data:; " +
            "worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-src 'none'"
    }
}
