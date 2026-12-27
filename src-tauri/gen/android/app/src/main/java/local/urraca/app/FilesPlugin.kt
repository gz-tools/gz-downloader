package local.urraca.app

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File

/** El proveedor de Android que da acceso al almacenamiento interno y a la tarjeta SD. */
private const val STORAGE = "com.android.externalstorage.documents"

@InvokeArg
class PathArgs {
  lateinit var path: String
}

/** Lo que Rust no puede hacer solo con rutas: galería, abrir carpetas y archivos, y elegir destino. */
@TauriPlugin
class FilesPlugin(private val activity: Activity) : Plugin(activity) {
  private fun file(invoke: Invoke) = File(invoke.parseArgs(PathArgs::class.java).path)

  private fun reply(invoke: Invoke, value: Any?) = invoke.resolve(JSObject().put("value", value))

  /** Sin esto, lo descargado está en su carpeta pero no sale en Galería ni en la app de música. */
  @Command
  fun scan(invoke: Invoke) {
    MediaScannerConnection.scanFile(activity.applicationContext, arrayOf(file(invoke).path), null, null)
    invoke.resolve()
  }

  @Command
  fun openFolder(invoke: Invoke) {
    val uri = DocumentsContract.buildDocumentUri(STORAGE, documentId(file(invoke)))
    val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, DocumentsContract.Document.MIME_TYPE_DIR)
    start(invoke, view, "No hay ninguna app para ver carpetas.")
  }

  @Command
  fun openFile(invoke: Invoke) {
    val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file(invoke))
    val view = Intent(Intent.ACTION_VIEW)
      .setDataAndType(uri, activity.contentResolver.getType(uri))
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    start(invoke, view, "No hay ninguna app para abrir este archivo.")
  }

  private fun start(invoke: Invoke, intent: Intent, missing: String) {
    try {
      activity.startActivity(intent)
      invoke.resolve()
    } catch (_: ActivityNotFoundException) {
      invoke.reject(missing)
    }
  }

  @Command
  fun pickFolder(invoke: Invoke) {
    startActivityForResult(invoke, Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), "folderPicked")
  }

  @ActivityCallback
  fun folderPicked(invoke: Invoke, result: ActivityResult) {
    val uri = result.data?.data ?: return reply(invoke, null) // Canceló.
    val path = path(uri) ?: return invoke.reject("Esa carpeta no está en el móvil. Elige otra.")
    reply(invoke, path)
  }

  /** Permiso para escribir fuera de Descargas y Documentos. Lo da el usuario en los ajustes de Android. */
  @Command
  fun allowStorage(invoke: Invoke) {
    val app = Uri.fromParts("package", activity.packageName, null)
    startActivityForResult(
      invoke,
      Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, app),
      "storageAnswered",
    )
  }

  @ActivityCallback
  fun storageAnswered(invoke: Invoke, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
    reply(invoke, Environment.isExternalStorageManager())
  }

  /** "/storage/emulated/0/Movies" -> "primary:Movies"; "/storage/1A2B-3C4D/x" -> "1A2B-3C4D:x". */
  private fun documentId(folder: File): String {
    val main = Environment.getExternalStorageDirectory()
    if (folder.startsWith(main)) return "primary:" + folder.relativeTo(main).path
    val (volume, rest) = (folder.path.removePrefix("/storage/") + "/").split("/", limit = 2)
    return "$volume:${rest.trimEnd('/')}"
  }

  /** Lo contrario, con lo que devuelve el selector. Null si es de una nube u otra app. */
  private fun path(tree: Uri): String? {
    val id = DocumentsContract.getTreeDocumentId(tree)
    if (id.startsWith("raw:")) return id.removePrefix("raw:")
    if (tree.authority != STORAGE) return null
    val (volume, rest) = (id.split(":", limit = 2) + "").take(2)
    val root = when (volume) {
      "primary" -> Environment.getExternalStorageDirectory()
      "home" -> Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS)
      else -> File("/storage", volume)
    }
    return if (rest.isEmpty()) root.path else File(root, rest).path
  }
}
