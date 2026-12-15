# Urraca

Como la urraca, se lleva al nido lo que brilla: app de escritorio para Windows (Rust + Tauri) que descarga vídeo (MP4, MKV) y audio (MP3, M4A, OGG, OPUS).
Úsala con contenido propio, libre o que tengas permiso para descargar.

**Descargar:** [última versión para Windows](https://github.com/gontzi/urraca/releases/latest). Urraca avisa cuando hay una nueva.

**Privacidad:** Urraca no tiene servidor propio. Se conecta al sitio del vídeo, a GitHub para buscar versiones nuevas
y, solo si activas «Quitar los patrocinios», a SponsorBlock.

## Cómo está hecha

- `src-tauri/src/engine.rs`: llama a yt-dlp (argumentos, progreso, errores).
- `src-tauri/src/queue.rs`: cola, pausa, reanudación y cancelación.
- `src-tauri/src/follow.rs`: listas y canales que se siguen.
- `src-tauri/src/lib.rs`: órdenes que usa la interfaz.
- `src/`: interfaz en TypeScript, sin framework. Letra Gabarito (licencia OFL).
- `extension/`: botón «Llevar a Urraca» para Chrome, Edge y similares. Instalación en `LEEME.txt`.
- Datos en `%LOCALAPPDATA%\\local.urraca.app`: `nido.json` (cola y descargas), `siguiendo.json` y `en-curso/`.

## Binarios necesarios

No van en git. Deben estar en `src-tauri/bin/`:

| Archivo | Origen | Versión usada |
| --- | --- | --- |
| `yt-dlp.exe` | github.com/yt-dlp/yt-dlp | 2026.12.12 |
| `deno.exe` | github.com/denoland/deno | 2.9.9 |
| `ffmpeg.exe`, `ffprobe.exe` | gyan.dev (`winget install Gyan.FFmpeg`) | 8.1.1 full |

Licencias y código fuente de lo incluido: [AVISOS.md](AVISOS.md).

## Desarrollo

```powershell
npm install
npm run tauri dev
```

Pruebas, desde `src-tauri`: `cargo test`. Con descargas reales:

```powershell
$env:TEST_URL = "https://www.youtube.com/watch?v=aqz-KE-bpKQ"; cargo test --lib -- --ignored --nocapture
```

Si el enlazador falla con `LNK1104`, la ruta del proyecto es demasiado larga: muévelo a una más corta
o define `CARGO_TARGET_DIR`.

## Publicar una versión

1. Sube `version` en `src-tauri/tauri.conf.json`. Conviene poner también el `yt-dlp.exe` más reciente en
   `src-tauri/bin/`, porque la actualización sustituye al que tenga cada usuario (y actualizar `AVISOS.md`).
2. Guarda los cambios en git.
3. `npm run publicar -- "Qué cambia en esta versión"`

Las actualizaciones se firman con `~/.tauri/urraca.key`. Esa clave no está en el repositorio y no debe estarlo.
Si se pierde, las copias instaladas no aceptarán más actualizaciones: guarda una copia de seguridad.
