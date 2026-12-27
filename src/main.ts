import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { getVersion, onBackButtonPress } from "@tauri-apps/api/app";
import { listen } from "@tauri-apps/api/event";
import { $, clock, cover, el, seconds, size } from "./dom";
import { lang, percent, t, tr, trLabel } from "./i18n";
import { peek, strip, type Storyboard } from "./filmstrip";
import { carry, cheer, feel, fright, play as gesture, say, watch, type Mood } from "./magpie";

type Item = { url: string; title: string; channel?: string; duration?: number; thumbnail?: string };
type Probe = { isList: boolean; title: string; heights: number[]; items: Item[]; listUrl?: string; chapters: number; storyboard?: Storyboard };
type Status = "queued" | "running" | "processing" | "paused" | "done" | "error" | "cancelled";
type Job = {
  id: number; url: string; file?: string; title: string; thumbnail?: string; label: string; status: Status;
  fraction?: number; bytes?: number; speed?: number; eta?: number; error?: string; warning?: string;
};

function notice(text = "") {
  const n = $("notice");
  n.textContent = tr(text);
  n.hidden = !text;
}

const android = /Android/.test(navigator.userAgent);

// ---------- Preferencias ----------

const prefs = JSON.parse(localStorage.getItem("prefs") ?? "{}") as Record<string, any>;
function save(key: string, value: unknown) {
  prefs[key] = value;
  localStorage.setItem("prefs", JSON.stringify(prefs));
}

// ---------- Búsqueda ----------

let current: Probe | null = null;
/** Enlace de la lista que se está viendo, para poder seguirla. */
let source = "";
let boxes: HTMLInputElement[] = [];
let turn = 0;
let searching = false;

async function search(url: string) {
  url = url.trim();
  if (!url) return $("url").focus();
  if (android) $("url").blur(); // Cierra el teclado, que taparía la ficha.
  $("url").value = url;
  const mine = ++turn;
  notice();
  $("panel").hidden = true;
  $<HTMLButtonElement>("go").disabled = searching = true;
  refresh();
  try {
    const probe = await invoke<Probe>("probe", { url });
    if (mine === turn) {
      source = probe.isList ? url : "";
      show(probe);
    }
  } catch (e) {
    if (mine === turn) notice(String(e));
  } finally {
    if (mine === turn) {
      $<HTMLButtonElement>("go").disabled = searching = false;
      refresh();
    }
  }
}

/** Varios enlaces de golpe: se juntan en una sola lista para elegir. */
async function searchMany(urls: string[]) {
  const mine = ++turn;
  notice();
  $("panel").hidden = true;
  $("url").value = "";
  $<HTMLButtonElement>("go").disabled = searching = true;
  refresh();
  const todo = urls.slice(0, 100).map((url, i) => ({ url, i }));
  const slots: Item[][] = [], failed: string[] = [];
  await Promise.all([1, 2, 3].map(async () => {
    for (let t = todo.shift(); t && mine === turn; t = todo.shift()) {
      try {
        slots[t.i] = (await invoke<Probe>("probe", { url: t.url })).items;
      } catch {
        failed.push(t.url);
      }
    }
  }));
  if (mine !== turn) return;
  const items = slots.flat().filter(Boolean);
  $<HTMLButtonElement>("go").disabled = searching = false;
  source = "";
  if (items.length) show({ isList: true, title: "", heights: [], items, chapters: 0 });
  refresh();
  if (failed.length) notice(failed.length === 1
    ? t(`No he podido con este: ${failed[0]}`, `I couldn't get this one: ${failed[0]}`)
    : t(`No he podido con ${failed.length} de los enlaces.`, `I couldn't get ${failed.length} of the links.`));
}

/** Uno o varios enlaces dentro de un texto pegado o soltado. */
function take(text: string) {
  const urls = [...new Set(text.match(/https?:\/\/[^\s<>"']+/gi) ?? [])];
  if (urls.length === 1) search(urls[0]);
  else if (urls.length) searchMany(urls);
  return urls.length > 0;
}

// ---------- Lo que ya está en el nido ----------

/** Mismo vídeo aunque el enlace cambie (youtu.be, shorts, parámetros de más). */
function key(url: string) {
  return /(?:[?&]v=|youtu\.be\/|\/shorts\/|\/live\/)([\w-]{11})/.exec(url)?.[1] ?? url;
}

/** Qué se ha traído ya o está de camino: vídeo -> formatos. */
function owned() {
  const map = new Map<string, Set<string>>();
  for (const j of jobs.values()) {
    if (j.label.includes("fragmento") || j.status === "error") continue;
    // Las versiones antiguas no guardaban el enlace, pero el id va en el nombre del archivo.
    const k = j.url ? key(j.url) : /\[([\w-]{11})\](?: \(\d+\))?\.\w+$/.exec(j.file ?? "")?.[1];
    if (k) map.set(k, (map.get(k) ?? new Set()).add(j.label.split(" ")[0]));
  }
  return map;
}

function show(p: Probe) {
  const have = owned();
  current = p;
  const first = p.items[0];
  const info = el("div", "info");
  info.append(el("div", "title", tr(p.title) || t(`${p.items.length} vídeos de varios enlaces`, `${p.items.length} videos from several links`)));
  info.append(el("div", "meta", p.isList
    ? `${p.items.length} ${p.items.length === 1 ? t("vídeo", "video") : t("vídeos", "videos")}`
    : [first.channel, clock(first.duration)].filter(Boolean).join(" · ")));
  const mine = p.isList ? undefined : have.get(key(first.url));
  if (mine) info.append(el("div", "have", t(`Ya lo tienes en ${[...mine].join(" y ")}`, `You already have it in ${[...mine].join(" and ")}`)));
  if (p.isList && source) {
    const on = following.some((f) => f.url === source);
    const b = el("button", "follow", on ? t("Ya la sigues", "Following") : t("Seguir", "Follow"));
    b.type = "button";
    b.disabled = on;
    b.title = t("Se revisa cada hora y te avisa de lo nuevo", "Checked every hour; you'll be told about anything new");
    b.onclick = () => follow(b);
    info.append(b);
  }
  if (p.listUrl) {
    const b = el("button", "link", t("Este vídeo está en una lista. Ver la lista completa", "This video is in a playlist. See the whole playlist"));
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
      const got = have.get(key(it.url));
      box.checked = !got;
      box.onchange = count;
      boxes.push(box);
      const pic = cover(it.thumbnail);
      if (it.duration) pic.append(el("time", "", clock(it.duration)));
      if (got) pic.append(el("div", "got", t("Ya en el nido", "Already in the nest")));
      label.append(box, pic, el("div", "name", tr(it.title)));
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
  $("chapters").checked = false;
  $("chapters-toggle").hidden = p.chapters < 2;
  $("chapters-text").textContent = t(`Separar en ${p.chapters} capítulos`, `Split into ${p.chapters} chapters`);
  const len = Math.floor(first.duration ?? 0);
  $("range").hidden = !len;
  $("from").max = $("to").max = String(len);
  syncRange();
  refreshOptions();
  count();
  $("clip-fields").hidden = true;
  $("panel").hidden = false;
  document.querySelector("main")!.scrollTop = 0;
}

const visible = (b: HTMLInputElement) => !b.closest("li")!.hidden;

function count() {
  const button = $<HTMLButtonElement>("download");
  if (!current?.isList) {
    button.disabled = false;
    button.textContent = t("Descargar", "Download");
    return;
  }
  const n = boxes.filter((b) => b.checked).length;
  const shown = boxes.filter(visible);
  const on = shown.filter((b) => b.checked).length;
  $("all").checked = on > 0 && on === shown.length;
  $("all").indeterminate = on > 0 && on < shown.length;
  $("count").textContent = t(`${n} de ${boxes.length} seleccionados`, `${n} of ${boxes.length} selected`);
  button.disabled = n === 0;
  button.textContent = n === 1 ? t("Descargar 1 vídeo", "Download 1 video") : t(`Descargar ${n} vídeos`, `Download ${n} videos`);
}

const format = () => document.querySelector<HTMLInputElement>("[name=format]:checked")!.value;
const isVideo = () => ["mp4", "mkv"].includes(format());

function refreshOptions() {
  const f = format(), video = isVideo();
  const q = $<HTMLSelectElement>("quality");
  let opts: [string, string][] = [["", t("La mejor", "Best")]];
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
  const clip = $("clip").checked;
  if ($("clip-fields").hidden === clip) {
    $("clip-fields").hidden = !clip;
    if (clip) strip(current?.storyboard, current?.items[0].duration ?? 0);
  }
  $("chapters").disabled = $("sponsor").disabled = clip;
  $("normalize-toggle").hidden = f !== "mp3" && f !== "ogg";
  const high = !q.value || Number(q.value) > 1080;
  $("hint").textContent = {
    mp4: high ? t("Más de 1080p: algunos televisores y editores antiguos no lo abren.", "Above 1080p: some older TVs and editors can't open it.") : t("Se abre en cualquier sitio.", "Opens anywhere."),
    mkv: t("La mejor imagen posible, para verlo en el ordenador.", "The best possible picture, for watching on your computer."),
    mp3: t("Suena en todas partes.", "Plays everywhere."),
    m4a: t("El audio original, sin reconvertir si el sitio lo ofrece. Ideal en iPhone.", "The original audio, not re-encoded if the site offers it. Ideal for iPhone."),
    ogg: t("Formato libre, útil para juegos y edición.", "Open format, handy for games and editing."),
    opus: t("El que mejor suena ocupando menos.", "The best sound for the smallest size."),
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
  const t = e.target === $("from") ? a : b;
  peek(Math.min(t, max - 1), t / max);
}

type Clip = { start: number; end: number | null; exact: boolean };

function options(clip: Clip | null = null) {
  const q = $("quality-field").hidden ? "" : $<HTMLSelectElement>("quality").value;
  const subs = $<HTMLSelectElement>("subs").value;
  return {
    format: format(),
    height: isVideo() && q ? Number(q) : null,
    bitrate: !isVideo() && q ? Number(q) : null,
    metadata: $("metadata").checked,
    subs: isVideo() && subs ? subs.split(",") : [],
    clip,
    lang,
    chapters: !clip && !$("chapters-toggle").hidden && $("chapters").checked,
    sponsor: !clip && $("sponsor").checked,
    normalize: !$("normalize-toggle").hidden && $("normalize").checked,
  };
}

async function download() {
  if (!current) return;
  const items = current.isList ? current.items.filter((_, i) => boxes[i].checked) : current.items;
  let clip: Clip | null = null;
  if (!current.isList && $("clip").checked) {
    const start = seconds($("start").value) ?? 0, end = seconds($("end").value);
    const len = current.items[0].duration;
    if (Number.isNaN(start) || Number.isNaN(end)) return notice(t("Escribe los tiempos como 1:23 o 1:02:03.", "Write times like 1:23 or 1:02:03."));
    if (end != null && end <= start) return notice("El fin del fragmento debe ser posterior al inicio.");
    if (len && start >= len) return notice(t(`El vídeo solo dura ${clock(len)}.`, `The video is only ${clock(len)} long.`));
    clip = { start, end, exact: $("exact").checked };
  }
  const pic = $("summary").querySelector<HTMLElement>(".cover");
  if (pic) pickup = pic.getBoundingClientRect();
  try {
    await invoke("add", { items, options: options(clip), dir: prefs.dir, folder: (current.isList && current.title) || null });
    notice();
    $("panel").hidden = true;
    tempted = false;
    $("url").value = "";
    if (!android) $("url").focus();
    refresh();
  } catch (e) {
    pickup = null;
    notice(String(e));
  }
}

// ---------- Cola ----------

type Row = { li: HTMLLIElement; pic: HTMLElement; status: HTMLElement; pct: HTMLElement; actions: HTMLElement; last?: Status };
const rows = new Map<number, Row>();
const jobs = new Map<number, Job>();
/** Dónde estaba la portada de la ficha al pulsar Descargar: de ahí la coge la urraca. */
let pickup: DOMRect | null = null;

function describe(j: Job) {
  switch (j.status) {
    case "queued": return t("Esperando turno", "Waiting its turn");
    case "running":
      if (j.bytes == null) return t("Preparando", "Getting ready");
      return [j.fraction == null && size(j.bytes), j.speed && `${size(j.speed)}/s`, j.eta != null && t(`quedan ${clock(j.eta)}`, `${clock(j.eta)} left`)].filter(Boolean).join(" · ") || t("Descargando", "Downloading");
    case "processing": return t("Montando el archivo final", "Putting the final file together");
    case "paused": return t("En pausa", "Paused");
    case "error": return j.error ? tr(j.error) : t("Ha fallado", "Failed");
    default: return [size(j.bytes), j.warning && tr(j.warning)].filter(Boolean).join(" · ");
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
  const li = el("li"), open = el("button", "open"), pic = cover(j.thumbnail), glyph = el("div", "play"), actions = el("div", "actions");
  li.dataset.id = String(j.id);
  li.dataset.kind = isAudio(j) ? "audio" : "video";
  glyph.innerHTML = '<svg viewBox="0 0 100 100" aria-hidden="true"><path d="M30 22v56l48-28Z" fill="#ffc83d" stroke="#ffc83d" stroke-width="12" stroke-linejoin="round"/></svg>';
  pic.append(glyph);
  open.type = "button";
  open.title = j.title;
  open.setAttribute("aria-label", t(`Reproducir: ${j.title}`, `Play: ${j.title}`));
  open.onclick = () => play(j);
  open.append(pic, el("div", "name", j.title));
  actions.append(action(j, t("Ver carpeta", "Show in folder"), "reveal", "quiet"), action(j, t("Quitar", "Remove"), "remove", "quiet"));
  li.append(open, el("div", "status", `${trLabel(j.label)} · ${describe(j)}`), actions);
  $("tiles").prepend(li);
  sift();
  return pic;
}

function isAudio(j: Job) {
  return /^(MP3|M4A|OGG|OPUS)/.test(j.label);
}

/** Aplica la búsqueda y el filtro del nido. */
function sift() {
  const t = $("nest-search").value.trim().toLowerCase();
  const kind = document.querySelector<HTMLInputElement>("[name=kind]:checked")!.value;
  let n = 0;
  for (const li of document.querySelectorAll<HTMLElement>("#tiles > li")) {
    const name = jobs.get(Number(li.dataset.id))?.title.toLowerCase() ?? "";
    li.hidden = !((!kind || li.dataset.kind === kind) && name.includes(t));
    if (!li.hidden) n++;
  }
  $("nest-empty").hidden = n > 0;
}

async function play(j: Job) {
  stop();
  // Una carpeta de capítulos se abre en el explorador.
  if (j.label.includes("capítulos") && !/\.\w{3,4}$/.test(j.file ?? "")) return external(j);
  try {
    const src = convertFileSrc(await invoke<string>("play", { id: j.id }));
    const media = $<HTMLMediaElement & HTMLElement>(isAudio(j) ? "audio" : "video");
    // Si el motor web no sabe leer el formato, que lo abra el programa de siempre.
    media.onerror = () => {
      if (!media.getAttribute("src")) return;
      stop();
      external(j);
    };
    media.src = src;
    if (isAudio(j)) {
      $("dock-title").textContent = j.title;
      $("dock-cover").replaceChildren(cover(j.thumbnail));
      $("dock").hidden = false;
    } else {
      $("cinema-title").textContent = j.title;
      $<HTMLDialogElement>("cinema").showModal();
    }
    await media.play().catch(() => {});
  } catch (e) {
    notice(String(e));
  }
}

function external(j: Job) {
  invoke("open", { id: j.id }).catch((e) => notice(String(e)));
}

function stop() {
  for (const id of ["audio", "video"]) {
    const m = $<HTMLMediaElement>(id);
    m.pause();
    m.removeAttribute("src");
    m.load();
  }
  $("dock").hidden = true;
  $<HTMLDialogElement>("cinema").close();
}

// ---------- Listas que se siguen ----------

type Follow = { id: number; url: string; title: string; thumbnail?: string; auto: boolean; fresh: number; error?: string };
let following: Follow[] = [];

async function follow(b: HTMLButtonElement) {
  b.disabled = true;
  try {
    await invoke("follow", { url: source, title: current!.title, items: current!.items, options: options(), dir: prefs.dir });
    b.textContent = t("Ya la sigues", "Following");
  } catch (e) {
    b.disabled = false;
    notice(String(e));
  }
}

function renderFollows(list: Follow[], quiet = false) {
  const before = new Map(following.map((f) => [f.id, f.fresh]));
  following = list;
  for (const f of list) {
    const more = f.fresh - (before.get(f.id) ?? 0);
    if (!quiet && !f.auto && more > 0) tell(f.title, more === 1 ? t("Hay un vídeo nuevo", "There's a new video") : t(`Hay ${more} vídeos nuevos`, `There are ${more} new videos`));
  }
  $("follows").replaceChildren(...list.map((f) => {
    const li = el("li"), info = el("div", "info"), side = el("div", "actions");
    const label = el("label", "check"), box = el("input");
    const call = (cmd: string, args = {}) => invoke(cmd, { id: f.id, ...args }).catch((e) => notice(String(e)));
    const news = f.fresh === 1 ? t("1 vídeo nuevo", "1 new video") : f.fresh ? t(`${f.fresh} vídeos nuevos`, `${f.fresh} new videos`) : t("Al día", "Up to date");
    box.type = "checkbox";
    box.checked = f.auto;
    box.onchange = () => call("follow_auto", { auto: box.checked });
    label.append(box, t("Traer lo nuevo sin preguntar", "Fetch new videos without asking"));
    info.append(el("div", "name", f.title), el("div", "status", f.error ? tr(f.error) : news), label);
    if (f.fresh) {
      const b = el("button", "", f.fresh === 1 ? t("Traerlo", "Fetch it") : t(`Traer los ${f.fresh}`, `Fetch all ${f.fresh}`));
      b.onclick = () => call("follow_fetch");
      side.append(b);
    }
    const out = el("button", "quiet", t("Dejar de seguir", "Unfollow"));
    out.setAttribute("aria-label", t(`Dejar de seguir: ${f.title}`, `Unfollow: ${f.title}`));
    out.onclick = () => call("unfollow");
    side.append(out);
    li.append(cover(f.thumbnail), info, side);
    return li;
  }));
  refresh();
}

// ---------- Avisos ----------

const BUSY: Status[] = ["running", "processing", "queued"];
const busy = () => [...jobs.values()].filter((j) => BUSY.includes(j.status));

function tell(title: string, body: string) {
  if (prefs.notify ?? true) invoke("notify", { title, body });
}

let batch = { done: 0, failed: 0, last: "" };
/** Un solo aviso cuando se vacía la cola, no uno por archivo. */
function settle() {
  if (busy().length || !(batch.done + batch.failed)) return;
  const { done, failed, last } = batch;
  batch = { done: 0, failed: 0, last: "" };
  const ok = done === 1 ? last : t(`${done} descargas terminadas`, `${done} downloads finished`);
  const bad = failed === 1 ? t("1 ha fallado", "1 failed") : t(`${failed} han fallado`, `${failed} failed`);
  tell(done ? t("Todo en el nido", "All in the nest") : t("Algo se me ha caído", "I dropped something"), [done && ok, failed && bad].filter(Boolean).join(" · "));
}

let barTimer = 0, barLast = "";
function taskbar() {
  if (barTimer) return;
  barTimer = window.setTimeout(() => {
    barTimer = 0;
    const now = busy(), has = (s: Status) => [...jobs.values()].some((j) => j.status === s);
    const sum = now.reduce((a, j) => a + (j.status === "processing" ? 1 : j.fraction ?? 0), 0);
    const state = now.length ? (sum ? "normal" : "busy") : has("error") ? "error" : has("paused") ? "paused" : "none";
    const progress = now.length ? Math.round((sum / now.length) * 100) : 100;
    if (barLast !== (barLast = state + progress)) invoke("taskbar", { state, progress });
  }, 400);
}

function render(j: Job) {
  const before = jobs.get(j.id)?.status;
  let r = rows.get(j.id);
  jobs.set(j.id, j);
  taskbar();
  if (before && before !== j.status) {
    if (j.status === "done") batch = { ...batch, done: batch.done + 1, last: j.title };
    if (j.status === "error") {
      batch.failed++;
      fright();
    }
    settle();
  }
  if (j.status === "cancelled" || j.status === "done") {
    const from = r?.pic.getBoundingClientRect();
    r?.li.remove();
    rows.delete(j.id);
    if (j.status === "done") {
      const pic = tile(j);
      refresh();
      if (before) {
        // Primero la lleva al nido y luego lo celebra.
        if (from) carry(j.thumbnail, from, pic).then(cheer);
        else cheer();
      }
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
    if (pickup) {
      const from = pickup;
      pickup = null;
      $("flying").hidden = false;
      carry(j.thumbnail, from, r.pic, false);
    }
  }
  const started = j.bytes != null;
  const blind = j.status === "processing" || (j.status === "running" && started && j.fraction == null);
  const shown = j.status === "processing" ? 1 : blind ? 1 : j.fraction ?? 0;
  r.pic.classList.toggle("unknown", blind);
  const colour = r.pic.querySelector<HTMLElement>(".colour");
  if (colour) colour.style.clipPath = `inset(0 ${(1 - shown) * 100}% 0 0)`;
  r.pct.textContent = j.fraction != null && ["running", "paused"].includes(j.status) ? percent(j.fraction) : "";
  r.status.textContent = `${trLabel(j.label)} · ${describe(j)}`;
  if (r.last === j.status) return;

  r.last = j.status;
  r.li.dataset.status = j.status;
  const pause = () => action(j, t("Pausar", "Pause"), "pause"), cancel = () => action(j, t("Cancelar", "Cancel"), "remove", "quiet");
  r.actions.replaceChildren(...{
    queued: () => [pause(), cancel()],
    running: () => [pause(), cancel()],
    processing: () => [cancel()],
    paused: () => [action(j, t("Reanudar", "Resume"), "resume"), cancel()],
    error: () => [action(j, t("Reintentar", "Retry"), "resume"), action(j, t("Quitar", "Remove"), "remove", "quiet")],
  }[j.status]());
  refresh();
}

// ---------- La urraca ----------

let asleep = false, tempted = false;

/** Lo que dice y cómo está la urraca: resume siempre el estado de la app. */
function voice(): [string, Mood] {
  const n = (...s: Status[]) => [...jobs.values()].filter((j) => s.includes(j.status)).length;
  const busy = n("running", "processing", "queued");
  if (document.body.classList.contains("dropping")) return [t("¡Suéltalo aquí!", "Drop it here!"), "catching"];
  if (searching) return [t("A ver qué es esto…", "Let's see what this is…"), "searching"];
  if (!$("panel").hidden) return [current?.isList ? t("¿Cuáles nos llevamos?", "Which ones are we grabbing?") : t("¿Cómo lo quieres?", "How would you like it?"), tempted ? "eager" : "curious"];
  if (busy) return [busy === 1 ? t("Voy a por ello", "I'm on it") : t(`Voy a por ${busy} cosas`, `Off to fetch ${busy} things`), "working"];
  if (n("error")) return [t("Algo se me ha caído", "I dropped something"), "sad"];
  if (n("paused")) return [t("Aquí espero", "I'll wait here"), "waiting"];
  return [tr("¿Qué nos llevamos hoy?"), "idle"];
}

function refresh() {
  const [text, mood] = voice();
  feel(asleep ? "asleep" : mood);
  if ($("voice").textContent !== text) {
    $("voice").textContent = text;
    say();
  }
  const done = [...jobs.values()].some((j) => j.status === "done");
  $("flying").hidden = rows.size === 0;
  $("nest").hidden = !done;
  document.body.classList.toggle("rest", $("panel").hidden && jobs.size === 0 && following.length === 0);
  $("following").hidden = following.length === 0;
}

// Se duerme tras un minuto sin que nadie toque nada; cualquier gesto la despierta.
let nap = 0;
function wake() {
  if (asleep) {
    asleep = false;
    refresh();
    gesture("stretch");
  }
  clearTimeout(nap);
  nap = window.setTimeout(() => {
    if (searching || busy().length) return wake();
    asleep = true;
    refresh();
  }, 60_000);
}
for (const e of ["pointermove", "pointerdown", "keydown", "wheel", "focus"]) addEventListener(e, wake, { passive: true });

// Se le van los ojos detrás de lo que escribes y se prepara al acercarte a Descargar.
$("url").addEventListener("input", () => {
  const b = $("url").getBoundingClientRect();
  watch(b.left + Math.min(b.width, 30 + $("url").value.length * 10), b.top + b.height / 2);
});
for (const [e, on] of [["pointerenter", true], ["pointerleave", false]] as const) {
  $("download").addEventListener(e, () => { tempted = on; refresh(); });
}

// ---------- Arranque ----------

function showDir() {
  const dir = prefs.dir && folderName(prefs.dir);
  $("dir").textContent = dir ? t(`Guardar en ${dir}`, `Save to ${dir}`) : t("Elige una carpeta", "Choose a folder");
}

/** En el móvil sobra "/storage/emulated/0/", que es el almacenamiento interno. */
function folderName(dir: string) {
  if (!android) return dir;
  const name = dir.replace(/^\/storage\/emulated\/\d+\/?/, "");
  return name === "Download" ? tr("Descargas") : name || t("Almacenamiento interno", "Internal storage");
}

function saveTo(dir: string) {
  save("dir", dir);
  showDir();
  $<HTMLDialogElement>("where").close();
}

async function showVersion() {
  const v = await invoke<string>("engine_version");
  $("engine").textContent = `${tr("Actualizar motor")} (${v})`;
}

$("search").onsubmit = (e) => {
  e.preventDefault();
  if (!take($("url").value)) search($("url").value);
};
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
for (const id of ["metadata", "subs", "sponsor", "normalize"]) {
  const c = $(id), key = id === "subs" ? "value" : "checked";
  if (prefs[id] != null) (c as any)[key] = prefs[id];
  c.onchange = () => save(id, c[key]);
}
$("max").value = prefs.max ?? "3";
$("max").onchange = () => { save("max", $("max").value); invoke("set_max", { max: Number($("max").value) }); };
$("lang").value = prefs.lang ?? "";
// Las descargas siguen en el motor: recargar la página basta para repintarlo todo.
$("lang").onchange = () => { save("lang", $("lang").value); location.reload(); };
async function pickDir() {
  try {
    const d = await invoke<string | null>("pick_dir");
    if (!d) return;
    if (!android || (await invoke<boolean>("can_write", { dir: d }))) return saveTo(d);
    wanted = d;
    $("where-text").textContent = t(
      `Para guardar en ${folderName(d)}, Android pide que des a la app acceso a todos los archivos. En Descargas y Documentos no hace falta.`,
      `To save to ${folderName(d)}, Android needs you to give the app access to all files. Downloads and Documents don't need it.`);
    whereAsks(true);
  } catch (e) {
    $<HTMLDialogElement>("where").close();
    notice(String(e));
  }
}
/** Carpeta elegida que espera el permiso de Android. */
let wanted = "";
function whereAsks(on: boolean) {
  $("where-ask").hidden = !on;
  $("where-choose").hidden = on;
}
// El selector de Android no deja elegir Descargas: se ofrece aparte.
$("dir").onclick = () => {
  if (!android) return pickDir();
  whereAsks(false);
  $<HTMLDialogElement>("where").showModal();
};
$("where-close").onclick = () => $<HTMLDialogElement>("where").close();
$("where-default").onclick = async () => saveTo(await invoke<string>("default_dir"));
$("where-pick").onclick = $("where-back").onclick = pickDir;
$("where-allow").onclick = async () => {
  await invoke("allow_storage").catch((e) => notice(String(e)));
  if (await invoke<boolean>("can_write", { dir: wanted })) saveTo(wanted);
};
$("engine").onclick = async () => {
  const b = $<HTMLButtonElement>("engine");
  b.disabled = true;
  notice();
  b.textContent = t("Actualizando…", "Updating…");
  try {
    await invoke<string>("update_engine");
  } catch (e) {
    notice(String(e));
  }
  await showVersion().catch(() => (b.textContent = tr("Actualizar motor")));
  b.disabled = false;
  if ($("notice").hidden) {
    b.textContent = t("Motor al día", "Engine up to date");
    setTimeout(showVersion, 2500);
  }
};
// Ctrl+V en cualquier parte busca directamente el enlace.
document.addEventListener("paste", (e) => {
  const text = e.clipboardData?.getData("text").trim() ?? "";
  const inOther = e.target instanceof HTMLInputElement && e.target.id !== "url";
  if (!inOther && /^https?:\/\//i.test(text) && take(text)) e.preventDefault();
});

// Soltar enlaces del navegador, uno o varios.
function dropping(on: boolean) {
  if (document.body.classList.contains("dropping") === on) return;
  document.body.classList.toggle("dropping", on);
  refresh();
}
document.addEventListener("dragover", (e) => { e.preventDefault(); dropping(true); watch(e.clientX, e.clientY); });
document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) dropping(false); });
document.addEventListener("drop", (e) => {
  e.preventDefault();
  dropping(false);
  gesture("gulp");
  const d = e.dataTransfer!;
  if (!take(d.getData("text/uri-list") || d.getData("text/plain"))) notice(t("Eso no es un enlace. Arrástralo desde el navegador.", "That's not a link. Drag it from your browser."));
});

// Enlaces que llegan de la extensión.
async function inbox() {
  const link = await invoke<string | null>("take_link");
  if (link) search(link);
}

// Enlace recién copiado: se ofrece, no se busca solo.
let offered = "";
async function sniff() {
  if (!prefs.clipboard) return;
  const link = await invoke<string | null>("clipboard_link");
  if (!link || link === offered || link === $("url").value) return;
  offered = link;
  $("copied-text").textContent = link;
  $("copied").hidden = false;
}
addEventListener("focus", sniff);
$("copied-go").onclick = () => { $("copied").hidden = true; search(offered); };
$("copied-no").onclick = () => { $("copied").hidden = true; };

// Nido, reproductor y ajustes.
$("nest-search").oninput = sift;
document.querySelectorAll<HTMLInputElement>("[name=kind]").forEach((r) => (r.onchange = sift));
$("dock-close").onclick = $("cinema-close").onclick = stop;
$("cinema").addEventListener("cancel", stop);
$("check").onclick = async () => {
  const b = $<HTMLButtonElement>("check");
  b.disabled = true;
  b.textContent = t("Mirando…", "Checking…");
  await invoke("follow_check").catch((e) => notice(String(e)));
  b.disabled = false;
  b.textContent = tr("Mirar ahora");
};
$("settings-open").onclick = () => $<HTMLDialogElement>("settings").showModal();
$("settings-close").onclick = () => $<HTMLDialogElement>("settings").close();
$("extension").onclick = () => invoke("extension_folder").catch((e) => notice(String(e)));
if (android) {
  $("extension").closest<HTMLElement>(".set")!.hidden = true; // Es para el navegador del ordenador.
  $("tip-keys").hidden = true;

  // El botón Atrás cierra lo que haya abierto. Con nada abierto no se escucha, y Android sale de la app.
  const back = () => {
    const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");
    if (!dialog) $("close").click();
    else if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
  };
  let listening: ReturnType<typeof onBackButtonPress> | undefined;
  const opened = new MutationObserver(() => {
    const open = !!document.querySelector("dialog[open], #panel:not([hidden])");
    if (open === !!listening) return;
    if (open) listening = onBackButtonPress(back);
    else {
      listening?.then((l) => l.unregister());
      listening = undefined;
    }
  });
  for (const e of document.querySelectorAll("dialog, #panel")) opened.observe(e, { attributeFilter: ["open", "hidden"] });
}
for (const [id, start] of [["clipboard", false], ["notify", true]] as const) {
  $(id).checked = prefs[id] ?? start;
  $(id).onchange = () => save(id, $(id).checked);
}
for (const id of ["from", "to"]) $(id).onchange = () => { $("peek").hidden = true; };
wake();

await listen<Job>("job", (e) => render(e.payload));
await listen<Follow[]>("follows", (e) => renderFollows(e.payload));
await listen("link", inbox);
(await invoke<Job[]>("jobs")).forEach(render);
renderFollows(await invoke<Follow[]>("follows"), true);
refresh();
invoke("set_max", { max: Number($("max").value) });
prefs.dir ??= await invoke<string | null>("default_dir");
showDir();
showVersion().catch((e) => notice(String(e)));

// ---------- Versiones nuevas ----------

function offerUpdate(version: string) {
  if ($<HTMLButtonElement>("update-go").disabled) return;
  $("update-text").textContent = t(`Hay una versión nueva de GZ Downloader: la ${version}.`, `A new version of GZ Downloader is available: ${version}.`);
  $("update").hidden = false;
}

async function checkUpdate() {
  // Sin internet o sin GitHub no pasa nada: se vuelve a mirar más tarde.
  const version = await invoke<string | null>("check_update").catch(() => null);
  if (version) offerUpdate(version);
}

getVersion().then((v) => ($("app-version").textContent = `GZ Downloader ${v}`)).catch(() => {});
$("app-check").onclick = async () => {
  if (android) return invoke("install_update").catch((e) => notice(String(e))); // Abre la web de descargas.
  const b = $<HTMLButtonElement>("app-check");
  b.disabled = true;
  b.textContent = t("Buscando…", "Checking…");
  notice();
  try {
    const version = await invoke<string | null>("check_update");
    if (version) {
      $<HTMLDialogElement>("settings").close();
      offerUpdate(version);
      b.textContent = tr("Buscar actualizaciones");
    } else {
      b.textContent = t("Ya tienes la última", "You're up to date");
      setTimeout(() => (b.textContent = tr("Buscar actualizaciones")), 2500);
    }
  } catch (e) {
    notice(t(`No se pudo comprobar si hay versión nueva: ${e}`, `Couldn't check for a new version: ${e}`));
    b.textContent = tr("Buscar actualizaciones");
  }
  b.disabled = false;
};

$("update-go").onclick = async () => {
  const b = $<HTMLButtonElement>("update-go"), text = $("update-text").textContent!;
  b.disabled = true;
  $("update-text").textContent = t("Descargando la versión nueva…", "Downloading the new version…");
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
    ? `${t("Descargando la versión nueva", "Downloading the new version")}: ${percent(e.payload)}`
    : t("Instalando. GZ Downloader se cerrará y volverá a abrirse.", "Installing. GZ Downloader will close and reopen.");
});
inbox();
sniff();
checkUpdate();
setInterval(checkUpdate, 6 * 3600 * 1000);
