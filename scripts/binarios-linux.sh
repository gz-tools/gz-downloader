#!/usr/bin/env bash
# Descarga a src-tauri/bin/ los programas que GZ Downloader incluye en Linux (x86_64), y a src-tauri/lib/
# las bibliotecas que comparten ffmpeg y ffprobe, comprobando su suma SHA-256. Uso: ./scripts/binarios-linux.sh
set -euo pipefail
command -v patchelf >/dev/null || { echo "Falta patchelf (sudo pacman -S patchelf / apt install patchelf)"; exit 1; }

YTDLP=2026.12.12
DENO=2.9.9
FFMPEG=8.1 # Serie de las compilaciones de BtbN (GPL, shared), siempre la última revisión.

cd "$(dirname "$0")/../src-tauri/bin"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
get() { curl -fL# --retry 3 -o "$tmp/$2" "$1"; }
check() { (cd "$tmp" && grep -E " \*?$1\$" "$2" | sed 's/ \*/  /' | sha256sum -c -); }

echo "yt-dlp $YTDLP"
get "https://github.com/yt-dlp/yt-dlp/releases/download/$YTDLP/yt-dlp_linux" yt-dlp_linux
get "https://github.com/yt-dlp/yt-dlp/releases/download/$YTDLP/SHA2-256SUMS" yt-dlp.sums
check yt-dlp_linux yt-dlp.sums
install -m755 "$tmp/yt-dlp_linux" yt-dlp

echo "Deno $DENO"
zip=deno-x86_64-unknown-linux-gnu.zip
get "https://github.com/denoland/deno/releases/download/v$DENO/$zip" "$zip"
get "https://github.com/denoland/deno/releases/download/v$DENO/$zip.sha256sum" deno.sums
check "$zip" deno.sums
unzip -oq "$tmp/$zip" deno -d "$tmp"
install -m755 "$tmp/deno" deno

# La versión "shared": ffmpeg y ffprobe comparten las bibliotecas en vez de llevar cada uno
# una copia (unos 130 MB menos). Las buscan en ../lib, así que van en src-tauri/lib/.
echo "FFmpeg $FFMPEG"
tar=ffmpeg-n$FFMPEG-latest-linux64-gpl-shared-$FFMPEG.tar.xz
get "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/$tar" "$tar"
get "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/checksums.sha256" ffmpeg.sums
check "$tar" ffmpeg.sums
tar -xJf "$tmp/$tar" -C "$tmp" --wildcards '*/bin/ffmpeg' '*/bin/ffprobe' '*/lib/*.so*'
install -m755 "$tmp"/ffmpeg-*/bin/ffmpeg "$tmp"/ffmpeg-*/bin/ffprobe .
rm -rf ../lib && mkdir ../lib
# Solo con el nombre que piden los ejecutables (libavcodec.so.62), sin enlaces simbólicos.
for so in "$tmp"/ffmpeg-*/lib/*.so.*; do
  name=$(basename "$so")
  if [[ $name =~ \.so\.[0-9]+$ ]]; then install -m644 "$(readlink -f "$so")" "../lib/$name"; fi
done
# Que cada biblioteca encuentre a las demás en su carpeta: linuxdeploy (AppImage) lo exige.
patchelf --set-rpath '$ORIGIN' ../lib/*.so.*

echo
./yt-dlp --version
./deno --version | head -1
./ffmpeg -hide_banner -version | head -1
