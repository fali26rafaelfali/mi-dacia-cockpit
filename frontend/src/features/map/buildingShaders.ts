import { GROUND_SETS, PARAPET_M, SHEET_LAYER } from './buildingLooks'
import { FACE, GROUND_STEPS, HEIGHT_STEPS, LOWERED, MAP_STEPS, RIM, RISING, ROOF_STEPS } from './buildingShapes'

/** Píxeles por metro a los que empiezan a salir pretiles y casetones, y a los que ya están del todo. */
export const DETAIL_PX = [2.8, 4.2] as const

/** Metros a cada lado de la ruta que caben en el dibujo cuando se mira desde dentro del coche. */
export const ROAD_REACH_M = 8

export const float = (value: number) => Number.isInteger(value) ? `${value}.` : value.toFixed(4)

/**
 * Desde dentro del coche el dibujo de la ruta guarda distancias a su eje. Las calles se pintan más anchas de
 * lo que son: una fachada que cae dentro se retira hasta el borde, en vez de quedarse la casa sin pared.
 */
export const OFF_ROAD = `
uniform sampler2D u_route;
/** Dónde cae la cámara en el dibujo de la ruta, y su escala. */
uniform highp vec3 u_routeAt;
/** Media calzada, solo desde dentro del coche; si no, cero. */
uniform highp float u_road;
float fromRoad(vec2 at) { return (1. - texture(u_route, u_routeAt.xy + at * u_routeAt.z).r) * ${float(ROAD_REACH_M)}; }
vec2 offRoad(vec2 at, float air) {
  if (u_road <= 0.) return at;
  float away = fromRoad(at);
  if (away >= u_road) return at;
  vec2 out_ = vec2(fromRoad(at + vec2(1.2, 0.)) - fromRoad(at - vec2(1.2, 0.)), fromRoad(at + vec2(0., 1.2)) - fromRoad(at - vec2(0., 1.2)));
  float steep = length(out_);
  // En mitad de la calzada no se sabe hacia qué lado: eso se recorta luego.
  return steep < .8 ? at : at + out_ / steep * (u_road + air - away);
}`

/** Colocación común a paredes, tejados y sombras. */
const PLACE = `${OFF_ROAD}
layout(location=0) in vec4 a_place;
layout(location=1) in vec2 a_map;
layout(location=2) in vec4 a_tint;
layout(location=3) in vec4 a_info;
uniform mat4 u_matrix;
/** Cámara desde la esquina de la tesela, en metros; al final, metros por paso. */
uniform highp vec4 u_camera;
/** Relieve puesto o no, si están los detalles de cerca, y píxeles por metro a un píxel de la cámara. */
uniform vec3 u_growth;
vec2 spot() { return u_road <= 0. ? a_place.xy : (offRoad(a_place.xy * u_camera.w - u_camera.xy, .35) + u_camera.xy) / u_camera.w; }
float groundLevel() { return a_place.w / ${float(GROUND_STEPS)} * u_growth.x; }
/** Cuánto han salido los pretiles: crecen al acercarse, sin aparecer de golpe. */
float growthAt(float ground) {
  float away = (u_matrix * vec4(a_place.xy, ground, 1.)).w;
  return u_growth.y * clamp((u_growth.z / max(away, 1.) - ${float(DETAIL_PX[0])}) / ${float(DETAIL_PX[1] - DETAIL_PX[0])}, 0., 1.);
}
float level(int face, float growth) {
  float z = a_place.z / ${float(HEIGHT_STEPS)};
  if ((face & ${LOWERED}) != 0) z += ${float(PARAPET_M)} * (1. - growth);
  if ((face & ${RISING}) != 0) z -= 2.6 * (1. - growth);
  // Sin pretil todavía, su remate se esconde bajo la azotea.
  if ((face & 7) == ${FACE.plain}) z -= .25 * (1. - smoothstep(0., .25, growth));
  return z;
}`

export const BUILDING_VERTEX = `#version 300 es
precision highp float;
precision highp int;
${PLACE}
uniform vec3 u_sun;
uniform vec3 u_sunColour;
uniform vec3 u_skyLight;
uniform vec3 u_groundLight;
/** Principio y final de la bruma en píxeles, y cuánta hay. */
uniform vec3 u_far;
out vec3 v_seen;
out vec4 v_map;
out float v_fog;
flat out vec3 v_tint;
flat out vec4 v_look;
flat out vec3 v_light;
flat out float v_ground;
flat out int v_face;
invariant gl_Position;
void main() {
  int code = int(a_info.y);
  int face = code & 7;
  float ground = groundLevel();
  float growth = growthAt(ground);
  float z = level(code, growth);
  vec2 at = spot();
  gl_Position = u_matrix * vec4(at, ground + z, 1.);
  v_seen = vec3(at * u_camera.w, ground + z) - u_camera.xyz;
  v_ground = ground - u_camera.z;
  float facing = a_info.x / 256. * 6.2831853;
  vec3 normal = face == ${FACE.wall} ? vec3(cos(facing), sin(facing), 0.)
    : face == ${FACE.slope} ? vec3(vec2(cos(facing), sin(facing)) * .4, .916) : vec3(0., 0., 1.);
  float floors = floor(a_info.z / 4.);
  if (face == ${FACE.wall}) {
    float top = a_map.y / ${float(HEIGHT_STEPS)};
    float usable = max(1., top - ((code & ${RIM}) != 0 ? ${float(PARAPET_M)} : 0.));
    v_map = vec4(a_map.x / ${float(MAP_STEPS)}, z / usable * max(1., floors), z, top - z);
  } else {
    v_map = vec4(a_map / ${float(ROOF_STEPS)} / 12.8, z, 9.);
  }
  // A la sombra las caras también se distinguen: el cielo no alumbra igual por todos lados.
  vec3 ambient = mix(u_groundLight, u_skyLight, normal.z * .5 + .5) * (1. + .07 * normal.x - .05 * normal.y);
  v_light = ambient + u_sunColour * max(0., dot(normal, u_sun));
  // Un remate más fino que un píxel saldría a trozos: de lejos se confunde con la azotea.
  v_tint = a_tint.rgb / 255. * (face == ${FACE.plain} ? mix(.82, 1., growth) : 1.);
  v_look = vec4(a_tint.a, floors, mod(a_info.z, 4.), a_info.w);
  v_face = face;
  v_fog = u_far.y / (u_far.y - u_far.x) * (1. - u_far.x / max(gl_Position.w, 1.));
}`

/** Cuánto se ve de un punto: los edificios se transparentan donde taparían la ruta o si estorban a la cámara. */
export const SEE_ROUTE = `
uniform sampler2D u_route;
uniform highp vec3 u_routeAt;
uniform highp float u_road;
/** Distancia a la que un edificio pegado a la cámara estorba. */
uniform float u_close;
/** \`street\`: altura del suelo desde la cámara. */
float showing(vec3 seen, float street, float air) {
  vec2 here = u_routeAt.xy + seen.xy * u_routeAt.z;
  bool drawn = max(abs(here.x - .5), abs(here.y - .5)) < .5;
  // Desde dentro del coche no se transparenta nada: solo falta lo que pise la calzada.
  if (u_road > 0.) return drawn && (1. - texture(u_route, here).r) * ${float(ROAD_REACH_M)} < u_road + air ? 0. : 1.;
  float alpha = 1.;
  // Por dónde seguiría la mirada hasta el suelo: si ahí está la ruta, el edificio deja verla.
  if (seen.z < -.05) {
    float beyond = street / seen.z;
    vec2 place = u_routeAt.xy + seen.xy * beyond * u_routeAt.z;
    if (place.x > 0. && place.y > 0. && place.x < 1. && place.y < 1.) {
      alpha -= .9 * texture(u_route, place).r * smoothstep(1., 4.5, (beyond - 1.) * length(seen.xy));
    }
  }
  // La calle se dibuja más ancha de lo que es: lo que pise la propia ruta se quita del todo.
  if (drawn) alpha -= smoothstep(.72, .97, texture(u_route, here).r);
  return alpha * smoothstep(.45, 1., length(seen) / u_close);
}`

export const DICE = `
float dice(vec2 cell) {
  vec3 p = fract(vec3(cell.xyx) * .1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}`

/** La misma bruma que el terreno. */
export const AIR = `
uniform vec4 u_haze;
uniform vec4 u_horizon;
uniform vec3 u_far;
vec3 throughAir(vec3 seen, float fog) {
  if (fog <= u_haze.a) return seen;
  vec3 air = mix(u_haze.rgb, u_horizon.rgb, smoothstep(u_horizon.a, 1., fog));
  float amount = (fog - u_haze.a) / (1. - u_haze.a);
  return sqrt(mix(seen * seen, air * air, clamp(amount * amount * u_far.z, 0., 1.)));
}`

/** \`PLAIN\`: sin texturas. \`CORRIDOR\`: con la ruta detrás, se transparenta. */
export const buildingFragment = (options: { corridor: boolean; plain: boolean }) => `#version 300 es
precision highp float;
precision highp int;
precision mediump sampler2DArray;
uniform sampler2DArray u_sheet;
uniform vec3 u_accents[8];
uniform vec3 u_glass[2];
uniform float u_lit;
in vec3 v_seen;
in vec4 v_map;
in float v_fog;
flat in vec3 v_tint;
flat in vec4 v_look;
flat in vec3 v_light;
flat in float v_ground;
flat in int v_face;
out vec4 colour;

${DICE}${AIR}${options.corridor ? SEE_ROUTE : ''}

void main() {
  float alpha = 1.;
${options.corridor ? `
  // Un pelo más atrás que el relieve: donde se retiran los dos, tiene que verse el de cerca.
  alpha = showing(v_seen, v_ground, .16);
  if (alpha < .03) discard;` : ''}
  bool wall = v_face == ${FACE.wall};
  float grain = max(fwidth(v_map.x), fwidth(v_map.y));
  float seed = v_look.w;
  vec3 paint;
  float glass = 0.;
  float shine = .78;
${options.plain ? `
  paint = v_tint;
  if (wall && v_map.y > 0. && v_map.y < v_look.y) paint *= .9;` : `
  if (v_face == ${FACE.plain}) paint = v_tint;
  else {
    vec3 at;
    if (!wall) at = vec3(v_map.xy, v_look.x);
    else if (v_map.y < 0. || v_map.y >= v_look.y) at = vec3(v_map.x * .25 + seed * .13, v_map.z / -13.6, ${float(SHEET_LAYER.liso)});
    else if (v_map.y < 1.) at = vec3(v_map.x * .25, (v_look.z + v_map.y) * -.25, ${float(SHEET_LAYER.bajos)} + mod(seed, ${float(GROUND_SETS)}));
    else at = vec3(v_map.x * .25, (v_map.y + (v_look.x == ${float(SHEET_LAYER.nave)} ? 0. : floor(seed / 5.))) * -.25, v_look.x);
    vec4 stuff = texture(u_sheet, at);
    shine = stuff.r;
    glass = stuff.a;
    float rest = max(0., 1. - stuff.g - stuff.b - stuff.a);
    paint = (v_tint * stuff.g + u_accents[int(seed) & 7] * stuff.b + rest * .94) * shine * 1.28;
  }`}
  vec3 seen = paint * v_light;
  if (wall) {
    // Más oscuro junto al suelo, y un filo de luz arriba que recorta el edificio.
    seen *= mix(.74, 1., smoothstep(-.4, 2.6, v_map.z));
    float edge = clamp(1.2 - fwidth(v_map.z) * 1.6, 0., 1.);
    seen *= 1. + edge * (.1 * smoothstep(.42, .3, v_map.w) - .12 * smoothstep(.95, .5, v_map.w) * step(.42, v_map.w));
  }
  if (glass > .004) {
    vec2 cell = floor(v_map.xy) + seed;
    float one = dice(cell);
    vec3 pane = mix(u_glass[0], u_glass[1], clamp(shine * 1.1 - .12 + (one - .5) * .3 * clamp(1.4 - grain, 0., 1.), 0., 1.));
    if (u_lit > 0.) {
      float far = smoothstep(.35, 1., grain);
      float on = mix(step(dice(cell + 17.3), u_lit), u_lit, far);
      pane = mix(pane, mix(vec3(.95, .69, .38), vec3(.9, .84, .7), one) * (.45 + shine * .7), on);
    }
    seen += pane * glass;
  }
  seen = throughAir(seen, v_fog);
  colour = vec4(seen * alpha, alpha);
}`

export const DEPTH_FRAGMENT = `#version 300 es
precision mediump float;
out vec4 colour;
void main() { colour = vec4(0.); }`

/** La sombra es el propio edificio aplastado contra el suelo hacia el lado contrario al sol. */
export const SHADOW_VERTEX = `#version 300 es
precision highp float;
precision highp int;
${PLACE}
/** Metros de sombra por metro de alto. */
uniform vec2 u_cast;
uniform vec3 u_far;
out vec2 v_at;
out float v_fog;
void main() {
  float ground = groundLevel();
  float z = max(0., level(int(a_info.y), growthAt(ground)));
  vec2 place = spot() + u_cast * z / u_camera.w;
  gl_Position = u_matrix * vec4(place, ground + .2, 1.);
  v_at = place * u_camera.w - u_camera.xy;
  v_fog = u_far.y / (u_far.y - u_far.x) * (1. - u_far.x / max(gl_Position.w, 1.));
}`

export const SHADOW_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_route;
uniform highp vec3 u_routeAt;
uniform highp float u_road;
uniform float u_shadow;
in vec2 v_at;
in float v_fog;
out vec4 colour;
void main() {
  // Sobre la ruta casi no se nota: tiene que verse siempre igual.
  float route = u_road > 0. ? 0. : texture(u_route, u_routeAt.xy + v_at * u_routeAt.z).r;
  colour = vec4(.02, .03, .06, 1.) * u_shadow * (1. - .7 * route) * clamp(1.6 - v_fog * 1.6, 0., 1.);
}`
