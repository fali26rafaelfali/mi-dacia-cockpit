/** Una sola luz para todo el paisaje: edificios, sombras, bruma y cielo cuentan la misma hora y el mismo tiempo. */

/** A partir de aquí la bruma va tomando el color del horizonte (de 0 a 1). */
export const HORIZON_BLEND = .8

export type Rgb = readonly [red: number, green: number, blue: number]

export interface LandscapeLight {
  /** De dónde viene el sol, en grados desde el norte y sobre el horizonte. */
  azimuthDeg: number
  heightDeg: number
  /** La misma dirección: este, sur y arriba. */
  sun: Rgb
  sunColour: Rgb
  /** Luz que llega de arriba y la que rebota del suelo, a la sombra. */
  skyLight: Rgb
  groundLight: Rgb
  /** Lo que oscurecen las sombras del suelo, de 0 a 1. */
  shadow: number
  sky: Rgb
  horizon: Rgb
  haze: Rgb
  /** Desde dónde empieza la bruma: 0 junto a la cámara, 1 en el fondo. */
  hazeStart: number
  /** Metros a los que el aire se ha comido casi dos tercios de lo que hay detrás. */
  visibilityM: number
  /** El mar tal como sale en el mapa. */
  water: Rgb
  glassDark: Rgb
  glassBright: Rgb
  /** Parte de las ventanas con la luz encendida. */
  litWindows: number
  /** Nubes en el cielo, de 0 a 1. */
  clouds: number
  /** La luz de los volúmenes que dibuja MapLibre: las flechas de giro y los edificios de reserva. */
  lightColour: Rgb
  lightStrength: number
}

export interface LightConditions {
  isDay: boolean
  /** Código de tiempo de Open-Meteo. */
  code: number
  fog: boolean
  /** Fuerza de la lluvia que cae aquí, de 0 a 1. Sin ella se supone la de su código. */
  rain?: number
}

const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as unknown as Rgb
export const toHex = (colour: Rgb) => `#${colour.map((part) => Math.round(Math.min(1, Math.max(0, part)) * 255).toString(16).padStart(2, '0')).join('')}`
const mix = (a: Rgb, b: Rgb, amount: number) => a.map((part, index) => part + (b[index] - part) * amount) as unknown as Rgb

/** Ventanas encendidas en plena noche. Al anochecer se va de ninguna a estas. */
export const NIGHT_WINDOWS = .24

/** Color del agua en el mapa. */
export const WATER = '#8fbdd3'

/** Cualquier color del suelo, a la luz de la luna. */
export const atNight = (colour: string) => toHex(mix(rgb(colour), rgb('#1b2536'), .42))

/** Despejado se ve África; lloviendo, apenas la sierra de al lado. */
const visibility = ({ code, fog, rain }: LightConditions) => fog ? 700 : rain ? 9_000 * (2_600 / 9_000) ** rain : code >= 80 ? 3_500 : code > 3 ? 5_000 : [38_000, 34_000, 30_000, 24_000][Math.max(0, code)]

/** `hour` con decimales, en hora local. */
export function landscapeLight({ isDay, code, fog, rain = 0 }: LightConditions, hour: number): LandscapeLight {
  const visibilityM = visibility({ isDay, code, fog, rain })
  const azimuthDeg = (((hour - 6) / 12) * 180 + 90 + 360) % 360
  // De noche, una luna alta: que se distingan los volúmenes sin sombras largas.
  const heightDeg = isDay ? Math.min(56, Math.max(24, 62 * Math.sin(Math.PI * (hour - 6) / 13))) : 52
  const [azimuth, height] = [azimuthDeg * Math.PI / 180, heightDeg * Math.PI / 180]
  const sun: Rgb = [Math.sin(azimuth) * Math.cos(height), -Math.cos(azimuth) * Math.cos(height), Math.sin(height)]
  const common = { azimuthDeg, heightDeg, sun, visibilityM }
  if (!isDay) {
    const haze = rgb(fog ? '#4a5361' : '#26334a')
    return {
      ...common, haze, water: rgb(atNight(WATER)), sunColour: rgb('#2f3a4e'), skyLight: rgb('#7f8696'), groundLight: rgb('#6b6a72'), shadow: .16,
      sky: rgb('#0a1424'), horizon: rgb(fog ? '#4a5361' : '#2a3850'), hazeStart: fog ? 0 : .42,
      glassDark: rgb('#141b28'), glassBright: rgb('#2a3850'), litWindows: NIGHT_WINDOWS, clouds: 0, lightColour: rgb('#8ab4e8'), lightStrength: .25,
    }
  }
  // 0 despejado, 1 cubierto. Las nubes sueltas (códigos 1 y 2) aún dejan pasar el sol.
  const cloud = fog ? 1 : code === 0 ? 0 : code === 1 ? .25 : code === 2 ? .55 : code === 3 ? .85 : 1
  const low = Math.min(1, Math.max(0, (34 - heightDeg) / 10)) * (1 - cloud)
  const haze = mix(mix(rgb('#cbdde8'), rgb('#e3d6c6'), low), rgb(fog ? '#d6dada' : '#c6ced3'), cloud)
  // Cuanto más llueve, más gruesa es la nube: llega menos luz y el fondo se vuelve gris.
  const thick = (colour: Rgb, wet: string) => mix(colour, rgb(wet), rain)
  return {
    ...common, haze: thick(haze, '#9fa9ae'), water: rgb(WATER),
    sunColour: thick(mix(mix(rgb('#6e6550'), rgb('#775f46'), low), rgb('#3f4143'), cloud), '#26282a'),
    skyLight: thick(mix(rgb('#b4bdc6'), rgb('#c8ccd0'), cloud), '#a9b0b6'),
    groundLight: thick(mix(rgb('#a59d90'), rgb('#b0ada7'), cloud), '#94938f'),
    shadow: .36 - .2 * cloud,
    sky: thick(mix(rgb('#5f9fd0'), rgb(fog ? '#c3cbcf' : '#93a4b1'), cloud), '#6d7a84'),
    horizon: thick(mix(mix(rgb('#d3e3ec'), rgb('#ecdcc8'), low), rgb(fog ? '#d9dddd' : '#ccd4d8'), cloud), '#a4aeb3'),
    hazeStart: fog ? 0 : .42,
    glassDark: mix(rgb('#2b3a48'), rgb('#39444d'), cloud), glassBright: mix(rgb('#86a3b8'), rgb('#93a0a9'), cloud),
    litWindows: 0, clouds: fog ? 0 : .25 + .55 * cloud,
    lightColour: mix(rgb('#fff1d5'), rgb('#e2e7eb'), cloud), lightStrength: .72 - .22 * cloud,
  }
}
