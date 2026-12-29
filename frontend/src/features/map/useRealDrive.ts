import { useCallback, useEffect, useRef, useState } from 'react'
import type { KnownPosition } from '../../core/emergency'
import { distanceBetween } from './route'
import { advanceTrip, type TripFix } from './tripMeter'
import type { DemoDriveController, DriveRoute, DriveTelemetry, RoutePoint } from './types'
import { pointAtDistance } from './useDemoDrive'

interface UseRealDriveOptions {
  route: DriveRoute
  enabled: boolean
}

export interface RealDriveController extends DemoDriveController {
  supported: boolean
  hasFix: boolean
  /** Metros recorridos según el GPS; no cambian al recalcular la ruta. */
  tripM: number
  accuracyM: number | null
  altitudeM: number | null
  offRoute: boolean
  gpsCoordinate: readonly [number, number] | null
  offRouteDurationS: number
  offRouteSinceMs: number | null
  lastFix: KnownPosition | null
  error: string | null
}

interface RealState {
  distanceM: number
  speedKph: number
  elapsedS: number
  playing: boolean
  coordinate: readonly [number, number] | null
  bearingDeg: number | null
  accuracyM: number | null
  altitudeM: number | null
  offRoute: boolean
  error: string | null
  tripM: number
  lastFixAt: number | null
  offRouteSince: number | null
}

const initialState = (): RealState => ({
  distanceM: 0,
  speedKph: 0,
  elapsedS: 0,
  playing: false,
  coordinate: null,
  bearingDeg: null,
  accuracyM: null,
  altitudeM: null,
  offRoute: false,
  error: null,
  tripM: 0,
  lastFixAt: null,
  offRouteSince: null,
})

function nearestRoutePoint(points: RoutePoint[], coordinate: readonly [number, number]) {
  let point = points[0]
  let distanceM = Number.POSITIVE_INFINITY
  for (const candidate of points) {
    const candidateDistance = distanceBetween(coordinate, candidate.coordinate)
    if (candidateDistance < distanceM) {
      point = candidate
      distanceM = candidateDistance
    }
  }
  return { point, distanceM }
}

function telemetryFrom(route: DriveRoute, state: RealState): DriveTelemetry {
  const pose = pointAtDistance(route.points, state.distanceM)
  const useGpsCoordinate = state.coordinate && state.offRoute
  return {
    ...pose,
    coordinate: useGpsCoordinate ? state.coordinate! : pose.coordinate,
    bearingDeg: state.bearingDeg ?? pose.bearingDeg,
    speedKph: state.speedKph,
    elapsedS: state.elapsedS,
    isPlaying: state.playing,
    roadName: state.offRoute ? 'Fuera de la ruta calculada' : pose.roadName,
    routeSource: route.source,
  }
}

function geolocationError(error: GeolocationPositionError): string {
  if (error.code === error.PERMISSION_DENIED) return 'Permiso de ubicación denegado. Actívalo en el navegador.'
  if (error.code === error.POSITION_UNAVAILABLE) return 'La tablet no encuentra señal GPS.'
  return 'El GPS tarda demasiado en responder.'
}

export function useRealDrive({ route, enabled }: UseRealDriveOptions): RealDriveController {
  const stateRef = useRef<RealState>(initialState())
  const previousRawRef = useRef<{ coordinate: readonly [number, number]; timestamp: number } | null>(null)
  const tripAnchorRef = useRef<TripFix | null>(null)
  const watchRef = useRef<number | null>(null)
  const [telemetry, setTelemetry] = useState(() => telemetryFrom(route, stateRef.current))
  const [status, setStatus] = useState(() => stateRef.current)
  const liveTelemetry = useRef(telemetry)

  const publish = useCallback((next: RealState) => {
    stateRef.current = next
    const nextTelemetry = telemetryFrom(route, next)
    liveTelemetry.current = nextTelemetry
    setTelemetry(nextTelemetry)
    setStatus(next)
  }, [route])

  const play = useCallback(() => {
    publish({ ...stateRef.current, playing: true, error: null })
  }, [publish])

  const pause = useCallback(() => {
    // Lo que ocurra en pausa no cuenta para el viaje.
    previousRawRef.current = null
    tripAnchorRef.current = null
    publish({ ...stateRef.current, playing: false, speedKph: 0 })
  }, [publish])

  // Pone a cero el viaje sin parar el GPS ni la guía.
  const reset = useCallback(() => {
    publish({ ...stateRef.current, tripM: 0, elapsedS: 0 })
  }, [publish])

  const seek = useCallback(() => undefined, [])

  useEffect(() => {
    // Una ruta nueva cambia la guía, no lo que ya se ha recorrido.
    const { playing, tripM, elapsedS } = stateRef.current
    publish({ ...initialState(), playing: enabled && playing, tripM, elapsedS })
  }, [route, publish, enabled])

  useEffect(() => {
    if (!enabled || !status.playing || !('geolocation' in navigator)) {
      if (watchRef.current !== null) navigator.geolocation.clearWatch(watchRef.current)
      watchRef.current = null
      return
    }

    watchRef.current = navigator.geolocation.watchPosition((position) => {
      const coordinate = [position.coords.longitude, position.coords.latitude] as const
      const nearest = nearestRoutePoint(route.points, coordinate)
      const accuracyM = position.coords.accuracy
      const snapLimitM = Math.max(45, Math.min(100, accuracyM * 1.5))
      const offRoute = nearest.distanceM > snapLimitM
      const previous = previousRawRef.current
      const deltaS = previous ? Math.max(.1, (position.timestamp - previous.timestamp) / 1000) : 0
      const derivedSpeed = previous && deltaS > 0 ? distanceBetween(previous.coordinate, coordinate) / deltaS * 3.6 : 0
      const measuredSpeed = position.coords.speed == null || position.coords.speed < 0 ? derivedSpeed : position.coords.speed * 3.6
      previousRawRef.current = { coordinate, timestamp: position.timestamp }
      const current = stateRef.current
      const now = Date.now()
      const trip = advanceTrip(tripAnchorRef.current, { coordinate, timestamp: position.timestamp, accuracyM, speedMps: position.coords.speed })
      tripAnchorRef.current = trip.anchor
      publish({
        ...current,
        coordinate,
        distanceM: Math.max(0, Math.min(route.distanceM, nearest.point.distanceM)),
        speedKph: Math.min(220, Math.max(0, measuredSpeed)),
        bearingDeg: position.coords.heading == null || Number.isNaN(position.coords.heading) ? nearest.point.bearingDeg : position.coords.heading,
        accuracyM,
        altitudeM: position.coords.altitude,
        offRoute,
        offRouteSince: offRoute ? current.offRouteSince ?? now : null,
        error: null,
        elapsedS: current.elapsedS + deltaS,
        tripM: current.tripM + trip.addedM,
        lastFixAt: now,
      })
    }, (error) => {
      publish({ ...stateRef.current, error: geolocationError(error), speedKph: 0 })
    }, { enableHighAccuracy: true, maximumAge: 1_000, timeout: 15_000 })

    return () => {
      if (watchRef.current !== null) navigator.geolocation.clearWatch(watchRef.current)
      watchRef.current = null
    }
  }, [enabled, status.playing, route, publish])

  useEffect(() => {
    if (enabled) play()
    else pause()
  // Solo responde al cambio de modo; play/pause cambian al recrearse la ruta.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled])

  const supported = typeof navigator !== 'undefined' && 'geolocation' in navigator
  return {
    telemetry,
    liveTelemetry,
    play,
    pause,
    reset,
    seek,
    supported,
    hasFix: status.lastFixAt !== null,
    tripM: status.tripM,
    accuracyM: status.accuracyM,
    altitudeM: status.altitudeM,
    offRoute: status.offRoute,
    gpsCoordinate: status.coordinate,
    offRouteDurationS: status.offRouteSince ? (Date.now() - status.offRouteSince) / 1000 : 0,
    offRouteSinceMs: status.offRouteSince,
    lastFix: status.coordinate && status.lastFixAt !== null
      ? { latitude: status.coordinate[1], longitude: status.coordinate[0], accuracyM: status.accuracyM, timestamp: status.lastFixAt }
      : null,
    error: supported ? status.error : 'Este navegador no admite ubicación GPS.',
  }
}
