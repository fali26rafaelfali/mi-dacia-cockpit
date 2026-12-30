import { AIR, float, SEE_ROUTE } from './buildingShaders'
import { PLANTS, TIER, type Plant } from './fieldPlants'

/** Hojas hechas en Blender: los dibujos y, a la mitad de tamaño, hacia dónde mira cada punto. */
export const PLANT_SHEET = { plants: 'campo-plantas.webp', facing: 'campo-relieve.webp', width: 1024, height: 1280 }

/**
 * Casilla de la vista de lado (px). La vista desde arriba, si la hay, está justo a la derecha. `foot`: dónde queda
 * el pie. `top`: hasta dónde llega el dibujo; lo vacío de encima ni se manda pintar.
 */
interface Look { x: number; y: number; w: number; h: number; foot: number; top: number; views: 1 | 2 }
const big = (index: number, top: number): Look => ({ x: index % 2 * 512, y: (index >> 1) * 256, w: 256, h: 256, foot: .06, top, views: 2 })
const small = (index: number, foot: number, top: number, views: 1 | 2): Look => ({ x: index % 8 * 128, y: 1024 + (index >> 3) * 128, w: 128, h: 128, foot, top, views })
const LOOKS: Record<Plant, Look> = {
  pino: big(0, .87), alcornoque: big(1, .93), encina: big(2, .99), eucalipto: big(3, 1), olivo: big(4, .85), naranjo: big(5, .97),
  masa: { x: 0, y: 768, w: 512, h: 256, foot: .16, top: .8, views: 2 },
  lentisco: small(0, .22, .8, 2), jara: small(2, .2, .88, 2), palmito: small(4, .2, .78, 2), pita: small(6, .2, .57, 2), canas: small(8, .06, 1, 2),
  junco: small(10, .06, .73, 1), seca: small(11, .06, .46, 1), verde: small(12, .06, .34, 1), cereal: small(13, .06, .63, 1), roca: small(14, .2, .57, 2),
}

/** Dónde empieza la copa y cuánto mide a cada lado, en partes de su casilla. Las matas son copa desde el suelo. */
const CROWNS: Partial<Record<Plant, readonly [from: number, half: number]>> = { pino: [.47, .36], alcornoque: [.35, .43], encina: [.22, .4], eucalipto: [.22, .24], olivo: [.28, .4], naranjo: [.16, .39] }

/** Lo bajo y fino, que se ilumina de otra manera. */
const GRASSES: readonly Plant[] = ['junco', 'seca', 'verde', 'cereal']
/** Reparto con el que se aclara cada planta al alejarse. */
export const groupOf = (plant: Plant) => plant === 'masa' ? TIER.masa : LOOKS[plant].w === 256 ? TIER.arboles : GRASSES.includes(plant) ? TIER.hierba : TIER.matas

const looks = PLANTS.map((plant) => LOOKS[plant])
const list = (values: readonly string[]) => values.join(', ')

/** Lo que tarda en brotar una planta recién llegada. */
export const SPROUT_MS = 700

/** Inclinación con la que se dibujó cada vista, en grados sobre el horizonte. */
const DRAWN = [3, 36].map((degrees) => degrees * Math.PI / 180)

export const FIELD_VERTEX = `#version 300 es
precision highp float;
precision highp int;
layout(location=0) in vec4 a_place;
layout(location=1) in float a_code;
/** Cuándo llegó, en milisegundos. */
layout(location=2) in float a_born;
uniform mat4 u_matrix;
uniform vec3 u_eye;
/** Por grupos: hasta qué distancia están todas y a cuál no queda ninguna. */
uniform vec4 u_full;
uniform vec4 u_end;
/** Parte que se dibuja de cada grupo, según la calidad. */
uniform vec4 u_share;
/** Y a qué tamaño, mientras crecen al acercar el mapa o se van al bajar la calidad. */
uniform vec4 u_grown;
/** Qué hora es, y relieve puesto o no. */
uniform vec2 u_now;
/** Hasta dónde se dibujan sombras y bordes finos. */
uniform float u_near;
uniform vec3 u_far;
uniform vec3 u_sun;
uniform vec2 u_cast;
/** Píxeles por metro a un metro de la cámara. */
uniform float u_sharp;
uniform int u_part;
uniform sampler2D u_route;
uniform highp vec3 u_routeAt;
uniform highp float u_road;
out vec2 v_uv;
out vec2 v_at;
out vec3 v_seen;
out float v_fog;
/** Para la sombra: cuánto se alarga, el centro de la copa, su media altura y su media sombra. */
flat out vec4 v_cast;
/** Y su dibujo: borde de arriba y alto en la hoja, pie, y dónde empieza la copa. */
flat out vec4 v_drawn;
flat out float v_wide;
flat out vec3 v_light;
flat out vec3 v_tint;
flat out vec2 v_lean;
flat out float v_street;
flat out float v_boost;
flat out float v_dim;
flat out float v_close;
flat out float v_grass;
flat out float v_trunk;
flat out float v_soft;
flat out float v_edge;
/** Mientras pasa de una vista a la otra: cuánto lleva y dónde está la otra en la hoja. */
flat out vec2 v_other;
const vec4 CELL[${looks.length}] = vec4[](${list(looks.map(({ x, y, w, h }) => `vec4(${[x / PLANT_SHEET.width, y / PLANT_SHEET.height, w / PLANT_SHEET.width, h / PLANT_SHEET.height].map((value) => value.toFixed(5)).join(', ')})`))});
/** Pie, alto por ancho, vistas y grupo. */
const vec4 SHAPE[${looks.length}] = vec4[](${list(PLANTS.map((plant) => { const { foot, w, h, views } = LOOKS[plant]; return `vec4(${[foot, h / w, views, groupOf(plant)].map(float).join(', ')})` }))});
const float TOP[${looks.length}] = float[](${list(looks.map(({ top }) => float(top)))});
const vec2 CROWN[${looks.length}] = vec2[](${list(PLANTS.map((plant) => { const [from, half] = CROWNS[plant] ?? [0, .38]; return `vec2(${float(from)}, ${float(half)})` }))});
const vec4 NOWHERE = vec4(2., 2., 2., 1.);
/** La calzada de la ruta se dibuja más ancha de lo que es: lo que nazca en ella no sale. Poco a poco, que no salte. */
float besideRoad(vec2 way, float spare) {
  vec2 here = u_routeAt.xy + way * u_routeAt.z;
  float middle = max(abs(here.x - .5), abs(here.y - .5));
  float metres = (1. - texture(u_route, here).r) * 8. - u_road - spare;
  return max(smoothstep(-.35, .35, metres), smoothstep(.4, .48, middle));
}
void main() {
  int code = int(a_code);
  int kind = code & 31;
  bool flip = (code & 32) != 0;
  float tint = float((code >> 6) & 127) / 127.;
  float turn = float(code >> 13) / 256.;
  vec4 shape = SHAPE[kind];
  int group = int(shape.w);
  vec3 base = vec3(a_place.xy, a_place.z * u_now.y);
  vec3 way = base - u_eye;
  float away = length(way);
  gl_Position = NOWHERE;
  // A lo lejos el mapa dibuja el terreno más basto, hasta un par de metros más bajo: hundidas eso, ninguna flota.
  float sunk = clamp((away - 300.) * .0015, 0., 2.6);
  base.z -= sunk;
  way.z -= sunk;

  // De lejos quedan menos, y las que quedan son algo mayores; van encogiendo en vez de desaparecer de golpe.
  float keep = min(1., pow(u_full[group] / max(away, 1.), 2.)) * (1. - smoothstep(u_end[group] * .7, u_end[group], away)) * u_share[group];
  float grown = clamp((keep * 1.25 - turn) / max(keep * .25, .001), 0., 1.) * u_grown[group];
  if (group == ${TIER.masa}) grown *= smoothstep(u_full.x, u_full.x * 1.5, away);
  // Y a las que aguantan hasta el final, que también se vayan poco a poco.
  grown *= 1. - smoothstep(u_end[group] * .8, u_end[group], away);
  // Las recién llegadas brotan: salir de golpe se vería como un parpadeo.
  grown *= smoothstep(0., ${float(SPROUT_MS)}, u_now.x - a_born);
  if (u_road > 0.) grown *= besideRoad(way.xy, group == ${TIER.arboles} ? 2.2 : .6);
  // Pegada a la cámara, una mata sería una mancha en medio del cristal.
  if (grown < .03 || away < (group == ${TIER.hierba} ? 4. : 2.2)) return;
  // Los bordes finos de la hierba solo se aprecian al lado.
  if (u_part == 2 && group == ${TIER.hierba} && away > 30.) return;
  if (u_part == 0 && (group == ${TIER.masa} || group == ${TIER.hierba} || away > u_near * .88)) return;
  float size = a_place.w * grown * (group >= ${TIER.matas} ? 1.5 - .5 * keep : 1.);

  vec2 ahead = way.xy / max(length(way.xy), .01);
  float rise = -way.z / max(away, .01);
  // Cada planta pasa de una vista a la otra a su altura: así no cambian todas a la vez.
  // Y ninguna de golpe: por el camino se funden los dos dibujos.
  float middle = mix(.17, .37, fract(tint * 7.3));
  float high = shape.z > 1.5 && u_part > 0 ? smoothstep(middle - .08, middle + .08, rise) : 0.;
  float lean = mix(${DRAWN[0].toFixed(5)}, ${DRAWN[1].toFixed(5)}, high);
  vec2 corner = vec2(gl_VertexID & 1, float(gl_VertexID >> 1) * TOP[kind]);
  vec2 at = (corner - vec2(.5, shape.x)) * vec2(1., shape.y) * size;
  vec2 right = vec2(-ahead.y, ahead.x);
  vec4 cell = CELL[kind];
  vec3 place = base;
  if (u_part == 0) {
    // La sombra: el tronco tumbado desde el pie y, a continuación, la copa, que es redonda y no plana. Así empieza
    // donde el árbol toca el suelo.
    vec2 cast_ = normalize(u_cast + vec2(1e-4, 0.));
    float longer = max(.35, length(u_cast));
    vec2 crown = CROWN[kind];
    float top = TOP[kind] - shape.x;
    v_cast = vec4(longer, (top + crown.x) * .5, (top - crown.x) * .5, 0.);
    v_cast.w = length(vec2(crown.y, v_cast.z * longer));
    v_drawn = vec4(cell.y, cell.w, shape.x, crown.x);
    v_wide = crown.y;
    float along = mix(min(-.6 * crown.y, v_cast.y * longer - v_cast.w), v_cast.y * longer + v_cast.w, float(gl_VertexID >> 1));
    corner.y = along;
    place.xy += vec2(-cast_.y, cast_.x) * at.x + cast_ * along * size * shape.y;
    place.z += .12;
    gl_Position = u_matrix * vec4(place, 1.);
  } else {
    vec3 stands = base + vec3(right * at.x, max(at.y, 0.) / cos(lean));
    place += vec3(right * at.x + ahead * sin(lean) * at.y, cos(lean) * at.y);
    vec4 seen = u_matrix * vec4(place, 1.);
    // Se dibuja inclinada, pero tapa y es tapada como si estuviera de pie. Un pelo hacia delante: el relieve no le come el pie.
    vec4 upright = u_matrix * vec4(stands - way / max(away, 1.) * min(.6, away * .02), 1.);
    gl_Position = vec4(seen.xy, upright.z / upright.w * seen.w, seen.w);
  }
  v_other = high < 1. ? vec2(high, cell.z) : vec2(0.);
  if (high >= 1.) cell.x += cell.z;
  v_uv = cell.xy + vec2(flip ? 1. - corner.x : corner.x, 1. - corner.y) * cell.zw;
  v_at = u_part == 0 ? vec2(corner.x - .5, corner.y) : vec2(corner.x * 2. - 1., corner.y - shape.x);
  v_seen = place - u_eye;
  v_street = base.z - u_eye.z;
  v_fog = u_far.y / (u_far.y - u_far.x) * (1. - u_far.x / max(gl_Position.w, 1.));
  vec3 towards = vec3(-ahead * cos(lean), sin(lean));
  vec3 upwards = vec3(ahead * sin(lean), cos(lean));
  v_light = vec3(dot(u_sun, vec3(right, 0.)) * (flip ? -1. : 1.), dot(u_sun, upwards), dot(u_sun, towards));
  v_lean = vec2(cos(lean), sin(lean));
  v_tint = mix(vec3(.84, .9, .82), vec3(1.16, 1.1, .98), tint);
  // Vistas de lejos, las copas dan más luz que sombra.
  if (group == ${TIER.masa}) v_tint *= 1.22;
  // Al hacerse pequeños los dibujos pierden cuerpo: se les devuelve.
  float texels = cell.z * ${float(PLANT_SHEET.width)} / max(size * u_sharp / max(away, 1.), .5);
  v_boost = 1. + .32 * max(0., log2(texels));
  // Un tronco se queda antes en nada que una copa: sin más ayuda, los árboles de lejos flotarían.
  v_trunk = group == ${TIER.arboles} ? clamp(log2(texels) - 1., 0., 2.) : 0.;
  // Y se van pareciendo a la ladera: una encina suelta a un kilómetro no es una mancha negra.
  v_soft = group == ${TIER.masa} ? 0. : .6 * smoothstep(200., 900., away);
  // Y al revés: más grandes que en la hoja, hay que perfilarlos.
  v_close = clamp((1. / texels - .8) / .8, 0., 1.);
  v_grass = group == ${TIER.hierba} ? 1. : 0.;
  // Un tallo perfilado del todo parece recortado en papel.
  v_close *= 1. - .6 * v_grass;
  v_dim = (1. - smoothstep(u_near * .52, u_near * .88, away)) * smoothstep(.03, .5, grown);
  // Los bordes finos se van apagando: si acabaran de golpe se vería la raya.
  v_edge = 1. - smoothstep(u_near * .7, u_near, away);
}`

export const FIELD_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_plants;
uniform sampler2D u_facing;
uniform vec3 u_sunColour;
uniform vec3 u_skyLight;
uniform vec3 u_groundLight;
uniform highp int u_part;
uniform float u_shadow;
in vec2 v_uv;
in vec2 v_at;
in vec3 v_seen;
in float v_fog;
flat in vec4 v_cast;
flat in vec4 v_drawn;
flat in float v_wide;
flat in vec3 v_light;
flat in vec3 v_tint;
flat in vec2 v_lean;
flat in float v_street;
flat in float v_boost;
flat in float v_dim;
flat in float v_close;
flat in float v_grass;
flat in float v_trunk;
flat in float v_soft;
flat in float v_edge;
flat in vec2 v_other;
out vec4 colour;
${AIR}${SEE_ROUTE}
/** Lo que tapa el dibujo a una altura sobre el pie. */
float covers(float high) {
  return texture(u_plants, vec2(v_uv.x, v_drawn.x + (1. - clamp(high + v_drawn.z, 0., 1.)) * v_drawn.y), 1.2).a * v_boost;
}
/** Lo que se ve en un punto de una hoja, con las dos vistas fundidas si la planta va de una a otra. */
vec4 drawn(sampler2D sheet, float finer, float level) {
  vec4 one = texture(sheet, v_uv, finer);
  return v_other.x > 0. ? mix(one, textureLod(sheet, v_uv + vec2(v_other.y, 0.), max(0., level + finer)), v_other.x) : one;
}
void main() {
  if (u_part == 0) {
    float inCrown = (v_at.y - v_cast.y * v_cast.x) / v_cast.w;
    float crown = covers(v_cast.y + inCrown * v_cast.z) * step(abs(inCrown), 1.);
    float trunk = covers(v_at.y / v_cast.x) * step(0., v_at.y) * step(v_at.y / v_cast.x, v_drawn.w + .04);
    // Justo debajo de la planta apenas entra luz, venga de donde venga.
    float under = 1.15 - length(v_at / vec2(v_wide * .8, v_wide * .6)) * .75;
    float shape = max(max(crown, trunk), under);
    if (shape < .4) discard;
    colour = vec4(.02, .03, .06, 1.) * u_shadow * v_dim * smoothstep(.37, .47, shape);
    return;
  }
  vec2 across = dFdx(v_uv) * ${float(PLANT_SHEET.width)};
  float level = log2(max(length(across), .001));
  vec4 leaf = drawn(u_plants, -.4, level);
  vec3 paint = leaf.rgb / max(leaf.a, .004);
  float cover = min(1., leaf.a * (v_boost + v_trunk * (1. - smoothstep(.24, .4, v_at.y))));
  if (v_close > 0.) {
    vec4 soft = texture(u_plants, v_uv, 1.8);
    paint = clamp(paint + (paint - soft.rgb / max(soft.a, .02)) * v_close * .75, 0., 1.);
    cover = mix(cover, clamp((cover - .5) / max(fwidth(cover), .04) + .5, 0., 1.), v_close);
  }
  if (v_grass > 0.) {
    // La mata nace del suelo con el borde redondo y desigual; cortada en recto parecía una alfombra.
    float jagged = .5 + .3 * sin(v_uv.x * 1100.) + .2 * sin(v_uv.x * 2900. + 1.);
    float above = v_at.y - .075 * v_at.x * v_at.x - .045 * jagged;
    cover *= smoothstep(-.015, .03, above);
    paint = min(vec3(1.), paint * mix(1.4, 1., smoothstep(0., .16, above)));
  }
  // Desde dentro del coche nada se transparenta; por fuera, lo que taparía la ruta sí.
  float shown = u_road > 0. ? 1. : showing(v_seen, v_street, 0.);
  // Primero lo macizo, que tapa a lo de detrás; luego los bordes y lo transparente, que solo se funden.
  bool solid = cover >= .5 && shown > .97;
  if (u_part == 1 ? !solid : solid || cover * shown * v_edge < .03) discard;
  // La hierba deja pasar la luz por todos lados: no tiene una cara al sol y otra a la sombra.
  vec3 facing = mix(drawn(u_facing, 0., level - 1.).xyz * 2. - 1., vec3(0., v_lean) * .8, v_grass * .75);
  float sunny = dot(facing, v_light);
  float upness = facing.y * v_lean.x + facing.z * v_lean.y;
  vec3 light = mix(u_groundLight, u_skyLight, upness * .5 + .5) + u_sunColour * (max(0., sunny) * 1.25 + max(0., -sunny) * .22);
  vec3 seen = min(vec3(1.), mix(paint * v_tint, vec3(.55, .56, .37), v_soft) * light * 1.18);
  seen = throughAir(seen, v_fog);
  float alpha = u_part == 1 ? 1. : cover * shown * v_edge;
  colour = vec4(seen * alpha, alpha);
}`
