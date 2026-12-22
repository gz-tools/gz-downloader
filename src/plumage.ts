/** El dibujo de la urraca, por piezas. Cada `data-p` es una articulación que mueve magpie.ts. */

const INK = "#13211d", BLUE = "#2f74ea", DEEP = "#1f5fd0", BEAK = "#ffc83d";

/** Encuadre en reposo: las patas pisan el borde de abajo. */
export const BOX = { x: -10, y: 82, w: 502, h: 361 };
/** Articulaciones, en las coordenadas del dibujo. */
export const JOINT = {
  centre: [270, 290], feet: [283, 440], hip: [265, 372], neck: [290, 214], jaw: [366, 188], tip: [470, 188],
  tail: [204, 322], near: [250, 262], far: [286, 250], legA: [262, 376], legB: [304, 370], eye: [306, 168],
} as const;

/** Abanico del ala abierta: ángulo, largo y si es una de las plumas blancas de la punta. */
export const FAN = [
  [-58, 0.62, 0], [-44, 0.74, 0], [-30, 0.86, 0], [-16, 0.96, 1], [-3, 1.04, 1], [10, 1.06, 1], [22, 0.98, 1],
] as const;

const feather = (white: number, far: boolean) => {
  const fill = white ? (far ? "#c3d6ce" : "#fff") : far ? "#174aa6" : BLUE;
  const tip = white ? `<path d="M150-23C188-20 208-9 208 0S188 20 150 23C166 8 166-8 150-23Z" fill="${INK}"/>` : "";
  return `<g data-p="feather"><path d="M0-10C50-26 120-27 160-22 192-18 208-9 208 0S192 18 160 22C120 27 50 26 0 10Z" fill="${fill}" stroke="${INK}" stroke-width="9"/>${tip}</g>`;
};

const wing = (id: "near" | "far") => {
  const far = id === "far", [x, y] = JOINT[id];
  // El hombro se dibuja igual en las dos alas, movido a su articulación.
  const dx = x - JOINT.near[0], dy = y - JOINT.near[1];
  return `<g data-p="${id}">${FAN.map((f) => feather(f[2], far)).join("")}
    <g transform="translate(${dx} ${dy})">
      <path d="M232 226c44 8 62 40 46 74-22 42-84 54-140 22 46-18 76-46 94-96Z" fill="${far ? "#c3d6ce" : "#fff"}"/>
      <path d="M138 322c34-12 60-30 78-56 28 2 46 14 58 42-28 36-84 44-136 14Z" fill="${far ? "#174aa6" : BLUE}"/>
    </g></g>`;
};

const leg = (id: "legA" | "legB") => {
  const [x, y] = JOINT[id];
  return `<path data-p="${id}" d="M${x} ${y}V436M${x - 15} 437H${x + 21}" fill="none" stroke="${INK}" stroke-width="11" stroke-linecap="round"/>`;
};

const plume = `<path data-p="plume" d="M0-13C70-24 170-24 206-15a15 15 0 0 1 0 30C170 24 70 24 0 13Z" fill="${DEEP}" stroke="${INK}" stroke-width="12" stroke-linejoin="round"/>`;

export const BIRD = `
<g data-p="root">
  ${leg("legB")}${leg("legA")}
  <g data-p="upper">
    ${wing("far")}
    ${plume}${plume}${plume}
    <path d="M190 366C252 424 372 396 380 256L290 300Z" fill="#fff"/>
    <path d="M382 214C378 300 326 346 258 362 210 374 158 366 118 320 156 276 180 238 196 200 214 146 368 142 382 214Z" fill="${INK}"/>
    <g data-p="head">
      <path data-p="mouth" d="M362 146 446 188 362 230Z" fill="#a83244"/>
      <g fill="${BEAK}" stroke="${BEAK}" stroke-width="22" stroke-linejoin="round">
        <path data-p="lower" d="M372 190H464Q464 196 460 198L372 247Z"/>
        <path data-p="upperbeak" d="M372 130 460 179Q464 182 464 187H372Z"/>
      </g>
      <circle cx="288" cy="188" r="96" fill="${INK}"/>
      <g data-p="eye">
        <clipPath id="eyelid"><circle cx="306" cy="168" r="28"/></clipPath>
        <g clip-path="url(#eyelid)">
          <circle cx="306" cy="168" r="27" fill="#fff"/>
          <g data-p="pupil"><circle cx="306" cy="168" r="14.5" fill="${INK}"/><circle cx="311" cy="162" r="4.5" fill="#fff"/></g>
          <path data-p="lid" d="M250 70H362V140H250Z" fill="${INK}"/>
        </g>
      </g>
      <path data-p="nap" d="M282 166q24 20 48 0" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round"/>
      <path data-p="joy" d="M281 178q25-32 50 0" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round"/>
      <g data-p="goggles">
        <path d="M194 170Q232 160 272 167" fill="none" stroke="${BLUE}" stroke-width="20"/>
        <circle cx="306" cy="168" r="38" fill="#8fc7ff" fill-opacity="0.28" stroke="#eef7f3" stroke-width="11"/>
        <path d="M285 158q7-14 20-16" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/>
      </g>
    </g>
    ${wing("near")}
  </g>
</g>`;
