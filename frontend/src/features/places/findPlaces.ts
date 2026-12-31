import type { Destination } from '../../core/types'
import { distanceBetween } from '../map/route'
import type { Coordinate } from '../map/types'
import { isOnlySimilar, searchBackup } from './backup'
import { CAPITALS, capitalOf } from './capitals'
import { isSamePlace } from './places'
import { searchPlaces } from './search'

/** El mismo sitio viene de lo guardado y del buscador, con el punto algo cambiado y a veces sin dirección. */
export const isRepeated = (a: Destination, b: Destination) => isSamePlace(a, b)
  || (a.label === b.label && (a.address === b.address || !a.address || !b.address || CAPITALS.includes(a) || CAPITALS.includes(b)) && distanceBetween(a.coordinate, b.coordinate) < 3_000)

/** Busca a fondo: el buscador, el de reserva y, con `capitals`, las capitales de provincia por delante. */
export async function findPlaces(text: string, near: Coordinate, signal: AbortSignal, capitals: boolean): Promise<{ places: Destination[]; similar: boolean }> {
  let failure: unknown = null
  const mapped = await searchPlaces(text, near, signal).catch((reason: unknown) => { failure = reason; return [] })
  const found = mapped.length ? mapped : await searchBackup(text, near, signal)
  const capital = capitals ? capitalOf(text) : undefined
  const places = capital ? [capital, ...found.filter((place) => !isRepeated(capital, place))] : found
  if (failure && !places.length) throw failure
  return { places, similar: !mapped.length && !capital && isOnlySimilar(text, places) }
}
