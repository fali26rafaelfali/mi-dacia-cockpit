import type { KnownPosition } from '../../core/emergency'
import { formatKm } from '../../core/format'
import type { Destination } from '../../core/types'
import { NoRoadError } from '../map/route'
import type { Coordinate } from '../map/types'
import { isSamePlace } from './places'

/** Ir a un sitio desde donde está el coche: lo mismo al elegirlo en la ventana de rutas que al tocarlo en el mapa. */

/** Un dato del GPS más viejo que esto ya no dice dónde está el coche. */
export const FRESH_MS = 15_000

/** Un fallo que ya lleva el texto que hay que enseñar. */
export class Notice extends Error {}

export function findPosition(lastKnown: KnownPosition | null): Promise<{ coordinate: Coordinate; accuracyM: number | null }> {
  if (lastKnown && Date.now() - lastKnown.timestamp <= FRESH_MS) return Promise.resolve({ coordinate: [lastKnown.longitude, lastKnown.latitude], accuracyM: lastKnown.accuracyM })
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) { reject(new Notice('Este navegador no da acceso a la ubicación.')); return }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ coordinate: [coords.longitude, coords.latitude], accuracyM: coords.accuracy }),
      ({ code }) => reject(new Notice(code === 1
        ? 'La tablet no deja usar la ubicación. Actívala en los permisos del navegador.'
        : 'No hay señal GPS ahora mismo. Vuelve a intentarlo en un sitio despejado.')),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: FRESH_MS },
    )
  })
}

/** Estando ya en el sitio no hay ruta que calcular. */
export function assertFar(from: Coordinate, to: Destination): void {
  if (isSamePlace({ coordinate: from }, to)) throw new Notice(`Ya estás ahí: ${to.label} está a menos de 40 metros.`)
}

/** Por qué no se ha podido ir, en palabras. */
export function routeProblem(reason: unknown, to: Destination): string {
  if (reason instanceof Notice) return reason.message
  if (reason instanceof NoRoadError) return `No hay carretera hasta ${to.label}${reason.gapM === null ? '' : `: la ruta se quedaría a ${formatKm(reason.gapM)}`}. Si hay que coger un barco, elige el puerto como destino.`
  return 'No se pudo calcular la ruta. Comprueba la conexión y vuelve a intentarlo.'
}
