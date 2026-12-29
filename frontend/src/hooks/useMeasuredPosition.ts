import { useEffect, useState } from 'react'
import { newestPosition, type KnownPosition } from '../core/emergency'
import { useGeolocation } from './useGeolocation'

/** Última posición medida por GPS, nunca la de la ruta ni la de la demo. */
export function useMeasuredPosition(lastKnown: KnownPosition | null) {
  const { position, loading } = useGeolocation()
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [])

  const measured = position
    ? { latitude: position.latitude, longitude: position.longitude, accuracyM: position.accuracy ?? null, timestamp: position.timestamp }
    : null
  return { position: newestPosition(measured, lastKnown), searching: loading, now }
}
