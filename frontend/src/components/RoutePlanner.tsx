import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { KnownPosition } from '../core/emergency'
import { formatKm } from '../core/format'
import type { Destination, Places } from '../core/types'
import { distanceBetween, NoRoadError } from '../features/map/route'
import type { Coordinate } from '../features/map/types'
import { FIXED_NAMES, isSamePlace, setFixedPlace, type FixedPlace } from '../features/places/places'
import { missingNumber, searchPlaces } from '../features/places/search'
import { DialogFrame } from './DialogFrame'
import { Icon, type IconName } from './Icon'

const TOWNS: Destination[] = [
  { label: 'La Línea', coordinate: [-5.3495, 36.1688] },
  { label: 'San Roque', coordinate: [-5.3843, 36.2105] },
  { label: 'Estepona', coordinate: [-5.1459, 36.4276] },
  { label: 'Algeciras', coordinate: [-5.453, 36.1408] },
  { label: 'Los Barrios', coordinate: [-5.4926, 36.1848] },
  { label: 'Sotogrande', coordinate: [-5.2724, 36.2851] },
  { label: 'Tarifa', coordinate: [-5.6044, 36.013] },
]
const FIXED: FixedPlace[] = ['home', 'work']
const FIXED_ICONS: Record<FixedPlace, IconName> = { home: 'home', work: 'briefcase' }
const FRESH_MS = 15_000
/** Para guardar Casa o Trabajo; para salir a conducir vale cualquiera, porque la ruta se recalcula en marcha. */
const MAX_SAVED_ERROR_M = 100

/** Un fallo que ya lleva el texto que hay que enseñar. */
class Notice extends Error {}

const placeKey = ({ label, coordinate }: Destination) => `${label}|${coordinate.join(',')}`

function findPosition(lastKnown: KnownPosition | null): Promise<{ coordinate: Coordinate; accuracyM: number | null }> {
  if (lastKnown && Date.now() - lastKnown.timestamp <= FRESH_MS) return Promise.resolve({ coordinate: [lastKnown.longitude, lastKnown.latitude], accuracyM: lastKnown.accuracyM })
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) { reject(new Notice('Este navegador no da acceso a la ubicación.')); return }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ coordinate: [coords.longitude, coords.latitude], accuracyM: coords.accuracy }),
      ({ code }) => reject(new Notice(code === 1
        ? 'La tablet no deja usar la ubicación. Actívala en los permisos del navegador.'
        : 'No hay señal GPS ahora mismo. Vuelve a intentarlo en un sitio despejado.')),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: FRESH_MS },
    )
  })
}

function PlaceButton({ icon, title, detail, aside, busy, disabled, onClick }: {
  icon: IconName
  title: string
  detail?: string
  aside?: string
  busy?: string
  disabled: boolean
  onClick: () => void
}) {
  return (
    <button type="button" className={busy ? 'cockpit-place is-busy' : 'cockpit-place'} disabled={disabled} onClick={onClick}>
      <Icon name={icon} />
      <span><strong>{title}</strong>{(busy ?? detail) && <small>{busy ?? detail}</small>}</span>
      {aside && <small>{aside}</small>}
    </button>
  )
}

function Towns({ disabled, onPick }: { disabled: boolean; onPick: (town: Destination) => void }) {
  return (
    <div className="cockpit-places__towns" role="group" aria-label="Pueblos">
      {TOWNS.map((town) => <button key={town.label} type="button" className="cockpit-chip-button" disabled={disabled} onClick={() => onPick(town)}>{town.label}</button>)}
    </div>
  )
}

/** Solo consulta al pulsar Buscar o Intro: buscar mientras se escribe está prohibido por OpenStreetMap. */
function PlaceSearch({ label, near, measureFrom, disabled, busyOn, onPick, children }: {
  label: string
  near: Coordinate
  /** Desde dónde se dan las distancias; sin posición real no se da ninguna. */
  measureFrom: Coordinate | null
  disabled: boolean
  busyOn: (place: Destination) => string | undefined
  onPick: (place: Destination) => void
  children?: ReactNode
}) {
  const id = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const requestRef = useRef<AbortController | null>(null)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ query: string; places: Destination[] } | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => () => requestRef.current?.abort(), [])

  const search = async (event: FormEvent) => {
    event.preventDefault()
    const text = query.trim()
    if (searching) return
    setError('')
    if (text.length < 3) { setFound(null); setError('Escribe al menos tres letras.'); return }
    // Esconde el teclado de la tablet, que taparía los resultados.
    inputRef.current?.blur()
    const controller = new AbortController()
    requestRef.current = controller
    setSearching(true)
    try {
      const places = await searchPlaces(text, near, controller.signal)
      if (!controller.signal.aborted) setFound({ query: text, places })
    } catch {
      if (controller.signal.aborted) return
      setFound(null)
      setError('No se ha podido buscar. Puede ser la conexión de la tablet o el buscador de OpenStreetMap.')
    } finally {
      if (!controller.signal.aborted) setSearching(false)
    }
  }
  const clear = () => { setQuery(''); setFound(null); setError('') }
  const missing = found && missingNumber(found.query, found.places)

  return <>
    <form className="cockpit-place-search" role="search" onSubmit={search}>
      <label htmlFor={id}>{label}</label>
      <input ref={inputRef} id={id} value={query} onChange={(event) => { setQuery(event.target.value); if (!event.target.value) clear() }} autoComplete="off" enterKeyHint="search" placeholder="Calle y pueblo, negocio o «farmacia»" />
      <button type="submit" className="cockpit-button" disabled={searching || disabled}><Icon name="search" size={20} />{searching ? 'Buscando…' : 'Buscar'}</button>
    </form>
    {error && <p className="cockpit-dialog__error" role="alert">{error}</p>}
    {found ? <>
      <p className="cockpit-dialog__note" role="status">
        {!found.places.length ? `No aparece «${found.query}». Prueba con la calle y el pueblo, sin abreviaturas.`
          : missing ? `Ningún resultado lleva el número ${missing}: elige la calle o el sitio más parecido.`
          : found.places.length === 1 ? '1 resultado.' : `${found.places.length} resultados.`}
        {found.places.length > 0 && measureFrom && ' Distancias en línea recta.'}
      </p>
      {found.places.length > 0 && <div className="cockpit-places cockpit-places--list">{found.places.map((place) => (
        <PlaceButton key={placeKey(place)} icon="pin" title={place.label} detail={place.address} aside={measureFrom ? `A ${formatKm(distanceBetween(measureFrom, place.coordinate))}` : undefined} busy={busyOn(place)} disabled={disabled} onClick={() => onPick(place)} />
      ))}</div>}
      <button type="button" className="cockpit-button cockpit-button--secondary" disabled={disabled} onClick={clear}>Quitar resultados</button>
    </> : children}
  </>
}

type View = 'go' | 'edit' | 'origin' | FixedPlace

const TITLES: Record<View, string> = { go: '¿A dónde vamos?', edit: 'Editar destinos', origin: 'Elegir otra salida', home: 'Dirección de Casa', work: 'Dirección de Trabajo' }

export function RoutePlanner({ places, onPlacesChange, lastKnown, near, onGoFromHere, onRoute, onClose }: {
  places: Places
  /** Devuelve false si la tablet no deja guardarlo. */
  onPlacesChange: (places: Places) => boolean
  lastKnown: KnownPosition | null
  /** Zona del mapa: da preferencia a lo de alrededor al buscar. */
  near: Coordinate
  onGoFromHere: (here: Coordinate, to: Destination) => Promise<void>
  onRoute: (from: Destination, to: Destination) => Promise<void>
  onClose: () => void
}) {
  const [view, setView] = useState<View>('go')
  /** Sin elegir otra, se sale de donde está el coche. */
  const [origin, setOrigin] = useState<Destination | null>(null)
  const [busy, setBusy] = useState<{ key: string; text: string; canClose: boolean } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const openRef = useRef(true)
  const errorRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    openRef.current = true
    return () => { openRef.current = false }
  }, [])
  // El aviso sale arriba: si se ha tocado un destino de más abajo, hay que subir para verlo.
  useEffect(() => { if (error) errorRef.current?.scrollIntoView?.({ block: 'nearest' }) }, [error])

  const show = (next: View) => { setView(next); setError(''); setNotice('') }
  const change = (next: Places, text: string) => {
    setNotice(text)
    setError(onPlacesChange(next) ? '' : 'La tablet no deja guardar este cambio: se perderá al cerrar la app.')
  }

  const go = async (to: Destination) => {
    const key = placeKey(to)
    setError('')
    setNotice('')
    try {
      const from = origin ?? { coordinate: null }
      if (!from.coordinate) setBusy({ key, text: 'Buscando tu posición…', canClose: true })
      const start = from.coordinate ?? (await findPosition(lastKnown)).coordinate
      // Si se ha cerrado la ventana mientras buscaba el GPS, ya no se quiere ir.
      if (!openRef.current) return
      if (isSamePlace({ coordinate: start }, to)) throw new Notice(origin ? 'La salida y el destino son el mismo sitio.' : `Ya estás ahí: ${to.label} está a menos de 40 metros.`)
      setBusy({ key, text: 'Calculando ruta…', canClose: false })
      await (origin ? onRoute(origin, to) : onGoFromHere(start, to))
    } catch (reason) {
      setError(reason instanceof Notice ? reason.message
        : reason instanceof NoRoadError ? `No hay carretera hasta ${to.label}${reason.gapM === null ? '' : `: la ruta se quedaría a ${formatKm(reason.gapM)}`}. Si hay que coger un barco, elige el puerto como destino.`
        : 'No se pudo calcular la ruta. Comprueba la conexión y vuelve a intentarlo.')
      setBusy(null)
    }
  }
  const saveFixed = (kind: FixedPlace, place: Destination) => {
    show('go')
    change(setFixedPlace(places, kind, place, Date.now()), `Dirección de ${FIXED_NAMES[kind]} guardada: ${place.label}.`)
  }
  const saveHere = async (kind: FixedPlace) => {
    setError('')
    setBusy({ key: 'here', text: 'Buscando tu posición…', canClose: true })
    try {
      const { coordinate, accuracyM } = await findPosition(lastKnown)
      if (!openRef.current) return
      if (accuracyM !== null && accuracyM > MAX_SAVED_ERROR_M) throw new Notice(`El GPS tiene ahora un margen de ${Math.round(accuracyM)} metros y el punto quedaría mal. Prueba en un sitio despejado.`)
      saveFixed(kind, { label: 'Punto marcado con el GPS', coordinate })
    } catch (reason) {
      setError(reason instanceof Notice ? reason.message : 'No se ha podido leer la posición.')
    }
    setBusy(null)
  }

  const disabled = busy !== null
  const busyOn = (place: Destination) => busy?.key === placeKey(place) ? busy.text : undefined
  const measured: Coordinate | null = lastKnown && [lastKnown.longitude, lastKnown.latitude]
  const search = { near: origin?.coordinate ?? measured ?? near, measureFrom: origin?.coordinate ?? measured, disabled, busyOn }
  const back = <button type="button" className="cockpit-button cockpit-button--secondary" onClick={() => show('go')}>Volver</button>
  const messages = <>
    {error && <p ref={errorRef} className="cockpit-dialog__error" role="alert">{error}</p>}
    {!error && notice && <p className="cockpit-dialog__ok" role="status">{notice}</p>}
  </>
  const hasPlaces = Boolean(places.home || places.work || places.recent.length)

  return (
    <DialogFrame title={TITLES[view]} eyebrow={view === 'go' ? origin ? `Salida: ${origin.label}` : 'Salida: donde estás ahora' : undefined} icon="route" className="cockpit-dialog--wide" closeLabel="Cerrar" onClose={() => { if (!busy || busy.canClose) onClose() }}>
      {messages}
      {view === 'go' && <PlaceSearch key="go" label="Buscar destino" {...search} onPick={(place) => { void go(place) }}>
        <div className="cockpit-places">{FIXED.map((kind) => {
          const saved = places[kind]
          const target = saved && { ...saved, label: FIXED_NAMES[kind] }
          return <PlaceButton key={kind} icon={FIXED_ICONS[kind]} title={FIXED_NAMES[kind]} disabled={disabled}
            detail={saved ? [saved.label, saved.address].filter(Boolean).join(' · ') : 'Poner la dirección'} busy={target ? busyOn(target) : undefined}
            onClick={() => { if (target) void go(target); else show(kind) }} />
        })}</div>
        {places.recent.length > 0 && <>
          <h3 className="cockpit-dialog__section">Últimos destinos</h3>
          <div className="cockpit-places">{places.recent.map((place) => <PlaceButton key={placeKey(place)} icon="history" title={place.label} detail={place.address} busy={busyOn(place)} disabled={disabled} onClick={() => { void go(place) }} />)}</div>
        </>}
        <Towns disabled={disabled} onPick={(town) => { void go(town) }} />
        <div className="cockpit-form-actions">
          {origin
            ? <button type="button" className="cockpit-button cockpit-button--secondary" disabled={disabled} onClick={() => setOrigin(null)}><Icon name="locate" size={20} />Salir de donde estoy</button>
            : <button type="button" className="cockpit-button cockpit-button--secondary" disabled={disabled} onClick={() => show('origin')}><Icon name="locate" size={20} />Elegir otra salida</button>}
          {hasPlaces && <button type="button" className="cockpit-button cockpit-button--secondary" disabled={disabled} onClick={() => show('edit')}><Icon name="list" size={20} />Editar destinos</button>}
        </div>
      </PlaceSearch>}
      {view === 'origin' && <PlaceSearch key="origin" label="Buscar salida" {...search} onPick={(place) => { setOrigin(place); show('go') }}>
        <Towns disabled={disabled} onPick={(town) => { setOrigin(town); show('go') }} />
        {back}
      </PlaceSearch>}
      {(view === 'home' || view === 'work') && <PlaceSearch key={view} label="Buscar dirección" {...search} onPick={(place) => saveFixed(view, place)}>
        <button type="button" className="cockpit-button cockpit-button--secondary" disabled={disabled} onClick={() => { void saveHere(view) }}><Icon name="locate" size={20} />{busy ? busy.text : 'Estoy ahí ahora: usar mi posición'}</button>
        <p className="cockpit-dialog__note">Se guarda solo en esta tablet y en las copias de seguridad que hagas.</p>
        {back}
      </PlaceSearch>}
      {view === 'edit' && <>
        <div className="cockpit-list">
          {FIXED.map((kind) => <article key={kind}>
            <div><strong>{FIXED_NAMES[kind]}</strong><small>{places[kind] ? [places[kind].label, places[kind].address].filter(Boolean).join(' · ') : 'Sin dirección'}</small></div>
            <div className="cockpit-list__actions">
              <button type="button" className="cockpit-chip-button" onClick={() => show(kind)}>{places[kind] ? `Cambiar ${FIXED_NAMES[kind]}` : `Poner ${FIXED_NAMES[kind]}`}</button>
              {places[kind] && <button type="button" className="cockpit-chip-button" onClick={() => change(setFixedPlace(places, kind, null, Date.now()), `Dirección de ${FIXED_NAMES[kind]} borrada.`)}><Icon name="trash" size={16} />Borrar {FIXED_NAMES[kind]}</button>}
            </div>
          </article>)}
          {places.recent.map((place) => <article key={placeKey(place)}>
            <div><strong>{place.label}</strong>{place.address && <small>{place.address}</small>}</div>
            <button type="button" className="cockpit-chip-button" aria-label={`Borrar ${place.label}`} onClick={() => change({ ...places, recent: places.recent.filter((other) => other !== place) }, `Destino borrado: ${place.label}.`)}><Icon name="trash" size={16} />Borrar</button>
          </article>)}
        </div>
        {back}
      </>}
      {view !== 'edit' && <p className="cockpit-dialog__note cockpit-dialog__source">Búsqueda: © colaboradores de OpenStreetMap · Ruta: OSRM</p>}
    </DialogFrame>
  )
}
