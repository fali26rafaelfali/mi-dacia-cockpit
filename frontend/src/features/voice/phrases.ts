import { SPEED_WARNING_RANGE } from '../../core/storage'
import { RECORDED_FAR_M, RECORDED_NEAR_M, recordedGuidance } from '../map/navigation'
import type { RouteManeuver } from '../map/types'

export const VOICE_TEST = 'La voz funciona. Así sonarán las indicaciones.'
export const townPhrase = (town: string) => `Circulas por ${town}`
export const speedPhrase = (kph: number) => `Has pasado de ${kph} kilómetros por hora`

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
const TURNS = [
  maneuver('turn', 'left'), maneuver('turn', 'right'), maneuver('turn', 'slight left'), maneuver('turn', 'slight right'), maneuver('turn'), maneuver('turn', 'uturn'),
  maneuver('fork', 'left'), maneuver('fork', 'right'), maneuver('off ramp', 'left'), maneuver('off ramp', 'right'), maneuver('merge'),
  maneuver('roundabout'), ...[1, 2, 3, 4, 5, 6].map((exit) => maneuver('roundabout', 'right', exit)),
]

/** Todo lo que hay que grabar para que la voz de la tablet casi no haga falta. */
export function phrasesToRecord(): string[] {
  const speeds = Array.from({ length: (SPEED_WARNING_RANGE.max - SPEED_WARNING_RANGE.min) / 5 + 1 }, (_, step) => SPEED_WARNING_RANGE.min + step * 5)
  return [...new Set([
    ...[...TURNS, ARRIVAL].flatMap((turn) => [recordedGuidance('now', turn, 0), ...RECORDED_NEAR_M.map((distanceM) => recordedGuidance('near', turn, distanceM))]),
    ...RECORDED_FAR_M.flatMap((distanceM) => [recordedGuidance('far', TURNS[0], distanceM), recordedGuidance('far', ARRIVAL, distanceM)]),
    ...speeds.map(speedPhrase),
    ...TOWNS.map(townPhrase),
    VOICE_TEST,
  ])]
}
