import { CAR_IDS } from './cars'
import type { ActiveTrip, ArchivedTrip, CockpitSettings, Destination, Maintenance, MaintenanceDue, MaintenanceKind, Parking, Places, Refuel, SavedPlace, Trip, UnfinishedTrip } from './types'
import { DEFAULT_SETTINGS, ENVIRONMENTAL_LABELS, FUEL_TYPES } from './types'

export const STORAGE_KEYS = {
  settings: 'cockpit_settings',
  trips: 'cockpit_trips',
  refuels: 'cockpit_refuels',
  oldRefuels: 'cockpit_fuel',
  maintenance: 'cockpit_maintenance',
  parking: 'cockpit_parking',
  activeTrip: 'cockpit_active_trip',
  activeDestination: 'cockpit_active_destination',
  tripHistory: 'cockpit_trip_history',
  places: 'cockpit_places',
  mode: 'cockpit_mode',
  lastBackup: 'cockpit_last_backup',
} as const

type StorageKey = (typeof STORAGE_KEYS)[keyof typeof STORAGE_KEYS]

const available = (): boolean => {
  try {
    return typeof window !== 'undefined' && window.localStorage !== undefined
  } catch {
    return false
  }
}

const readJson = <T>(key: StorageKey, fallback: T): T => {
  if (!available()) return fallback
  try {
    const raw = window.localStorage.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

const writeJson = (key: StorageKey, value: unknown): boolean => {
  if (!available()) return false
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    // El almacenamiento puede estar bloqueado o sin cuota.
    return false
  }
}

export const isActiveTrip = (value: ActiveTrip | null): value is ActiveTrip =>
  value !== null && [value.tripM, value.elapsedS, value.maxSpeedKph].every(Number.isFinite) && Array.isArray(value.track) &&
  value.track.every((points) => Array.isArray(points) && points.every((point) => Array.isArray(point) && point.length === 3 && point.every(Number.isFinite)))

const asArray = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])

export const isArchivedTrip = (value: ArchivedTrip | null): value is ArchivedTrip =>
  Boolean(value) && [value!.startedAt, value!.endedAt, value!.tripM, value!.elapsedS, value!.maxSpeedKph].every(Number.isFinite) &&
  Array.isArray(value!.track) && value!.track.length > 0 &&
  value!.track.every((segment) => Array.isArray(segment) && segment.length >= 6 && segment.length % 3 === 0 && segment.every(Number.isFinite))

export const SPEED_WARNING_RANGE = { min: 30, max: 200 }

/** La versión antigua usaba la misma clave con otros datos: solo se aceptan valores conocidos. */
export function parseSettings(value: unknown): CockpitSettings {
  const saved = (typeof value === 'object' && value !== null ? value : {}) as Partial<CockpitSettings>
  const warning = saved.speedWarningKph
  const labels = (typeof saved.labels === 'object' && saved.labels !== null ? saved.labels : {}) as CockpitSettings['labels']
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    car: CAR_IDS.includes(saved.car!) ? saved.car! : DEFAULT_SETTINGS.car,
    labels: Object.fromEntries(CAR_IDS.flatMap((id) => ENVIRONMENTAL_LABELS.includes(labels[id]!) ? [[id, labels[id]]] : [])),
    radarAlertsEnabled: saved.radarAlertsEnabled !== false,
    trafficEnabled: saved.trafficEnabled === true,
    lockWhileMoving: saved.lockWhileMoving !== false,
    voiceEnabled: typeof saved.voiceEnabled === 'boolean' ? saved.voiceEnabled : DEFAULT_SETTINGS.voiceEnabled,
    recordedVoice: saved.recordedVoice !== false,
    avoidTolls: saved.avoidTolls === true,
    autoParking: saved.autoParking !== false,
    fuelType: FUEL_TYPES.includes(saved.fuelType!) ? saved.fuelType! : DEFAULT_SETTINGS.fuelType,
    speedWarningKph: typeof warning === 'number' && warning >= SPEED_WARNING_RANGE.min && warning <= SPEED_WARNING_RANGE.max ? warning : null,
  }
}

const isRefuel = (value: Refuel | null): value is Refuel =>
  typeof value?.id === 'string' && [value.date, value.totalPrice, value.pricePerLiter].every(Number.isFinite) && value.liters > 0 &&
  (value.odometerKm === undefined || Number.isFinite(value.odometerKm))

export const parseRefuels = (value: unknown): Refuel[] => asArray<Refuel | null>(value).filter(isRefuel)

/** Repostajes de la versión antigua. Sus km eran los contados por la app, no los del cuadro: no sirven para el consumo. */
export const parseOldRefuels = (value: unknown): Refuel[] =>
  asArray<{ liters?: number; cost?: number; date?: string } | null>(value).flatMap((old) => {
    const refuel = { id: `antiguo-${old?.date}`, date: Date.parse(old?.date ?? ''), liters: old?.liters ?? 0, totalPrice: old?.cost ?? 0, pricePerLiter: (old?.cost ?? 0) / (old?.liters || 1) }
    return isRefuel(refuel) ? [refuel] : []
  })

const MAINTENANCE_KINDS: MaintenanceKind[] = ['itv', 'insurance', 'oil', 'tires']

export function parseMaintenance(value: unknown): Maintenance | null {
  const saved = value as Partial<Maintenance> | null
  if (!Number.isFinite(saved?.updatedAt) || typeof saved?.items !== 'object' || saved.items === null) return null
  const items: Maintenance['items'] = {}
  for (const kind of MAINTENANCE_KINDS) {
    const { date, km } = saved.items[kind] ?? {}
    const due: MaintenanceDue = {
      ...(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && { date }),
      ...(typeof km === 'number' && km > 0 && { km }),
    }
    if (due.date || due.km) items[kind] = due
  }
  const { odometer } = saved
  return { updatedAt: saved.updatedAt!, items, ...(odometer && Number.isFinite(odometer.km) && Number.isFinite(odometer.at) && { odometer: { km: odometer.km, at: odometer.at } }) }
}

const parsePlace = (value: unknown): SavedPlace | null => {
  const saved = value as Partial<SavedPlace> | null
  if (typeof saved?.label !== 'string' || !saved.label.trim() || !Number.isFinite(saved.at) || !Array.isArray(saved.coordinate)) return null
  const [longitude, latitude] = saved.coordinate as unknown[]
  if (typeof longitude !== 'number' || typeof latitude !== 'number' || !(Math.abs(longitude) <= 180) || !(Math.abs(latitude) <= 90)) return null
  return { label: saved.label, coordinate: [longitude, latitude], at: saved.at!, ...(typeof saved.address === 'string' && { address: saved.address }) }
}

const parseStop = (value: unknown): Destination[] => {
  const place = parsePlace({ ...(value as object), at: 0 })
  return place ? [{ label: place.label, coordinate: place.coordinate, ...(place.address && { address: place.address }) }] : []
}

export function parsePlaces(value: unknown): Places {
  const saved = value as Partial<Places> | null
  return {
    home: parsePlace(saved?.home),
    work: parsePlace(saved?.work),
    recent: asArray<unknown>(saved?.recent).flatMap((place) => parsePlace(place) ?? []),
    ...(Array.isArray(saved?.towns) && { towns: (saved.towns as unknown[]).flatMap(parseStop) }),
    ...(Array.isArray(saved?.searches) && { searches: (saved.searches as unknown[]).filter((text): text is string => typeof text === 'string' && text.trim() !== '') }),
  }
}

export const cockpitStorage = {
  loadSettings(): CockpitSettings {
    return parseSettings(readJson<unknown>(STORAGE_KEYS.settings, {}))
  },
  saveSettings(value: CockpitSettings): boolean {
    return writeJson(STORAGE_KEYS.settings, value)
  },
  loadMaintenance(): Maintenance {
    return parseMaintenance(readJson<unknown>(STORAGE_KEYS.maintenance, null)) ?? { updatedAt: 0, items: {} }
  },
  saveMaintenance(value: Maintenance): boolean {
    return writeJson(STORAGE_KEYS.maintenance, value)
  },
  loadPlaces(): Places {
    return parsePlaces(readJson<unknown>(STORAGE_KEYS.places, null))
  },
  savePlaces(value: Places): boolean {
    return writeJson(STORAGE_KEYS.places, value)
  },
  loadTrips(): Trip[] {
    return asArray<Trip>(readJson<unknown>(STORAGE_KEYS.trips, []))
  },
  saveTrips(value: Trip[]): void {
    writeJson(STORAGE_KEYS.trips, value)
  },
  loadRefuels(): Refuel[] {
    const current = readJson<unknown>(STORAGE_KEYS.refuels, null)
    return current === null ? parseOldRefuels(readJson<unknown>(STORAGE_KEYS.oldRefuels, [])) : parseRefuels(current)
  },
  saveRefuels(value: Refuel[]): boolean {
    return writeJson(STORAGE_KEYS.refuels, value)
  },
  loadParking(): Parking | null {
    return readJson<Parking | null>(STORAGE_KEYS.parking, null)
  },
  saveParking(value: Parking | null): void {
    writeJson(STORAGE_KEYS.parking, value)
  },
  loadActiveTrip(): ActiveTrip | null {
    const saved = readJson<ActiveTrip | null>(STORAGE_KEYS.activeTrip, null)
    return isActiveTrip(saved) ? saved : null
  },
  /** Devuelve false si la tablet no ha podido guardarlo. */
  saveActiveTrip(value: ActiveTrip | null): boolean {
    return writeJson(STORAGE_KEYS.activeTrip, value)
  },
  /** A dónde se iba la última vez que se condujo, si no se llegó. `at`: la última vez que se seguía yendo. */
  loadActiveDestination(): UnfinishedTrip | null {
    const saved = readJson<Partial<UnfinishedTrip> | null>(STORAGE_KEYS.activeDestination, null)
    const place = parsePlace(saved)
    return place && { ...place, stops: asArray<unknown>(saved?.stops).flatMap(parseStop) }
  },
  saveActiveDestination(value: UnfinishedTrip | null): boolean {
    return writeJson(STORAGE_KEYS.activeDestination, value)
  },
  /** Del más reciente al más antiguo. */
  loadTripHistory(): ArchivedTrip[] {
    return asArray<ArchivedTrip | null>(readJson<unknown>(STORAGE_KEYS.tripHistory, [])).filter(isArchivedTrip)
  },
  saveTripHistory(value: ArchivedTrip[]): boolean {
    return writeJson(STORAGE_KEYS.tripHistory, value)
  },
  /** Cuándo se guardó la última copia de seguridad; 0 si no se ha hecho ninguna. */
  loadLastBackup(): number {
    const at = readJson<unknown>(STORAGE_KEYS.lastBackup, 0)
    return typeof at === 'number' && Number.isFinite(at) ? at : 0
  },
  saveLastBackup(at: number): boolean {
    return writeJson(STORAGE_KEYS.lastBackup, at)
  },
  loadMode(): 'idle' | 'demo' | 'real' {
    if (!available()) return 'idle'
    const mode = window.localStorage.getItem(STORAGE_KEYS.mode)
    return mode === 'demo' || mode === 'real' ? mode : 'idle'
  },
  saveMode(value: 'idle' | 'demo' | 'real'): void {
    if (!available()) return
    try {
      window.localStorage.setItem(STORAGE_KEYS.mode, value)
    } catch {
      // Sin persistencia, el store sigue funcionando en memoria.
    }
  },
}
