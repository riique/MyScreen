package app.myscreen.mobile

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.system.ErrnoException
import android.system.OsConstants
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.OutputStream
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.Executors

/** Gravações, arquivos salvos do chat e a área de transferência. */
class Storage(private val context: Context, private val bridge: Bridge) {
    private class Recording(val uri: Uri, val stream: OutputStream, val file: String)

    private val recordings = HashMap<String, Recording>()
    private val finished = HashMap<String, Uri>()
    /** Uma fila só: os pedaços de um arquivo chegam na ordem em que foram gravados. */
    private val disk = Executors.newSingleThreadExecutor()
    private val clipboard = context.getSystemService(ClipboardManager::class.java)

    // ---------------------------------------------------------------- gravação

    fun openRecording(call: Bridge.Call) = disk.execute {
        try {
            val ext = if (call.args.optString("ext") == "webm") "webm" else "mp4"
            val name = "${call.args.getString("name")}.$ext"
            val values = ContentValues().apply {
                put(MediaStore.Video.Media.DISPLAY_NAME, name)
                put(MediaStore.Video.Media.MIME_TYPE, "video/$ext")
                put(MediaStore.Video.Media.RELATIVE_PATH, "${Environment.DIRECTORY_MOVIES}/MyScreen")
                put(MediaStore.Video.Media.IS_PENDING, 1)
            }
            val resolver = context.contentResolver
            val uri = resolver.insert(MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values)
                ?: error("o Android não criou o arquivo")
            val stream = resolver.openOutputStream(uri) ?: error("o Android não abriu o arquivo")
            val id = UUID.randomUUID().toString()
            val file = "Movies/MyScreen/$name"
            recordings[id] = Recording(uri, stream, file)
            call.reply(JSONObject().put("id", id).put("file", file))
        } catch (error: Exception) {
            AppLog.warn("Gravação não abriu", error)
            call.fail("Não foi possível criar o arquivo da gravação.")
        }
    }

    fun writeRecording(call: Bridge.Call) = disk.execute {
        val id = call.args.getString("id")
        val rec = recordings[id] ?: return@execute
        try {
            rec.stream.write(call.body)
        } catch (error: Exception) {
            AppLog.warn("Gravação interrompida", error)
            finish(id)
            val full = (error.cause as? ErrnoException)?.errno == OsConstants.ENOSPC
            bridge.emit(
                "recording.failed",
                JSONObject().put("id", id).put(
                    "message",
                    if (full) "O armazenamento encheu. O que já foi gravado está salvo." else "Não foi possível continuar escrevendo o arquivo.",
                ),
            )
        }
    }

    fun closeRecording(call: Bridge.Call) = disk.execute {
        call.reply(finish(call.args.getString("id")))
    }

    fun closeAll() = disk.execute { recordings.keys.toList().forEach(::finish) }

    private fun finish(id: String): String? {
        val rec = recordings.remove(id) ?: return null
        runCatching { rec.stream.close() }
        runCatching {
            context.contentResolver.update(rec.uri, ContentValues().apply { put(MediaStore.Video.Media.IS_PENDING, 0) }, null, null)
        }
        finished[rec.file] = rec.uri
        return rec.file
    }

    /** Abre a gravação no player do aparelho; sem arquivo, a galeria de vídeos. */
    fun revealIntent(file: String?): Intent {
        val uri = file?.let(finished::get)
        return if (uri != null) {
            Intent(Intent.ACTION_VIEW).setDataAndType(uri, "video/*").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } else {
            Intent(Intent.ACTION_VIEW).setDataAndType(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, "vnd.android.cursor.dir/video")
        }
    }

    // ---------------------------------------------------------------- arquivos do chat

    fun saveDownload(name: String, type: String, bytes: ByteArray): String {
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            put(MediaStore.Downloads.MIME_TYPE, type.ifEmpty { "application/octet-stream" })
            put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/MyScreen")
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val resolver = context.contentResolver
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: error("o Android não criou o arquivo")
        try {
            (resolver.openOutputStream(uri) ?: error("o Android não abriu o arquivo")).use { it.write(bytes) }
        } catch (error: Exception) {
            resolver.delete(uri, null, null)
            throw error
        }
        resolver.update(uri, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        return "Downloads/MyScreen/$name"
    }

    // ---------------------------------------------------------------- área de transferência

    fun setText(text: String) = clipboard.setPrimaryClip(ClipData.newPlainText("MyScreen", text))

    fun getText(): String = clipboard.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString() ?: ""

    fun setImage(png: ByteArray) {
        BitmapFactory.Options().apply { inJustDecodeBounds = true }.let {
            BitmapFactory.decodeByteArray(png, 0, png.size, it)
            require(it.outWidth > 0) { "imagem inválida" }
        }
        setUris(listOf(received(freshDir(), "imagem.png", png)), "image/png")
    }

    /** Arquivos de quem controla: ficam em Downloads/MyScreen e prontos para colar. */
    fun setFiles(files: List<Pair<String, ByteArray>>) {
        val dir = freshDir()
        setUris(
            files.map { (name, bytes) ->
                saveDownload(name, typeOf(name), bytes)
                received(dir, name, bytes)
            },
            files.map { typeOf(it.first) }.distinct().singleOrNull() ?: "*/*",
        )
    }

    private fun typeOf(name: String): String =
        android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase())
            ?: "application/octet-stream"

    private fun freshDir(): File {
        val root = File(context.cacheDir, "recebidos")
        val dayAgo = System.currentTimeMillis() - 24 * 60 * 60 * 1000
        root.listFiles()?.filter { it.lastModified() < dayAgo }?.forEach(File::deleteRecursively)
        return File(root, UUID.randomUUID().toString()).apply { mkdirs() }
    }

    private fun received(dir: File, name: String, bytes: ByteArray): Uri {
        val safe = File(name).name.ifEmpty { "arquivo" }
        var file = File(dir, safe)
        var n = 2
        while (file.exists()) file = File(dir, "${n++} $safe")
        file.writeBytes(bytes)
        return FileProvider.getUriForFile(context, "${context.packageName}.files", file)
    }

    private fun setUris(uris: List<Uri>, type: String) {
        val clip = ClipData(ClipDescription("MyScreen", arrayOf(type)), ClipData.Item(uris.first()))
        uris.drop(1).forEach { clip.addItem(ClipData.Item(it)) }
        clipboard.setPrimaryClip(clip)
    }

    /** O que está copiado aqui, para colar do outro lado. A chave igual à última poupa o envio. */
    fun readRich(call: Bridge.Call) {
        val last = call.args.optString("lastKey")
        val clip = clipboard.primaryClip
        if (clip == null || clip.itemCount == 0) return call.reply(JSONObject().put("kind", "empty"))
        val uris = (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }.filter { it.scheme == "content" }
        if (uris.isEmpty()) {
            val text = getText()
            if (text.isEmpty()) return call.reply(JSONObject().put("kind", "empty"))
            val key = "t:${sha1(text.toByteArray())}"
            if (key == last) return call.reply(JSONObject().put("kind", "same"))
            return call.reply(JSONObject().put("kind", "text").put("key", key).put("text", text))
        }
        val key = "u:${sha1((uris.joinToString("\n") + clip.description.timestamp).toByteArray())}"
        if (key == last) return call.reply(JSONObject().put("kind", "same"))
        if (uris.size > MAX_FILES) return call.reply(unsupported(key))
        val parts = ArrayList<ByteArray>()
        val meta = org.json.JSONArray()
        var total = 0L
        var image = false
        for (uri in uris) {
            var bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: continue
            val type = context.contentResolver.getType(uri) ?: ""
            if (uris.size == 1 && type.startsWith("image/")) {
                image = true
                if (type != "image/png") bytes = toPng(bytes)
            }
            total += bytes.size
            if (total > MAX_BYTES) return call.reply(unsupported(key))
            parts += bytes
            meta.put(JSONObject().put("name", if (image) "imagem.png" else nameOf(uri)).put("size", bytes.size))
        }
        if (parts.isEmpty()) return call.reply(JSONObject().put("kind", "empty"))
        val all = ByteArrayOutputStream(total.toInt()).apply { parts.forEach(::write) }.toByteArray()
        call.replyBytes(JSONObject().put("kind", if (image) "image" else "files").put("key", key).put("files", meta), all)
    }

    private fun unsupported(key: String) = JSONObject().put("kind", "unsupported").put("key", key)
        .put("message", "Arquivos demais para colar do outro lado (no máximo $MAX_FILES arquivos e ${MAX_BYTES / 1024 / 1024} MB).")

    private fun toPng(bytes: ByteArray): ByteArray {
        val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: error("imagem inválida")
        return ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }

    private fun nameOf(uri: Uri): String {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
            if (it.moveToFirst()) it.getString(0)?.let { name -> return name }
        }
        return uri.lastPathSegment?.substringAfterLast('/') ?: "arquivo"
    }

    private fun sha1(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-1").digest(bytes).joinToString("") { "%02x".format(it) }

    private companion object {
        // Os tetos de `shared/remote/protocol.ts`.
        const val MAX_FILES = 50
        const val MAX_BYTES = 100L * 1024 * 1024
    }
}
