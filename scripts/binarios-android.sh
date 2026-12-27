#!/usr/bin/env bash
# Descarga yt-dlp para el APK y comprueba su suma SHA-256. Uso: ./scripts/binarios-android.sh
# Python, FFmpeg y QuickJS los descarga Gradle (ver app/build.gradle.kts).
set -euo pipefail
YTDLP=2026.12.12
dir="$(cd "$(dirname "$0")/.." && pwd)/src-tauri/gen/android/app/src/main/res/raw"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
base="https://github.com/yt-dlp/yt-dlp/releases/download/$YTDLP"
curl -fL --retry 3 -o "$tmp/yt-dlp" "$base/yt-dlp"
curl -fL --retry 3 -o "$tmp/sums" "$base/SHA2-256SUMS"
(cd "$tmp" && grep -E ' \*?yt-dlp$' sums | sha256sum -c -)
mkdir -p "$dir"
mv "$tmp/yt-dlp" "$dir/ytdlp"
