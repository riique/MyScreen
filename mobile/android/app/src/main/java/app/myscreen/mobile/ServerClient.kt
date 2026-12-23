package app.myscreen.mobile

import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL

/**
 * HTTP pelo Android: a origem da interface é local e o servidor não manda CORS.
 * Quem monta o pedido e confere a resposta é `serverApi.ts`, o mesmo do app de
 * Windows; aqui só passam os bytes.
 */
object ServerClient {
    private const val MAX_BYTES = 64 * 1024 * 1024

    fun request(call: Bridge.Call) {
        val a = call.args
        val url = URL(a.getString("url"))
        val local = url.host == "localhost" || url.host == "127.0.0.1"
        require(url.protocol == "https" || (url.protocol == "http" && local)) { "endereço não permitido" }
        val timeout = a.optInt("timeout", 15_000).coerceIn(1_000, 180_000)
        val http = url.openConnection() as HttpURLConnection
        try {
            http.connectTimeout = timeout
            http.readTimeout = timeout
            http.useCaches = false
            http.requestMethodCompat(a.optString("method", "GET"))
            val headers = a.optJSONObject("headers") ?: JSONObject()
            for (name in headers.keys()) http.setRequestProperty(name, headers.getString(name))
            if (call.body.isNotEmpty()) {
                http.doOutput = true
                http.setFixedLengthStreamingMode(call.body.size)
                http.outputStream.use { it.write(call.body) }
            }
            val status = http.responseCode
            val out = JSONObject()
            for ((name, values) in http.headerFields) if (name != null) out.put(name.lowercase(), values.joinToString(", "))
            val stream = if (status >= 400) http.errorStream else http.inputStream
            call.replyBytes(JSONObject().put("status", status).put("headers", out), readAll(stream))
        } catch (error: SocketTimeoutException) {
            AppLog.warn("O servidor demorou demais: ${url.host}${url.path}")
            call.fail("timeout")
        } catch (error: IOException) {
            AppLog.warn("Servidor inacessível: ${url.host}${url.path}: ${error.message}")
            call.fail("network")
        } finally {
            http.disconnect()
        }
    }

    private fun readAll(stream: java.io.InputStream?): ByteArray {
        if (stream == null) return ByteArray(0)
        stream.use {
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val n = it.read(buffer)
                if (n < 0) return out.toByteArray()
                if (out.size() + n > MAX_BYTES) throw IOException("resposta grande demais")
                out.write(buffer, 0, n)
            }
        }
    }

    /** O HttpURLConnection do Android é OkHttp e aceita PATCH; isto só confere a lista. */
    private fun HttpURLConnection.requestMethodCompat(method: String) {
        require(method in setOf("GET", "POST", "PATCH", "DELETE")) { "método não permitido" }
        requestMethod = method
    }
}
