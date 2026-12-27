package local.urraca.app

import android.content.Context
import android.os.Bundle
import android.os.Environment
import android.system.Os
import androidx.activity.enableEdgeToEdge
import java.io.File
import java.io.IOException
import kotlin.concurrent.thread
import org.apache.commons.compress.archivers.zip.ZipFile

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    Engine.prepare(applicationContext) // Antes de super: ahí arranca Rust, que lee sus variables.
    super.onCreate(savedInstanceState)
  }
}

/** Python, FFmpeg y yt-dlp, que Rust lanza como programas aparte. */
private object Engine {
  private var started = false

  /**
   * Descomprime el motor (tarda solo tras instalar o actualizar la app) y le dice a Rust dónde
   * está. Rust espera a que exista GZ_READY: vacío si fue bien; si no, con el error.
   */
  fun prepare(app: Context) {
    if (started) return
    started = true
    val dir = File(app.noBackupFilesDir, "motor")
    val ready = File(app.cacheDir, "motor-listo").apply { delete() }
    val downloads = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
    Os.setenv("GZ_BIN", app.applicationInfo.nativeLibraryDir, true)
    Os.setenv("GZ_ENGINE", dir.path, true)
    Os.setenv("GZ_READY", ready.path, true)
    Os.setenv("GZ_CACHE", app.cacheDir.path, true)
    Os.setenv("GZ_DOWNLOADS", downloads.path, true)
    thread {
      val error = runCatching { unpack(app, dir) }.exceptionOrNull()
      val tmp = File(ready.path + ".tmp")
      tmp.writeText(error?.toString() ?: "")
      tmp.renameTo(ready)
    }
  }

  private fun unpack(app: Context, dir: File) {
    val stamp = File(dir, "instalado.txt")
    val installed = app.packageManager.getPackageInfo(app.packageName, 0).lastUpdateTime.toString()
    if (stamp.exists() && stamp.readText() == installed) return
    dir.deleteRecursively()
    for (name in listOf("python", "ffmpeg")) {
      unzip(File(app.applicationInfo.nativeLibraryDir, "lib$name.zip.so"), File(dir, name))
    }
    app.resources.openRawResource(R.raw.ytdlp).use { from ->
      File(dir, "yt-dlp").outputStream().use { from.copyTo(it) }
    }
    stamp.writeText(installed)
  }

  /** Con commons-compress porque el zip de Java no distingue los enlaces simbólicos, y aquí hay. */
  private fun unzip(zip: File, dir: File) {
    val root = dir.canonicalPath + File.separator
    ZipFile.builder().setFile(zip).get().use { z ->
      for (entry in z.entries) {
        val to = File(dir, entry.name)
        if (!(to.canonicalPath + File.separator).startsWith(root)) throw IOException("Ruta no válida: ${entry.name}")
        if (entry.isDirectory) {
          to.mkdirs()
          continue
        }
        to.parentFile?.mkdirs()
        if (entry.isUnixSymlink) {
          Os.symlink(z.getUnixSymlink(entry), to.path)
        } else {
          z.getInputStream(entry).use { from -> to.outputStream().use { from.copyTo(it) } }
        }
      }
    }
  }
}
