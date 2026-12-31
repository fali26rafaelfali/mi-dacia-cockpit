import { useCallback, useEffect, useRef, useState } from 'react'
import type { KnownPosition } from '../../core/emergency'
import { cockpitStorage } from '../../core/storage'
import type { TrackPoint } from '../../core/types'
import { bearingBetween, distanceBetween } from './route'
import { recordTrack } from './track'
import { archiveTrip } from './tripHistory'
import { advanceTrip, type TripFix } from './tripMeter'
import type { Coordinate, DemoDriveController, DriveRoute, DriveTelemetry } from './types'
import { pointAtDistance } from './useDemoDrive'
import { chooseHeading, projectOnRoute, type CarHeading } from './vehicleMotion'

/** Lo máximo que se puede perder si la tablet cierra la app de golpe. */
const SAVE_EVERY_MS = 10_000
/** Al volver a circular tras este tiempo parado empieza otro viaje. */
export const NEW_TRIP_AFTER_MS = 4 * 3_600_000
/** Metros desandando la ruta para darse por equivocado. Dar otra vuelta a una rotonda no llega. */
const WRONG_WAY_M = 60
/** Más despacio, el rumbo del GPS no es de fiar para pedir una ruta. */
const COURSE_SPEED_KPH = 10

interface UseRealDriveOptions {
  route: DriveRoute
  enabled: boolean
}

export interface RealDriveController extends DemoDriveController {
  supported: boolean
  hasFix: boolean
  /** Archiva el viaje y empieza otro. Devuelve false, sin tocar nada, si no se ha podido guardar. */
  reset: () => boolean
  /** Metros recorridos según el GPS; no cambian al recalcular la ruta. */
  tripM: number
  /** Recorrido real desde el último reinicio, partido en tramos por las pausas. */
  getTrack: () => TrackPoint[][]
  maxSpeedKph: number
  /** La tablet no deja guardar: el viaje se perdería al cerrar la app. */
  saveFailed: boolean
  accuracyM: number | null
  altitudeM: number | null
  offRoute: boolean
  gpsCoordinate: readonly [number, number] | null
  /** Hacia dónde iba la última vez que el GPS lo supo de verdad. */
  courseDeg: number | null
  offRouteDurationS: number
  offRouteSinceMs: number | null
  lastFix: KnownPosition | null
  error: string | null
}

interface RealState extends CarHeading {
  distanceM: number
  speedKph: number
  elapsedS: number
  playing: boolean
  coordinate: readonly [number, number] | null
  accuracyM: number | null
  altitudeM: number | null
  offRoute: boolean
  error: string | null
  tripM: number
  maxSpeedKph: number
  lastFixAt: number | null
  offRouteSince: number | null
  /** Metros seguidos volviendo por donde vino, en contra de la ruta. */
  backM: number
  courseDeg: number | null
}

const initialState = (): RealState => ({
  distanceM: 0,
  speedKph: 0,
  elapsedS: 0,
  playing: false,
  coordinate: null,
  bearingDeg: null,
  againstRoute: 0,
  accuracyM: null,
  altitudeM: null,
  offRoute: false,
  error: null,
  tripM: 0,
  maxSpeedKph: 0,
  lastFixAt: null,
  offRouteSince: null,
  backM: 0,
  courseDeg: null,
})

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

/** Dónde está el coche respecto a la ruta. El margen crece con la imprecisión del GPS. */
function placeOnRoute(route: DriveRoute, coordinate: Coordinate, accuracyM: number, expectedM: number) {
  const { distanceM, offsetM } = projectOnRoute(route.points, coordinate, expectedM)
  return { distanceM, offRoute: offsetM > Math.max(45, Math.min(100, accuracyM * 1.5)) }
}

function geolocationError(error: GeolocationPositionError): string {
  if (error.code === error.PERMISSION_DENIED) return 'Permiso de ubicación denegado. Actívalo en el navegador.'
  if (error.code === error.POSITION_UNAVAILABLE) return 'La tablet no encuentra señal GPS.'
  return 'El GPS tarda demasiado en responder.'
}

export function useRealDrive({ route, enabled }: UseRealDriveOptions): RealDriveController {
  const [saved] = useState(() => cockpitStorage.loadActiveTrip())
  const [saveFailed, setSaveFailed] = useState(false)
  const stateRef = useRef<RealState>({ ...initialState(), tripM: saved?.tripM ?? 0, elapsedS: saved?.elapsedS ?? 0, maxSpeedKph: saved?.maxSpeedKph ?? 0 })
  const previousRawRef = useRef<{ coordinate: readonly [number, number]; timestamp: number } | null>(null)
  const tripAnchorRef = useRef<TripFix | null>(null)
  const trackRef = useRef<TrackPoint[][]>(saved?.track ?? [])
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
    publish({ ...stateRef.current, playing: false, speedKph: 0, courseDeg: null })
  }, [publish])

  const startNewTrip = useCallback(() => {
    const { tripM, elapsedS, maxSpeedKph } = stateRef.current
    if (!archiveTrip({ tripM, elapsedS, maxSpeedKph, track: trackRef.current })) return false
    tripAnchorRef.current = null
    trackRef.current = []
    cockpitStorage.saveActiveTrip(null)
    setSaveFailed(false)
    stateRef.current = { ...stateRef.current, tripM: 0, elapsedS: 0, maxSpeedKph: 0 }
    return true
  }, [])

  // Pone a cero el viaje sin parar el GPS ni la guía.
  const reset = useCallback(() => {
    if (!startNewTrip()) return false
    publish(stateRef.current)
    return true
  }, [publish, startNewTrip])

  const seek = useCallback(() => undefined, [])
  const getTrack = useCallback(() => trackRef.current, [])

  useEffect(() => {
    // Una ruta nueva cambia la guía, no lo que ya se ha recorrido.
    const current = stateRef.current
    const { playing, tripM, elapsedS, maxSpeedKph, coordinate } = current
    if (enabled && playing && coordinate) {
      // Al recalcular en marcha se sigue desde donde está el coche, sin esperar al próximo dato del GPS.
      const place = placeOnRoute(route, coordinate, current.accuracyM ?? 0, 0)
      publish({ ...current, ...place, backM: 0, offRouteSince: place.offRoute ? Date.now() : null })
      return
    }
    publish({ ...initialState(), playing: enabled && playing, tripM, elapsedS, maxSpeedKph })
  }, [route, publish, enabled])

  useEffect(() => {
    if (!enabled || !status.playing) return
    const save = () => {
      if (!trackRef.current.length) return
      const { tripM, elapsedS, maxSpeedKph } = stateRef.current
      setSaveFailed(!cockpitStorage.saveActiveTrip({ tripM, elapsedS, maxSpeedKph, track: trackRef.current }))
    }
    // Android puede cerrar la app sin avisar en cuanto deja de verse.
    const saveWhenHidden = () => { if (document.visibilityState === 'hidden') save() }
    const timer = window.setInterval(save, SAVE_EVERY_MS)
    document.addEventListener('visibilitychange', saveWhenHidden)
    window.addEventListener('pagehide', save)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', saveWhenHidden)
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [enabled, status.playing])

  useEffect(() => {
    if (!enabled || !status.playing || !('geolocation' in navigator)) {
      if (watchRef.current !== null) navigator.geolocation.clearWatch(watchRef.current)
      watchRef.current = null
      return
    }

    watchRef.current = navigator.geolocation.watchPosition((position) => {
      const coordinate = [position.coords.longitude, position.coords.latitude] as const
      const accuracyM = position.coords.accuracy
      const previous = previousRawRef.current
      const deltaS = previous ? Math.max(.1, (position.timestamp - previous.timestamp) / 1000) : 0
      const derivedSpeed = previous && deltaS > 0 ? distanceBetween(previous.coordinate, coordinate) / deltaS * 3.6 : 0
      const measuredSpeed = position.coords.speed == null || position.coords.speed < 0 ? derivedSpeed : position.coords.speed * 3.6
      previousRawRef.current = { coordinate, timestamp: position.timestamp }
      const speedKph = Math.min(220, Math.max(0, measuredSpeed))
      const lastPoint = trackRef.current.at(-1)?.at(-1)
      const isNewTrip = lastPoint !== undefined && position.timestamp - lastPoint[2] > NEW_TRIP_AFTER_MS && startNewTrip()
      const current = stateRef.current
      const movedM = speedKph / 3.6 * deltaS
      const { distanceM, offRoute: isFar } = placeOnRoute(route, coordinate, accuracyM, current.distanceM + movedM)
      // Hay tablets que no dan el rumbo: se saca de los dos últimos puntos si se ha movido lo bastante.
      const course = previous && distanceBetween(previous.coordinate, coordinate) > 5 ? bearingBetween(previous.coordinate, coordinate) : null
      const gpsDeg = position.coords.heading == null || Number.isNaN(position.coords.heading) ? course : position.coords.heading
      const heading = chooseHeading({ points: route.points, distanceM, gpsDeg, offRoute: isFar, speedKph, previous: current })
      // Por la misma calle pero al revés no se aleja de la ruta: sin esto no se recalculaba nunca.
      const backM = heading.againstRoute ? current.backM + Math.min(movedM * 1.5, Math.max(0, current.distanceM - distanceM)) : 0
      const offRoute = isFar || backM > WRONG_WAY_M
      const now = Date.now()
      const trip = advanceTrip(tripAnchorRef.current, { coordinate, timestamp: position.timestamp, accuracyM, speedMps: position.coords.speed })
      recordTrack(trackRef.current, tripAnchorRef.current, trip)
      tripAnchorRef.current = trip.anchor
      publish({
        ...current,
        coordinate,
        distanceM,
        speedKph,
        maxSpeedKph: Math.max(current.maxSpeedKph, speedKph),
        ...heading,
        backM,
        courseDeg: gpsDeg !== null && speedKph >= COURSE_SPEED_KPH ? gpsDeg : current.courseDeg,
        accuracyM,
        altitudeM: position.coords.altitude,
        offRoute,
        offRouteSince: offRoute ? current.offRouteSince ?? now : null,
        error: null,
        elapsedS: isNewTrip ? 0 : current.elapsedS + deltaS,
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
  }, [enabled, status.playing, route, publish, startNewTrip])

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
    getTrack,
    maxSpeedKph: status.maxSpeedKph,
    saveFailed,
    accuracyM: status.accuracyM,
    altitudeM: status.altitudeM,
    offRoute: status.offRoute,
    gpsCoordinate: status.coordinate,
    courseDeg: status.courseDeg,
    offRouteDurationS: status.offRouteSince ? (Date.now() - status.offRouteSince) / 1000 : 0,
    offRouteSinceMs: status.offRouteSince,
    lastFix: status.coordinate && status.lastFixAt !== null
      ? { latitude: status.coordinate[1], longitude: status.coordinate[0], accuracyM: status.accuracyM, timestamp: status.lastFixAt }
      : null,
    error: supported ? status.error : 'Este navegador no admite ubicación GPS.',
  }
}
