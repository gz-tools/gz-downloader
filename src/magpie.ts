import { $, el } from "./dom";
import { BIRD, BOX, FAN, JOINT } from "./plumage";

/**
 * La urraca: un solo personaje para toda la app. Se posa en el buscador (#bird solo marca el sitio),
 * vuela por encima de todo y cambia de humor. Cada articulación es un muelle que persigue la postura
 * del momento, así que cualquier cambio parte de donde estaba y nunca hay saltos.
 */

export type Mood = "idle" | "searching" | "curious" | "eager" | "catching" | "working" | "sad" | "waiting" | "asleep";

const REST = {
  pitch: 0, squash: 1, lean: 0, head: 0, beak: 0, wing: 0, open: 0, amp: 0, tail: 0, fan: 0, tuck: 0,
  lid: 0, tilt: 0, eye: 1, joy: 0, goggles: 0, lift: 0, tap: 0,
};
type Pose = typeof REST;
type Part = Partial<Pose>;
const JOINTS = Object.keys(REST) as (keyof Pose)[];
/** Rigidez y freno. Lo que no está aquí usa el muelle normal, con algo de rebote. */
const SPRING: Part = { lid: 900, joy: 900, beak: 700, amp: 120, goggles: 260, squash: 420, lean: 300, head: 280 };

const FLY: Part = { pitch: 20, head: -16, wing: 34, open: 1, amp: 66, tail: -4, fan: 1, tuck: 1, eye: 1.08 };
const HOVER: Part = { lift: 34, wing: 42, open: 0.92, amp: 44, fan: 0.7, tuck: 0.8, tail: -10, lean: 4 };

/** Postura de cada humor; `t` son segundos, para lo que se repite. */
const MOODS: Record<Mood, (t: number) => Part> = {
  idle: () => ({}),
  // Picotea el buscador hasta dar con el enlace.
  searching: (t) => (t % 0.72 < 0.17
    ? { lean: 50, head: 24, tail: 34, fan: 0.6, beak: 0 }
    : { lean: 20, head: 6, tail: 10, fan: 0.3, beak: 5, eye: 1.12 }),
  curious: (t) => ({ lean: 11, head: t % 5 < 2.6 ? 16 : -9, tail: 8 + (t % 5 < 0.25 ? 22 : 0), eye: 1.1 }),
  eager: (t) => ({ lean: 15, squash: 0.92, wing: 14 + Math.sin(t * 26) * 8, open: 0.32, fan: 0.6, tail: 24, beak: 9, eye: 1.16 }),
  catching: (t) => ({ lean: -9, head: -14, wing: 76 + Math.sin(t * 13) * 12, open: 1, fan: 1, beak: 30, eye: 1.22, tail: 8 }),
  // Ratos de vuelo con las gafas puestas y ratos de descanso, para no marear en descargas largas.
  working: (t) => (t % 9 < 4.2 ? { ...HOVER, goggles: 1 } : { goggles: 1, lean: 5, head: 9 }),
  sad: () => ({ lean: 9, head: 30, wing: -13, tail: -15, lid: 0.42, tilt: 17, squash: 0.95 }),
  waiting: (t) => ({ head: -7, lid: 0.22, tap: t % 2.6 < 1 && t % 0.3 < 0.15 ? 1 : 0 }),
  asleep: () => ({ head: 26, lean: 5, lid: 1, squash: 0.9, tail: -9, wing: -4 }),
};

/** Gestos sueltos: posturas con el instante en que empiezan; el último instante es el final. */
type Act = [number, Part][];
const ACTS = {
  land: [[0, { squash: 0.8, wing: 72, open: 0.9, fan: 1, tail: 20 }], [0.13, { wing: 40, open: 0.5, fan: 0.5 }], [0.32, {}], [0.5, {}]],
  crouch: [[0, { squash: 0.76, lean: 14, wing: 22, open: 0.35, tail: 20 }], [0.15, {}]],
  caw: [[0, { beak: 26, head: -13, lean: -5, tail: -10 }], [0.15, { beak: 5 }], [0.26, { beak: 26, head: -13, lean: -5 }], [0.42, {}]],
  say: [[0, { beak: 13, head: -5 }], [0.09, {}], [0.18, { beak: 15, head: -5 }], [0.28, {}], [0.36, { beak: 9 }], [0.44, {}]],
  cheer: [
    [0, { squash: 0.8, joy: 1, lid: 1 }],
    [0.12, { lift: 92, squash: 1.1, wing: 96, open: 1, fan: 1, beak: 26, tuck: 0.6, joy: 1, lid: 1 }],
    [0.36, { squash: 0.84, wing: 24, open: 0.8, fan: 1, joy: 1, lid: 1 }],
    [0.54, { lift: 70, squash: 1.08, wing: 96, open: 1, fan: 1, beak: 26, tuck: 0.6, joy: 1, lid: 1 }],
    [0.78, { joy: 1, lid: 1, wing: 10, open: 0.3 }], [1.3, {}],
  ],
  fright: [
    [0, { lift: 64, squash: 1.12, wing: 96, open: 1, fan: 1, eye: 1.36, beak: 32, head: -22, tuck: 0.4 }],
    [0.3, { squash: 0.85, wing: 60, open: 0.9, eye: 1.3, beak: 14 }], [0.55, { eye: 1.2, lean: -6 }], [0.95, {}],
  ],
  gulp: [[0, { beak: 34, lean: 14, open: 0.8, wing: 60 }], [0.12, { beak: 0, lean: 8, squash: 0.9 }], [0.36, {}]],
  // Entretenimientos para cuando no hay nada que hacer.
  flick: [[0, { tail: 32, fan: 0.5 }], [0.14, { tail: -4 }], [0.28, { tail: 30, fan: 0.5 }], [0.42, {}]],
  cock: [[0, { head: -20, eye: 1.12 }], [0.9, { head: 14, eye: 1.12 }], [1.6, {}]],
  stretch: [[0, { squash: 1.05, wing: 74, open: 1, fan: 1, tail: 12, head: -9 }], [0.8, { wing: 88, open: 1, fan: 1, lid: 0.7 }], [1.2, {}]],
  preen: [[0, { head: 62, lean: 5, wing: 16, open: 0.25, lid: 0.55 }], [0.3, { head: 50, lid: 0.55, wing: 16, open: 0.25 }], [0.5, { head: 64, lid: 0.55, wing: 16, open: 0.25 }], [0.7, { head: 50, lid: 0.55 }], [0.95, {}]],
  hop: [[0, { squash: 0.86 }], [0.1, { lift: 34, squash: 1.06, wing: 26, open: 0.4, tuck: 0.4 }], [0.24, { squash: 0.9 }], [0.36, {}]],
} satisfies Record<string, Act>;
const FIDGETS = ["flick", "cock", "stretch", "preen", "hop", "flick", "caw"] as const;

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const clamp = (n: number, a: number, b: number) => Math.min(Math.max(n, a), b);
const mix = (a: number, b: number, p: number) => a + (b - a) * p;

// ---------- El cuerpo ----------

const slot = $<HTMLElement>("bird");
const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
svg.setAttribute("class", "magpie");
svg.setAttribute("aria-hidden", "true");
svg.setAttribute("viewBox", `0 0 ${BOX.w} ${BOX.h}`);
svg.innerHTML = BIRD;
document.body.append(svg);

const part = (name: string, i = 0) => svg.querySelectorAll<SVGElement>(`[data-p="${name}"]`)[i];
const parts = Object.fromEntries(
  ["root", "upper", "head", "mouth", "lower", "upperbeak", "eye", "pupil", "lid", "nap", "joy", "goggles", "near", "far", "legA", "legB"].map((n) => [n, part(n)]),
);
const plumes = [0, 1, 2].map((i) => part("plume", i));
const quills = Object.fromEntries((["near", "far"] as const).map((w) => [w, [...parts[w].querySelectorAll<SVGElement>("[data-p=feather]")]]));

const now: Pose = { ...REST }, speed = Object.fromEntries(JOINTS.map((k) => [k, 0])) as Pose;
type Spot = { x: number; y: number; s: number };
/** Centro del cuerpo en pantalla y píxeles por unidad de dibujo. `face` es -1 mirando a la izquierda. */
const at: Spot & { face: number; turn: number } = { x: 0, y: 0, s: 0.3, face: 1, turn: 1 };
const gaze = { x: 0.6, y: 0.2 };
let look: { x: number; y: number } | null = null;
let beat = 0, time = 0;

function turn([x, y]: readonly number[], [cx, cy]: readonly number[], deg: number) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
}

/** Dónde queda en pantalla un punto de la cabeza con la postura actual. */
function onScreen(p: readonly number[]) {
  const [x, y] = turn(turn(turn(p, JOINT.neck, now.head), JOINT.hip, now.lean), JOINT.centre, now.pitch);
  return { x: at.x + (x - JOINT.centre[0]) * at.s * at.face, y: at.y + (y - JOINT.centre[1] - now.lift) * at.s };
}

function draw() {
  const set = (n: string, t: string) => parts[n].setAttribute("transform", t);
  const rot = (deg: number, [x, y]: readonly number[]) => `rotate(${deg.toFixed(2)} ${x} ${y})`;
  const about = ([x, y]: readonly number[], t: string) => `translate(${x} ${y}) ${t} translate(${-x} ${-y})`;
  const [cx, cy] = JOINT.centre, flap = Math.sin(beat) * now.amp;
  const breath = Math.sin(time * (mood === "asleep" ? 1.5 : 2.4)) * (mood === "asleep" ? 0.028 : 0.012);
  const sy = now.squash + breath, bob = -Math.cos(beat) * now.amp * 0.16;

  svg.style.transform = `translate(${at.x}px, ${at.y}px) scale(${at.s * at.face}, ${at.s}) translate(${-cx}px, ${-cy}px)`;
  set("root", `translate(0 ${(-now.lift + bob).toFixed(2)}) ${rot(now.pitch, JOINT.centre)} ${about(JOINT.feet, `scale(${(1 / Math.sqrt(sy)).toFixed(4)} ${sy.toFixed(4)})`)}`);
  set("upper", rot(now.lean, JOINT.hip));
  set("head", rot(now.head, JOINT.neck));
  const open = Math.max(0, now.beak);
  set("upperbeak", rot(-open * 0.8, JOINT.jaw));
  set("lower", rot(open, JOINT.jaw));
  set("mouth", about(JOINT.jaw, `scale(1 ${Math.min(1, open / 22).toFixed(3)})`));
  set("eye", about(JOINT.eye, `scale(${now.eye.toFixed(3)})`));
  set("pupil", `translate(${(gaze.x * 11).toFixed(2)} ${(gaze.y * 11).toFixed(2)})`);
  const lid = clamp(now.lid, 0, 1);
  set("lid", `${rot(now.tilt, JOINT.eye)} translate(0 ${(lid * 62).toFixed(2)})`);
  const happy = now.joy > 0.5;
  parts.joy.style.opacity = happy ? "1" : "0";
  parts.nap.style.opacity = !happy && lid > 0.92 ? "1" : "0";
  set("goggles", `translate(0 ${((1 - now.goggles) * -84).toFixed(2)})`);
  parts.goggles.style.opacity = String(clamp(now.goggles * 2 - 0.4, 0, 1));

  for (const id of ["near", "far"] as const) {
    const deg = now.wing + flap + (id === "far" ? now.open * 14 : 0), spread = clamp(now.open, 0, 1.1);
    set(id, rot(deg, JOINT[id]));
    quills[id].forEach((q, i) => {
      const [angle, length] = FAN[i], [x, y] = JOINT[id];
      q.setAttribute("transform", `translate(${x} ${y}) rotate(${(153 + angle * spread).toFixed(2)}) scale(${(length * mix(0.5, 1.08, spread)).toFixed(3)} ${mix(0.6, 1, spread).toFixed(3)})`);
      q.style.opacity = String(clamp(spread * 5, 0, 1));
    });
  }
  plumes.forEach((p, i) => {
    const fan = [-1, 1, 0][i] * (3 + now.fan * 13);
    p.setAttribute("transform", `translate(${JOINT.tail[0]} ${JOINT.tail[1]}) rotate(${(164 + now.tail + fan).toFixed(2)}) scale(${i === 2 ? 1 : 0.9} 1)`);
  });
  const leg = `scale(1 ${mix(1, 0.6, clamp(now.tuck, 0, 1)).toFixed(3)})`;
  set("legA", `${rot(now.tuck * 58, JOINT.legA)} ${about(JOINT.legA, leg)}`);
  set("legB", `${rot(now.tuck * 52 - now.tap * 15, JOINT.legB)} ${about(JOINT.legB, leg)}`);
}

// ---------- Plumas, chispas y ronquidos ----------

const PLUMA = '<svg viewBox="0 0 40 14" width="40"><path d="M2 7C10-1 28-1 38 7 28 15 10 15 2 7Z" fill="FILL" stroke="#13211d" stroke-width="2.5"/></svg>';

function puff(kind: "feather" | "spark" | "z", n: number, x: number, y: number) {
  if (calm.matches || document.hidden) return;
  for (let i = 0; i < n; i++) {
    const p = el("i", `puff ${kind}`, kind === "z" ? "z" : "");
    const size = clamp(at.s * 1.7, 0.6, 1.3), side = n === 1 ? 0.4 : (i / (n - 1)) * 2 - 1, r = Math.random();
    if (kind === "feather") p.innerHTML = PLUMA.replace("FILL", ["#2f74ea", "#fff", "#13211d"][i % 3]);
    document.body.append(p);
    const step = (dx: number, dy: number, deg: number, k: number) => `translate(${x + dx}px, ${y + dy}px) rotate(${deg}deg) scale(${k * size})`;
    const frames: Keyframe[] = kind === "feather"
      ? [
          { transform: step(0, 0, r * 360, 0.6), opacity: 1, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
          { transform: step(side * 95, -50 - r * 60, r * 360 + 120, 1), opacity: 1, offset: 0.3, easing: "ease-in-out" },
          { transform: step(side * 95 + 34, -10, r * 360 + 60, 1), opacity: 1, offset: 0.62, easing: "ease-in-out" },
          { transform: step(side * 95 - 12, 70 + r * 50, r * 360 + 130, 1), opacity: 0 },
        ]
      : kind === "spark"
        ? [
            { transform: step(0, 0, side * 62, 0.7), opacity: 1 },
            { transform: step(side * 54, -44 + Math.abs(side) * 28, side * 62, 1), opacity: 0 },
          ]
        : [
            { transform: step(0, 0, -8, 0.7), opacity: 0 },
            { transform: step(16, -34, 8, 1.1), opacity: 1, offset: 0.35 },
            { transform: step(34, -92, -6, 1.7), opacity: 0 },
          ];
    p.animate(frames, { duration: kind === "feather" ? 1300 + r * 500 : kind === "spark" ? 360 : 2400, easing: "cubic-bezier(0.23, 1, 0.32, 1)" }).finished
      .then(() => p.remove(), () => p.remove());
  }
}

/** El buscador es su rama: cede cuando le cae el peso o un picotazo. */
function jolt(px: number) {
  if (!calm.matches) $("search").animate([{ transform: "none" }, { transform: `translateY(${px}px)`, offset: 0.25 }, { transform: "none" }], { duration: 260, easing: "ease-out" });
}

// ---------- Movimiento ----------

let mood: Mood = "idle", since = 0;
let act: { beats: Act; start: number } | null = null;
let fidget = 3, lastPeck = 0, lastZ = 0;
let flight: { from: Spot; to: () => Spot; start: number; length: number; arc: number; swell: number; ease: (t: number) => number; done: () => void } | null = null;
let hold: { img: HTMLElement; from: DOMRect; to: () => DOMRect; angle: number; spin: number; x?: number } | null = null;
let busy = false, resized = 0, blurred = 0, carried = -9;

function home(): Spot {
  const r = slot.getBoundingClientRect(), s = r.width / BOX.w;
  return { x: r.left + (JOINT.centre[0] - BOX.x) * s, y: r.top + (JOINT.centre[1] - BOX.y) * s, s };
}

function posture(): Pose {
  const p: Pose = { ...REST, ...MOODS[mood](time - since) };
  if (flight) return { ...REST, ...FLY, goggles: p.goggles, beak: hold ? 3 : 0 };
  if (mood === "idle" && look) p.head += gaze.y * 9;
  if (act) {
    const t = time - act.start, i = act.beats.filter((b) => b[0] <= t).length - 1;
    if (i === act.beats.length - 1) act = null;
    else Object.assign(p, act.beats[i][1]);
  }
  return p;
}

function move(dt: number) {
  const want = posture();
  // Pasos cortos: los muelles rígidos no aguantan un fotograma largo.
  for (let left = dt; left > 0; left -= 1 / 120) {
    const h = Math.min(left, 1 / 120);
    for (const k of JOINTS) {
      const stiff = SPRING[k] ?? 190;
      speed[k] += ((want[k] - now[k]) * stiff - speed[k] * Math.sqrt(stiff) * 1.25) * h;
      now[k] += speed[k] * h;
    }
  }
  beat = now.amp > 2 ? beat + dt * (flight ? 30 : 23) : 0;
  at.face += (at.turn - at.face) * Math.min(1, dt * 14);

  let tx = 0.6, ty = 0.2;
  if (hold || mood === "asleep") ty = 0.5;
  else if (look) {
    const e = onScreen(JOINT.eye), x = look.x - e.x, y = look.y - e.y, d = Math.hypot(x, y) || 1, k = Math.min(1, d / 120);
    tx = (x / d) * k * at.turn;
    ty = (y / d) * k;
  }
  gaze.x += (tx - gaze.x) * Math.min(1, dt * 16);
  gaze.y += (ty - gaze.y) * Math.min(1, dt * 16);
}

function travel(dt: number) {
  if (!flight) {
    const h = home();
    // Si su sitio cambia de golpe (portada grande a cabecera), va volando. Al redimensionar, no.
    if (!busy && h.s && Math.hypot(h.x - at.x, h.y - at.y) > 70 && performance.now() - resized > 400) {
      goHome(640);
    } else if (!busy && h.s) Object.assign(at, h);
    return;
  }
  const f = flight, to = f.to(), t = clamp((time - f.start) / f.length, 0, 1);
  const p = f.ease(t), hump = 4 * p * (1 - p), y = at.y;
  at.x = mix(f.from.x, to.x, p);
  at.y = mix(f.from.y, to.y, p) - f.arc * hump;
  at.s = mix(f.from.s, to.s, p) * (1 + f.swell * hump);
  // Morro arriba al subir y abajo al caer.
  now.pitch += clamp(((at.y - y) / Math.max(dt, 0.008)) * 0.0035, -4, 4);
  if (t === 1) {
    flight = null;
    f.done();
  }
}

/** Lo que lleva en el pico cuelga y se balancea. */
function swing(dt: number) {
  if (!hold) return;
  const { img, from } = hold, tip = onScreen(JOINT.tip), to = hold.to();
  const p = flight ? clamp((time - flight.start) / flight.length, 0, 1) : 1, near = p ** 5;
  const vx = (tip.x - (hold.x ?? tip.x)) / Math.max(dt, 0.008);
  hold.x = tip.x;
  hold.spin += ((clamp(vx * 0.035, -38, 38) - hold.angle) * 90 - hold.spin * 7) * dt;
  hold.angle += hold.spin * dt;
  const w = mix(from.width, to.width, p);
  const grab = (1 - Math.min(1, p * 5)) ** 2;
  const left = mix(mix(tip.x, from.left + from.width / 2, grab), to.left + to.width / 2, near);
  const top = mix(mix(tip.y, from.top, grab), to.top, near);
  img.style.transform = `translate(${left - from.width / 2}px, ${top}px) rotate(${hold.angle * (1 - near)}deg) scale(${w / from.width})`;
}

function habits() {
  if (flight || act || busy) return;
  const t = time - since;
  if (mood === "searching" && t - lastPeck > 0.72) {
    lastPeck = t - (t % 0.72);
    setTimeout(() => {
      if (mood !== "searching" || flight) return;
      const tip = onScreen(JOINT.tip);
      puff("spark", 5, tip.x, tip.y);
      jolt(3);
    }, 130);
  }
  if (mood === "asleep" && time - lastZ > 1.7) {
    lastZ = time;
    const e = onScreen([330, 110]);
    puff("z", 1, e.x, e.y);
  }
  if (mood === "idle" && time > fidget) {
    fidget = time + 3.5 + Math.random() * 5;
    play(FIDGETS[Math.floor(Math.random() * FIDGETS.length)]);
  }
}

let last = 0;
function frame(ms: number) {
  requestAnimationFrame(frame);
  if (calm.matches) return;
  const lively = flight || act || busy || !["idle", "asleep", "waiting", "sad"].includes(mood);
  // En reposo bastan 30 fotogramas; con la ventana en segundo plano se queda quieta.
  const still = !lively && blurred > 0 && ms - blurred > 1500;
  if (ms - last < (still ? 250 : lively ? 0 : 30)) return;
  const dt = still ? 0 : Math.min((ms - last) / 1000, 1 / 24);
  last = ms;
  time += dt;
  travel(dt);
  move(dt);
  draw();
  swing(dt);
  if (!still) habits();
}

/** Con menos movimiento no hay animación: solo la postura de cada momento. */
function pose() {
  if (!calm.matches) return;
  flight = act = null;
  Object.assign(now, REST, MOODS[mood](mood === "searching" ? 0.5 : 5), { amp: 0, lift: 0 });
  if (mood === "working") now.tuck = now.open = now.wing = 0;
  Object.assign(at, home(), { face: 1, turn: 1 });
  draw();
}

// ---------- Vuelos ----------

const wait = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

const glide = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
/** Llega ya lanzada y frena. */
const arrive = (t: number) => 1 - (1 - t) ** 2.4;

function fly(to: () => Spot, ms: number, arc: number, swell = 0, ease = glide) {
  svg.classList.add("flying");
  return new Promise<void>((done) => (flight = { from: { x: at.x, y: at.y, s: at.s }, to, start: time, length: ms / 1000, arc, swell, ease, done }));
}

async function goHome(ms: number, ease = glide) {
  busy = true;
  const dx = home().x - at.x;
  if (Math.abs(dx) > 30) at.turn = Math.sign(dx);
  puff("feather", 3, at.x, at.y);
  await fly(home, ms, 70, 0.12, ease);
  at.turn = 1;
  busy = false;
  svg.classList.remove("flying");
  speed.squash = -5;
  play("land");
  jolt(6);
  const h = home();
  puff("feather", 4, h.x, h.y + 60 * h.s);
}

/**
 * Coge una portada con el pico y la lleva a su sitio. Si no puede, la portada aparece sin más.
 * Con `rest`, no repite hasta pasado un momento: si acaba una lista entera no está yendo y viniendo sin parar.
 */
export async function carry(src: string | undefined, from: DOMRect, target: HTMLElement, rest = true) {
  if (!src || busy || calm.matches || document.hidden || !from.width || (rest && time - carried < 3)) return;
  busy = true;
  // Si la portada había quedado fuera al desplazar la página, la coge desde el borde.
  from = new DOMRect(from.left, clamp(from.top, 70, Math.max(70, innerHeight - 160)), from.width, from.height);
  const img = el("img", "loot");
  img.src = src;
  img.onerror = () => img.remove();
  img.style.width = `${from.width}px`;
  img.style.transform = `translate(${from.left}px, ${from.top}px)`;
  document.body.append(img);
  target.style.visibility = "hidden";
  let rect = from;
  const where = () => {
    const r = target.getBoundingClientRect();
    if (r.width) rect = r;
    return rect;
  };
  // El pico en el centro del borde de arriba. Lo que queda muy fuera de la ventana no se persigue.
  // El cuerpo, siempre hacia dentro de la ventana.
  const face = (r: DOMRect) => (at.turn = r.left + r.width / 2 < innerWidth / 2 ? -1 : 1);
  const above = (r: () => DOMRect) => () => {
    const b = r(), s = Math.max(home().s, 0.52);
    return {
      x: b.left + b.width / 2 - (JOINT.tip[0] - JOINT.centre[0]) * s * at.turn,
      y: clamp(b.top, -60, innerHeight + 160) + (JOINT.centre[1] - JOINT.tip[1]) * s, s,
    };
  };
  try {
    play("crouch");
    await wait(0.13);
    const p = home();
    puff("feather", 5, p.x, p.y);
    face(from);
    await fly(above(() => from), 620, 60);
    hold = { img, from, to: where, angle: 0, spin: 0 };
    face(where());
    await fly(above(where), 950, 130, 0.3);
    hold = null;
    img.remove();
    target.style.visibility = "";
    const t = where();
    target.animate([{ transform: "scale(1.08)" }, { transform: "none" }], { duration: 420, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
    puff("feather", 7, t.left + t.width / 2, t.top + t.height / 2);
  } finally {
    hold = null;
    img.remove();
    target.style.visibility = "";
    await goHome(720);
    if (rest) carried = time;
  }
}

// ---------- Lo que usa la app ----------

export function play(name: keyof typeof ACTS) {
  act = { beats: ACTS[name], start: time };
}

export function feel(next: Mood) {
  if (next === mood) return;
  mood = next;
  since = time;
  lastPeck = -1;
  fidget = time + 2.5;
  pose();
}

export function cheer() {
  if (busy) return;
  play("cheer");
  puff("feather", 8, at.x, at.y - 60 * at.s);
}

export function fright() {
  if (busy) return;
  play("fright");
  puff("feather", 10, at.x, at.y);
}

/** Habla: mueve el pico mientras cambia el texto. */
export function say() {
  if (!act && !flight) play("say");
}

/** Mira a un punto de la ventana. */
export function watch(x: number, y: number) {
  look = { x, y };
}

svg.addEventListener("pointerdown", () => {
  if (busy) return;
  play(Math.random() < 0.5 ? "caw" : "fright");
  puff("feather", 5, at.x, at.y);
});
addEventListener("pointermove", (e) => watch(e.clientX, e.clientY), { passive: true });
addEventListener("resize", () => { resized = performance.now(); pose(); });
addEventListener("blur", () => (blurred = performance.now()));
addEventListener("focus", () => (blurred = 0));
new ResizeObserver(pose).observe(slot);
new ResizeObserver(pose).observe(document.querySelector("header")!);
calm.addEventListener("change", pose);

// Entra volando desde fuera de la ventana.
const first = home();
Object.assign(at, calm.matches ? first : { x: -260, y: innerHeight * 0.12, s: Math.max(first.s, 0.5) * 1.35 });
if (!calm.matches) {
  Object.assign(now, REST, FLY);
  draw();
  goHome(1250, arrive).then(() => play("caw"));
}
pose();
requestAnimationFrame(frame);
