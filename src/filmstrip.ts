import { $ } from "./dom";

export type Storyboard = { sheets: string[]; rows: number; columns: number; width: number; height: number; fps: number };

const sheets = new Map<string, Promise<HTMLImageElement>>();
let board: Storyboard | undefined;
let turn = 0;

function sheet(url: string) {
  let p = sheets.get(url);
  if (!p) {
    p = new Promise((ok, no) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = no;
      i.src = url;
    });
    p.catch(() => sheets.delete(url));
    sheets.set(url, p);
  }
  return p;
}

async function frame(b: Storyboard, time: number, canvas: HTMLCanvasElement, x: number, w: number, fresh = () => true) {
  const each = b.rows * b.columns;
  const n = Math.min(Math.floor(time * b.fps), b.sheets.length * each - 1);
  const img = await sheet(b.sheets[Math.floor(n / each)]);
  if (!fresh()) return;
  const col = n % b.columns, row = Math.floor((n % each) / b.columns);
  // Recorte centrado para llenar el hueco sin deformar.
  const h = canvas.height, scale = Math.max(w / b.width, h / b.height);
  const sw = w / scale, sh = h / scale;
  canvas.getContext("2d")!.drawImage(
    img, col * b.width + (b.width - sw) / 2, row * b.height + (b.height - sh) / 2, sw, sh, x, 0, w, h,
  );
}

/** Pinta la tira de fotogramas bajo la línea de tiempo. Sin ella, el recorte funciona igual. */
export function strip(b: Storyboard | undefined, seconds: number) {
  board = b;
  const mine = ++turn, c = $<HTMLCanvasElement>("film");
  $("range").classList.toggle("filmed", !!b && seconds > 0);
  $("peek").hidden = true;
  if (!b || !seconds) return;
  c.width = Math.round(c.clientWidth * devicePixelRatio);
  c.height = Math.round(c.clientHeight * devicePixelRatio);
  if (!c.width) return;
  const count = 8, w = c.width / count;
  for (let i = 0; i < count; i++) {
    frame(b, ((i + 0.5) / count) * seconds, c, i * w, w, () => mine === turn).catch(() => {});
  }
}

let peeks = 0;
/** Fotograma del punto que se está arrastrando. */
export function peek(time: number, fraction: number) {
  if (!board) return;
  const c = $<HTMLCanvasElement>("peek"), mine = ++peeks;
  c.hidden = false;
  c.style.left = `clamp(0px, calc(${fraction * 100}% - 80px), calc(100% - 160px))`;
  frame(board, time, c, 0, c.width, () => mine === peeks).catch(() => (c.hidden = true));
}
