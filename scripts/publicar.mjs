// Publica la versión de src-tauri/tauri.conf.json en GitHub Releases.
// Uso: npm run publicar -- "Qué cambia en esta versión"
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const REPO = "gontzi/urraca";
const notes = process.argv[2];
if (!notes) throw new Error('Falta el resumen de cambios: npm run publicar -- "Qué cambia"');
const out = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();

const { version } = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const tag = `v${version}`;
if (out("git", "status", "--porcelain")) throw new Error("Hay cambios sin guardar en git.");
if (spawnSync("gh", ["release", "view", tag, "--repo", REPO]).status === 0) {
  throw new Error(`${tag} ya está publicada: sube el número de versión en tauri.conf.json.`);
}
const key = join(homedir(), ".tauri", "urraca.key");
if (!existsSync(key)) throw new Error(`Falta la clave de firma: ${key}`);

const build = spawnSync("npx tauri build", {
  shell: true,
  stdio: "inherit",
  env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, "utf8").trim(), TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "" },
});
if (build.status !== 0) throw new Error("La compilación ha fallado.");

const target = process.env.CARGO_TARGET_DIR ?? "src-tauri/target";
const name = `Urraca_${version}_x64-setup.exe`;
mkdirSync("instalador", { recursive: true });
for (const ext of ["", ".sig"]) copyFileSync(join(target, "release/bundle/nsis", name + ext), join("instalador", name + ext));
writeFileSync("instalador/latest.json", JSON.stringify({
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature: readFileSync(join("instalador", `${name}.sig`), "utf8"),
      url: `https://github.com/${REPO}/releases/download/${tag}/${name}`,
    },
  },
}, null, 2));

const body = `${notes}\n\nIncluye FFmpeg, yt-dlp y Deno. Licencias y código fuente: https://github.com/${REPO}/blob/${tag}/AVISOS.md`;
execFileSync("git", ["push", "origin", "HEAD"], { stdio: "inherit" });
execFileSync("gh", ["release", "create", tag, join("instalador", name), "instalador/latest.json", "--repo", REPO,
  "--target", out("git", "rev-parse", "HEAD"), "--title", `Urraca ${version}`, "--notes", body], { stdio: "inherit" });
