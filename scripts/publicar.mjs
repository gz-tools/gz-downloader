// Publica la versión de src-tauri/tauri.conf.json en GitHub Releases, para el sistema en el que se ejecuta.
// Uso: npm run publicar -- "Qué cambia en esta versión"
// Ejecútalo en Windows y en Linux (en cualquier orden): el primero crea la versión y el segundo
// añade sus archivos y su parte de latest.json.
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

const assets = [];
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
  const body = `${notes}\n\nIncluye FFmpeg, yt-dlp y Deno. Licencias y código fuente: https://github.com/${REPO}/blob/${tag}/AVISOS.md`;
  execFileSync("gh", ["release", "create", tag, ...assets, "instalador/latest.json", "--repo", REPO,
    "--target", out("git", "rev-parse", "HEAD"), "--title", `GZ Downloader ${version}`, "--notes", body], { stdio: "inherit" });
}
