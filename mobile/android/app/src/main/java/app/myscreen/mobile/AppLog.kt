package app.myscreen.mobile

import android.content.Context
import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/**
 * O registro de erros deste aparelho: um arquivo que roda sobre si mesmo e só
 * sai daqui se a pessoa compartilhar. Tokens e senhas são apagados da linha
 * antes de ela ir para o disco (as mesmas regras de `redact.ts`).
 */
object AppLog {
    private const val TAG = "MyScreen"
    private const val MAX_BYTES = 512 * 1024L
    private val writer = Executors.newSingleThreadExecutor()
    private val token = Regex("eyJ[\\w-]{8,}\\.[\\w-]+\\.[\\w-]*")
    private val secret = Regex(
        "((?:access_token|token|password|proof|authorization)[\"']?\\s*[=:]\\s*[\"']?(?:bearer\\s+)?)[^\\s&\"',}]+",
        RegexOption.IGNORE_CASE,
    )

    @Volatile
    private var file: File? = null

    fun open(context: Context) {
        val dir = File(context.cacheDir, "registros").apply { mkdirs() }
        file = File(dir, "myscreen.log")
    }

    fun current(): File? = file?.takeIf { it.exists() }

    fun redact(line: String): String = secret.replace(token.replace(line, "<token>"), "$1<oculto>")

    fun info(message: String) = write(Log.INFO, message, null)

    fun warn(message: String, error: Throwable? = null) = write(Log.WARN, message, error)

    private fun write(level: Int, message: String, error: Throwable?) {
        val line = redact(if (error == null) message else "$message: ${Log.getStackTraceString(error).trim()}")
        Log.println(level, TAG, line)
        val target = file ?: return
        val at = Date()
        writer.execute {
            try {
                if (target.length() > MAX_BYTES) target.renameTo(File(target.path + ".1"))
                val stamp = SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSS", Locale.ROOT).format(at)
                target.appendText("$stamp $line\n")
            } catch (_: Exception) {
                // Disco cheio: o registro é a última coisa que importa.
            }
        }
    }
}
