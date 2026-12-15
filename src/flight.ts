import { $, el } from "./dom";

const calm = matchMedia("(prefers-reduced-motion: reduce)");
let flying = false;
type Point = { x: number; y: number };

/**
 * La urraca deja su percha, coge la portada de la fila y la lleva al nido.
 * Si ya está volando, la ventana no se ve o se pide menos movimiento, la portada aparece sin más.
 */
export async function carry(src: string | undefined, from: DOMRect, target: HTMLElement) {
  if (!src || flying || calm.matches || document.hidden || !from.width) return;
  flying = true;
  const perch = $<HTMLElement>("bird");
  const layer = el("div", "flight"), load = el("img"), bird = perch.cloneNode(true) as Element;
  bird.removeAttribute("id");
  bird.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
  load.src = src;
  load.hidden = true;
  layer.append(load, bird);
  document.body.append(layer);
  target.style.visibility = "hidden";
  perch.style.visibility = "hidden";

  // El origen de la capa es la esquina de la portada; nunca sale de la ventana.
  const at = (r: DOMRect): Point => ({ x: r.left, y: Math.min(Math.max(r.top, 90), innerHeight - 120) });
  const leg = (a: Point, b: Point, ms: number) => {
    bird.classList.toggle("left", b.x < a.x - 20);
    const t = (x: number, y: number) => `translate(${x}px, ${y}px)`;
    return layer.animate(
      [
        { transform: t(a.x, a.y), easing: "cubic-bezier(0.3, 0, 0.6, 1)" },
        { transform: t((a.x + b.x) / 2, Math.min(a.y, b.y) - 50), easing: "cubic-bezier(0.3, 0, 0.3, 1)" },
        { transform: t(b.x, b.y) },
      ],
      { duration: ms, fill: "forwards" },
    ).finished;
  };
  const home = perch.getBoundingClientRect();
  const start = { x: home.left - 18, y: home.top + 84 };
  try {
    await leg(start, at(from), 380);
    load.hidden = false;
    const nest = at(target.getBoundingClientRect());
    await leg(at(from), nest, 620);
    load.hidden = true;
    target.style.visibility = "";
    await leg(nest, start, 420);
  } finally {
    target.style.visibility = "";
    perch.style.visibility = "";
    layer.remove();
    flying = false;
  }
}

/** Se duerme tras un minuto sin que nadie toque nada; cualquier gesto la despierta. */
export function naps(busy: () => boolean) {
  let timer = 0;
  const wake = () => {
    document.body.classList.remove("asleep");
    clearTimeout(timer);
    timer = window.setTimeout(() => (busy() ? wake() : document.body.classList.add("asleep")), 60_000);
  };
  for (const e of ["pointermove", "pointerdown", "keydown", "wheel", "focus"]) addEventListener(e, wake, { passive: true });
  wake();
}
