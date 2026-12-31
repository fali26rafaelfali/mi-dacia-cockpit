import { useCallback, useEffect, useState } from 'react'

/** Desde aquí se va conduciendo. Parado, el GPS se inventa unos pocos km/h. */
const MOVING_KPH = 10
const STOPPED_KPH = 4
/** En un atasco se para y se arranca sin parar: con el coche quieto un momento ya se puede tocar. */
const STOPPED_MS = 3_000
/** Tanto rato parado puede haberse bajado quien iba al lado. */
const PASSENGER_GONE_MS = 3 * 60_000

/**
 * En marcha la pantalla no se toca: son 200 € y 3 puntos. Se quita sola al parar, o si quien la toca es el pasajero.
 * `enabled`: hay un viaje real en curso y no se ha quitado en Ajustes.
 */
export function useDrivingLock(enabled: boolean, speedKph: number) {
  const [moving, setMoving] = useState(false)
  const [passenger, setPassenger] = useState(false)
  if (!enabled && moving) setMoving(false)
  if (!enabled && passenger) setPassenger(false)
  if (enabled && !moving && speedKph >= MOVING_KPH) setMoving(true)

  const stopped = speedKph < STOPPED_KPH
  useEffect(() => {
    if (!moving || !stopped) return
    const timer = window.setTimeout(() => setMoving(false), STOPPED_MS)
    return () => window.clearTimeout(timer)
  }, [moving, stopped])
  useEffect(() => {
    if (!passenger || !stopped) return
    const timer = window.setTimeout(() => setPassenger(false), PASSENGER_GONE_MS)
    return () => window.clearTimeout(timer)
  }, [passenger, stopped])

  return { locked: enabled && moving && !passenger, unlockForPassenger: useCallback(() => setPassenger(true), []) }
}
