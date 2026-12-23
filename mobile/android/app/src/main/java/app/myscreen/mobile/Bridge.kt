package app.myscreen.mobile

import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import org.json.JSONObject
import java.nio.ByteBuffer
import java.util.concurrent.Executors

/**
 * O canal entre a interface e o Android, só para a origem do próprio app.
 *
 * Texto: `{"i":id,"m":"método","a":{...}}` → `{"i":id,"r":...}` ou `{"i":id,"e":"erro"}`.
 * Binário (quadros da tela, som, arquivos): `u32 tamanho | JSON acima | bytes`.
 * Aviso do Android para a interface: `{"v":"nome","d":...}`, com ou sem bytes.
 */
class Bridge : WebViewCompat.WebMessageListener {
    class Call(
        private val bridge: Bridge,
        private val id: Int,
        val args: JSONObject,
        /** Os bytes que vieram junto do pedido (vazio quando não vieram). */
        val body: ByteArray,
    ) {
        fun reply(value: Any? = null) = bridge.send(JSONObject().put("i", id).put("r", value ?: JSONObject.NULL))

        fun replyBytes(value: JSONObject, bytes: ByteArray) =
            bridge.sendBytes(JSONObject().put("i", id).put("r", value), bytes)

        fun fail(message: String) = bridge.send(JSONObject().put("i", id).put("e", message))
    }

    private val main = Handler(Looper.getMainLooper())
    private val handlers = HashMap<String, (Call) -> Unit>()
    private val workers = Executors.newCachedThreadPool()

    @Volatile
    private var proxy: JavaScriptReplyProxy? = null

    /** O método roda na thread principal. */
    fun on(method: String, handler: (Call) -> Unit) {
        handlers[method] = handler
    }

    /** O método roda fora dela (rede, disco). */
    fun onWorker(method: String, handler: (Call) -> Unit) {
        handlers[method] = { call ->
            workers.execute { guard(method, call) { handler(call) } }
        }
    }

    fun attach(webView: WebView, origin: String) {
        WebViewCompat.addWebMessageListener(webView, "MyScreenNative", setOf(origin), this)
    }

    override fun onPostMessage(
        view: WebView,
        message: WebMessageCompat,
        sourceOrigin: Uri,
        isMainFrame: Boolean,
        replyProxy: JavaScriptReplyProxy,
    ) {
        if (!isMainFrame) return
        proxy = replyProxy
        val json: JSONObject
        val body: ByteArray
        try {
            if (message.type == WebMessageCompat.TYPE_ARRAY_BUFFER) {
                val all = message.arrayBuffer
                val size = ByteBuffer.wrap(all).int
                json = JSONObject(String(all, 4, size, Charsets.UTF_8))
                body = all.copyOfRange(4 + size, all.size)
            } else {
                json = JSONObject(message.data ?: return)
                body = EMPTY
            }
        } catch (error: Exception) {
            AppLog.warn("Mensagem inválida da interface", error)
            return
        }
        val method = json.optString("m")
        val call = Call(this, json.optInt("i"), json.optJSONObject("a") ?: JSONObject(), body)
        val handler = handlers[method] ?: return call.fail("método desconhecido: $method")
        guard(method, call) { handler(call) }
    }

    private inline fun guard(method: String, call: Call, block: () -> Unit) {
        try {
            block()
        } catch (error: Exception) {
            AppLog.warn("Falha em $method", error)
            call.fail(error.message ?: error.javaClass.simpleName)
        }
    }

    fun emit(name: String, data: Any? = null) = send(JSONObject().put("v", name).put("d", data ?: JSONObject.NULL))

    fun emitBytes(name: String, data: JSONObject, bytes: ByteArray) =
        sendBytes(JSONObject().put("v", name).put("d", data), bytes)

    private fun send(json: JSONObject) {
        val text = json.toString()
        onMain { proxy?.postMessage(text) }
    }

    private fun sendBytes(json: JSONObject, bytes: ByteArray) {
        val head = json.toString().toByteArray(Charsets.UTF_8)
        val all = ByteBuffer.allocate(4 + head.size + bytes.size).putInt(head.size).put(head).put(bytes).array()
        onMain { proxy?.postMessage(all) }
    }

    /** Uma mensagem já montada sobre `header`: quadros grandes não são copiados de novo. */
    fun sendRaw(message: ByteArray) = onMain { proxy?.postMessage(message) }

    private fun onMain(block: () -> Unit) {
        val safe = {
            try {
                block()
            } catch (error: Exception) {
                AppLog.warn("A interface não recebeu a mensagem", error)
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) safe() else main.post(safe)
    }

    /** A página foi embora: nada mais chega a ela. */
    fun detach() {
        proxy = null
    }

    companion object {
        private val EMPTY = ByteArray(0)

        /** O começo de um aviso com bytes; o corpo vem logo depois. */
        fun header(name: String, data: JSONObject): ByteArray {
            val head = JSONObject().put("v", name).put("d", data).toString().toByteArray(Charsets.UTF_8)
            return ByteBuffer.allocate(4 + head.size).putInt(head.size).put(head).array()
        }
    }
}
