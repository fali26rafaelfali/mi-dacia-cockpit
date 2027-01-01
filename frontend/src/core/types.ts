import type { CarId } from './cars'

export type CockpitMode = 'idle' | 'demo' | 'real'

export interface Coordinates {
  latitude: number
  longitude: number
  altitude?: number | null
  accuracy?: number
  heading?: number | null
  speed?: number | null
  timestamp: number
}

export interface Telemetry {
  speedKmh: number
  rpm: number
  coolantCelsius?: number
  throttlePercent?: number
  engineLoadPercent?: number
  fuelPercent?: number
  voltage?: number
  odometerKm?: number
  updatedAt: number
  source: 'none' | 'demo' | 'gps' | 'obd'
}

export const FUEL_TYPES = ['g95', 'g98', 'diesel', 'dieselPlus', 'glp'] as const
export type FuelType = (typeof FUEL_TYPES)[number]

/** El distintivo ambiental de la DGT. `none`: no le corresponde ninguno. */
export const ENVIRONMENTAL_LABELS = ['none', 'B', 'C', 'ECO', '0'] as const
export type EnvironmentalLabel = (typeof ENVIRONMENTAL_LABELS)[number]

export interface CockpitSettings {
  /** El coche que se lleva: cambia cómo se ve por fuera y por dentro. */
  car: CarId
  /** La etiqueta de cada coche, si se ha dicho: con ella se sabe en qué zonas de bajas emisiones puede entrar. */
  labels: Partial<Record<CarId, EnvironmentalLabel>>
  /** Combustible que usa el coche: con él se buscan los precios. */
  fuelType: FuelType
  /** Velocidad que elige el conductor para que la app le avise. No es el límite de la vía. */
  speedWarningKph: number | null
  units: 'metric' | 'imperial'
  theme: 'dark' | 'light' | 'system'
  language: string
  voiceEnabled: boolean
  /** Voz grabada, más natural pero sin nombres de calles, en vez de la de la tablet. */
  recordedVoice: boolean
  /** Pedir las rutas sin carreteras de pago, si se puede llegar sin ellas. */
  avoidTolls: boolean
  /** Guardar dónde queda el coche al llegar al destino. */
  autoParking: boolean
  wakeLockEnabled: boolean
  motionEnabled: boolean
  /** Avisar de los radares fijos y de las zonas de bajas emisiones. */
  radarAlertsEnabled: boolean
  /** Avisar del tráfico y los accidentes. Hace falta además una clave, que no se guarda con los ajustes. */
  trafficEnabled: boolean
  /** En marcha solo se puede hablar: ni menús ni ventanas. */
  lockWhileMoving: boolean
  overspeedToleranceKmh: number
  home?: Coordinates
}

export interface TripPoint extends Coordinates {
  speedKmh?: number
}

export interface Trip {
  id: string
  startedAt: number
  endedAt?: number
  distanceKm: number
  durationSeconds: number
  maxSpeedKmh: number
  averageSpeedKmh: number
  startLabel?: string
  endLabel?: string
  points: TripPoint[]
}

/** Latitud, longitud y hora (ms). Compacto porque un viaje largo guarda miles. */
export type TrackPoint = [latitude: number, longitude: number, timestamp: number]

/** Viaje real en curso, para recuperarlo si se cierra la app. */
export interface ActiveTrip {
  tripM: number
  elapsedS: number
  maxSpeedKph: number
  track: TrackPoint[][]
}

/** Viaje terminado. El recorrido va comprimido con encodeTrack para que quepan muchos. */
export interface ArchivedTrip {
  startedAt: number
  endedAt: number
  tripM: number
  elapsedS: number
  maxSpeedKph: number
  track: number[][]
}

export interface Radar {
  id: string
  latitude: number
  longitude: number
  road?: string
  direction?: string
  speedLimitKmh?: number
  type: 'fixed' | 'mobile' | 'section' | 'traffic-light' | 'unknown'
  updatedAt?: number
}

export interface Refuel {
  id: string
  date: number
  liters: number
  totalPrice: number
  pricePerLiter: number
  odometerKm?: number
  station?: string
  fuelType?: string
  fullTank?: boolean
}

export interface Parking {
  id: string
  location: Coordinates
  parkedAt: number
  /** Lo guardó la app al llegar, sin pulsar nada. */
  automatic?: boolean
  expiresAt?: number
  note?: string
  photoUrl?: string
}

export interface RouteStep {
  distanceMeters: number
  durationSeconds: number
  instruction: string
  name: string
  maneuver: {
    type: string
    modifier?: string
    location: [number, number]
  }
}

export interface Route {
  distanceMeters: number
  durationSeconds: number
  geometry: {
    type: 'LineString'
    coordinates: [number, number][]
  }
  steps: RouteStep[]
}

export interface Place {
  id: string
  displayName: string
  latitude: number
  longitude: number
  type?: string
  address?: Record<string, string>
}

/** Un sitio al que se puede ir. */
export interface Destination {
  label: string
  address?: string
  coordinate: readonly [longitude: number, latitude: number]
}

/** Solo vive en la tablet y en la copia de seguridad. `at`: cuándo se guardó o se usó por última vez. */
export interface SavedPlace extends Destination {
  at: number
}

/** El viaje que quedó a medias al cerrarse la app. */
export interface UnfinishedTrip extends SavedPlace {
  /** Las paradas que faltaban, en orden. */
  stops: Destination[]
}

export interface Places {
  home: SavedPlace | null
  work: SavedPlace | null
  /** Del más reciente al más antiguo. */
  recent: SavedPlace[]
  /** Los pueblos con botón propio, si se han cambiado. Sin ellos salen los de siempre. */
  towns?: Destination[]
  /** Lo que se busca cerca con un toque («Farmacia», «Mercadona»), si se ha cambiado. */
  searches?: string[]
}

export interface Weather {
  temperatureCelsius: number
  apparentTemperatureCelsius?: number
  humidityPercent?: number
  windKmh?: number
  weatherCode?: number
  isDay?: boolean
  observedAt: number
}

export type MaintenanceKind = 'itv' | 'insurance' | 'oil' | 'tires'

/** Cuándo toca: una fecha (AAAA-MM-DD), unos kilómetros o las dos cosas. */
export interface MaintenanceDue {
  date?: string
  km?: number
}

export interface Maintenance {
  updatedAt: number
  /** Último cuentakilómetros apuntado a mano. */
  odometer?: { km: number; at: number }
  items: Partial<Record<MaintenanceKind, MaintenanceDue>>
}

export interface FuelStation {
  id: string
  name: string
  address: string
  /** Horario tal como lo declara la gasolinera: «L-V: 07:00-19:00; S-D: 08:00-14:00». */
  hours?: string
  municipality?: string
  province?: string
  latitude: number
  longitude: number
  prices: Record<string, number>
  updatedAt?: number
}

export interface MotionReading {
  acceleration: { x: number | null; y: number | null; z: number | null }
  accelerationIncludingGravity: { x: number | null; y: number | null; z: number | null }
  rotationRate: { alpha: number | null; beta: number | null; gamma: number | null }
  interval: number
  timestamp: number
}

export const DEFAULT_TELEMETRY: Telemetry = {
  speedKmh: 0,
  rpm: 0,
  updatedAt: 0,
  source: 'none',
}

export const DEFAULT_SETTINGS: CockpitSettings = {
  car: 'dacia',
  labels: {},
  fuelType: 'g95',
  speedWarningKph: null,
  units: 'metric',
  theme: 'dark',
  language: 'es-ES',
  voiceEnabled: true,
  recordedVoice: true,
  avoidTolls: false,
  autoParking: true,
  wakeLockEnabled: true,
  motionEnabled: false,
  radarAlertsEnabled: true,
  trafficEnabled: false,
  lockWhileMoving: true,
  overspeedToleranceKmh: 5,
}
