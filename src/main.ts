import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

type Item = { url: string; title: string; channel?: string; duration?: number; thumbnail?: string };
type Probe = { isList: boolean; title: string; heights: number[]; items: Item[]; listUrl?: string };
type Status = "queued" | "running" | "processing" | "paused" | "done" | "error" | "cancelled";
type Job = {
  id: number; title: string; thumbnail?: string; label: string; status: Status;
  fraction?: number; bytes?: number; speed?: number; eta?: number; error?: string; warning?: string;
};

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** Portada en dos capas: gris debajo y color encima, que se descubre al descargar. */
function cover(src?: string, layers = ["colour"]) {
  const box = el("div", "cover");
  for (const cls of layers) {
    if (!src) break;
    const img = el("img", cls);
    img.alt = "";
    img.loading = "lazy";
    img.onerror = () => img.remove();
    img.src = src;
    box.append(img);
  }
  return box;
}

function clock(s?: number | null) {
  if (s == null) return "";
  s = Math.round(s);
  const p = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`;
}

function size(b?: number | null) {
  if (b == null) return "";
  const n = new Intl.NumberFormat("es", { maximumFractionDigits: 1 });
  return b >= 1e9 ? `${n.format(b / 1e9)} GB` : b >= 1e6 ? `${n.format(b / 1e6)} MB` : `${n.format(b / 1e3)} kB`;
}

/** "83", "1:23" o "1:02:03" a segundos. Vacío = null; inválido = NaN. */
function seconds(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!t) return null;
  if (!/^(\d+:){0,2}\d+(\.\d+)?$/.test(t)) return NaN;
  return t.split(":").reduce((a, x) => a * 60 + Number(x), 0);
}

function notice(text = "") {
  const n = $("notice");
  n.textContent = text;
  n.hidden = !text;
}

// ---------- Preferencias ----------

const prefs = JSON.parse(localStorage.getItem("prefs") ?? "{}") as Record<string, any>;
function save(key: string, value: unknown) {
  prefs[key] = value;
  localStorage.setItem("prefs", JSON.stringify(prefs));
}

// ---------- Búsqueda ----------

let current: Probe | null = null;
let boxes: HTMLInputElement[] = [];
let turn = 0;
let searching = false;

async function search(url: string) {
  url = url.trim();
  if (!url) return $("url").focus();
  $("url").value = url;
  const mine = ++turn;
  notice();
  $("panel").hidden = true;
  $<HTMLButtonElement>("go").disabled = searching = true;
  refresh();
  try {
    const probe = await invoke<Probe>("probe", { url });
    if (mine === turn) show(probe);
  } catch (e) {
    if (mine === turn) notice(String(e));
  } finally {
    if (mine === turn) {
      $<HTMLButtonElement>("go").disabled = searching = false;
      refresh();
    }
  }
}

function show(p: Probe) {
  current = p;
  const first = p.items[0];
  const info = el("div", "info");
  info.append(el("div", "title", p.title));
  info.append(el("div", "meta", p.isList
    ? `${p.items.length} vídeos`
    : [first.channel, clock(first.duration)].filter(Boolean).join(" · ")));
  if (p.listUrl) {
    const b = el("button", "link", "Este vídeo está en una lista. Ver la lista completa");
    b.type = "button";
    b.onclick = () => search(p.listUrl!);
    info.append(b);
  }
  $("summary").replaceChildren(cover(first.thumbnail), info);

  $("list").hidden = !p.isList;
  boxes = [];
  if (p.isList) {
    $("filter").value = "";
    $("entries").replaceChildren(...p.items.map((it) => {
      const li = el("li"), label = el("label"), box = el("input");
      box.type = "checkbox";
      box.checked = true;
      box.onchange = count;
      boxes.push(box);
      const pic = cover(it.thumbnail);
      if (it.duration) pic.append(el("time", "", clock(it.duration)));
      label.append(box, pic, el("div", "name", it.title));
      label.title = it.title;
      li.append(label);
      return li;
    }));
  } else {
    $("entries").replaceChildren();
  }
  $("clip").checked = false;
  $("start").value = $("end").value = "";
  $("clip-toggle").hidden = p.isList;
  const len = Math.floor(first.duration ?? 0);
  $("range").hidden = !len;
  $("from").max = $("to").max = String(len);
  syncRange();
  refreshOptions();
  count();
  $("panel").hidden = false;
  document.querySelector("main")!.scrollTop = 0;
}

const visible = (b: HTMLInputElement) => !b.closest("li")!.hidden;

function count() {
  const button = $<HTMLButtonElement>("download");
  if (!current?.isList) {
    button.disabled = false;
    button.textContent = "Descargar";
    return;
  }
  const n = boxes.filter((b) => b.checked).length;
  const shown = boxes.filter(visible);
  const on = shown.filter((b) => b.checked).length;
  $("all").checked = on > 0 && on === shown.length;
  $("all").indeterminate = on > 0 && on < shown.length;
  $("count").textContent = `${n} de ${boxes.length} seleccionados`;
  button.disabled = n === 0;
  button.textContent = n === 1 ? "Descargar 1 vídeo" : `Descargar ${n} vídeos`;
}

const format = () => document.querySelector<HTMLInputElement>("[name=format]:checked")!.value;
const isVideo = () => ["mp4", "mkv"].includes(format());

function refreshOptions() {
  const f = format(), video = isVideo();
  const q = $<HTMLSelectElement>("quality");
  let opts: [string, string][] = [["", "La mejor"]];
  if (video) {
    const hs = current?.isList || !current?.heights.length ? [2160, 1440, 1080, 720, 480, 360] : current.heights;
    const name = (h: number) => (h === 2160 ? "4K (2160p)" : h === 1440 ? "2K (1440p)" : `${h}p`);
    opts.push(...hs.map((h) => [String(h), name(h)] as [string, string]));
  } else {
    opts.push(["320", "320 kbps"], ["192", "192 kbps"], ["128", "128 kbps"]);
  }
  q.replaceChildren(...opts.map(([v, t]) => new Option(t, v)));
  const wanted = String(prefs[video ? "height" : "bitrate"] ?? (video ? 1080 : ""));
  // Si el vídeo no llega a la calidad preferida, la primera opción ya es la mejor disponible.
  q.value = opts.some(([v]) => v === wanted) ? wanted : "";
  // M4A y OPUS se guardan tal como los da YouTube: no hay calidad que elegir.
  $("quality-field").hidden = f === "m4a" || f === "opus";
  $("subs-field").hidden = !video;
  $("clip-fields").hidden = !$("clip").checked;
  const high = !q.value || Number(q.value) > 1080;
  $("hint").textContent = {
    mp4: high ? "Más de 1080p: algunos televisores y editores antiguos no lo abren." : "Se abre en cualquier sitio.",
    mkv: "La mejor imagen posible, para verlo en el ordenador.",
    mp3: "Suena en todas partes.",
    m4a: "El audio original, sin reconvertir si el sitio lo ofrece. Ideal en iPhone.",
    ogg: "Formato libre, útil para juegos y edición.",
    opus: "El que mejor suena ocupando menos.",
  }[f]!;
}

/** Pinta la línea de tiempo a partir de los campos de texto. */
function syncRange() {
  const max = Number($("from").max);
  if (!max) return;
  const a = Math.min(seconds($("start").value) || 0, max), b = Math.min(seconds($("end").value) || max, max);
  $("from").value = String(a);
  $("to").value = String(b);
  $("span").style.left = `${(a / max) * 100}%`;
  $("span").style.right = `${100 - (b / max) * 100}%`;
}

function drag(e: Event) {
  const max = Number($("from").max);
  let a = Number($("from").value), b = Number($("to").value);
  if (e.target === $("from")) a = Math.min(a, b - 1);
  else b = Math.max(b, a + 1);
  $("start").value = clock(a);
  $("end").value = b >= max ? "" : clock(b);
  syncRange();
}

async function download() {
  if (!current) return;
  const items = current.isList ? current.items.filter((_, i) => boxes[i].checked) : current.items;
  let clip = null;
  if (!current.isList && $("clip").checked) {
    const start = seconds($("start").value) ?? 0, end = seconds($("end").value);
    const len = current.items[0].duration;
    if (Number.isNaN(start) || Number.isNaN(end)) return notice("Escribe los tiempos como 1:23 o 1:02:03.");
    if (end != null && end <= start) return notice("El fin del fragmento debe ser posterior al inicio.");
    if (len && start >= len) return notice(`El vídeo solo dura ${clock(len)}.`);
    clip = { start, end, exact: $("exact").checked };
  }
  const q = $("quality-field").hidden ? "" : $<HTMLSelectElement>("quality").value;
  const subs = $<HTMLSelectElement>("subs").value;
  const options = {
    format: format(),
    height: isVideo() && q ? Number(q) : null,
    bitrate: !isVideo() && q ? Number(q) : null,
    metadata: $("metadata").checked,
    subs: isVideo() && subs ? subs.split(",") : [],
    clip,
  };
  try {
    await invoke("add", { items, options, dir: prefs.dir, folder: current.isList ? current.title : null });
    notice();
    $("panel").hidden = true;
    $("url").value = "";
    $("url").focus();
    refresh();
  } catch (e) {
    notice(String(e));
  }
}

// ---------- Cola ----------

type Row = { li: HTMLLIElement; pic: HTMLElement; status: HTMLElement; pct: HTMLElement; actions: HTMLElement; last?: Status };
const rows = new Map<number, Row>();
const jobs = new Map<number, Job>();

function describe(j: Job) {
  switch (j.status) {
    case "queued": return "Esperando turno";
    case "running":
      if (j.bytes == null) return "Preparando";
      return [j.fraction == null && size(j.bytes), j.speed && `${size(j.speed)}/s`, j.eta != null && `quedan ${clock(j.eta)}`].filter(Boolean).join(" · ") || "Descargando";
    case "processing": return "Montando el archivo final";
    case "paused": return "En pausa";
    case "error": return j.error ?? "Ha fallado";
    default: return [size(j.bytes), j.warning].filter(Boolean).join(" · ");
  }
}

function action(j: Job, text: string, cmd: string, cls = "") {
  const b = el("button", cls, text);
  b.type = "button";
  b.setAttribute("aria-label", `${text}: ${j.title}`);
  b.onclick = () => invoke(cmd, { id: j.id }).catch((e) => notice(String(e)));
  return b;
}

/** Una descarga terminada: su portada en el nido. */
function tile(j: Job) {
  const li = el("li"), open = el("button", "open"), pic = cover(j.thumbnail), play = el("div", "play"), actions = el("div", "actions");
  li.dataset.id = String(j.id);
  play.innerHTML = '<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M30 22v56l48-28Z" fill="#ffc83d" stroke="#ffc83d" stroke-width="12" stroke-linejoin="round"/></svg>';
  pic.append(play);
  open.type = "button";
  open.title = j.title;
  open.setAttribute("aria-label", `Abrir: ${j.title}`);
  open.onclick = () => invoke("open", { id: j.id }).catch((e) => notice(String(e)));
  open.append(pic, el("div", "name", j.title));
  actions.append(action(j, "Ver carpeta", "reveal", "quiet"), action(j, "Quitar", "remove", "quiet"));
  li.append(open, el("div", "status", `${j.label} · ${describe(j)}`), actions);
  $("tiles").prepend(li);
}

function render(j: Job) {
  const before = jobs.get(j.id)?.status;
  let r = rows.get(j.id);
  jobs.set(j.id, j);
  if (j.status === "cancelled" || j.status === "done") {
    r?.li.remove();
    rows.delete(j.id);
    if (j.status === "done") {
      tile(j);
      if (before) cheer();
    } else {
      jobs.delete(j.id);
      document.querySelector(`#tiles [data-id="${j.id}"]`)?.remove();
    }
    return refresh();
  }
  if (!r) {
    const li = el("li"), info = el("div", "info"), side = el("div", "side"), name = el("div", "name", j.title);
    r = { li, pic: cover(j.thumbnail, ["grey", "colour"]), status: el("div", "status"), pct: el("div", "pct"), actions: el("div", "actions") };
    name.title = j.title;
    info.append(name, r.status);
    side.append(r.pct, r.actions);
    li.append(r.pic, info, side);
    $("jobs").append(li);
    rows.set(j.id, r);
  }
  const started = j.bytes != null;
  const blind = j.status === "processing" || (j.status === "running" && started && j.fraction == null);
  const shown = j.status === "processing" ? 1 : blind ? 1 : j.fraction ?? 0;
  r.pic.classList.toggle("unknown", blind);
  const colour = r.pic.querySelector<HTMLElement>(".colour");
  if (colour) colour.style.clipPath = `inset(0 ${(1 - shown) * 100}% 0 0)`;
  r.pct.textContent = j.fraction != null && ["running", "paused"].includes(j.status) ? `${Math.floor(j.fraction * 100)} %` : "";
  r.status.textContent = `${j.label} · ${describe(j)}`;
  if (r.last === j.status) return;

  r.last = j.status;
  r.li.dataset.status = j.status;
  const pause = () => action(j, "Pausar", "pause"), cancel = () => action(j, "Cancelar", "remove", "quiet");
  r.actions.replaceChildren(...{
    queued: () => [pause(), cancel()],
    running: () => [pause(), cancel()],
    processing: () => [cancel()],
    paused: () => [action(j, "Reanudar", "resume"), cancel()],
    error: () => [action(j, "Reintentar", "resume"), action(j, "Quitar", "remove", "quiet")],
  }[j.status]());
  refresh();
}

// ---------- La urraca ----------

/** Lo que dice la urraca: resume siempre el estado de la app. */
function voice() {
  const n = (...s: Status[]) => [...jobs.values()].filter((j) => s.includes(j.status)).length;
  const busy = n("running", "processing", "queued");
  if (searching) return "A ver qué es esto…";
  if (!$("panel").hidden) return current?.isList ? "¿Cuáles nos llevamos?" : "¿Cómo lo quieres?";
  if (busy) return busy === 1 ? "Voy a por ello" : `Voy a por ${busy} cosas`;
  if (n("error")) return "Algo se me ha caído";
  if (n("paused")) return "Aquí espero";
  return "¿Qué nos llevamos hoy?";
}

function refresh() {
  const text = voice();
  if ($("voice").textContent !== text) $("voice").textContent = text;
  const done = [...jobs.values()].some((j) => j.status === "done");
  $("flying").hidden = rows.size === 0;
  $("nest").hidden = !done;
  document.body.classList.toggle("searching", searching);
  document.body.classList.toggle("rest", $("panel").hidden && jobs.size === 0);
}

function cheer() {
  document.body.classList.add("happy");
}
$("bird").addEventListener("animationend", (e) => {
  if (e.animationName === "hop") document.body.classList.remove("happy");
});

// Sigue el ratón con la mirada.
document.addEventListener("pointermove", (e) => {
  const b = $("bird").getBoundingClientRect();
  const x = e.clientX - (b.left + b.width * 0.6), y = e.clientY - (b.top + b.height * 0.24), d = Math.hypot(x, y) || 1;
  const k = Math.min(1, d / 120) * 11;
  $("pupil").style.transform = `translate(${(x / d) * k - 5}px, ${(y / d) * k}px)`;
});

// ---------- Arranque ----------

function showDir() {
  $("dir").textContent = `Guardar en ${prefs.dir ?? "elige una carpeta"}`;
}

async function showVersion() {
  const v = await invoke<string>("engine_version");
  $("engine").textContent = `Actualizar motor (${v})`;
}

$("search").onsubmit = (e) => { e.preventDefault(); search($("url").value); };
$("options").onsubmit = (e) => { e.preventDefault(); download(); };
$("close").onclick = () => { $("panel").hidden = true; notice(); refresh(); };
for (const id of ["from", "to"]) $(id).oninput = drag;
for (const id of ["start", "end"]) $(id).oninput = syncRange;
$("clear").onclick = () => invoke("clear_done");
$("all").onchange = () => { const on = $("all").checked; boxes.filter(visible).forEach((b) => (b.checked = on)); count(); };
$("filter").oninput = () => {
  const t = $("filter").value.toLowerCase();
  boxes.forEach((b, i) => (b.closest("li")!.hidden = !current!.items[i].title.toLowerCase().includes(t)));
  count();
};
document.querySelectorAll<HTMLInputElement>("[name=format]").forEach((r) => {
  r.onchange = () => { save("format", r.value); refreshOptions(); };
  if (r.value === prefs.format) r.checked = true;
});
$("quality").onchange = () => { save(isVideo() ? "height" : "bitrate", $("quality").value); refreshOptions(); };
$("clip").onchange = () => { refreshOptions(); if ($("clip").checked) $("start").focus(); };
for (const id of ["metadata", "subs"]) {
  const c = $(id), key = id === "subs" ? "value" : "checked";
  if (prefs[id] != null) (c as any)[key] = prefs[id];
  c.onchange = () => save(id, c[key]);
}
$("max").value = prefs.max ?? "3";
$("max").onchange = () => { save("max", $("max").value); invoke("set_max", { max: Number($("max").value) }); };
$("dir").onclick = async () => {
  const d = await invoke<string | null>("pick_dir");
  if (d) { save("dir", d); showDir(); }
};
$("engine").onclick = async () => {
  const b = $<HTMLButtonElement>("engine");
  b.disabled = true;
  notice();
  b.textContent = "Actualizando…";
  try {
    await invoke<string>("update_engine");
  } catch (e) {
    notice(String(e));
  }
  await showVersion().catch(() => (b.textContent = "Actualizar motor"));
  b.disabled = false;
  if ($("notice").hidden) {
    b.textContent = "Motor al día";
    setTimeout(showVersion, 2500);
  }
};
// Ctrl+V en cualquier parte busca directamente el enlace.
document.addEventListener("paste", (e) => {
  const text = e.clipboardData?.getData("text").trim() ?? "";
  const inOther = e.target instanceof HTMLInputElement && e.target.id !== "url";
  if (!inOther && /^https?:\/\/\S+$/i.test(text)) { e.preventDefault(); search(text); }
});

await listen<Job>("job", (e) => render(e.payload));
(await invoke<Job[]>("jobs")).forEach(render);
refresh();
invoke("set_max", { max: Number($("max").value) });
prefs.dir ??= await invoke<string | null>("default_dir");
showDir();
showVersion().catch((e) => notice(String(e)));

// ---------- Versiones nuevas de Urraca ----------

async function checkUpdate() {
  // Sin internet o sin GitHub no pasa nada: se vuelve a mirar más tarde.
  const version = await invoke<string | null>("check_update").catch(() => null);
  if (!version || $<HTMLButtonElement>("update-go").disabled) return;
  $("update-text").textContent = `Hay una Urraca nueva: la ${version}.`;
  $("update").hidden = false;
}

$("update-go").onclick = async () => {
  const b = $<HTMLButtonElement>("update-go"), text = $("update-text").textContent!;
  b.disabled = true;
  $("update-text").textContent = "Descargando la versión nueva…";
  try {
    await invoke("install_update");
  } catch (e) {
    notice(String(e));
    $("update-text").textContent = text;
    b.disabled = false;
  }
};
listen<number | null>("update", (e) => {
  if (e.payload == null) return;
  $("update-text").textContent = e.payload < 1
    ? `Descargando la versión nueva: ${Math.floor(e.payload * 100)} %`
    : "Instalando. Urraca se cerrará y volverá a abrirse.";
});
checkUpdate();
setInterval(checkUpdate, 6 * 3600 * 1000);
