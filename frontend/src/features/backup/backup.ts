import { cockpitStorage, isActiveTrip, isArchivedTrip, STORAGE_KEYS } from '../../core/storage'
import type { ActiveTrip, ArchivedTrip, Parking } from '../../core/types'
import { toArchivedTrip } from '../map/tripHistory'

const PREFIX = 'cockpit_'
const THEME_KEY = 'cockpit_theme'
const WAKE_KEY = 'cockpit_wake'
const MERGED_KEYS: string[] = [STORAGE_KEYS.tripHistory, STORAGE_KEYS.activeTrip, STORAGE_KEYS.parking, THEME_KEY, WAKE_KEY]

/** Lo que hay en localStorage, clave a clave. Es el mismo formato que usaba la versión antigua de la app. */
export type Backup = Record<string, string>

export interface RestorePlan {
  /** Viajes de la copia que faltan en la tablet. */
  trips: ArchivedTrip[]
  alreadyHere: number
  damaged: number
  parking: Parking | null
  theme: string | null
  wake: boolean | null
  /** Datos que la app actual no usa, como los de la versión antigua. */
  otherKeys: string[]
  writes: [key: string, value: string][]
}

export function createBackup(): Backup {
  const data: Backup = {}
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (key?.startsWith(PREFIX)) data[key] = localStorage.getItem(key) ?? ''
  }
  return data
}

const parseJson = (text: string | undefined): unknown => {
  try {
    return JSON.parse(text ?? 'null')
  } catch {
    return null
  }
}

/** Devuelve null si el archivo no es una copia de esta app. */
export function parseBackup(text: string): Backup | null {
  const data = parseJson(text)
  if (typeof data !== 'object' || data === null) return null
  const entries = Object.entries(data).filter(([key, value]) => key.startsWith(PREFIX) && typeof value === 'string')
  return entries.length ? Object.fromEntries(entries) : null
}

const isParking = (value: Parking | null): value is Parking =>
  [value?.parkedAt, value?.location?.latitude, value?.location?.longitude].every(Number.isFinite)

/** Calcula qué se escribiría, sin tocar nada: los viajes se suman y nunca se quita ninguno de la tablet. */
export function planRestore(backup: Backup): RestorePlan {
  const activeNow = cockpitStorage.loadActiveTrip()
  const activeStart = activeNow && toArchivedTrip(activeNow)?.startedAt
  const history = new Map(cockpitStorage.loadTripHistory().map((trip) => [trip.startedAt, trip]))

  const savedHistory = parseJson(backup[STORAGE_KEYS.tripHistory])
  const listed = Array.isArray(savedHistory) ? savedHistory as (ArchivedTrip | null)[] : []
  const candidates = listed.filter(isArchivedTrip)
  // El viaje que estaba a medias va al historial: así no se mezcla con el que haya ahora en curso.
  const savedActive = parseJson(backup[STORAGE_KEYS.activeTrip]) as ActiveTrip | null
  const unfinished = isActiveTrip(savedActive) ? toArchivedTrip(savedActive) : null
  if (unfinished) candidates.push(unfinished)

  const added = new Map<number, ArchivedTrip>()
  for (const trip of candidates) {
    // Una copia hecha a mitad de viaje lleva el mismo viaje más corto: se queda el más largo.
    if (trip.startedAt === activeStart || trip.tripM <= (history.get(trip.startedAt)?.tripM ?? -1)) continue
    history.set(trip.startedAt, trip)
    added.set(trip.startedAt, trip)
  }
  const trips = [...added.values()]

  const parkingNow = cockpitStorage.loadParking()
  const savedParking = parseJson(backup[STORAGE_KEYS.parking]) as Parking | null
  const parking = isParking(savedParking) && (!isParking(parkingNow) || savedParking.parkedAt > parkingNow.parkedAt) ? savedParking : null

  const savedTheme = backup[THEME_KEY]
  const theme = ['dark', 'light', 'system'].includes(savedTheme) && savedTheme !== (localStorage.getItem(THEME_KEY) ?? 'dark') ? savedTheme : null
  const savedWake = backup[WAKE_KEY]
  const wake = ['0', '1'].includes(savedWake) && (savedWake !== '0') !== (localStorage.getItem(WAKE_KEY) !== '0') ? savedWake !== '0' : null
  const otherKeys = Object.keys(backup).filter((key) => !MERGED_KEYS.includes(key) && localStorage.getItem(key) === null)

  const writes: RestorePlan['writes'] = []
  if (trips.length) writes.push([STORAGE_KEYS.tripHistory, JSON.stringify([...history.values()].sort((a, b) => b.startedAt - a.startedAt))])
  if (parking) writes.push([STORAGE_KEYS.parking, JSON.stringify(parking)])
  if (theme) writes.push([THEME_KEY, theme])
  if (wake !== null) writes.push([WAKE_KEY, savedWake])
  for (const key of otherKeys) writes.push([key, backup[key]])

  return { trips, alreadyHere: candidates.length - trips.length, damaged: listed.length - listed.filter(isArchivedTrip).length, parking, theme, wake, otherKeys, writes }
}

/** Todo o nada: si algo no cabe, deja la tablet como estaba y devuelve false. */
export function applyRestore(writes: RestorePlan['writes']): boolean {
  const done: [key: string, previous: string | null][] = []
  try {
    for (const [key, value] of writes) {
      const previous = localStorage.getItem(key)
      localStorage.setItem(key, value)
      done.push([key, previous])
    }
    return true
  } catch {
    for (const [key, previous] of done.reverse()) {
      if (previous === null) localStorage.removeItem(key)
      else localStorage.setItem(key, previous)
    }
    return false
  }
}
