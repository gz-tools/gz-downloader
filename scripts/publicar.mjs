// Publica la versión de src-tauri/tauri.conf.json en GitHub Releases, para el sistema en el que se ejecuta.
// Uso: npm run publicar -- "Qué cambia en esta versión"
// Ejecútalo en Windows y en Linux (en cualquier orden): el primero crea la versión y el segundo
// añade sus archivos y su parte de latest.json. El APK de Android se compila en Windows.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const REPO = "gz-tools/gz-downloader";
const notes = process.argv[2];
if (!notes) throw new Error('Falta el resumen de cambios: npm run publicar -- "Qué cambia"');
const out = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();

const { version } = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const tag = `v${version}`;
const target = process.env.CARGO_TARGET_DIR ?? "src-tauri/target";
const bundle = join(target, "release/bundle");

// Carpeta y extensión del instalador → claves de latest.json que lo instalan.
const PLATFORMS = {
  win32: [["nsis", "-setup.exe", ["windows-x86_64"]]],
  linux: [
    ["appimage", ".AppImage", ["linux-x86_64", "linux-x86_64-appimage"]],
    ["deb", ".deb", ["linux-x86_64-deb"]],
    ["rpm", ".rpm", ["linux-x86_64-rpm"]],
  ],
}[process.platform];
if (!PLATFORMS) throw new Error(`No se publica desde ${process.platform}: usa Windows o Linux.`);

if (out("git", "status", "--porcelain")) throw new Error("Hay cambios sin guardar en git.");
// La clave conserva el nombre de cuando la app se llamaba Urraca.
const key = join(homedir(), ".tauri", "urraca.key");
if (!existsSync(key)) throw new Error(`Falta la clave de firma: ${key}`);

// ---------- APK de Android (desde Windows, con Android Studio instalado) ----------

const apk = process.platform === "win32" && {
  key: join(homedir(), ".tauri", "gz-android.p12"),
  // La contraseña, en un archivo junto a la clave: así no pasa por la línea de órdenes.
  pass: join(homedir(), ".tauri", "gz-android.pass"),
  java: process.env.JAVA_HOME ?? "C:\\Program Files\\Android\\Android Studio\\jbr",
  sdk: process.env.ANDROID_HOME ?? join(process.env.LOCALAPPDATA, "Android", "Sdk"),
};
if (apk) {
  for (const f of [apk.key, apk.pass]) if (!existsSync(f)) throw new Error(`Falta la clave de firma de Android: ${f}`);
  if (!existsSync("src-tauri/gen/android/app/src/main/res/raw/ytdlp")) {
    throw new Error("Falta yt-dlp para Android: ./scripts/binarios-android.sh");
  }
}
/** La carpeta con el número de versión más alto. */
const newest = (dir) => join(dir, readdirSync(dir).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1));

function buildApk() {
  const built = "src-tauri/gen/android/app/build/outputs/apk/arm64/release/app-arm64-release-unsigned.apk";
  rmSync(built, { force: true });
  const env = { ...process.env, JAVA_HOME: apk.java, ANDROID_HOME: apk.sdk, NDK_HOME: process.env.NDK_HOME ?? newest(join(apk.sdk, "ndk")) };
  const r = spawnSync("npx tauri android build --apk --split-per-abi --target aarch64", { shell: true, stdio: "inherit", env });
  if (r.status !== 0 || !existsSync(built)) throw new Error("La compilación para Android ha fallado.");
  const signed = join("instalador", `GZ-Downloader_${version}_android.apk`);
  execFileSync(join(apk.java, "bin", "java"), ["-jar", join(newest(join(apk.sdk, "build-tools")), "lib", "apksigner.jar"),
    "sign", "--ks", apk.key, "--ks-pass", `file:${apk.pass}`, "--v4-signing-enabled", "false", "--out", signed, built], { stdio: "inherit" });
  return signed;
}

rmSync("instalador", { recursive: true, force: true });
mkdirSync("instalador");
const exists = spawnSync("gh", ["release", "view", tag, "--repo", REPO]).status === 0;
let manifest = { version, notes, pub_date: new Date().toISOString(), platforms: {} };
if (exists) {
  execFileSync("gh", ["release", "download", tag, "--repo", REPO, "-p", "latest.json", "-D", "instalador"]);
  manifest = JSON.parse(readFileSync("instalador/latest.json", "utf8"));
  const done = PLATFORMS[0][2].find((k) => manifest.platforms[k]);
  if (done) throw new Error(`${tag} ya está publicada para ${done}: sube el número de versión en tauri.conf.json.`);
} else if (process.platform === "linux" && !existsSync("src-tauri/bin/yt-dlp")) {
  throw new Error("Faltan los programas incluidos: ./scripts/binarios-linux.sh");
}

const build = spawnSync("npx tauri build", {
  shell: true,
  stdio: "inherit",
  env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, "utf8").trim(), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "" },
});
if (build.status !== 0) throw new Error("La compilación ha fallado.");

const assets = apk ? [buildApk()] : [];
for (const [dir, ext, keys] of PLATFORMS) {
  const found = readdirSync(join(bundle, dir)).find((f) => f.endsWith(ext) && f.includes(version));
  if (!found) throw new Error(`No se ha generado el ${ext} en ${join(bundle, dir)}.`);
  const file = join(bundle, dir, found);
  // GitHub cambia los espacios por puntos: mejor subirlo ya con guiones ("GZ-Downloader_…").
  const name = found.replaceAll(" ", "-");
  copyFileSync(file, join("instalador", name));
  assets.push(join("instalador", name));
  if (!existsSync(file + ".sig")) continue; // Sin firma no se ofrece como actualización.
  const signature = readFileSync(file + ".sig", "utf8");
  const url = `https://github.com/${REPO}/releases/download/${tag}/${name}`;
  for (const k of keys) manifest.platforms[k] = { signature, url };
}
writeFileSync("instalador/latest.json", JSON.stringify(manifest, null, 2));

execFileSync("git", ["push", "origin", "HEAD"], { stdio: "inherit" });
if (exists) {
  execFileSync("gh", ["release", "upload", tag, ...assets, "instalador/latest.json", "--clobber", "--repo", REPO], { stdio: "inherit" });
} else {
  const body = `${notes}\n\nIncluye FFmpeg, yt-dlp y Deno (en Android, Python y QuickJS). Licencias y código fuente: https://github.com/${REPO}/blob/${tag}/AVISOS.md`;
  execFileSync("gh", ["release", "create", tag, ...assets, "instalador/latest.json", "--repo", REPO,
    "--target", out("git", "rev-parse", "HEAD"), "--title", `GZ Downloader ${version}`, "--notes", body], { stdio: "inherit" });
}
