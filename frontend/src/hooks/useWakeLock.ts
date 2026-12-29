import { useEffect, useState } from 'react'

export function useWakeLock(enabled = false) {
  const [active, setActive] = useState(false)
  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator

  useEffect(() => {
    if (!enabled || !supported) return
    let disposed = false
    let pending = false
    let lock: WakeLockSentinel | null = null

    const request = async () => {
      if (disposed || pending || lock || document.visibilityState !== 'visible') return
      pending = true
      try {
        const granted = await navigator.wakeLock.request('screen')
        if (disposed) { void granted.release(); return }
        lock = granted
        setActive(true)
        // El sistema lo suelta al cambiar de app; hay que olvidarlo para poder pedirlo al volver.
        granted.addEventListener('release', () => {
          if (lock !== granted) return
          lock = null
          setActive(false)
        }, { once: true })
      } catch {
        // Denegado (por ejemplo, ahorro de batería): se reintenta al volver a la app o al tocarla.
      } finally {
        pending = false
      }
    }
    const retry = () => { void request() }

    retry()
    document.addEventListener('visibilitychange', retry)
    document.addEventListener('pointerdown', retry)
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', retry)
      document.removeEventListener('pointerdown', retry)
      const current = lock
      lock = null
      setActive(false)
      if (current && !current.released) void current.release()
    }
  }, [enabled, supported])

  return { supported, active }
}
