import { UNASKED } from './rainMotion'
import { BLADES, EYE, GLASS, REST_RAD, SWEEP_RAD, yaw } from './wipers'

/** Lo que hace la tarjeta gráfica con la lluvia. Posiciones en metros: este, sur y arriba. */

const NOISE = `
float dice(vec2 p) { p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float patches(vec2 p) {
  vec2 cell = floor(p), f = p - cell;
  f = f * f * (3. - 2. * f);
  return mix(mix(dice(cell), dice(cell + vec2(1., 0.)), f.x), mix(dice(cell + vec2(0., 1.)), dice(cell + vec2(1., 1.)), f.x), f.y);
}`

/** Cada gota es una raya fina entre dónde estaba y dónde está, y un copo, una bolita. */
export const DROP_VERTEX = `#version 300 es
layout(location=0) in vec4 a_seed;
uniform mat4 u_matrix;
uniform vec3 u_centre;
uniform vec3 u_phase;
uniform vec3 u_trail;
/** Lado del cubo, ancho de la gota, distancia a la que aún no se ven, y unidades de la matriz por metro. */
uniform vec4 u_size;
/** Media pantalla en puntos, y puntos que mide un metro a un metro de distancia. */
uniform vec3 u_screen;
uniform float u_opacity;
out vec2 v_at;
out float v_alpha;
flat out float v_round;
void main() {
  gl_Position = vec4(2., 2., 2., 1.);
  v_at = vec2(0.); v_alpha = 0.; v_round = 1.;
  vec3 cell = fract(a_seed.xyz + u_phase);
  vec3 head = u_centre + (cell - .5) * u_size.x;
  vec3 tail = head - u_trail * (.7 + .6 * a_seed.w);
  vec4 a = u_matrix * vec4(tail, 1.), b = u_matrix * vec4(head, 1.);
  float away = min(a.w, b.w) / u_size.w;
  if (away < u_size.z) return;
  vec2 from = a.xy / a.w * u_screen.xy, to = b.xy / b.w * u_screen.xy;
  float real = u_size.y * u_screen.z / away;
  float wide = clamp(real, 1.6, 14.);
  vec2 along = to - from;
  float span = length(along);
  along = span > .01 ? along / span : vec2(0., -1.);
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1) * 2. - 1.);
  // Con medio punto de más a cada lado el borde sale suave.
  float reach = wide * .5 + .6;
  vec2 at = mix(from - along * reach, to + along * reach, corner.x) + vec2(-along.y, along.x) * corner.y * reach;
  vec3 border = smoothstep(vec3(0.), vec3(.12), min(cell, 1. - cell));
  v_alpha = u_opacity * border.x * border.y * border.z * smoothstep(u_size.z, u_size.z * 2.2, away) * clamp(real / wide, .4, 1.);
  v_at = vec2(corner.x, corner.y * reach / (wide * .5 + .1));
  v_round = clamp(1. - span / (wide * 3.), 0., 1.);
  vec4 seen = mix(a, b, corner.x);
  gl_Position = vec4(at / u_screen.xy * seen.w, seen.z, seen.w);
}`

export const DROP_FRAGMENT = `#version 300 es
precision mediump float;
uniform vec3 u_colour;
in vec2 v_at;
in float v_alpha;
flat in float v_round;
out vec4 colour;
void main() {
  float across = max(0., 1. - v_at.y * v_at.y);
  float line = smoothstep(0., .55, v_at.x) * smoothstep(1., .93, v_at.x);
  float ball = max(0., 1. - length(vec2(v_at.x * 2. - 1., v_at.y * .8)));
  float alpha = v_alpha * mix(across * line, ball * 1.6, v_round);
  // Un lado claro y el otro oscuro, como el agua: así se ve igual sobre una fachada blanca que sobre el asfalto.
  colour = vec4(u_colour * mix(1., .3, smoothstep(-.1, .55, v_at.y) * (1. - v_round)), 1.) * min(1., alpha);
}`

/** Salpicaduras: cada una dura un instante, en un sitio distinto del suelo cada vez. */
export const SPLASH_VERTEX = `#version 300 es
layout(location=0) in vec4 a_seed;
uniform mat4 u_matrix;
uniform vec2 u_phase;
/** Centro y lado del trozo de suelo, y tiempo en segundos. */
uniform vec4 u_place;
/** Altura del suelo en el centro y lo que sube hacia el este y hacia el sur. */
uniform vec3 u_plane;
/** Tamaño de una salpicadura en metros, unidades de la matriz por metro, y lo tumbado que se ve el suelo. */
uniform vec3 u_size;
uniform vec3 u_screen;
uniform float u_opacity;
out vec2 v_at;
out float v_alpha;
flat out float v_age;
void main() {
  float turn = u_place.w * (2.1 + a_seed.z) + a_seed.w * 7.;
  float times = floor(turn);
  v_age = turn - times;
  vec2 cell = fract(a_seed.xy + vec2(.7548777, .5698403) * times + u_phase);
  vec2 at = (cell - .5) * u_place.z;
  float high = u_plane.x + dot(u_plane.yz, at);
  vec4 seen = u_matrix * vec4(u_place.xy + at, high + u_size.x * .25, 1.);
  float away = seen.w / u_size.y;
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  float reach = clamp(u_size.x * u_screen.z / max(away, .01), 1.6, 26.);
  vec2 border = smoothstep(vec2(0.), vec2(.15), min(cell, 1. - cell));
  v_alpha = u_opacity * border.x * border.y * smoothstep(1.5, 3., away);
  v_at = corner;
  gl_Position = seen.w <= 0. ? vec4(2., 2., 2., 1.) : vec4(seen.xy + corner * reach / u_screen.xy * seen.w, seen.zw);
}`

export const SPLASH_FRAGMENT = `#version 300 es
precision mediump float;
uniform vec3 u_colour;
uniform highp vec3 u_size;
in vec2 v_at;
in float v_alpha;
flat in float v_age;
out vec4 colour;
void main() {
  // El aro que se abre en el charco y las gotitas que saltan.
  float round = length(vec2(v_at.x, (v_at.y + .3) / max(.16, u_size.z)));
  float ring = max(0., 1. - abs(round - .25 - v_age * .7) * 5.);
  float rise = v_at.y + .3 - v_age * (1. - v_age) * 3.;
  float drops = max(0., 1. - length(vec2((abs(v_at.x) - .28 * v_age - .08) * 5., rise * 4.))) * (1. - u_size.z * .7);
  colour = vec4(u_colour, 1.) * min(1., (ring * .55 + drops) * v_alpha * (1. - v_age));
}`

/** La calzada mojada: algo más oscura, y con el cielo reflejado cuanto más de lado se mira. */
export const ROAD_VERTEX = `#version 300 es
layout(location=0) in vec3 a_place;
layout(location=1) in vec2 a_across;
uniform mat4 u_matrix;
uniform vec3 u_camera;
uniform float u_lift;
out vec3 v_eye;
out vec2 v_road;
void main() {
  v_eye = a_place - u_camera;
  v_road = a_across;
  // Se acerca un poco a la cámara: el suelo de MapLibre no pasa justo por donde dice la altura.
  gl_Position = u_matrix * vec4(u_camera + v_eye * u_lift, 1.);
}`

export const ROAD_FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 u_colour;
/** Cuánta agua hay, hasta dónde llega el dibujo en metros, y de noche. */
uniform vec3 u_wet;
in vec3 v_eye;
in vec2 v_road;
out vec4 colour;
${NOISE}
void main() {
  float away = length(v_eye);
  float graze = 1. - abs(v_eye.z) / away;
  float pools = patches(vec2(v_road.y * .11, v_road.x * 1.7 + 3.)) * .6 + patches(vec2(v_road.y * .43, v_road.x * 3.1)) * .4;
  float shine = (.07 + .5 * graze * graze * graze) * (.35 + .9 * smoothstep(.35, .75, pools)) * mix(1., .55, u_wet.z);
  float edge = smoothstep(1., .82, abs(v_road.x)) * smoothstep(1., .7, away / u_wet.y) * u_wet.x;
  float dark = .17 * edge;
  float light = shine * edge;
  colour = vec4(u_colour * light, light + (1. - light) * dark);
}`

/** Lo que oscurece un cielo cerrado, por igual en toda la vista. */
export const VEIL_VERTEX = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }`

export const VEIL_FRAGMENT = `#version 300 es
precision mediump float;
uniform vec4 u_colour;
out vec4 colour;
void main() { colour = vec4(u_colour.rgb * u_colour.a, u_colour.a); }`

const real = (value: number) => value.toFixed(5)

/** Gotas en el parabrisas: cada una se queda donde cae hasta que pasa la escobilla. Donde no llegan, duran más. */
export const beadVertex = () => `#version 300 es
layout(location=0) in vec4 a_seed;
/** Por dónde va la escobilla, lo que duró la pasada anterior, cuántas van y los segundos de media pasada. */
uniform vec4 u_wipe;
/** Distancia focal en medias pantallas, fuerza de la lluvia y tiempo en segundos. */
uniform vec4 u_glass;
uniform vec3 u_screen;
out vec2 v_at;
out float v_alpha;
const vec3 EYE = vec3(${EYE.map(real).join(', ')});
const vec2 BLADES[2] = vec2[2](${BLADES.map(({ x, length }) => `vec2(${real(x)}, ${real(length)})`).join(', ')});
const float PI = 3.14159265;
${NOISE}
void main() {
  vec2 at = vec2((a_seed.x * 2. - 1.) * ${real(GLASS.halfWidth)}, a_seed.y * ${real(GLASS.height)});
  float since = -1., pass = 0.;
  vec2 pivot = vec2(0.), away = vec2(0.);
  for (int blade = 0; blade < 2; blade += 1) {
    vec2 gap = at - vec2(BLADES[blade].x, 0.);
    float turn = atan(gap.y, gap.x) - ${real(REST_RAD)};
    if (length(gap) > BLADES[blade].y || length(gap) < .05 || turn < 0. || turn > ${real(SWEEP_RAD)}) continue;
    // En qué momento de la subida pasa por aquí; al bajar, a la inversa.
    float rising = acos(1. - 2. * turn / ${real(SWEEP_RAD)}) / PI;
    float halves = u_wipe.x >= 2. - rising ? u_wipe.x - 2. + rising : u_wipe.x >= rising ? u_wipe.x - rising : u_wipe.x + u_wipe.y - 2. + rising;
    if (since >= 0. && halves > since) continue;
    since = halves;
    pass = u_wipe.z * 2. + (u_wipe.x >= 2. - rising ? 1. : u_wipe.x >= rising ? 0. : -1.);
    pivot = vec2(BLADES[blade].x, 0.);
    away = vec2(length(gap), BLADES[blade].y);
  }
  float shown;
  if (since >= 0.) {
    // La siguiente cae en otro sitio, pero en el mismo ángulo: así la escobilla se la lleva justo al pasar.
    vec2 luck = vec2(dice(a_seed.xy * 91.7 + pass), dice(a_seed.yx * 57.3 + pass * 1.7));
    at = pivot + normalize(at - pivot) * mix(.05, away.y, sqrt(fract(away.x / away.y + luck.x)));
    float waits = luck.y * mix(7., 1.3, u_glass.z);
    shown = smoothstep(waits, waits + .07, since * u_wipe.w);
  } else {
    float lasts = 4. + 7. * a_seed.z;
    float times = u_glass.w / lasts + a_seed.w * 9.;
    at = vec2((dice(a_seed.xy * 91.7 + floor(times)) * 2. - 1.) * ${real(GLASS.halfWidth)}, dice(a_seed.yx * 57.3 + floor(times)) * ${real(GLASS.height)});
    float age = fract(times);
    // Al rato pesa y empieza a escurrir.
    at.y -= smoothstep(.75, 1., age) * .03 * a_seed.z;
    shown = smoothstep(0., .02, age) * smoothstep(1., .93, age);
  }
  vec3 place = vec3(at.x, ${real(GLASS.y)} - ${real(GLASS.bend)} * at.x * at.x - ${real(GLASS.back)} * at.y, ${real(GLASS.z)} + ${real(GLASS.up)} * at.y) - EYE;
  const vec2 yaw = vec2(${yaw().map(real).join(', ')});
  vec3 seen = vec3(place.x * yaw.x - place.y * yaw.y, place.z, place.x * yaw.y + place.y * yaw.x);
  float reach = clamp((.0016 + .0042 * a_seed.w * a_seed.w * a_seed.w) * u_screen.z / seen.z, 1.2, 9.);
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  v_at = corner * (1. + .6 / reach);
  v_alpha = shown;
  gl_Position = shown <= 0. ? vec4(2., 2., 2., 1.) : vec4(seen.xy / seen.z * u_glass.xy + v_at * reach / u_screen.xy, 0., 1.);
}`

export const BEAD_FRAGMENT = `#version 300 es
precision mediump float;
uniform vec3 u_colour;
uniform float u_opacity;
in vec2 v_at;
in float v_alpha;
out vec4 colour;
void main() {
  float round = length(v_at);
  // Una gota da la vuelta a lo que hay detrás: el suelo oscuro arriba y el cielo abajo.
  float bright = smoothstep(.45, -.55, v_at.y);
  float alpha = smoothstep(1.05, .7, round) * mix(.5, .85, smoothstep(.2, .9, round)) * v_alpha * u_opacity;
  float spark = smoothstep(.34, .1, length(v_at - vec2(-.28, .36)));
  colour = vec4(mix(mix(vec3(.1, .12, .14), u_colour, bright), u_colour, spark), 1.) * alpha;
}`

export const MOST_SPOTS = 20
export const MOST_SHEETS = 8
/** Trozos de cada cortina a lo ancho de la vista, y alturas a las que se dobla. */
export const SHEET_COLUMNS = 36
const SHEET_HEIGHTS = [-60, 120, 700, 1_050, 1_750]
export const SHEET_VERTICES = SHEET_COLUMNS * (SHEET_HEIGHTS.length - 1) * 6

/**
 * La lluvia vista de lejos: varias cortinas alrededor de la cámara, de la más lejana a la más cercana, cada una con el
 * agua que cae en cada sitio de la ruta, y la nube de la que sale por encima.
 */
export const SHEET_VERTEX = `#version 300 es
uniform mat4 u_matrix;
uniform vec3 u_camera;
/** Radio y lo que tapa cada cortina. */
uniform vec2 u_sheets[${MOST_SHEETS}];
/** Este, sur y fuerza de cada punto de la previsión. */
uniform vec3 u_spots[${MOST_SPOTS}];
uniform int u_count;
/** Hacia dónde se mira, media anchura de la vista, lo que abarca cada punto, y hasta dónde se puede dibujar sin que lo tape el fondo. */
uniform vec4 u_view;
uniform float u_floor;
out vec3 v_place;
out float v_rain;
out float v_cover;
const float HEIGHTS[${SHEET_HEIGHTS.length}] = float[${SHEET_HEIGHTS.length}](${SHEET_HEIGHTS.map((value) => `${value.toFixed(1)}`).join(', ')});
void main() {
  vec2 sheet = u_sheets[gl_InstanceID];
  int row = gl_VertexID / ${SHEET_COLUMNS * 6};
  int piece = gl_VertexID % ${SHEET_COLUMNS * 6};
  int corner = piece % 6;
  int column = piece / 6 + (corner == 1 || corner == 2 || corner == 4 ? 1 : 0);
  int height = row + (corner == 2 || corner == 4 || corner == 5 ? 1 : 0);
  float turn = u_view.x + (float(column) / ${SHEET_COLUMNS}. * 2. - 1.) * u_view.y;
  vec2 side = vec2(sin(turn), -cos(turn));
  vec3 place = vec3(u_camera.xy + side * sheet.x, u_floor + HEIGHTS[height]);
  float rain = 0., total = ${real(UNASKED)};
  for (int spot = 0; spot < u_count; spot += 1) {
    vec2 gap = u_spots[spot].xy - place.xy;
    float weight = exp(-dot(gap, gap) / (2. * u_view.z * u_view.z));
    rain += weight * u_spots[spot].z;
    total += weight;
  }
  v_rain = rain / total;
  v_cover = sheet.y;
  v_place = vec3(turn * sheet.x, HEIGHTS[height], sheet.x);
  // Más cerca y a la misma altura en la pantalla: detrás del fondo no se vería.
  gl_Position = u_matrix * vec4(u_camera + (place - u_camera) * min(1., u_view.w / sheet.x), 1.);
}`

export const SHEET_FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 u_rain;
uniform vec3 u_cloud;
uniform float u_time;
in vec3 v_place;
in float v_rain;
in float v_cover;
out vec4 colour;
${NOISE}
void main() {
  if (v_rain < .02) discard;
  // Vetas inclinadas: donde cae más agua se ve más oscuro.
  float grain = patches(vec2(v_place.x / 340. + v_place.y * .0009 + v_place.z, v_place.y / 1300. + u_time * .04)) * .6
    + patches(vec2(v_place.x / 90. + v_place.y * .0034, v_place.y / 700. + u_time * .12)) * .4;
  float lumps = patches(vec2(v_place.x / 700. + u_time * .004, v_place.z)) * .7 + patches(vec2(v_place.x / 230., v_place.y / 300.)) * .3;
  float base = 620. + lumps * 260.;
  float cloud = smoothstep(base, base + 190., v_place.y) * smoothstep(1750., 1250., v_place.y + lumps * 260.);
  float shaft = smoothstep(-60., 60., v_place.y) * smoothstep(base + 200., base, v_place.y) * (.3 + 1.35 * grain);
  float amount = v_rain * v_cover;
  float alpha = min(.96, amount * shaft + min(1., v_rain * 1.8) * min(1., v_cover * 1.9) * cloud);
  float dark = cloud / max(.001, cloud + shaft);
  colour = vec4(mix(u_rain, u_cloud, dark), 1.) * alpha;
}`
