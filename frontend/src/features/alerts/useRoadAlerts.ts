import { useEffect, useMemo, useRef, useState } from 'react'
import type { EnvironmentalLabel } from '../../core/types'
import type { Coordinate, DriveRoute } from '../map/types'
import { cameraPhrase, SECTION_END_PHRASE, SECTION_START_PHRASE, zonePhrase } from '../voice/phrases'
import { cameraAhead, camerasOnRoute, nextCamera, warnAheadM, type CameraOnRoute } from './cameras'
import { loadAlertData, type AlertData } from './data'
import { zonesOnRoute, type ZoneOnRoute } from './zones'

/** Por si el GPS baila junto al radar o se recalcula la ruta: no se repite hasta pasado este rato. */
const AGAIN_MS = 5 * 60_000
/** A una zona se entra por calles: con esto da tiempo a desviarse. */
export const ZONE_AHEAD_M = 500
/** Un salto mayor entre dos datos no es pasar por el principio del tramo. */
const LARGEST_STEP_M = 500

export interface CameraAlert {
  distanceM: number
  road: string
  /** Falso si puede ser del otro sentido. */
  sure: boolean
  section: boolean
}

/** Lo que se lleva de un radar de tramo. */
export interface SectionAlert {
  road: string
  /** Null los primeros metros, que no dicen nada. */
  averageKph: number | null
  remainingM: number
}

interface RoadAlertsInput {
  enabled: boolean
  route: DriveRoute
  /** Metros de la ruta en los que está el coche. */
  distanceM: number
  onRoute: boolean
  playing: boolean
  speedKph: number
  /** Metros y segundos del viaje. No cambian al recalcular la ruta. */
  tripM: number
  elapsedS: number
  /** Dónde está el coche y hacia dónde va, por si no va por la ruta. */
  here: Coordinate | null
  courseDeg: number | null
  label: EnvironmentalLabel | undefined
  speak: (text: string, interrupt?: boolean) => boolean
}

interface Section { road: string; lengthM: number; startM: number; startS: number }

/** Radares fijos y zonas de bajas emisiones que quedan por delante, y la voz que los dice. */
export function useRoadAlerts({ enabled, route, distanceM, onRoute, playing, speedKph, tripM, elapsedS, here, courseDeg, label, speak }: RoadAlertsInput): {
  camera: CameraAlert | null
  section: SectionAlert | null
  /** La primera zona de la ruta en la que puede haber multa. */
  zone: (ZoneOnRoute & { distanceM: number }) | null
} {
  const [data, setData] = useState<AlertData | null>(null)
  useEffect(() => {
    if (!enabled || data) return
    let wanted = true
    // Sin ellos la app sigue igual, solo que sin avisar.
    loadAlertData().then((loaded) => { if (wanted) setData(loaded) }, () => undefined)
    return () => { wanted = false }
  }, [data, enabled])

  const active = enabled && data !== null
  const cameras = useMemo<CameraOnRoute[]>(() => active ? camerasOnRoute(route, data.cameras) : [], [active, data, route])
  const zones = useMemo(() => active ? zonesOnRoute(route, data.zones, label, Date.now()).filter(({ access }) => access !== 'ok') : [], [active, data, label, route])

  const withinM = warnAheadM(speedKph)
  const ahead = onRoute ? nextCamera(cameras, distanceM, withinM) : undefined
  const stray = active && playing && !onRoute && here && courseDeg !== null ? cameraAhead(data.cameras, here, courseDeg, withinM) : null
  const cameraId = ahead?.id ?? stray?.id ?? null
  const camera: CameraAlert | null = ahead ? { distanceM: ahead.atM - distanceM, road: ahead.road, sure: ahead.sure, section: ahead.lengthM !== undefined }
    : stray ? { distanceM: stray.distanceM, road: stray.road, sure: false, section: stray.section } : null
  const zone = onRoute ? zones.find(({ fromM }) => fromM > distanceM) : undefined
  const zoneM = zone ? zone.fromM - distanceM : null

  /** Cuándo se ha dicho cada cosa. */
  const spokenRef = useRef(new Map<string, number>())
  const lastRef = useRef({ route, distanceM, tripM })
  const checkedRouteRef = useRef(route)
  const [section, setSection] = useState<Section | null>(null)

  useEffect(() => {
    const last = lastRef.current
    lastRef.current = { route, distanceM, tripM }
    // Se ha puesto el viaje a cero: lo dicho antes ya no cuenta.
    if (tripM < last.tripM - LARGEST_STEP_M) spokenRef.current.clear()
    if (section) {
      const doneM = tripM - section.startM
      if (enabled && doneM >= 0 && doneM < section.lengthM) return
      setSection(null)
      if (enabled && doneM >= 0 && playing) speak(SECTION_END_PHRASE, false)
      return
    }
    if (!playing || !onRoute || last.route !== route || distanceM - last.distanceM > LARGEST_STEP_M) return
    const entered = cameras.find(({ atM, lengthM }) => lengthM !== undefined && last.distanceM < atM && distanceM >= atM)
    if (!entered) return
    // Desde que se pasó de verdad por el principio, no desde este dato.
    const pastM = distanceM - entered.atM
    setSection({ road: entered.road, lengthM: entered.lengthM!, startM: tripM - pastM, startS: elapsedS - (speedKph > 5 ? pastM / (speedKph / 3.6) : 0) })
    speak(SECTION_START_PHRASE, false)
  }, [cameras, distanceM, elapsedS, enabled, onRoute, playing, route, section, speak, speedKph, tripM])

  // Se intenta en cada dato hasta que se oye: si la voz está con un giro, espera.
  const cameraText = camera && cameraPhrase(camera.section, camera.distanceM)
  const zoneText = zone && zoneM! <= ZONE_AHEAD_M ? zonePhrase(zone.access === 'no') : null
  const zoneName = zone?.zone.name
  useEffect(() => {
    // Con la ruta recién cambiada los metros todavía son los de la anterior.
    if (checkedRouteRef.current !== route) { checkedRouteRef.current = route; return }
    if (!playing) return
    const now = Date.now()
    const sayOnce = (id: string, text: string) => {
      if (now - (spokenRef.current.get(id) ?? Number.NEGATIVE_INFINITY) < AGAIN_MS) return
      if (speak(text, false)) spokenRef.current.set(id, now)
    }
    if (cameraId && cameraText) sayOnce(cameraId, cameraText)
    else if (zoneText && zoneName) sayOnce(zoneName, zoneText)
  }, [cameraId, cameraText, distanceM, playing, route, speak, zoneName, zoneText])

  const doneM = section ? tripM - section.startM : 0
  const spentS = section ? elapsedS - section.startS : 0
  return {
    camera: enabled ? camera : null,
    section: section && { road: section.road, averageKph: doneM > 100 && spentS > 3 ? doneM / spentS * 3.6 : null, remainingM: Math.max(0, section.lengthM - doneM) },
    zone: zone ? { ...zone, distanceM: zoneM! } : null,
  }
}
