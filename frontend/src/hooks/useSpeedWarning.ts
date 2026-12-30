import { useEffect, useRef } from 'react'
import { speedPhrase } from '../features/voice/phrases'

/** Hay que bajar esto para que vuelva a avisar: si no, rozar el límite repetiría el aviso sin parar. */
const REARM_KPH = 3

/** Avisa una vez al pasar la velocidad elegida. La voz de los giros tiene preferencia. */
export function useSpeedWarning(speedKph: number, limitKph: number | null, speak: (text: string, interrupt?: boolean) => boolean) {
  const warnedRef = useRef(false)
  useEffect(() => { warnedRef.current = false }, [limitKph])
  useEffect(() => {
    if (limitKph === null) return
    const shown = Math.round(speedKph)
    if (shown <= limitKph - REARM_KPH) warnedRef.current = false
    else if (shown > limitKph && !warnedRef.current) warnedRef.current = speak(speedPhrase(limitKph), false)
  }, [speedKph, limitKph, speak])
}
