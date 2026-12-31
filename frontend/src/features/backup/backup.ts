import { cockpitStorage, isActiveTrip, isArchivedTrip, parseMaintenance, parseOldRefuels, parsePlaces, parseRefuels, parseSettings, STORAGE_KEYS } from '../../core/storage'
import type { ActiveTrip, ArchivedTrip, CockpitSettings, Destination, Maintenance, Parking, Refuel, SavedPlace } from '../../core/types'
import { toArchivedTrip } from '../map/tripHistory'
import { mergePlaces } from '../places/places'

const DAY_MS = 24 * 3_600_000
const REMIND_AFTER_DAYS = 30

/**
 * Días que llevan sin copiar los datos más antiguos que no están en ninguna copia, si ya toca avisar.
 * Sin nada nuevo que perder no se avisa, por vieja que sea la última copia.
 */
export function overdueBackupDays(savedAt: number[], lastBackupAt: number, now: number): number | null {
  const unsaved = savedAt.filter((at) => at > lastBackupAt)
  const days = unsaved.length ? Math.floor((now - Math.min(...unsaved)) / DAY_MS) : 0
  return days >= REMIND_AFTER_DAYS ? days : null
}

export const formatBackupDay = (at: number) => new Date(at).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })

const PREFIX = 'cockpit_'
const THEME_KEY = 'cockpit_theme'
const WAKE_KEY = 'cockpit_wake'
/** Lo que no se copia tal cual. Ni el destino a medias ni la fecha de la última copia se restauran: eran de aquel día. */
const MERGED_KEYS: string[] = [
  STORAGE_KEYS.tripHistory, STORAGE_KEYS.activeTrip, STORAGE_KEYS.activeDestination, STORAGE_KEYS.lastBackup, STORAGE_KEYS.parking, STORAGE_KEYS.refuels, STORAGE_KEYS.oldRefuels, STORAGE_KEYS.maintenance, STORAGE_KEYS.places, THEME_KEY, WAKE_KEY,
]
const SHOWN_SETTINGS = ['car', 'voiceEnabled', 'fuelType', 'speedWarningKph'] as const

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
  /** Repostajes de la copia que faltan en la tablet. */
  refuels: Refuel[]
  /** Solo si el de la copia es más reciente que el de la tablet. */
  maintenance: Maintenance | null
  /** Casa y Trabajo solo si se guardaron más tarde que los de la tablet; de los demás destinos, los que faltan. Los pueblos y lo que se busca cerca, solo si cambian. */
  places: { home: SavedPlace | null; work: SavedPlace | null; recent: SavedPlace[]; replaced: SavedPlace[]; towns: Destination[] | null; searches: string[] | null }
  /** Solo si cambia el coche, la voz, el combustible o el aviso de velocidad. */
  settings: CockpitSettings | null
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

  const refuelsNow = cockpitStorage.loadRefuels()
  const savedRefuels = backup[STORAGE_KEYS.refuels] ? parseRefuels(parseJson(backup[STORAGE_KEYS.refuels])) : parseOldRefuels(parseJson(backup[STORAGE_KEYS.oldRefuels]))
  const refuels = savedRefuels.filter(({ id }) => !refuelsNow.some((refuel) => refuel.id === id))
  const savedMaintenance = parseMaintenance(parseJson(backup[STORAGE_KEYS.maintenance]))
  const maintenance = savedMaintenance && savedMaintenance.updatedAt > cockpitStorage.loadMaintenance().updatedAt ? savedMaintenance : null
  const placesNow = cockpitStorage.loadPlaces()
  const nextPlaces = mergePlaces(placesNow, parsePlaces(parseJson(backup[STORAGE_KEYS.places])))
  const [home, work] = (['home', 'work'] as const).map((kind) => nextPlaces[kind] === placesNow[kind] ? null : nextPlaces[kind])
  const places = {
    home, work,
    recent: nextPlaces.recent.filter((place) => !placesNow.recent.includes(place)),
    replaced: [home && placesNow.home, work && placesNow.work].filter((place) => place !== null),
    towns: nextPlaces.towns && nextPlaces.towns !== placesNow.towns ? nextPlaces.towns : null,
    searches: nextPlaces.searches && nextPlaces.searches !== placesNow.searches ? nextPlaces.searches : null,
  }
  const savedSettings = parseJson(backup[STORAGE_KEYS.settings])
  const settingsNow = cockpitStorage.loadSettings()
  // Los ajustes de la versión antigua tienen otros nombres: no dicen nada de los de ahora.
  const knownSettings = typeof savedSettings === 'object' && savedSettings !== null && SHOWN_SETTINGS.some((name) => name in savedSettings)
  // Una copia de antes de poder elegir coche no dice cuál era, ni qué etiqueta tiene cada uno: se queda lo de ahora.
  const nextSettings = parseSettings({ car: settingsNow.car, labels: settingsNow.labels, ...(savedSettings as object | null) })
  const settings = knownSettings && SHOWN_SETTINGS.some((name) => nextSettings[name] !== settingsNow[name]) ? nextSettings : null
  const otherKeys = Object.keys(backup).filter((key) => !MERGED_KEYS.includes(key) && !(key === STORAGE_KEYS.settings && knownSettings) && localStorage.getItem(key) === null)

  const writes: RestorePlan['writes'] = []
  if (trips.length) writes.push([STORAGE_KEYS.tripHistory, JSON.stringify([...history.values()].sort((a, b) => b.startedAt - a.startedAt))])
  if (parking) writes.push([STORAGE_KEYS.parking, JSON.stringify(parking)])
  if (theme) writes.push([THEME_KEY, theme])
  if (wake !== null) writes.push([WAKE_KEY, savedWake])
  if (refuels.length) writes.push([STORAGE_KEYS.refuels, JSON.stringify([...refuelsNow, ...refuels])])
  if (maintenance) writes.push([STORAGE_KEYS.maintenance, JSON.stringify(maintenance)])
  if (home || work || places.recent.length || places.towns || places.searches) writes.push([STORAGE_KEYS.places, JSON.stringify(nextPlaces)])
  if (settings) writes.push([STORAGE_KEYS.settings, JSON.stringify(settings)])
  for (const key of otherKeys) writes.push([key, backup[key]])

  return { trips, alreadyHere: candidates.length - trips.length, damaged: listed.length - listed.filter(isArchivedTrip).length, parking, theme, wake, refuels, maintenance, places, settings, otherKeys, writes }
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
