import { useCallback, useEffect, useRef } from 'react'
import type { KnownPosition } from '../../core/emergency'
import { cockpitStorage } from '../../core/storage'
import type { Destination, Parking } from '../../core/types'
import { distanceBetween } from '../map/route'
import { AWAY_M, canReplaceParking, MAX_PARKING_ERROR_M, startParkingWatch, watchParking } from './autoParking'

/** Parado, el GPS puede dejar de dar datos: hay que mirarlo también sin ellos. */
const LOOK_EVERY_MS = 5_000

interface Now {
  /** Hay un destino elegido, se conduce de verdad y el ajuste está puesto. */
  enabled: boolean
  playing: boolean
  arrived: boolean
  destination: Destination
  speedKph: number
  lastFix: KnownPosition | null
  onSaved: (parking: Parking) => void
}

/** Apunta dónde queda el coche al llegar, sin tocar nada. */
export function useAutoParking(now: Now) {
  const { enabled, playing, destination } = now
  const nowRef = useRef(now)
  useEffect(() => { nowRef.current = now })
  const watchRef = useRef(startParkingWatch())
  useEffect(() => { watchRef.current = startParkingWatch() }, [destination])

  const look = useCallback((leaving: boolean) => {
    const { enabled: wanted, arrived, destination: { coordinate }, speedKph, lastFix, onSaved } = nowRef.current
    if (!wanted || !lastFix) return
    const nowMs = Date.now()
    const away = distanceBetween([lastFix.longitude, lastFix.latitude], coordinate) > AWAY_M
    const { watch, parked } = watchParking(watchRef.current, { nowMs, speedKph, arrived, away, leaving })
    if (parked) {
      if (lastFix.accuracyM !== null && lastFix.accuracyM > MAX_PARKING_ERROR_M) return
      const parking: Parking = {
        id: `parking-${nowMs}`, parkedAt: nowMs, automatic: true,
        location: { latitude: lastFix.latitude, longitude: lastFix.longitude, accuracy: lastFix.accuracyM ?? undefined, timestamp: lastFix.timestamp },
      }
      if (canReplaceParking(cockpitStorage.loadParking(), parking)) {
        cockpitStorage.saveParking(parking)
        if (cockpitStorage.loadParking()?.id === parking.id) onSaved(parking)
      }
    }
    watchRef.current = watch
  }, [])

  useEffect(() => {
    if (!enabled || !playing) return
    const timer = window.setInterval(() => look(false), LOOK_EVERY_MS)
    // Lo normal al aparcar es apagar la tablet enseguida.
    const hide = () => { if (document.visibilityState === 'hidden') look(true) }
    const close = () => look(true)
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', close)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', close)
    }
  }, [enabled, playing, look])

  // Pausar el GPS al llegar también es haber aparcado.
  useEffect(() => { if (!playing) look(true) }, [playing, look])
}
