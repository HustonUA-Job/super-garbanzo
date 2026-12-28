package com.logchka.comfycloud

import android.app.Activity
import android.content.ClipData
import android.content.ContentValues
import android.content.Intent
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.util.Log
import android.widget.Toast
import androidx.core.content.FileProvider
import androidx.webkit.JavaScriptReplyProxy
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

/**
 * Receives files from the page in base64 chunks (assets/bridge.js) and saves them to the gallery
 * or opens the system share sheet.
 */
class Outbox(private val activity: Activity) {
    private class Transfer(val action: String, val name: String, val mime: String, val file: File)

    private val dir = File(activity.cacheDir, "outbox")
    private val worker = Executors.newSingleThreadExecutor() // keeps the chunks in order
    private val transfers = HashMap<Int, Transfer>()

    init {
        worker.execute { dir.deleteRecursively() }
    }

    fun close() = worker.shutdown()

    fun receive(message: JSONObject, reply: JavaScriptReplyProxy) = worker.execute {
        val id = message.getInt("id")
        try {
            when (message.getString("type")) {
                "begin" -> begin(id, message)
                "chunk" -> transfers[id]?.file?.appendBytes(Base64.decode(message.getString("data"), Base64.DEFAULT))
                "end" -> transfers.remove(id)?.let { finish(it); answer(reply, id, true) }
            }
        } catch (e: Exception) {
            Log.e("Outbox", "Transfer $id failed", e)
            val failed = transfers.remove(id)
            failed?.file?.delete()
            if (failed?.action != "share") toast(activity.getString(R.string.save_failed)) // the page reports a failed share itself
            answer(reply, id, false)
        }
    }

    private fun begin(id: Int, message: JSONObject) {
        val name = message.getString("name").replace(Regex("""[\\/:*?"<>|\p{Cntrl}]"""), "_").trimStart('.').ifEmpty { "comfycloud" }
        val mime = message.getString("mime").ifEmpty { "application/octet-stream" }
        val folder = File(dir, id.toString()).apply { deleteRecursively(); mkdirs() }
        val file = File(folder, name).apply { createNewFile() }
        transfers[id] = Transfer(message.getString("action"), name, mime, file)
    }

    private fun finish(transfer: Transfer) {
        if (transfer.action == "share") return share(transfer)
        val folder = save(transfer)
        transfer.file.delete()
        toast(activity.getString(R.string.saved, "$folder/${transfer.name}"))
    }

    private fun save(transfer: Transfer): String {
        val volume = MediaStore.VOLUME_EXTERNAL_PRIMARY
        val (collection, parent) = when {
            transfer.mime.startsWith("image/") -> MediaStore.Images.Media.getContentUri(volume) to Environment.DIRECTORY_PICTURES
            transfer.mime.startsWith("video/") -> MediaStore.Video.Media.getContentUri(volume) to Environment.DIRECTORY_MOVIES
            else -> MediaStore.Downloads.getContentUri(volume) to Environment.DIRECTORY_DOWNLOADS
        }
        val folder = "$parent/ComfyCloud"
        val resolver = activity.contentResolver
        val uri = resolver.insert(collection, ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, transfer.name)
            put(MediaStore.MediaColumns.MIME_TYPE, transfer.mime)
            put(MediaStore.MediaColumns.RELATIVE_PATH, folder)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }) ?: error("MediaStore refused ${transfer.name}")
        try {
            resolver.openOutputStream(uri)!!.use { out -> transfer.file.inputStream().use { it.copyTo(out) } }
            resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        } catch (e: Exception) {
            resolver.delete(uri, null, null)
            throw e
        }
        return folder
    }

    private fun share(transfer: Transfer) {
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", transfer.file)
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = transfer.mime
            putExtra(Intent.EXTRA_STREAM, uri)
            clipData = ClipData.newRawUri(transfer.name, uri) // gives the share sheet its preview
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        activity.runOnUiThread { activity.startActivity(Intent.createChooser(intent, null)) }
    }

    private fun answer(reply: JavaScriptReplyProxy, id: Int, ok: Boolean) = activity.runOnUiThread {
        reply.postMessage(JSONObject().put("id", id).put("ok", ok).toString())
    }

    private fun toast(text: String) = activity.runOnUiThread { Toast.makeText(activity, text, Toast.LENGTH_LONG).show() }
}
