import { BEND, HEIGHT_STEPS, REACH_M } from './mountainMesh'
import { STEEPEST } from './mountainPaint'
import { MOONLIT, SHARPER } from './reliefPaint'

/** Lo que ejecuta la tarjeta gráfica para las montañas del fondo. */

/** Lo que se hunde, en metros, la parte que debe quedar por debajo de otra más fina. */
const SINK_M = 10

export const MOUNTAIN_VERTEX = `#version 300 es
layout(location = 0) in vec4 a_place;
/** Metros desde el centro de la zona a la pantalla. */
uniform mat4 u_matrix;
/** Paso de la cuadrícula en metros, media anchura en casillas, y casillas que quedan bajo la cuadrícula fina. */
uniform vec3 u_grid;
/** Dónde está la cámara, en metros. */
uniform vec3 u_camera;
/** Plano cercano y distancia desde la que manda este dibujo, en unidades de la matriz y en metros. */
uniform vec3 u_from;
out vec2 v_uv;
/** Metros desde el centro de la zona, y distancia a la cámara. */
out vec3 v_at;
void main() {
  vec2 cell = a_place.xy - u_grid.y;
  vec2 at = cell * u_grid.x;
  vec2 away = at - u_camera.xy;
  float metres = length(away);
  float high = a_place.z / ${HEIGHT_STEPS}. - metres * metres * ${BEND.toExponential(6)};
  // Por debajo de la cuadrícula fina y del terreno cercano, para no asomar por encima.
  high -= ${SINK_M}. * clamp((u_grid.z - max(abs(cell.x), abs(cell.y))) * .5, 0., 1.);
  high -= ${SINK_M}. * clamp(1. - metres / u_from.z, 0., 1.);
  gl_Position = u_matrix * vec4(at, high, 1.);
  // Fondo en el infinito: el de MapLibre corta a pocos kilómetros.
  gl_Position.z = gl_Position.w - 2. * u_from.x;
  v_uv = a_place.xy / (u_grid.y * 2.);
  v_at = vec3(at, metres);
}`

export const mountainFragment = (detailed: boolean) => `#version 300 es
precision highp float;
uniform sampler2D u_colours;
uniform sampler2D u_shapes;
uniform sampler2D u_noise;
uniform vec3 u_sun;
uniform vec3 u_sunColour;
uniform vec3 u_skyLight;
uniform vec3 u_groundLight;
uniform vec3 u_water;
/** Color del aire de cerca y del fondo; desde dónde se nota y cada cuántos metros se come casi dos tercios. */
uniform vec4 u_air;
uniform vec4 u_horizon;
/** Cuánta noche hay, y luces encendidas. */
uniform vec2 u_night;
/** Lo que se oscurece lo más cercano, para casar con la foto del satélite. */
uniform vec3 u_tint;
/** Dónde caen los dibujos repetidos, para que sean los mismos que en las laderas de cerca. */
uniform vec2 u_noiseAt;
in vec2 v_uv;
in vec3 v_at;
out vec4 colour;
void main() {
  vec4 ground = texture(u_colours, v_uv);
  vec4 shape = texture(u_shapes, v_uv);
  float metres = v_at.z;
  vec2 slope = (shape.rg - .5) * ${(STEEPEST * 2).toFixed(1)};
  float land = 1. - smoothstep(.35, .65, ground.a);
  vec3 seen = ground.rgb;
${detailed ? `  float wild = smoothstep(.06, .2, length(slope)) * land * (1. - shape.a);
  vec2 at = v_at.xy + u_noiseAt;
  // Corros de monte y, en lo más empinado, grietas en la roca.
  vec4 clumps = texture(u_noise, at / 610.);
  vec4 patchy = texture(u_noise, vec2(at.x * .819 + at.y * .574, at.y * .819 - at.x * .574) / 1900.);
  float close = 1. - smoothstep(6000., 16000., metres);
  seen *= 1. - wild * close * ((clumps.g - .3) * .42 * (1. - shape.b) + (clumps.b - .4) * .5 * shape.b);
  slope += (patchy.br - .45) * wild * close * .5;
` : ''}  vec3 facing = normalize(vec3(-slope * ${SHARPER.toFixed(2)}, 1.));
  float sunny = max(0., dot(facing, u_sun));
  vec3 ambient = mix(u_groundLight, u_skyLight, facing.z * .5 + .5) * (1. + .07 * facing.x - .05 * facing.y);
  vec3 lit = (ambient + u_sunColour * sunny * 1.2) / (u_skyLight + u_sunColour * u_sun.z * 1.2);
  // De noche el relieve casi no se lee: queda el bulto, más oscuro cuanto más lejos. En el empalme, como el de cerca.
  float moonlit = mix(1., ${MOONLIT}, smoothstep(.06, .2, length(slope)));
  seen *= mix(lit, mix(vec3(1.), lit, .35), u_night.x);
  seen = mix(seen, mix(seen, vec3(.106, .145, .212), .42) * mix(moonlit, .34, smoothstep(u_air.a, u_air.a + 6500., metres)), u_night.x);
  if (u_night.y > 0.) {
    float lamps = texture(u_noise, (v_at.xy + u_noiseAt) / 900.).a;
    seen += vec3(1., .74, .42) * smoothstep(.6, .78, lamps) * shape.a * u_night.y;
  }
  seen *= mix(u_tint, vec3(1.), smoothstep(8000., 26000., metres));
  // El mar refleja más cielo cuanto más lejos. Empieza donde acaba el de MapLibre, para que no haya un escalón.
  vec3 sea = mix(u_water, u_horizon.rgb, .55 * smoothstep(u_air.a, u_air.a + 13000., metres));
  seen = mix(sea, seen, land);
  float haze = 1. - exp(-max(0., metres - u_air.a) / u_horizon.a);
  haze = max(haze, smoothstep(${(REACH_M * .72).toFixed(1)}, ${(REACH_M * 1.01).toFixed(1)}, metres));
  vec3 air = mix(u_air.rgb, u_horizon.rgb, smoothstep(9000., ${(REACH_M * .9).toFixed(1)}, metres));
  seen = sqrt(mix(seen * seen, air * air, haze));
  colour = vec4(seen + (fract(sin(dot(gl_FragCoord.xy, vec2(41.3, 289.1))) * 43758.5453) - .5) / 200., 1.);
}`

/**
 * Telón: deja escrito que hay algo a cierta distancia, de modo que el terreno y las casas que MapLibre dibuje más
 * allá no tapen las montañas. El borde se deshace en puntos para que no se vea dónde cambia uno por otro.
 */
export const CURTAIN_VERTEX = `#version 300 es
void main() { gl_Position = vec4(float(gl_VertexID & 1) * 4. - 1., float(gl_VertexID >> 1) * 4. - 1., 0., 1.); }`

export const CURTAIN_FRAGMENT = `#version 300 es
precision highp float;
/** Los dos números de la proyección que dan la profundidad, y entre qué distancias se deshace. */
uniform vec4 u_depth;
out vec4 colour;
void main() {
  float grain = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
  float away = mix(u_depth.z, u_depth.w, grain);
  gl_FragDepth = clamp(((u_depth.x + u_depth.y / away) * gl_DepthRange.diff + gl_DepthRange.near + gl_DepthRange.far) * .5, 0., 1.);
  colour = vec4(0.);
}`
