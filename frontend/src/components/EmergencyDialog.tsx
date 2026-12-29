import { useEffect, useState } from 'react'
import { describeEmergencyLocation, newestPosition, type KnownPosition } from '../core/emergency'
import { useGeolocation } from '../hooks/useGeolocation'
import { ToolDialog } from './Navigation'

export function EmergencyDialog({ lastKnown, onClose }: { lastKnown: KnownPosition | null; onClose: () => void }) {
  const { position, loading } = useGeolocation()
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [])

  const measured = position
    ? { latitude: position.latitude, longitude: position.longitude, accuracyM: position.accuracy ?? null, timestamp: position.timestamp ?? now }
    : null
  return <ToolDialog title="Emergencia 112" text={describeEmergencyLocation(newestPosition(measured, lastKnown), loading, now)} onClose={onClose} />
}
