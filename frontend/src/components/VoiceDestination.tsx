import { useEffect, useRef, useState } from 'react'
import type { KnownPosition } from '../core/emergency'
import { formatKm } from '../core/format'
import type { Destination, Places } from '../core/types'
import { distanceBetween } from '../features/map/route'
import type { Coordinate } from '../features/map/types'
import { findPlaces } from '../features/places/findPlaces'
import { assertFar, findPosition, routeProblem } from '../features/places/goThere'
import { FIXED_NAMES } from '../features/places/places'
import { spokenDestination } from '../features/voice/dictation'
import { useDictation } from '../hooks/useDictation'
import { Icon } from './Icon'

const MIN_LETTERS = 3

/** Cambiar de destino en marcha: se dice, la app contesta a dónde ha entendido y se confirma. No tapa el siguiente giro. */
export function VoiceDestination({ places, near, lastKnown, onGo, onListening, speak, onClose }: {
  places: Places
  /** Zona del mapa: da preferencia a lo de alrededor al buscar. */
  near: Coordinate
  lastKnown: KnownPosition | null
  onGo: (here: Coordinate, to: Destination) => Promise<void>
  /** Se abre o se cierra el micrófono: la app tiene que callarse para no oírse a sí misma. */
  onListening: (listening: boolean) => void
  speak: (text: string) => void
  onClose: () => void
}) {
  const [options, setOptions] = useState<Destination[]>([])
  const [working, setWorking] = useState('')
  const [error, setError] = useState('')
  const requestRef = useRef<AbortController | null>(null)
  const openRef = useRef(true)

  const search = async (text: string) => {
    const controller = new AbortController()
    requestRef.current = controller
    setWorking(`Buscando «${text}»…`)
    try {
      const { places: found } = await findPlaces(text, near, controller.signal, true)
      if (controller.signal.aborted) return
      setOptions(found)
      if (!found.length) setError(`No aparece «${text}»`)
    } catch {
      if (controller.signal.aborted) return
      setError('No se ha podido buscar: puede ser la conexión')
    }
    setWorking('')
  }
  const { supported, listening, partial, problem, start } = useDictation((heard) => {
    const { fixed, query } = spokenDestination(heard)
    if (fixed) {
      const saved = places[fixed]
      if (saved) setOptions([{ ...saved, label: FIXED_NAMES[fixed], address: saved.label }])
      else setError(`Todavía no has puesto la dirección de ${FIXED_NAMES[fixed]}`)
    } else if (query.length < MIN_LETTERS) setError('No se ha entendido')
    else void search(query)
  })

  const listeningRef = useRef(onListening)
  useEffect(() => { listeningRef.current = onListening })
  useEffect(() => {
    if (!listening) return
    listeningRef.current(true)
    return () => listeningRef.current(false)
  }, [listening])
  // Se ha tocado «Decir destino»: ya está escuchando, sin otro toque.
  useEffect(() => {
    openRef.current = true
    start()
    return () => { openRef.current = false; requestRef.current?.abort() }
  }, [start])

  const again = () => { setOptions([]); setError(''); start() }
  const go = async (to: Destination) => {
    setWorking('Calculando la ruta…')
    setError('')
    try {
      const { coordinate } = await findPosition(lastKnown)
      if (!openRef.current) return
      assertFar(coordinate, to)
      await onGo(coordinate, to)
      onClose()
    } catch (reason) {
      setError(routeProblem(reason, to))
      setWorking('')
    }
  }

  const place = working || listening ? undefined : options.at(0)
  const trouble = error || problem
  // Aquí y no al oírlo: hasta que no se cierra el micrófono, la app está callada.
  const speakRef = useRef(speak)
  useEffect(() => { speakRef.current = speak })
  useEffect(() => { if (place && !error) speakRef.current(`¿Vamos a ${place.label}?`) }, [error, place])
  const title = !supported ? 'Esta tablet no entiende la voz' : listening ? partial ? `«${partial}»` : 'Di el destino' : working || (trouble && !place ? trouble : place ? `¿Vamos a ${place.label}?` : 'Di el destino')
  const detail = !supported ? 'Para en un sitio seguro y elígelo en la pantalla' : listening ? 'Por ejemplo «Estepona», «a casa» o «farmacia»'
    : place ? trouble || [place.address, lastKnown && `a ${formatKm(distanceBetween([lastKnown.longitude, lastKnown.latitude], place.coordinate))}`].filter(Boolean).join(' · ') : ''
  return (
    <section className="cockpit-voice" aria-label="Decir el destino" data-on-the-move>
      <span className={listening ? 'cockpit-voice__mic is-listening' : 'cockpit-voice__mic'}><Icon name="mic" size={28} /></span>
      <p role="status"><strong>{title}</strong>{detail && <small>{detail}</small>}</p>
      <div>
        {place && <button type="button" className="cockpit-button" onClick={() => { void go(place) }}>Vamos</button>}
        {place && options.length > 1 && <button type="button" className="cockpit-button cockpit-button--secondary" onClick={() => { setError(''); setOptions(options.slice(1)) }}>No es ese</button>}
        {supported && !listening && !working && <button type="button" className={place ? 'cockpit-button cockpit-button--secondary' : 'cockpit-button'} onClick={again}>Repetir</button>}
        <button type="button" className="cockpit-button cockpit-button--secondary" onClick={onClose}>Cerrar</button>
      </div>
    </section>
  )
}
