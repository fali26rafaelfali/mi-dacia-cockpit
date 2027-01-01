import { SPEED_WARNING_RANGE } from '../../core/storage'
import { RECORDED_FAR_M, RECORDED_NEAR_M, recordedGuidance } from '../map/navigation'
import type { RainAhead } from '../map/routeWeather'
import type { RouteManeuver } from '../map/types'
import type { TrafficKind } from '../traffic/traffic'

export const VOICE_TEST = 'La voz funciona. Así sonarán las indicaciones.'
export const townPhrase = (town: string) => `Circulas por ${town}`
export const TOLL_PHRASE = 'Esta ruta tiene peajes'
const RAIN_KM = [2, 3, 5, 10, 15, 20]
const sayRain = (snow: boolean, km: number | null) => `Puede ${snow ? 'nevar' : 'llover'} ${km === null ? 'muy cerca' : `en unos ${km} kilómetros`}`
/** Es una previsión: puede que no llueva. Null si queda tan lejos que aún no hace falta decirlo. */
export function rainPhrase({ distanceM, snow }: RainAhead): string | null {
  const km = distanceM / 1000
  if (km > 22.5) return null
  return sayRain(snow, km < 1.5 ? null : RAIN_KM.reduce((best, candidate) => Math.abs(candidate - km) < Math.abs(best - km) ? candidate : best))
}
export const speedPhrase = (kph: number) => `Has pasado de ${kph} kilómetros por hora`

const CAMERA_PLACES: [fromM: number, text: string][] = [[750, 'a un kilómetro'], [400, 'a 500 metros'], [150, 'a 300 metros'], [0, 'muy cerca']]
const sayCamera = (section: boolean, place: string) => `Radar ${section ? 'de tramo' : 'fijo'} ${place}`
export const cameraPhrase = (section: boolean, distanceM: number) => sayCamera(section, CAMERA_PLACES.find(([fromM]) => distanceM >= fromM)![1])
export const SECTION_START_PHRASE = 'Empieza el radar de tramo'
export const SECTION_END_PHRASE = 'Fin del radar de tramo'
export const zonePhrase = (forbidden: boolean) => `Vas a entrar en una zona de bajas emisiones. ${forbidden ? 'Este coche no tiene etiqueta' : 'Comprueba si este coche puede'}`
export const TRAFFIC_NAMES: Record<TrafficKind, string> = { accident: 'Accidente', jam: 'Atasco', closed: 'Carretera cortada', lane: 'Carril cortado', works: 'Obras', breakdown: 'Coche averiado', danger: 'Peligro' }
const TRAFFIC_PLACES: typeof CAMERA_PLACES = [[2_500, 'a tres kilómetros'], [1_500, 'a dos kilómetros'], ...CAMERA_PLACES]
const sayTraffic = (kind: TrafficKind, place: string) => `${TRAFFIC_NAMES[kind]} ${place}`
export const trafficPhrase = (kind: TrafficKind, distanceM: number) => sayTraffic(kind, TRAFFIC_PLACES.find(([fromM]) => distanceM >= fromM)![1])
/** Las dice la voz de la tablet hasta que se graben: entonces pasan a `phrasesToRecord`. */
export const NOT_RECORDED = [
  ...[false, true].flatMap((section) => CAMERA_PLACES.map(([, place]) => sayCamera(section, place))),
  SECTION_START_PHRASE, SECTION_END_PHRASE, zonePhrase(true), zonePhrase(false),
  ...(Object.keys(TRAFFIC_NAMES) as TrafficKind[]).flatMap((kind) => TRAFFIC_PLACES.map(([, place]) => sayTraffic(kind, place))),
]

/** Los demás pueblos los dice la voz de la tablet. */
const TOWNS = [
  // Provincia de Cádiz
  'Alcalá de los Gazules', 'Alcalá del Valle', 'Algar', 'Algeciras', 'Algodonales', 'Arcos de la Frontera', 'Barbate', 'Benalup-Casas Viejas', 'Benaocaz',
  'Bornos', 'Cádiz', 'Castellar de la Frontera', 'Chiclana de la Frontera', 'Chipiona', 'Conil de la Frontera', 'El Bosque', 'El Gastor',
  'El Puerto de Santa María', 'Espera', 'Grazalema', 'Jerez de la Frontera', 'Jimena de la Frontera', 'La Línea de la Concepción', 'Los Barrios',
  'Medina Sidonia', 'Olvera', 'Paterna de Rivera', 'Prado del Rey', 'Puerto Real', 'Puerto Serrano', 'Rota', 'San Fernando', 'San José del Valle',
  'San Martín del Tesorillo', 'San Roque', 'Sanlúcar de Barrameda', 'Setenil de las Bodegas', 'Tarifa', 'Torre Alháquime', 'Trebujena', 'Ubrique',
  'Vejer de la Frontera', 'Villaluenga del Rosario', 'Villamartín', 'Zahara',
  // Campo de Gibraltar y Costa del Sol
  'Guadiaro', 'Palmones', 'Puente Mayorga', 'San Enrique de Guadiaro', 'Torreguadiaro', 'Gibraltar',
  'Manilva', 'Casares', 'Estepona', 'Marbella', 'Mijas', 'Fuengirola', 'Benalmádena', 'Torremolinos', 'Málaga', 'Sevilla',
]

const maneuver = (type: string, modifier = 'straight', exit?: number): RouteManeuver => ({ type, modifier, exit, roadName: '', distanceM: 0, coordinate: [0, 0] })
const ARRIVAL = maneuver('arrive')
const STOP = maneuver('waypoint')
const TURNS = [
  maneuver('turn', 'left'), maneuver('turn', 'right'), maneuver('turn', 'slight left'), maneuver('turn', 'slight right'), maneuver('turn'), maneuver('turn', 'uturn'),
  maneuver('fork', 'left'), maneuver('fork', 'right'), maneuver('off ramp', 'left'), maneuver('off ramp', 'right'), maneuver('merge'),
  maneuver('roundabout'), ...[1, 2, 3, 4, 5, 6].map((exit) => maneuver('roundabout', 'right', exit)),
]

/** Todo lo que hay que grabar para que la voz de la tablet casi no haga falta. */
export function phrasesToRecord(): string[] {
  const speeds = Array.from({ length: (SPEED_WARNING_RANGE.max - SPEED_WARNING_RANGE.min) / 5 + 1 }, (_, step) => SPEED_WARNING_RANGE.min + step * 5)
  return [...new Set([
    ...[...TURNS, ARRIVAL, STOP].flatMap((turn) => [recordedGuidance('now', turn, 0), ...RECORDED_NEAR_M.map((distanceM) => recordedGuidance('near', turn, distanceM))]),
    ...RECORDED_FAR_M.flatMap((distanceM) => [recordedGuidance('far', TURNS[0], distanceM), recordedGuidance('far', ARRIVAL, distanceM)]),
    ...speeds.map(speedPhrase),
    ...TOWNS.map(townPhrase),
    VOICE_TEST,
    TOLL_PHRASE,
    ...[false, true].flatMap((snow) => [null, ...RAIN_KM].map((km) => sayRain(snow, km))),
  ])]
}
