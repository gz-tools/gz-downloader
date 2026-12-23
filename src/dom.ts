import { lang } from "./i18n";

export const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** Portada en dos capas: gris debajo y color encima, que se descubre al descargar. */
export function cover(src?: string, layers = ["colour"]) {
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

export function clock(s?: number | null) {
  if (s == null) return "";
  s = Math.round(s);
  const p = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return h ? `${h}:${p(m)}:${p(s % 60)}` : `${m}:${p(s % 60)}`;
}

export function size(b?: number | null) {
  if (b == null) return "";
  const n = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
  return b >= 1e9 ? `${n.format(b / 1e9)} GB` : b >= 1e6 ? `${n.format(b / 1e6)} MB` : `${n.format(b / 1e3)} kB`;
}

/** "83", "1:23" o "1:02:03" a segundos. Vacío = null; inválido = NaN. */
export function seconds(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!t) return null;
  if (!/^(\d+:){0,2}\d+(\.\d+)?$/.test(t)) return NaN;
  return t.split(":").reduce((a, x) => a * 60 + Number(x), 0);
}

