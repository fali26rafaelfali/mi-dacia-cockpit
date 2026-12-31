import { distanceBetween } from './route'
import type { DriveRoute, RouteManeuver } from './types'

export interface NavigationInstruction {
  maneuver: RouteManeuver | null
  distanceM: number
  distanceLabel: string
  instruction: string
  shortInstruction: string
  arrow: string
}

export interface GuidancePresentation {
  instruction: string
  roadName: string
  arrow: string
  approachingTurn: boolean
}

export interface VoiceGuidance {
  stage: 'far' | 'near' | 'now'
  message: string
  /** Lo mismo con las palabras que hay grabadas: sin nombres de calles y con la distancia redondeada. */
  recorded: string
}

/** Último aviso de giro que ha dicho la voz. */
export interface SpokenGuidance {
  maneuver: RouteManeuver
  stage: VoiceGuidance['stage']
  atMs: number
}

/** Distancias de las frases grabadas. Seguidas, para no redondear mucho. */
export const RECORDED_NEAR_M = [30, 50, 100, 150, 200, 250, 300, 400, 500]
export const RECORDED_FAR_M = [
  150, 200, 300, 400, 500, 600, 700, 800, 900,
  ...[1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200].map((km) => km * 1000),
]
const closest = (options: number[], distanceM: number) => options.reduce((best, option) => Math.abs(option - distanceM) < Math.abs(best - distanceM) ? option : best)

const ordinal = (exit: number) => {
  const names = ['', 'primera', 'segunda', 'tercera', 'cuarta', 'quinta', 'sexta']
  return names[exit] ?? `${exit}.ª`
}

export function formatNavigationDistance(distanceM: number): string {
  if (distanceM < 950) {
    const meters = Math.max(10, Math.round(distanceM / 10) * 10)
    return `${meters} ${meters === 1 ? 'metro' : 'metros'}`
  }
  const kilometers = Number((distanceM / 1000).toFixed(1))
  return `${kilometers.toLocaleString('es-ES', { maximumFractionDigits: 1 })} ${kilometers === 1 ? 'kilómetro' : 'kilómetros'}`
}

function arrowFor(maneuver: RouteManeuver): string {
  if (/roundabout|rotary/.test(maneuver.type)) return '⟳'
  if (maneuver.type === 'arrive') return '●'
  if (maneuver.type === 'waypoint') return '◆'
  if (maneuver.modifier.includes('left')) return maneuver.modifier.includes('slight') ? '↖' : '←'
  if (maneuver.modifier.includes('right')) return maneuver.modifier.includes('slight') ? '↗' : '→'
  if (maneuver.modifier === 'uturn') return '↶'
  return '↑'
}

function describe(maneuver: RouteManeuver, destination: string): { full: string; short: string } {
  const road = maneuver.roadName ? ` hacia ${maneuver.roadName}` : ''
  if (maneuver.type === 'arrive') return { full: `Has llegado a ${destination}`, short: 'Llegada al destino' }
  if (maneuver.type === 'waypoint') return { full: maneuver.stopName ? `Tu parada: ${maneuver.stopName}` : 'Tu parada', short: 'Tu parada' }
  if (/exit roundabout|exit rotary/.test(maneuver.type)) return { full: `Sal de la rotonda${road}`, short: 'Sal de la rotonda' }
  if (/roundabout|rotary/.test(maneuver.type)) {
    const exit = maneuver.exit && maneuver.exit > 0 ? `la ${ordinal(maneuver.exit)} salida` : 'la salida indicada'
    return { full: `En la rotonda, toma ${exit}${road}`, short: `Rotonda · ${exit}` }
  }
  if (maneuver.type === 'merge') return { full: `Incorpórate${road}`, short: 'Incorpórate' }
  if (maneuver.type === 'fork') {
    const side = maneuver.modifier.includes('left') ? 'izquierda' : 'derecha'
    return { full: `Mantente a la ${side}${road}`, short: `Mantente a la ${side}` }
  }
  if (/on ramp|off ramp|ramp/.test(maneuver.type)) {
    const side = maneuver.modifier.includes('left') ? 'izquierda' : 'derecha'
    return { full: `Toma la salida a la ${side}${road}`, short: `Toma la salida` }
  }
  if (maneuver.modifier === 'uturn') return { full: `Haz un cambio de sentido${road}`, short: 'Cambio de sentido' }
  if (maneuver.modifier.includes('left')) {
    const action = maneuver.modifier.includes('slight') ? 'Continúa ligeramente a la izquierda' : 'Gira a la izquierda'
    return { full: `${action}${road}`, short: action }
  }
  if (maneuver.modifier.includes('right')) {
    const action = maneuver.modifier.includes('slight') ? 'Continúa ligeramente a la derecha' : 'Gira a la derecha'
    return { full: `${action}${road}`, short: action }
  }
  return { full: maneuver.roadName ? `Continúa por ${maneuver.roadName}` : 'Continúa recto', short: 'Continúa recto' }
}

function sayGuidance(stage: VoiceGuidance['stage'], maneuver: RouteManeuver, distanceLabel: string, currentRoad: string): string {
  const roundabout = /roundabout|rotary/.test(maneuver.type)
  const road = maneuver.roadName ? ` hacia ${maneuver.roadName}` : ''
  const exit = maneuver.exit && maneuver.exit > 0 ? `la ${ordinal(maneuver.exit)} salida` : 'la salida indicada'
  const { full } = describe(maneuver, '')
  const instruction = full.charAt(0).toLowerCase() + full.slice(1)
  if (maneuver.type === 'arrive') return stage === 'now' ? 'Tu destino está justo delante' : `En ${distanceLabel} llegarás a tu destino`
  if (maneuver.type === 'waypoint' && stage !== 'far') return stage === 'now' ? 'Tu parada está justo delante' : `En ${distanceLabel} llegarás a tu parada`
  if (stage === 'now') return roundabout ? `En la rotonda, toma ${exit}${road}` : `Ahora, ${instruction}`
  if (stage === 'near') return roundabout ? `En ${distanceLabel}, entra en la rotonda y toma ${exit}${road}` : `En ${distanceLabel}, ${instruction}`
  return `Continúa ${distanceLabel}${currentRoad ? ` por ${currentRoad}` : ' por esta vía'}`
}

export function recordedGuidance(stage: VoiceGuidance['stage'], maneuver: RouteManeuver, distanceM: number): string {
  const distance = closest(stage === 'far' ? RECORDED_FAR_M : RECORDED_NEAR_M, distanceM)
  return sayGuidance(stage, { ...maneuver, roadName: '' }, formatNavigationDistance(distance), '')
}

export function getVoiceGuidance(navigation: NavigationInstruction, currentRoad: string, speedKph = 0): VoiceGuidance | null {
  const maneuver = navigation.maneuver
  if (!maneuver || /exit roundabout|exit rotary/.test(maneuver.type)) return null
  const distance = navigation.distanceM
  const nowThreshold = Math.min(65, Math.max(20, speedKph / 3.6 * 3))
  const nearThreshold = Math.min(500, Math.max(115, speedKph / 3.6 * 12))
  const stage = distance <= nowThreshold ? 'now' : distance <= nearThreshold ? 'near' : 'far'
  return {
    stage,
    message: sayGuidance(stage, maneuver, navigation.distanceLabel, currentRoad),
    recorded: recordedGuidance(stage, maneuver, distance),
  }
}

// Avanza de fase sin volver a emitir avisos antiguos si oscila el GPS.
export function shouldAnnounceGuidance(previous: VoiceGuidance['stage'] | undefined, next: VoiceGuidance['stage']): boolean {
  const order = { far: 0, near: 1, now: 2 }
  return previous === undefined || order[next] > order[previous]
}

/**
 * Al cambiar de ruta, la fase ya dicha si el próximo giro es el que se acaba de anunciar.
 * Caduca a los 30 s y no vale si el giro vuelve a estar lejos: quien se lo pasa y da la vuelta necesita oírlo otra vez.
 */
export function carriedStage(last: SpokenGuidance | null, maneuver: RouteManeuver, stage: VoiceGuidance['stage'], nowMs: number): VoiceGuidance['stage'] | undefined {
  if (!last || nowMs - last.atMs > 30_000 || (stage === 'far' && last.stage !== 'far')) return undefined
  const same = last.maneuver.type === maneuver.type && last.maneuver.modifier === maneuver.modifier
    && last.maneuver.exit === maneuver.exit && last.maneuver.roadName === maneuver.roadName
    && distanceBetween(last.maneuver.coordinate, maneuver.coordinate) < 20
  return same ? last.stage : undefined
}

/** Segundos hasta el destino según el servicio de rutas (sin tráfico), o null si no los ha dado. */
export function getRemainingSeconds(route: DriveRoute, distanceM: number): number | null {
  if (!route.legTimes.length) return null
  return route.legTimes.reduce((total, { startM, endM, durationS }) => {
    if (distanceM >= endM) return total
    const pending = distanceM <= startM ? 1 : (endM - distanceM) / (endM - startM)
    return total + durationS * pending
  }, 0)
}

export function getNavigationInstruction(route: DriveRoute, distanceM: number, destination: string): NavigationInstruction {
  const maneuver = route.maneuvers.find((candidate) => candidate.distanceM > distanceM + 4) ?? null
  if (!maneuver) return { maneuver: null, distanceM: 0, distanceLabel: '0 m', instruction: `Has llegado a ${destination}`, shortInstruction: 'Llegada al destino', arrow: '●' }
  const remaining = Math.max(0, maneuver.distanceM - distanceM)
  const description = describe(maneuver, destination)
  return { maneuver, distanceM: remaining, distanceLabel: formatNavigationDistance(remaining), instruction: description.full, shortInstruction: description.short, arrow: arrowFor(maneuver) }
}

/** Más separados que esto, el segundo cartel sale con tiempo de sobra. */
const THEN_WITHIN_M = 250

export interface ThenInstruction {
  arrow: string
  text: string
  /** Desde que se termina el primero. */
  distance: string
}

/** El giro que viene pegado al próximo, para colocarse bien antes de hacer el primero. */
export function getThenInstruction(route: DriveRoute, { maneuver: first }: NavigationInstruction): ThenInstruction | null {
  if (!first) return null
  let fromM = first.distanceM
  for (const next of route.maneuvers.slice(route.maneuvers.indexOf(first) + 1)) {
    // Salir de la rotonda es parte de tomarla: se cuenta desde ahí.
    if (/exit roundabout|exit rotary/.test(next.type)) { fromM = next.distanceM; continue }
    const arrow = arrowFor(next)
    if (arrow === '↑') continue
    const gapM = next.distanceM - fromM
    return gapM > THEN_WITHIN_M ? null : { arrow, text: describe(next, '').short, distance: `${Math.max(10, Math.round(gapM / 10) * 10)} m` }
  }
  return null
}

export function getGuidancePresentation(navigation: NavigationInstruction, currentRoad: string, destination: string): GuidancePresentation {
  const approachingTurn = navigation.distanceM <= 115
  if (approachingTurn || !navigation.maneuver) {
    return {
      instruction: navigation.instruction,
      roadName: navigation.maneuver?.roadName ?? currentRoad,
      arrow: navigation.arrow,
      approachingTurn,
    }
  }
  return {
    instruction: currentRoad ? `Continúa recto por ${currentRoad}` : `Continúa recto hacia ${destination}`,
    roadName: currentRoad || `dirección ${destination}`,
    arrow: '↑',
    approachingTurn: false,
  }
}
