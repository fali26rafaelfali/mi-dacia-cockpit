import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from 'maplibre-gl'
import { hazeRange } from './buildingLayer'
import { compile, type Program } from './buildingProgram'
import { HORIZON_BLEND, type LandscapeLight } from './landscapeLight'

/**
 * Fondo del paisaje. MapLibre pinta el cielo solo por encima del horizonte y el terreno se acaba antes de
 * llegar a él: entre los dos quedaba una cuña negra. Este fondo la cubre con la misma bruma del terreno.
 */

/** Lo que baja por debajo del horizonte, en mitades de pantalla. */
const BELOW = .4

const VERTEX = `#version 300 es
uniform float u_bottom;
out vec2 v_at;
void main() {
  v_at = vec2(float(gl_VertexID & 1) * 2. - 1., gl_VertexID > 1 ? 1. : u_bottom);
  gl_Position = vec4(v_at, 1., 1.);
}`

const FRAGMENT = `#version 300 es
precision highp float;
uniform vec3 u_sky;
uniform vec3 u_low;
uniform vec3 u_water;
uniform vec4 u_haze;
/** Alto de la cámara sobre el mar, principio y final de la bruma, y cuánta hay. */
uniform vec4 u_ground;
uniform vec3 u_sunColour;
/** Dónde queda el horizonte en la pantalla y tangente de medio campo de visión, a lo ancho y a lo alto. */
uniform vec4 u_lens;
/** Hacia dónde se mira y dónde está el sol, en vueltas; altura del sol y cantidad de nubes. */
uniform vec4 u_view;
in vec2 v_at;
out vec4 colour;
float dice(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
/** Manchas suaves que casan al dar la vuelta completa. */
float cloud(vec2 p, float turns) {
  vec2 cell = floor(p), f = p - cell;
  f = f * f * (3. - 2. * f);
  vec2 x = mod(vec2(cell.x, cell.x + 1.), turns);
  return mix(mix(dice(vec2(x.x, cell.y)), dice(vec2(x.y, cell.y)), f.x), mix(dice(vec2(x.x, cell.y + 1.)), dice(vec2(x.y, cell.y + 1.)), f.x), f.y);
}
void main() {
  vec2 at = (v_at - u_lens.xy) * u_lens.zw;
  float high = clamp(at.y * 3.2, 0., 1.);
  vec3 seen = mix(u_low, u_sky, 1. - pow(1. - high, 2.4));
  if (at.y > 0.) {
    float turn = u_view.x + atan(at.x) / 6.2831853;
    float wisps = cloud(vec2(turn * 36., at.y * 26.), 36.) * .55 + cloud(vec2(turn * 90., at.y * 70.), 90.) * .3 + cloud(vec2(turn * 240., at.y * 170.), 240.) * .15;
    seen = mix(seen, mix(u_low, vec3(1.), .4), smoothstep(.48, .82, wisps) * u_view.w * smoothstep(.01, .09, at.y) * .7);
    float away = length(vec2((fract(turn - u_view.y + .5) - .5) * 6.2831853, at.y - u_view.z));
    seen += u_sunColour * .3 * exp(-away * away * 4.);
  } else {
    // Donde el terreno se acaba sigue un mar llano, con la misma cuenta de bruma que usa MapLibre.
    float away = u_ground.x / max(-at.y, .0001);
    float depth = min(1., u_ground.z / (u_ground.z - u_ground.y) * (1. - u_ground.y / away));
    float amount = max(0., depth - u_haze.a) / (1. - u_haze.a);
    vec3 air = mix(u_haze.rgb, u_low, smoothstep(${HORIZON_BLEND}, 1., depth));
    seen = sqrt(mix(u_water * u_water, air * air, amount * amount * u_ground.w));
  }
  // Un pelo de grano evita las bandas del degradado.
  colour = vec4(seen + (dice(gl_FragCoord.xy) - .5) / 200., 1.);
}`

/** Dónde cae en la pantalla el horizonte hacia el que se mira: de -1 a 1, o más si queda fuera. */
export function horizonAt(matrix: ArrayLike<number>, bearingDeg: number): [x: number, y: number] {
  const [east, south] = [Math.sin(bearingDeg * Math.PI / 180), -Math.cos(bearingDeg * Math.PI / 180)]
  const [x, y, w] = [0, 1, 3].map((row) => matrix[row] * east + matrix[4 + row] * south)
  return [x / w, y / w]
}

export class SkyLayer implements CustomLayerInterface {
  readonly type = 'custom' as const
  readonly renderingMode = '2d' as const
  readonly id: string
  private map: MapLibreMap | null = null
  private sky: Program | null = null
  private empty: WebGLVertexArrayObject | null = null
  private light: LandscapeLight | null = null

  constructor(id: string) {
    this.id = id
  }

  setLight(light: LandscapeLight): void {
    this.light = light
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map
    this.empty = gl.createVertexArray()
    try {
      this.sky = compile(gl, VERTEX, FRAGMENT)
    } catch (error) {
      // Sin este fondo queda el cielo de MapLibre, que también vale.
      console.warn('[Cielo]', error)
    }
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    gl.deleteVertexArray(this.empty)
    if (this.sky) gl.deleteProgram(this.sky.program)
    this.sky = this.map = this.empty = null
  }

  render(gl: WebGL2RenderingContext, { defaultProjectionData, projectionMatrix, nearZ, farZ, fov }: CustomRenderMethodInput): void {
    const { map, sky, light } = this
    if (!map || !sky || !light || (defaultProjectionData.projectionTransition ?? 0) > .01) return
    const bearing = map.getBearing()
    const [x, y] = horizonAt(defaultProjectionData.mainMatrix as ArrayLike<number>, bearing)
    // Con la cámara mirando hacia abajo el horizonte queda fuera de la pantalla.
    if (map.getPitch() < 45 || !(y - BELOW < 1)) return
    const { program, at } = sky
    gl.useProgram(program)
    gl.uniform1f(at.u_bottom, Math.max(-1, y - BELOW))
    gl.uniform3fv(at.u_sky, light.sky)
    gl.uniform3fv(at.u_low, light.horizon)
    gl.uniform3fv(at.u_water, light.water)
    gl.uniform4f(at.u_haze, ...light.haze, light.hazeStart)
    const pitch = map.getPitch()
    const { seaPx, hazy } = hazeRange(map, { nearZ, fov })
    gl.uniform4f(at.u_ground, seaPx / Math.tan(pitch * Math.PI / 180), seaPx, farZ, hazy)
    gl.uniform3fv(at.u_sunColour, light.sunColour)
    gl.uniform4f(at.u_lens, x, y, 1 / Math.abs(projectionMatrix[0]), 1 / Math.abs(projectionMatrix[5]))
    gl.uniform4f(at.u_view, (bearing + 360) / 360, light.azimuthDeg / 360, Math.tan(light.heightDeg * Math.PI / 180), light.clouds)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(this.empty)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindVertexArray(null)
    gl.enable(gl.BLEND)
  }
}
