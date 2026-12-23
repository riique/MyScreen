package app.myscreen.mobile

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Baixa o APK publicado no GitHub, confere o sha256 e entrega ao instalador do
 * Android, que pergunta à pessoa e recusa um APK assinado com outra chave.
 */
class Updater(private val context: Context, private val bridge: Bridge) {
    private val dir = File(context.cacheDir, "atualizacao")

    fun download(call: Bridge.Call) {
        val url = call.args.getString("url")
        val sha256 = call.args.getString("sha256").lowercase()
        require(url.startsWith(RELEASES)) { "origem da atualização não reconhecida" }
        require(Regex("[0-9a-f]{64}").matches(sha256)) { "atualização sem conferência" }
        dir.deleteRecursively()
        dir.mkdirs()
        val apk = File(dir, "MyScreen.apk")
        val http = URL(url).openConnection() as HttpURLConnection
        try {
            http.connectTimeout = 20_000
            http.readTimeout = 30_000
            check(http.responseCode == 200) { "o GitHub respondeu ${http.responseCode}" }
            val total = http.contentLengthLong
            val digest = MessageDigest.getInstance("SHA-256")
            val started = System.currentTimeMillis()
            var done = 0L
            var told = 0L
            http.inputStream.use { input ->
                apk.outputStream().use { output ->
                    val buffer = ByteArray(128 * 1024)
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        digest.update(buffer, 0, n)
                        output.write(buffer, 0, n)
                        done += n
                        val now = System.currentTimeMillis()
                        if (now - told > 250) {
                            told = now
                            bridge.emit(
                                "update.progress",
                                JSONObject().put("transferred", done).put("total", maxOf(0, total))
                                    .put("bytesPerSecond", done * 1000 / maxOf(1, now - started)),
                            )
                        }
                    }
                }
            }
            val got = digest.digest().joinToString("") { "%02x".format(it) }
            check(got == sha256) { "o arquivo baixado não confere com o publicado" }
            call.reply()
        } catch (error: Exception) {
            apk.delete()
            throw error
        } finally {
            http.disconnect()
        }
    }

    /** Sem a permissão de instalar, abre a tela dela; na volta, a pessoa toca de novo. */
    fun install() {
        if (!context.packageManager.canRequestPackageInstalls()) {
            context.startActivity(
                Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")),
            )
            return
        }
        val apk = File(dir, "MyScreen.apk")
        check(apk.exists()) { "a atualização não está mais no aparelho; baixe de novo" }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.files", apk)
        context.startActivity(
            Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION),
        )
    }

    private companion object {
        const val RELEASES = "https://github.com/riique/MyScreen/releases/download/"
    }
}
