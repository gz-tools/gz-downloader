# GZ Downloader

App para Windows, Linux y Android (Rust + Tauri) que descarga vídeo (MP4, MKV) y audio (MP3, M4A, OGG, OPUS)
de vídeos, listas y canales, con yt-dlp y FFmpeg. Antes se llamaba Urraca, y la urraca sigue de mascota.
Úsala con contenido propio, libre o que tengas permiso para descargar.

<p align="center">
  <img src="docs/urraca.gif" width="760" alt="La urraca entra volando, picotea el buscador hasta encontrar el vídeo y lleva su portada en el pico hasta el nido">
</p>

<p align="center">
  <img src="docs/ficha.png" width="760" alt="La ficha de un vídeo: formato, calidad, subtítulos y el botón Descargar">
</p>

<p align="center"><sub>Vídeo de ejemplo: Big Buck Bunny, © Blender Foundation, CC BY 3.0.</sub></p>

**Descargar:** [última versión](https://github.com/gz-tools/gz-downloader/releases/latest). En Windows y Linux, la app avisa cuando hay una nueva y se actualiza sola.

| Sistema | Archivo |
| --- | --- |
| Windows 10 y 11 | `GZ-Downloader_X.Y.Z_x64-setup.exe` |
| Ubuntu, Debian, Mint, Pop!_OS… | `.deb` (`sudo apt install ./GZ-Downloader_*.deb`) |
| Fedora, openSUSE… | `.rpm` (`sudo dnf install ./GZ-Downloader-*.rpm`) |
| Arch y cualquier otra | `.AppImage` (`chmod +x` y ábrelo) |
| Android 11 o posterior (arm64) | `GZ-Downloader_X.Y.Z_android.apk` |

En Linux, con `.deb` o `.rpm` la actualización pide la contraseña de administrador; el AppImage se actualiza sin ella.
El reproductor integrado usa GStreamer: si un vídeo no se reproduce dentro de la app, instala los plugins
`good` y `libav` de GStreamer (el AppImage ya los lleva).

En Android hay que permitir la instalación de apps desconocidas. No salgas de la app mientras descarga: el sistema
puede cortarla. Para actualizar, «Buscar actualizaciones» abre la página de descargas; instala el APK nuevo encima.

**Idiomas:** español e inglés. Usa el del ordenador (inglés si no es español) y se puede cambiar en Ajustes.

**Privacidad:** GZ Downloader no tiene servidor propio. Se conecta al sitio del vídeo, a GitHub para buscar versiones nuevas
y, solo si activas «Quitar los patrocinios», a SponsorBlock.

## Cómo está hecha

- `src-tauri/src/engine.rs`: llama a yt-dlp (argumentos, progreso, errores).
- `src-tauri/src/queue.rs`: cola, pausa, reanudación y cancelación.
- `src-tauri/src/follow.rs`: listas y canales que se siguen.
- `src-tauri/src/lib.rs`: órdenes que usa la interfaz.
- `src/`: interfaz en TypeScript, sin framework. Letra Gabarito (licencia OFL). Las traducciones están en `i18n.ts`;
  el motor escribe sus mensajes en español y la interfaz los traduce al mostrarlos.
- `extension/`: botón «Descargar con GZ» para Chrome, Edge y similares. Instalación en `LEEME.txt` (`README.txt` en inglés).
- Datos en `%LOCALAPPDATA%\\local.urraca.app` (Windows) o `~/.local/share/local.urraca.app` (Linux):
  `nido.json` (cola y descargas), `siguiendo.json` y `en-curso/`. En Linux también `bin/yt-dlp`, una copia
  del incluido que «Actualizar el motor» puede sustituir, y `extension/`.

## Binarios necesarios

No van en git. Deben estar en `src-tauri/bin/`:

| Windows | Linux | Origen | Versión usada |
| --- | --- | --- | --- |
| `yt-dlp.exe` | `yt-dlp` (`yt-dlp_linux`) | github.com/yt-dlp/yt-dlp | 2026.12.12 |
| `deno.exe` | `deno` | github.com/denoland/deno | 2.9.9 |
| `ffmpeg.exe`, `ffprobe.exe` | `ffmpeg`, `ffprobe` | Windows: gyan.dev (`winget install Gyan.FFmpeg`); Linux: BtbN/FFmpeg-Builds | 8.1.x |

En Linux, `./scripts/binarios-linux.sh` los descarga y comprueba sus sumas SHA-256 (las bibliotecas
que comparten ffmpeg y ffprobe van en `src-tauri/lib/`). Si falta alguno,
la app usa el del sistema (el que esté en el `PATH`), lo que basta para desarrollar.

Licencias y código fuente de lo incluido: [AVISOS.md](AVISOS.md).

## Desarrollo

```sh
npm install
npm run tauri dev
```

En Linux hacen falta además Rust, Node y las bibliotecas de Tauri. En Arch:

```sh
sudo pacman -S --needed rustup nodejs npm webkit2gtk-4.1 base-devel curl wget file openssl \
  appmenu-gtk-module libappindicator-gtk3 librsvg xdotool gst-plugins-good gst-libav patchelf
rustup default stable
```

En Ubuntu/Debian: `sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev
libssl-dev libayatana-appindicator3-dev librsvg2-dev` y Rust con rustup. En Fedora: `sudo dnf install
webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel libxdo-devel`
y el grupo `c-development`.

Pruebas, desde `src-tauri`: `cargo test`. Con descargas reales:

```powershell
$env:TEST_URL = "https://www.youtube.com/watch?v=aqz-KE-bpKQ"; cargo test --lib -- --ignored --nocapture
```

Si el enlazador falla con `LNK1104`, la ruta del proyecto es demasiado larga: muévelo a una más corta
o define `CARGO_TARGET_DIR`.

## Android

El mismo motor y la misma interfaz, en un APK. Hace falta Android Studio con el SDK y el NDK, las variables
`JAVA_HOME`, `ANDROID_HOME` y `NDK_HOME`, y `rustup target add aarch64-linux-android x86_64-linux-android`.

```sh
./scripts/binarios-android.sh   # yt-dlp para el APK (en Windows, con Git Bash)
npx tauri android build --debug --apk --split-per-abi --target aarch64
```

- Python, FFmpeg y QuickJS (en lugar de Deno) los saca Gradle de
  [youtubedl-android](https://github.com/yausername/youtubedl-android): solo los programas, no su código, que es GPL.
- `MainActivity.kt` descomprime el motor y le dice a Rust dónde está; `engine.rs` lo lanza.
- `FilesPlugin.kt` hace que cada archivo nuevo salga en Galería, abre carpetas y archivos, y deja elegir
  destino. Fuera de Descargas y Documentos, Android exige el permiso de acceso a todos los archivos.
- El icono (`res/drawable/urraca.xml`) es el de `icons/icon.svg`, con el fondo aparte.
- Falta: seguir descargando en segundo plano, compartir desde otras apps y actualizarse sola.

## Publicar una versión

1. Sube `version` en `src-tauri/tauri.conf.json`. Conviene poner también el yt-dlp más reciente en
   `src-tauri/bin/` (y en `scripts/binarios-linux.sh` y `scripts/binarios-android.sh`), porque la actualización sustituye al que tenga
   cada usuario (y actualizar `AVISOS.md`).
2. Guarda los cambios en git.
3. `npm run publicar -- "Qué cambia en esta versión"` en Windows y después lo mismo en Linux (o al revés).
   Cada uno sube sus instaladores y añade su parte a `latest.json`. En Windows sale también el APK. En Linux salen el AppImage,
   el `.deb` y el `.rpm`; mejor compilar en una distribución con glibc antigua (p. ej. Ubuntu 22.04 en un
   contenedor) para que funcionen en todas.

Las actualizaciones se firman con `~/.tauri/urraca.key` (conserva el nombre antiguo, igual que el
identificador `local.urraca.app`, para que las copias instaladas sigan actualizándose y conserven sus datos). Esa clave no está en el repositorio y no debe estarlo.
Si se pierde, las copias instaladas no aceptarán más actualizaciones: guarda una copia de seguridad.
Con el APK pasa lo mismo: se firma con `~/.tauri/gz-android.p12` y su contraseña, en `~/.tauri/gz-android.pass`.
