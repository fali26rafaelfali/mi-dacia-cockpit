import { useCallback, useEffect, useRef, useState } from 'react'
import type { Destination } from '../../core/types'
import type { DriveRoute } from '../map/types'
import { loadPack, packSupported, removePacks, savePack, type SavedRoute } from './routePack'

export interface RoutePackControl {
  supported: boolean
  /** La que hay en la tablet. */
  saved: SavedRoute | null
  /** De 0 a 1 mientras se descarga. */
  progress: number | null
  error: string
  download: (route: DriveRoute, destination: Destination, stops: Destination[]) => void
  cancel: () => void
  remove: () => void
}

/** Vive en la app y no en la ventana: cerrar la ventana no corta la descarga. */
export function useRoutePack(): RoutePackControl {
  const [saved, setSaved] = useState<SavedRoute | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)

  useEffect(() => {
    let open = true
    loadPack().then((found) => { if (open && found) setSaved(found) }).catch(() => undefined)
    return () => {
      open = false
      active.current?.abort()
      active.current = null
    }
  }, [])

  const download = useCallback((route: DriveRoute, destination: Destination, stops: Destination[]) => {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setError('')
    setProgress(0)
    let shown = 0
    savePack({
      route, destination, stops, signal: controller.signal,
      onProgress: (done) => {
        // De uno en uno por ciento: cada aviso vuelve a pintar toda la app.
        if (controller.signal.aborted || (done < 1 && done - shown < .01)) return
        shown = done
        setProgress(done)
      },
    }).then(setSaved).catch((reason: unknown) => {
      if (controller.signal.aborted) return
      setError(reason instanceof DOMException && reason.name === 'QuotaExceededError'
        ? 'No queda sitio en la tablet para guardar el mapa.'
        : 'No se ha podido descargar entera, así que no se ha guardado. Comprueba la conexión y vuelve a intentarlo.')
    }).finally(() => {
      if (active.current !== controller) return
      active.current = null
      setProgress(null)
    })
  }, [])

  const cancel = useCallback(() => {
    active.current?.abort()
    active.current = null
    setProgress(null)
  }, [])

  const remove = useCallback(() => {
    removePacks().then(() => setSaved(null)).catch(() => setError('No se ha podido borrar.'))
  }, [])

  return { supported: packSupported(), saved, progress, error, download, cancel, remove }
}
