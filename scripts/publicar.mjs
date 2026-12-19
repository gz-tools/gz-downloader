// Publica la versión de src-tauri/tauri.conf.json en GitHub Releases, para el sistema en el que se ejecuta.
// Uso: npm run publicar -- "Qué cambia en esta versión"
// Ejecútalo en Windows y en Linux (en cualquier orden): el primero crea la versión y el segundo
// añade sus archivos y su parte de latest.json.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const REPO = "gontzi/urraca";
const notes = process.argv[2];
if (!notes) throw new Error('Falta el resumen de cambios: npm run publicar -- "Qué cambia"');
const out = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();

const { version } = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const tag = `v${version}`;
const target = process.env.CARGO_TARGET_DIR ?? "src-tauri/target";
const bundle = join(target, "release/bundle");

// Archivo que se sube → claves de latest.json que lo instalan.
const PLATFORMS = {
  win32: [[join(bundle, "nsis", `Urraca_${version}_x64-setup.exe`), ["windows-x86_64"]]],
  linux: [
    [join(bundle, "appimage", `Urraca_${version}_amd64.AppImage`), ["linux-x86_64", "linux-x86_64-appimage"]],
    [join(bundle, "deb", `Urraca_${version}_amd64.deb`), ["linux-x86_64-deb"]],
    [join(bundle, "rpm", `Urraca-${version}-1.x86_64.rpm`), ["linux-x86_64-rpm"]],
  ],
}[process.platform];
if (!PLATFORMS) throw new Error(`No se publica desde ${process.platform}: usa Windows o Linux.`);

if (out("git", "status", "--porcelain")) throw new Error("Hay cambios sin guardar en git.");
const key = join(homedir(), ".tauri", "urraca.key");
if (!existsSync(key)) throw new Error(`Falta la clave de firma: ${key}`);

rmSync("instalador", { recursive: true, force: true });
mkdirSync("instalador");
const exists = spawnSync("gh", ["release", "view", tag, "--repo", REPO]).status === 0;
let manifest = { version, notes, pub_date: new Date().toISOString(), platforms: {} };
if (exists) {
  execFileSync("gh", ["release", "download", tag, "--repo", REPO, "-p", "latest.json", "-D", "instalador"]);
  manifest = JSON.parse(readFileSync("instalador/latest.json", "utf8"));
  const done = PLATFORMS[0][1].find((k) => manifest.platforms[k]);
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

const assets = [];
for (const [file, keys] of PLATFORMS) {
  const name = file.split(/[\\/]/).pop();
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
  const body = `${notes}\n\nIncluye FFmpeg, yt-dlp y Deno. Licencias y código fuente: https://github.com/${REPO}/blob/${tag}/AVISOS.md`;
  execFileSync("gh", ["release", "create", tag, ...assets, "instalador/latest.json", "--repo", REPO,
    "--target", out("git", "rev-parse", "HEAD"), "--title", `Urraca ${version}`, "--notes", body], { stdio: "inherit" });
}
