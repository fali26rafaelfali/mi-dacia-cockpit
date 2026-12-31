export type Coordinate = readonly [longitude: number, latitude: number]

export type RoadClass = 'urban' | 'road' | 'motorway'

export interface RoutePoint {
  coordinate: Coordinate
  distanceM: number
  bearingDeg: number
  curvature: number
  roadClass: RoadClass
  speedLimitKph: number
  targetSpeedKph: number
  roadName: string
}

export interface RouteManeuver {
  distanceM: number
  coordinate: Coordinate
  type: string
  modifier: string
  exit?: number
  roadName: string
  bearingAfter?: number
  lanes?: RouteLane[]
  /** Solo en las paradas (tipo `waypoint`): cómo se llama. */
  stopName?: string
}

export interface RouteLane {
  indications: string[]
  valid: boolean
}

/** Tramo de la ruta con el tiempo que le calcula el servicio de rutas. */
export interface RouteLegTime {
  startM: number
  endM: number
  durationS: number
}

export interface DriveRoute {
  points: RoutePoint[]
  maneuvers: RouteManeuver[]
  distanceM: number
  /** Vacío si no hay tiempos reales: en ese caso no se puede dar hora de llegada. */
  legTimes: RouteLegTime[]
  source: 'osrm' | 'fallback'
  /** Metros de la ruta en los que está cada parada, en orden. Sin paradas no viene. */
  stops?: number[]
  /** Lo que contestó el servicio, para poder guardar la ruta y rehacerla sin conexión. */
  raw?: RawRoute
}

export interface RoadStep {
  distanceM: number
  durationS?: number
  name: string
  type: string
  modifier: string
  exit?: number
  location?: Coordinate
  bearingAfter?: number
  lanes?: RouteLane[]
}

export interface RawRoute {
  coordinates: Coordinate[]
  steps: RoadStep[]
}

export interface VehiclePose {
  coordinate: Coordinate
  bearingDeg: number
  speedKph: number
  targetSpeedKph: number
  progress: number
  distanceM: number
  roadClass: RoadClass
  roadName: string
}

export interface DriveTelemetry extends VehiclePose {
  elapsedS: number
  isPlaying: boolean
  routeSource: DriveRoute['source']
}

export interface DemoDriveController {
  telemetry: DriveTelemetry
  liveTelemetry: { current: DriveTelemetry }
  play: () => void
  pause: () => void
  reset: () => void
  seek: (progress: number) => void
}
