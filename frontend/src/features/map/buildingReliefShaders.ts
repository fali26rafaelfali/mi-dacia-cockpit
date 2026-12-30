import { FACADE_LAYERS, FINISH, SHEET_LAYER } from './buildingLooks'
import { FIRST_PROP, PIECE, PIECE_FLOOR_M } from './buildingPieces'
import { AIR, DICE, float, OFF_ROAD, SEE_ROUTE } from './buildingShaders'
import { BAY_M, GROUND_STEPS } from './buildingShapes'

/** Píxeles por metro a los que el relieve empieza a despegarse del muro, y a los que ya vuela del todo. */
export const RELIEF_PX = [4.6, 7.2] as const
/** Por debajo de esto un marco de ventana es más fino que un píxel. */
const FINE_PX = 12

/** En el orden de `MATS` en `piezas.py`. */
const MAT = {
  pared: 0, acento: 1, blanco: 2, gris: 3, hierro: 4, cristal: 5, losa: 6, puerta: 7, persiana: 8, persianaAcento: 9, cierre: 10, teja: 11, piedra: 12, toldo: 13, panel: 14,
  plastico: 15, reja: 16, barrotes: 17, vidrio: 18, sombra: 19, antena: 20, zocalo: 21, rotulo: 22, tubos: 23, azulejo: 24, puerta2: 25,
} as const
/** Casillas de `edificios-detalle.webp`: muestras de 2,56 m, y al final los cuartos que se ven tras los cristales. */
const DETAIL = { revoco: 0, ladrillo: 1, chapa: 2, persiana: 3, cierre: 4, puerta: 5, barro: 6, piedra: 7, azulejo: 8, casa: 9, tienda: 10 } as const
export const DETAIL_LAYERS = 11
const SAMPLE_M = 2.56

const mat = (name: keyof typeof MAT) => `m == ${MAT[name]}`

export const RELIEF_VERTEX = `#version 300 es
precision highp float;
precision highp int;
${OFF_ROAD}
layout(location=0) in vec3 a_at;
layout(location=1) in vec2 a_uv;
layout(location=2) in vec2 a_stuff;
layout(location=3) in vec4 a_normal;
layout(location=4) in vec4 a_line;
layout(location=5) in vec4 a_high;
layout(location=6) in vec2 a_more;
layout(location=7) in vec4 a_tint;
layout(location=8) in vec4 a_roof;
layout(location=9) in vec4 a_ends;
/** De metros de la zona a la pantalla. */
uniform mat4 u_matrix;
uniform highp vec3 u_eye;
/** Relieve del terreno puesto o no, y píxeles por metro a un píxel de la cámara. */
uniform vec2 u_scale;
uniform vec3 u_far;
uniform vec3 u_sun;
uniform vec3 u_sunColour;
uniform vec3 u_skyLight;
uniform vec3 u_groundLight;
uniform vec3 u_accents[8];
out vec3 v_seen;
/** Metros sobre la pieza, y sitio en el dibujo de la fachada. */
out vec4 v_map;
/** Altura sobre la calle, bruma y cielo que le llega. */
out vec3 v_air;
flat out vec4 v_tint;
flat out vec4 v_wall;
flat out vec3 v_sky;
flat out vec3 v_sunny;
flat out vec4 v_about;
flat out vec4 v_place;
flat out float v_street;
flat out ivec2 v_kind;
void main() {
  gl_Position = vec4(0., 0., 2., 1.);
  int piece = int(a_more.y);
  bool facade = piece < ${FACADE_LAYERS * 16};
  bool loose = piece >= ${FIRST_PROP};
  vec2 start = offRoad(a_line.xy * .01 - u_eye.xy, .2);
  vec2 way = offRoad((a_line.xy + a_line.zw) * .01 - u_eye.xy, .2) - start;
  float wide = max(length(way), .01);
  way /= wide;
  vec2 outward = vec2(way.y, -way.x);
  float ground = a_high.x / ${float(GROUND_STEPS)} * u_scale.x;
  vec2 middle = start + way * wide * .5;
  float foot = ground + a_high.y * .01;
  float away = (u_matrix * vec4(middle + u_eye.xy, foot, 1.)).w;
  float sharp = u_scale.y / max(away, 1.);
  float growth = smoothstep(${float(RELIEF_PX[0])}, ${float(RELIEF_PX[1])}, sharp);
  int flags = int(a_normal.w);
  // Lo que aún no sobresale, lo que mira hacia el otro lado y lo que no se distinguiría no llega a dibujarse.
  if (growth <= 0. || (piece <= ${PIECE.liso} && dot(outward, middle) > 1.4) || ((flags & 4) != 0 && sharp < ${float(FINE_PX)})) return;

  vec3 at = a_at * .001;
  float share = at.x / ${float(BAY_M)};
  float tall = a_high.z * .01 / ${float(PIECE_FLOOR_M)};
  float scale = loose ? wide / ${float(BAY_M)} : 1.;
  float outM = at.y * growth * scale;
  // En las esquinas cada lado se alarga hasta encontrarse con el siguiente.
  float along = share * wide + (loose ? 0. : share < .001 ? (128. - a_ends.x) * .02 * outM : share > .999 ? (a_ends.y - 128.) * .02 * outM : 0.);
  float up = at.z < 0. ? at.z * scale : at.z * tall;
  if (loose) up *= growth;
  float z = foot + up + a_more.x * .01 * share + a_high.w * .01 * (1. - clamp(at.z / ${float(PIECE_FLOOR_M)}, 0., 1.)) * growth;
  vec2 place = start + way * along + outward * outM;
  gl_Position = u_matrix * vec4(place + u_eye.xy, z, 1.);
  v_seen = vec3(place, z - u_eye.z);

  vec3 local = a_normal.xyz / 127.;
  vec3 normal = vec3(way * local.x + outward * local.y, local.z);
  int m = int(a_stuff.x);
  bool natural = (flags & 2) != 0;
  float seed = a_tint.a;
  // Las muestras siguen de una ventana a la siguiente: si no, se vería la costura.
  v_map = vec4(a_uv * .001 * (natural ? vec2(wide / ${float(BAY_M)}, loose ? scale : tall) : vec2(1.)), share, at.z / ${float(PIECE_FLOOR_M)});
  if (natural && abs(local.y) > .6 && !loose) v_map.xy += vec2(a_ends.z * wide, a_high.y * .01);

  vec3 tint = a_tint.rgb / 255.;
  vec3 roof = a_roof.rgb / 255.;
  vec3 accent = u_accents[int(seed) & 7];
  int finish = int(a_roof.a);
  bool street = piece >= ${SHEET_LAYER.bajos * 16} && facade;
  vec3 body = vec3(.93, .92, .89);
  float drawn = -1.;
  if (${mat('pared')}) { body = tint; drawn = finish == ${FINISH.ladrillo} && !street && !loose ? ${float(DETAIL.ladrillo)} : finish == ${FINISH.chapa} ? ${float(DETAIL.chapa)} : ${float(DETAIL.revoco)}; }
  else if (${mat('acento')}) body = accent;
  else if (${mat('zocalo')}) { body = accent; drawn = ${float(DETAIL.revoco)}; }
  else if (${mat('gris')}) body = vec3(.63, .65, .66);
  else if (${mat('hierro')} || ${mat('reja')} || ${mat('barrotes')} || ${mat('antena')}) body = ${mat('antena')} ? vec3(.5, .52, .53) : vec3(.17, .175, .18);
  else if (${mat('losa')}) { body = mix(tint, vec3(.87, .86, .83), .5); drawn = ${float(DETAIL.revoco)}; }
  else if (${mat('puerta')} || ${mat('puerta2')}) { body = ${mat('puerta2')} ? mix(accent, vec3(.5, .52, .53), loose ? .7 : .25) : accent * 1.1; drawn = ${float(DETAIL.puerta)}; }
  else if (${mat('persiana')}) { body = mod(seed, 7.) < 5. ? vec3(.92, .91, .87) : mod(seed, 7.) < 6. ? vec3(.8, .74, .62) : vec3(.56, .43, .33); drawn = ${float(DETAIL.persiana)}; }
  else if (${mat('persianaAcento')}) { body = accent * 1.12; drawn = ${float(DETAIL.persiana)}; }
  else if (${mat('cierre')}) { body = vec3(.72, .74, .75); drawn = ${float(DETAIL.cierre)}; }
  else if (${mat('teja')}) { body = roof.r > roof.b * 1.25 ? roof : vec3(.71, .44, .32); drawn = ${float(DETAIL.barro)}; }
  else if (${mat('piedra')}) { body = vec3(.83, .81, .76); drawn = ${float(DETAIL.piedra)}; }
  else if (${mat('plastico')}) body = mod(seed, 3.) < 1. ? vec3(.24, .36, .5) : mod(seed, 3.) < 2. ? vec3(.78, .78, .75) : vec3(.3, .31, .32);
  else if (${mat('rotulo')}) body = accent * .85 + .14;
  else if (${mat('tubos')}) body = vec3(.8, .79, .76);
  else if (${mat('azulejo')}) { body = vec3(.97); drawn = ${float(DETAIL.azulejo)}; }
  v_tint = vec4(body, drawn);
  v_wall = vec4(tint, growth);
  v_kind = ivec2(m, facade ? ((flags & 1) != 0 ? 2 : 1) : 0);

  // Con la misma luz que los edificios sencillos: así no se nota cuándo pasan de unos a otros.
  v_sky = mix(u_groundLight, u_skyLight, normal.z * .5 + .5) * (1. + .07 * normal.x - .05 * normal.y);
  float open = a_stuff.y / 255.;
  // Un canto metido entre otros apenas ve el sol aunque mire hacia él.
  v_sunny = u_sunColour * max(0., dot(normal, u_sun)) * ((flags & 1) != 0 ? 1. : smoothstep(.12, .45, open));
  float cell = float(piece);
  v_place = vec4(floor(cell / 16.), mod(cell, 4.), mod(floor(cell / 4.), 4.), floor(a_roof.a));
  v_about = vec4(a_ends.z, a_ends.w, seed, sharp);
  float high = z - ground - a_high.w * .01 * (a_ends.w < .5 && facade ? 1. : 0.);
  v_street = ground - u_eye.z;
  v_air = vec3(loose ? 9. : high, u_far.y / (u_far.y - u_far.x) * (1. - u_far.x / max(gl_Position.w, 1.)), (flags & 1) != 0 ? 1. : mix(.52, 1., open));
}`

/** `open`: lo que deja ver lo de detrás (barrotes, vidrios, sombras de azotea). Va aparte y al final. */
export const reliefFragment = (options: { open: boolean }) => `#version 300 es
precision highp float;
precision highp int;
precision mediump sampler2DArray;
uniform sampler2DArray u_sheet;
uniform sampler2DArray u_detail;
uniform sampler2DArray u_shade;
uniform vec3 u_accents[8];
uniform vec3 u_glass[2];
uniform float u_lit;
/** Color del cielo en lo alto. */
uniform vec3 u_top;
in vec3 v_seen;
in vec4 v_map;
in vec3 v_air;
flat in vec4 v_tint;
flat in vec4 v_wall;
flat in vec3 v_sky;
flat in vec3 v_sunny;
flat in vec4 v_about;
flat in vec4 v_place;
flat in float v_street;
flat in ivec2 v_kind;
out vec4 colour;
${DICE}${AIR}${SEE_ROUTE}
/** Parte de un píxel que tapa una barra repetida cada \`every\` metros: sin esto, de lejos saldrían a trozos. */
float bars(float x, float every, float thick, float pixel) {
  float w = max(pixel, 1e-4);
  float from = x - w * .5 + thick * .5, to = from + w;
  vec2 done = floor(vec2(from, to) / every) * thick + min(mod(vec2(from, to), every), vec2(thick));
  return clamp((done.y - done.x) / w, 0., 1.);
}
/** Lo que se refleja en un cristal: cielo hacia arriba y la calle hacia abajo. */
vec3 mirrored(vec3 way) {
  return mix(mix(u_horizon.rgb, u_top, sqrt(clamp(way.z, 0., 1.))), v_sky * .42, smoothstep(.02, -.12, way.z));
}
void main() {
  float alpha = showing(v_seen, v_street, -.1);
  if (alpha < .03) discard;
  int m = v_kind.x;
  vec2 pixel = max(fwidth(v_map.xy), vec2(1e-5));
  float seed = v_about.z;
${options.open ? `
  float cover = 1.;
  vec3 seen = v_tint.rgb * (v_sky * v_air.z + v_sunny);
  if (${mat('sombra')}) {
    vec2 at = abs(v_map.xy - .5) * 2.;
    cover = .42 * smoothstep(1., .55, at.x) * smoothstep(1., .55, at.y);
    seen = vec3(.05, .05, .07);
  } else if (${mat('antena')}) {
    // Un larguero y sus varillas, cada vez más cortas.
    vec2 at = v_map.xy;
    float boom = bars(at.y - .5, 9., .035, pixel.y) * step(.06, at.x) * step(at.x, .94);
    float rods = bars(at.x - .08, .12, .018, pixel.x) * step(abs(at.y - .5), .12 + .34 * at.x) * step(.05, at.x) * step(at.x, .95);
    cover = max(boom, rods);
  } else if (${mat('vidrio')}) {
    vec3 way = normalize(v_seen);
    vec3 side = normalize(cross(dFdx(v_seen), dFdy(v_seen)));
    float graze = pow(1. - abs(dot(way, side)), 4.);
    seen = mirrored(reflect(way, side));
    cover = .24 + .6 * graze;
  } else {
    float upright = bars(v_map.x, .125, .024, pixel.x);
    float across = ${mat('reja')} ? bars(v_map.y - .12, .52, .03, pixel.y) : 0.;
    cover = 1. - (1. - upright) * (1. - across);
  }
  alpha *= cover * v_wall.a;
  if (alpha < .01) discard;` : `
  bool facade = v_kind.y > 0;
  vec2 cell = vec2(v_place.y + v_map.z, v_place.z + v_map.w) * vec2(.25, -.25);
  vec2 cellX = dFdx(cell), cellY = dFdy(cell);
  // Sol y cielo que llegan al muro con lo que vuela delante, horneados en Cycles.
  vec2 shade = v_kind.y == 2 ? min(texture(u_shade, vec3(cell, v_place.x)).rg * 1.12, 1.) : vec2(1., v_air.z);
  vec3 light = v_sky * shade.g + v_sunny * shade.r;
  float grain = smoothstep(9., 16., v_about.w);
  vec3 paint = v_tint.rgb;
  vec3 glow = vec3(0.);
  vec3 seen;
  if (${mat('cristal')}) {
    vec3 way = normalize(v_seen);
    vec3 side = normalize(cross(dFdx(v_seen), dFdy(v_seen)));
    if (dot(way, side) > 0.) side = -side;
    vec2 own = floor(v_about.xy) + seed;
    float one = dice(own);
    bool on = dice(own + 17.3) < u_lit;
    // Un cuarto de verdad detrás: se busca dónde da la mirada en sus paredes y se lee en su foto de frente.
    vec2 flat_ = normalize(vec2(-side.y, side.x) + 1e-5);
    vec3 ray = vec3(dot(way.xy, flat_), way.z, max(.05, -dot(way.xy, side.xy)));
    vec2 spot = vec2(v_map.z * ${float(BAY_M)}, v_map.w * ${float(PIECE_FLOOR_M)});
    vec2 wall = vec2(ray.x > 0. ? 4.1 - spot.x : -.9 - spot.x, ray.y > 0. ? 3. - spot.y : .03 - spot.y) / (abs(ray.xy) + 1e-4) * sign(ray.xy);
    float reach = min(4. / ray.z, max(0., min(wall.x, wall.y)));
    vec3 hit = vec3(spot, 0.) + ray * reach;
    vec2 frame = clamp((hit.xy - vec2(1.6, 1.7)) * (5.5 / (5.5 + hit.z)) / 3.4 + .5, .01, .905);
    float shop = v_place.x == ${float(SHEET_LAYER.oficina)} || (v_place.x >= ${float(SHEET_LAYER.bajos)} && (v_place.z == 0. || v_place.z == 3.)) ? 1. : 0.;
    float room = v_place.x == ${float(SHEET_LAYER.oficina)} ? 3. : floor(dice(own + 5.1) * 3.99);
    vec2 page = (vec2(mod(room, 2.), floor(room * .5)) + vec2(frame.x, 1. - frame.y)) * .5;
    vec3 inside = textureGrad(u_detail, vec3(page, ${float(DETAIL.casa)} + shop), dFdx(v_map.zw) * .5, dFdy(v_map.zw) * .5).rgb;
    float graze = pow(1. - clamp(-dot(way, side), 0., 1.), 5.);
    float shine = mix(.3, 1., graze) * mix(.55, 1., shade.g);
    // Los marcos que ya no se dibujan de lejos se notan en que el hueco se ve más claro.
    vec3 pane = inside * (on ? vec3(1.18, 1.02, .82) : v_sky * mix(.34, .62, shop) * mix(.6, 1., shade.g));
    seen = mix(pane, mirrored(reflect(way, side)), on ? shine * .45 : shine);
    seen += v_sunny * shade.r * .05;
    seen = mix(mix(mix(u_glass[0], u_glass[1], .62 + (one - .5) * .3) * mix(.75, 1., shade.g), vec3(.9) * light, .16), seen, grain);
    if (on) seen = mix(mix(vec3(.95, .69, .38), vec3(.9, .84, .7), one) * .9, seen, grain);
  } else {
    if (v_tint.a >= 0.) paint *= mix(vec3(1.), texture(u_detail, vec3(v_map.xy * vec2(1., -1.) / ${float(SAMPLE_M)}, v_tint.a)).rgb * 2., .9);
    else if (${mat('toldo')}) {
      vec3 cloth = u_accents[int(seed) & 7] * 1.15;
      paint = mix(vec3(.93, .91, .85), cloth, mod(seed, 3.) < 1. ? 1. : bars(v_map.x, .4, .2, pixel.x));
      // La tela deja pasar algo de sol: por debajo no queda negra.
      light += v_sky * .22;
    } else if (${mat('panel')}) {
      vec3 way = normalize(v_seen);
      paint = mix(vec3(.07, .1, .2), vec3(.45, .48, .52), max(bars(v_map.x, .5, .03, pixel.x), bars(v_map.y, .4, .02, pixel.y)));
      glow = u_top * .16;
    } else if (${mat('rotulo')} && u_lit > 0. && dice(vec2(seed, v_about.x)) < .55) glow = v_tint.rgb * .75;
    seen = paint * light + glow;
  }
  if (facade) {
    // Mientras se despega del muro lleva el mismo dibujo que tenía de lejos, y lo va soltando.
    if (v_wall.a < 1.) {
      vec4 stuff = textureGrad(u_sheet, vec3(cell, v_place.x), cellX, cellY);
      float rest = max(0., 1. - stuff.g - stuff.b - stuff.a);
      vec3 plain = (v_wall.rgb * stuff.g + u_accents[int(seed) & 7] * stuff.b + rest * .94) * stuff.r * 1.28 * (v_sky + v_sunny);
      vec3 pane = mix(u_glass[0], u_glass[1], clamp(stuff.r * 1.1 - .12, 0., 1.));
      if (u_lit > 0.) pane = mix(pane, vec3(.92, .77, .54) * (.45 + stuff.r * .7), step(dice(floor(v_about.xy) + seed + 17.3), u_lit));
      seen = mix(plain + pane * stuff.a, seen, v_wall.a);
    }
  }
  seen *= mix(.74, 1., smoothstep(-.4, 2.6, v_air.x));`}
  seen = throughAir(seen, v_air.y);
  colour = vec4(seen * alpha, alpha);
}`
