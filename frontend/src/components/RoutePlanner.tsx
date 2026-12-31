import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { KnownPosition } from '../core/emergency'
import { formatKm } from '../core/format'
import type { Destination, Places } from '../core/types'
import { distanceBetween } from '../features/map/route'
import type { Coordinate } from '../features/map/types'
import { assertFar, findPosition, FRESH_MS, Notice, routeProblem } from '../features/places/goThere'
import { FIXED_NAMES, isSamePlace, isSameSearch, MAX_SEARCHES, MAX_TOWNS, SEARCHES, setFixedPlace, TOWNS, type FixedPlace } from '../features/places/places'
import { isOnlySimilar, searchBackup } from '../features/places/backup'
import { CAPITALS, capitalOf } from '../features/places/capitals'
import { missingNumber, searchPlaces, SERVICE_KINDS } from '../features/places/search'
import { canSuggest, fitsQuery, SUGGEST_AFTER_MS, suggestPlaces } from '../features/places/suggest'
import { spokenDestination } from '../features/voice/dictation'
import { useDictation } from '../hooks/useDictation'
import { DialogFrame } from './DialogFrame'
import { Icon, type IconName } from './Icon'

const FIXED: FixedPlace[] = ['home', 'work']
const FIXED_ICONS: Record<FixedPlace, IconName> = { home: 'home', work: 'briefcase' }
/** Para guardar Casa o Trabajo; para salir a conducir vale cualquiera, porque la ruta se recalcula en marcha. */
const MAX_SAVED_ERROR_M = 100
const MAX_SHOWN = 8
/** Los que pide el buscador, y los que caben en un botón. */
const MIN_SEARCH_LETTERS = 3
const MAX_SEARCH_LETTERS = 24

/** El mismo sitio viene de lo guardado y del buscador, con el punto algo cambiado y a veces sin dirección. */
const isRepeated = (a: Destination, b: Destination) => isSamePlace(a, b)
  || (a.label === b.label && (a.address === b.address || !a.address || !b.address || CAPITALS.includes(a) || CAPITALS.includes(b)) && distanceBetween(a.coordinate, b.coordinate) < 3_000)
const placeKey = ({ label, coordinate }: Destination) => `${label}|${coordinate.join(',')}`

/** Enciende el GPS al abrir la ventana, si ya hay permiso: al elegir destino no hay que esperar a que coja señal. */
function useWarmPosition(lastKnown: KnownPosition | null): () => KnownPosition | null {
  const warmRef = useRef<KnownPosition | null>(null)
  const isKnown = lastKnown !== null
  useEffect(() => {
    if (isKnown || !('geolocation' in navigator) || !navigator.permissions?.query) return
    let watch: number | null = null
    let open = true
    navigator.permissions.query({ name: 'geolocation' }).then(({ state }) => {
      if (!open || state !== 'granted') return
      watch = navigator.geolocation.watchPosition(({ coords, timestamp }) => {
        warmRef.current = { latitude: coords.latitude, longitude: coords.longitude, accuracyM: coords.accuracy, timestamp }
      }, () => undefined, { enableHighAccuracy: true, maximumAge: FRESH_MS })
    }).catch(() => undefined)
    return () => {
      open = false
      if (watch !== null) navigator.geolocation.clearWatch(watch)
    }
  }, [isKnown])
  return () => lastKnown ?? warmRef.current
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

/** De dónde se sale y a dónde se va, siempre a la vista: se toca el que se quiera cambiar. */
function Legs({ from, to, choosing, disabled, onChoose }: { from: string; to?: string; choosing: 'origin' | 'go'; disabled: boolean; onChoose: (leg: 'origin' | 'go') => void }) {
  const leg = (id: 'origin' | 'go', icon: IconName, name: string, value: string) => (
    <button type="button" aria-pressed={choosing === id} disabled={disabled} onClick={() => onChoose(id)}>
      <Icon name={icon} /><span><small>{name}</small> <strong>{value}</strong></span>
    </button>
  )
  return (
    <div className="cockpit-legs" role="group" aria-label="Tu ruta">
      {leg('origin', 'locate', 'Sales de', from)}
      <Icon name="chevron" size={20} />
      {leg('go', 'flag', 'Vas a', to ?? 'Elige el destino')}
    </div>
  )
}

/** Las paradas puestas, entre la salida y el destino. Se quitan tocándolas. */
function Stops({ stops, busy, disabled, onAdd, onRemove }: { stops: Destination[]; busy?: string; disabled: boolean; onAdd: () => void; onRemove: (index: number) => void }) {
  return (
    <div className="cockpit-stops" role="group" aria-label="Paradas">
      {stops.length > 0 && <small>Pasas por</small>}
      {stops.map((place, index) => <button key={placeKey(place)} type="button" className="cockpit-chip-button is-stop" aria-label={`Quitar la parada ${place.label}`} disabled={disabled} onClick={() => onRemove(index)}>
        <Icon name="pin" size={16} /><span>{busy === placeKey(place) ? 'Quitando…' : place.label}</span><Icon name="close" size={16} />
      </button>)}
      <button type="button" className="cockpit-chip-button" disabled={disabled} onClick={onAdd}><Icon name="plus" size={16} />Añadir parada</button>
    </div>
  )
}

function Towns({ towns, disabled, onPick }: { towns: Destination[]; disabled: boolean; onPick: (town: Destination) => void }) {
  return towns.length > 0 && (
    <div className="cockpit-places__towns" role="group" aria-label="Pueblos">
      {towns.map((town) => <button key={placeKey(town)} type="button" className="cockpit-chip-button" disabled={disabled} onClick={() => onPick(town)}><span>{town.label}</span></button>)}
    </div>
  )
}

/** Los botones de una lista, para quitarlos tocándolos, y debajo cómo añadir otro o volver a los de siempre. */
function EditChips({ title, group, names, removeLabel, addLabel, onRemove, onAdd, onReset }: {
  title: string
  group: string
  names: string[]
  removeLabel: (name: string) => string
  addLabel: string
  onRemove: (index: number) => void
  onAdd: () => void
  /** Solo si se han cambiado. */
  onReset?: () => void
}) {
  return <>
    <h3 className="cockpit-dialog__section">{title}</h3>
    {names.length > 0 && <div className="cockpit-places__towns" role="group" aria-label={group}>
      {names.map((name, index) => <button key={`${name}|${index}`} type="button" className="cockpit-chip-button" aria-label={removeLabel(name)} onClick={() => onRemove(index)}><span>{name}</span><Icon name="close" size={16} /></button>)}
    </div>}
    <div className="cockpit-form-actions">
      <button type="button" className="cockpit-button cockpit-button--secondary" onClick={onAdd}><Icon name="plus" size={20} />{addLabel}</button>
      {onReset && <button type="button" className="cockpit-button cockpit-button--secondary" onClick={onReset}><Icon name="reset" size={20} />Los de siempre</button>}
    </div>
  </>
}

/** Qué se quiere buscar con un toque: algo de la lista o lo que se escriba. */
function NewSearch({ kinds, onAdd }: { kinds: string[]; onAdd: (text: string) => void }) {
  const id = useId()
  const [text, setText] = useState('')
  return <>
    {kinds.length > 0 && <div className="cockpit-places__towns" role="group" aria-label="Para añadir">
      {kinds.map((kind) => <button key={kind} type="button" className="cockpit-chip-button" aria-label={`Añadir ${kind}`} onClick={() => onAdd(kind)}><Icon name="plus" size={16} />{kind}</button>)}
    </div>}
    <form className="cockpit-place-search" onSubmit={(event: FormEvent) => { event.preventDefault(); onAdd(text) }}>
      <label htmlFor={id}>O escribe otra cosa: una marca, una tienda…</label>
      <input id={id} value={text} maxLength={MAX_SEARCH_LETTERS} onChange={(event) => setText(event.target.value)} autoComplete="off" enterKeyHint="done" placeholder="Por ejemplo, Mercadona" />
      <button type="submit" className="cockpit-button"><Icon name="plus" size={20} />Añadir</button>
    </form>
  </>
}

/** Al escribir salen los sitios guardados y las sugerencias; Buscar consulta a fondo. */
function PlaceSearch({ label, known, near, measureFrom, disabled, busyOn, onPick, onListening, searches = [], children }: {
  label: string
  /** Sitios que ya se conocen y se ofrecen al momento. Sin ellos no hay sugerencias: solo se consulta al pulsar Buscar. */
  known?: Destination[]
  near: Coordinate
  /** Desde dónde se dan las distancias; sin posición real no se da ninguna. */
  measureFrom: Coordinate | null
  disabled: boolean
  busyOn: (place: Destination) => string | undefined
  onPick: (place: Destination) => void
  /** Se abre o se cierra el micrófono: la app tiene que callarse para no oírse a sí misma. */
  onListening?: (listening: boolean) => void
  /** Lo que se busca cerca con un toque: gasolineras, farmacias… */
  searches?: string[]
  children?: ReactNode
}) {
  const id = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const requestRef = useRef<AbortController | null>(null)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ query: string; places: Destination[]; similar: boolean } | null>(null)
  const [suggested, setSuggested] = useState<Destination[]>([])
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')
  const typed = query.trim()
  const suggests = known !== undefined
  // Solo la zona: que el GPS se mueva un metro no debe repetir la consulta.
  const nearRef = useRef(near)
  useEffect(() => { nearRef.current = near })

  useEffect(() => () => requestRef.current?.abort(), [])

  useEffect(() => {
    if (!suggests || found || searching || !canSuggest(typed)) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      suggestPlaces(typed, nearRef.current, controller.signal).then((places) => { if (!controller.signal.aborted) setSuggested(places) }).catch(() => undefined)
    }, SUGGEST_AFTER_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [suggests, typed, found, searching])

  const search = async (text: string) => {
    if (searching) return
    setError('')
    if (text.length < MIN_SEARCH_LETTERS) { setFound(null); setError('Escribe al menos tres letras.'); return }
    // Esconde el teclado de la tablet, que taparía los resultados.
    inputRef.current?.blur()
    const controller = new AbortController()
    requestRef.current = controller
    setSearching(true)
    try {
      let failure: unknown = null
      const mapped = await searchPlaces(text, near, controller.signal).catch((reason: unknown) => { failure = reason; return [] })
      const found = mapped.length ? mapped : await searchBackup(text, near, controller.signal)
      const capital = suggests && capitalOf(text)
      const places = capital ? [capital, ...found.filter((place) => !isRepeated(capital, place))] : found
      if (failure && !places.length) throw failure
      if (!controller.signal.aborted) setFound({ query: text, places, similar: !mapped.length && !capital && isOnlySimilar(text, places) })
    } catch {
      if (controller.signal.aborted) return
      setFound(null)
      setError('No se ha podido buscar. Puede ser la conexión de la tablet o el buscador de OpenStreetMap.')
    } finally {
      if (!controller.signal.aborted) setSearching(false)
    }
  }
  const clear = () => { setQuery(''); setFound(null); setSuggested([]); setError('') }
  const dictation = useDictation((heard) => {
    const { fixed, query: spoken } = spokenDestination(heard)
    if (!fixed) { setQuery(spoken); void search(spoken); return }
    const place = known?.find(({ label: name }) => name === FIXED_NAMES[fixed])
    if (place) onPick(place)
    else setError(`Todavía no has puesto la dirección de ${FIXED_NAMES[fixed]}.`)
  })
  const { listening } = dictation
  const listeningRef = useRef(onListening)
  useEffect(() => { listeningRef.current = onListening })
  useEffect(() => {
    if (!listening) return
    listeningRef.current?.(true)
    return () => listeningRef.current?.(false)
  }, [listening])
  const listen = () => { if (listening) { dictation.stop(); return } clear(); dictation.start() }
  const change = (text: string) => {
    if (!text) { clear(); return }
    setQuery(text)
    // Al seguir escribiendo mandan otra vez las sugerencias.
    if (suggests) setFound(null)
  }
  const missing = found && missingNumber(found.query, found.places)
  // Lo guardado sale sin esperar a nadie, y de lo sugerido antes se queda lo que sigue cumpliendo lo escrito.
  const offered = !suggests || found || typed.length < 2 ? [] : [...known, ...suggested]
    .filter((place, index, all) => fitsQuery(typed, place) && all.findIndex((other) => isRepeated(other, place)) === index).slice(0, MAX_SHOWN)
  const list = (places: Destination[]) => <div className="cockpit-places cockpit-places--list">{places.map((place) => (
    <PlaceButton key={placeKey(place)} icon={'at' in place ? 'history' : 'pin'} title={place.label} detail={place.address} aside={measureFrom ? `A ${formatKm(distanceBetween(measureFrom, place.coordinate))}` : undefined} busy={busyOn(place)} disabled={disabled} onClick={() => onPick(place)} />
  ))}</div>

  return <>
    <form className="cockpit-place-search" role="search" onSubmit={(event: FormEvent) => { event.preventDefault(); void search(typed) }}>
      <label htmlFor={id}>{label}</label>
      <input ref={inputRef} id={id} value={query} onChange={(event) => change(event.target.value)} autoComplete="off" enterKeyHint="search" placeholder={listening ? dictation.partial || 'Di el sitio…' : 'Calle y pueblo, negocio o «farmacia»'} />
      {suggests && dictation.supported && <button type="button" className={listening ? 'cockpit-icon-button cockpit-mic is-listening' : 'cockpit-icon-button cockpit-mic'} aria-label={listening ? 'Dejar de escuchar' : 'Decirlo de viva voz'} aria-pressed={listening} disabled={searching || disabled} onClick={listen}><Icon name="mic" size={24} /></button>}
      <button type="submit" className="cockpit-button" disabled={searching || disabled}><Icon name="search" size={20} />{searching ? 'Buscando…' : 'Buscar'}</button>
    </form>
    {(error || dictation.problem) && <p className="cockpit-dialog__error" role="alert">{error || dictation.problem}</p>}
    {listening && <p className="cockpit-dialog__note" role="status">{dictation.partial ? `«${dictation.partial}»` : 'Escuchando. Di por ejemplo «Estepona», «a casa» o «farmacia en San Roque».'}</p>}
    {found ? <>
      <p className="cockpit-dialog__note" role="status">
        {!found.places.length ? `No aparece «${found.query}». Prueba con la calle y el pueblo, sin abreviaturas.`
          : found.similar ? 'Con ese nombre exacto no aparece. Esto es lo más parecido: mira que sea el que buscas.'
          : missing ? `Ningún resultado lleva el número ${missing}: elige la calle o el sitio más parecido.`
          : found.places.length === 1 ? '1 resultado.' : `${found.places.length} resultados.`}
        {found.places.length > 0 && measureFrom && ' Distancias en línea recta.'}
      </p>
      {found.places.length > 0 && list(found.places)}
      <button type="button" className="cockpit-button cockpit-button--secondary" disabled={disabled} onClick={clear}>Quitar resultados</button>
    </> : offered.length > 0 ? list(offered) : <>
      {searches.length > 0 && <div className="cockpit-places__towns" role="group" aria-label="Cerca de aquí">
        {searches.map((kind) => <button key={kind} type="button" className="cockpit-chip-button" aria-label={`Buscar ${kind.toLocaleLowerCase('es')} cerca`} disabled={searching || disabled} onClick={() => { setQuery(kind); void search(kind) }}><span>{kind}</span></button>)}
      </div>}
      {children}
    </>}
  </>
}

type View = 'go' | 'stop' | 'edit' | 'town' | 'search' | 'origin' | FixedPlace

const TITLES: Record<View, string> = { go: '¿A dónde vamos?', stop: 'Añadir una parada', edit: 'Editar los botones', town: 'Añadir un pueblo', search: 'Añadir algo que buscar', origin: '¿De dónde sales?', home: 'Dirección de Casa', work: 'Dirección de Trabajo' }

export function RoutePlanner({ initialView = 'go', trip = null, stops = [], places, onPlacesChange, lastKnown, near, onGoFromHere, onRoute, onStop, onRemoveStop, onListening, onClose }: {
  initialView?: 'go' | 'stop'
  /** El viaje que hay puesto. `from` es null si sale de donde está el coche. */
  trip?: { from: Destination | null; to: Destination } | null
  /** Las paradas puestas. Entran en la ruta que se elija aquí. */
  stops?: Destination[]
  places: Places
  /** Devuelve false si la tablet no deja guardarlo. */
  onPlacesChange: (places: Places) => boolean
  lastKnown: KnownPosition | null
  /** Zona del mapa: da preferencia a lo de alrededor al buscar. */
  near: Coordinate
  onGoFromHere: (here: Coordinate, to: Destination) => Promise<void>
  onRoute: (from: Destination, to: Destination) => Promise<void>
  /** Con un viaje puesto recalcula la ruta y cierra la ventana; si no, la parada queda apuntada para cuando se elija destino. */
  onStop: (place: Destination) => Promise<void>
  onRemoveStop: (index: number) => Promise<void>
  onListening?: (listening: boolean) => void
  onClose: () => void
}) {
  const [view, setView] = useState<View>(initialView)
  /** Sin elegir otra, se sale de donde está el coche. */
  const [origin, setOrigin] = useState<Destination | null>(trip?.from ?? null)
  /** El del viaje puesto o el que se ha tocado. Al cambiar la salida hay que volver a elegirlo. */
  const [target, setTarget] = useState<Destination | null>(trip?.to ?? null)
  const [busy, setBusy] = useState<{ key: string; text: string; canClose: boolean } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const openRef = useRef(true)
  const position = useWarmPosition(lastKnown)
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
    setTarget(to)
    setError('')
    setNotice('')
    try {
      const from = origin ?? { coordinate: null }
      if (!from.coordinate) setBusy({ key, text: 'Buscando tu posición…', canClose: true })
      const start = from.coordinate ?? (await findPosition(position())).coordinate
      // Si se ha cerrado la ventana mientras buscaba el GPS, ya no se quiere ir.
      if (!openRef.current) return
      if (!origin) assertFar(start, to)
      else if (isSamePlace(origin, to)) throw new Notice('La salida y el destino son el mismo sitio.')
      setBusy({ key, text: 'Calculando ruta…', canClose: false })
      await (origin ? onRoute(origin, to) : onGoFromHere(start, to))
    } catch (reason) {
      setError(routeProblem(reason, to))
      setBusy(null)
    }
  }
  const addStop = async (place: Destination) => {
    setError('')
    setBusy({ key: placeKey(place), text: 'Añadiendo la parada…', canClose: false })
    try {
      await onStop(place)
      if (trip || initialView === 'stop') return
      show('go')
      setNotice(`Parada añadida: ${place.label}. Ahora elige el destino.`)
    } catch (reason) {
      setError(routeProblem(reason, place))
    }
    setBusy(null)
  }
  const removeStop = async (index: number) => {
    setError('')
    setNotice('')
    setBusy({ key: placeKey(stops[index]), text: 'Quitando…', canClose: false })
    try {
      await onRemoveStop(index)
    } catch (reason) {
      setError(routeProblem(reason, stops[index]))
    }
    setBusy(null)
  }
  const towns = places.towns ?? TOWNS
  const addTown = ({ label, address, coordinate }: Destination) => {
    if (towns.length >= MAX_TOWNS) { setError(`Ya hay ${MAX_TOWNS} pueblos: quita alguno antes de poner otro.`); return }
    if (towns.some((town) => isSamePlace(town, { coordinate }))) { setError(`${label} ya tiene su botón.`); return }
    show('edit')
    change({ ...places, towns: [...towns, { label, ...(address && { address }), coordinate }] }, `Pueblo añadido: ${label}.`)
  }
  const searches = places.searches ?? SEARCHES
  const addSearch = (typed: string) => {
    const text = typed.trim().replace(/\s+/g, ' ')
    const name = text.charAt(0).toLocaleUpperCase('es') + text.slice(1)
    if (name.length < MIN_SEARCH_LETTERS) { setError('Escribe al menos tres letras.'); return }
    if (searches.length >= MAX_SEARCHES) { setError(`Ya hay ${MAX_SEARCHES} botones: quita alguno antes de poner otro.`); return }
    if (searches.some((other) => isSameSearch(other, name))) { setError(`${name} ya tiene su botón.`); return }
    show('edit')
    change({ ...places, searches: [...searches, name] }, `Botón añadido: ${name}.`)
  }
  const saveFixed = (kind: FixedPlace, place: Destination) => {
    show('go')
    change(setFixedPlace(places, kind, place, Date.now()), `Dirección de ${FIXED_NAMES[kind]} guardada: ${place.label}.`)
  }
  const saveHere = async (kind: FixedPlace) => {
    setError('')
    setBusy({ key: 'here', text: 'Buscando tu posición…', canClose: true })
    try {
      const { coordinate, accuracyM } = await findPosition(position())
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
  const search = { near: origin?.coordinate ?? measured ?? near, measureFrom: origin?.coordinate ?? measured, disabled, busyOn, onListening }
  const known: Destination[] = [...FIXED.flatMap((kind) => places[kind] ? [{ ...places[kind], label: FIXED_NAMES[kind], address: places[kind].label }] : []), ...places.recent, ...towns, ...TOWNS, ...CAPITALS]
  const back = <button type="button" className="cockpit-button cockpit-button--secondary" onClick={() => show(view === 'town' || view === 'search' ? 'edit' : 'go')}>Volver</button>
  const messages = <>
    {error && <p ref={errorRef} className="cockpit-dialog__error" role="alert">{error}</p>}
    {!error && notice && <p className="cockpit-dialog__ok" role="status">{notice}</p>}
  </>
  const leaveFrom = (place: Destination | null) => { setOrigin(place); setTarget(null); show('go') }

  return (
    <DialogFrame title={TITLES[view]} icon="route" className="cockpit-dialog--wide" closeLabel="Cerrar" onClose={() => { if (!busy || busy.canClose) onClose() }}>
      {(view === 'go' || view === 'origin') && <Legs from={origin?.label ?? 'Donde estoy ahora'} to={target?.label} choosing={view} disabled={disabled} onChoose={show} />}
      {view === 'go' && <Stops stops={stops} busy={busy?.key} disabled={disabled} onAdd={() => show('stop')} onRemove={(index) => { void removeStop(index) }} />}
      {messages}
      {view === 'go' && <PlaceSearch key="go" label="Buscar destino" known={known} searches={searches} {...search} onPick={(place) => { void go(place) }}>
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
        <Towns towns={towns} disabled={disabled} onPick={(town) => { void go(town) }} />
        <button type="button" className="cockpit-button cockpit-button--secondary" disabled={disabled} onClick={() => show('edit')}><Icon name="list" size={20} />Editar estos botones</button>
      </PlaceSearch>}
      {view === 'stop' && <PlaceSearch key="stop" label="Buscar dónde parar" known={known} searches={searches} {...search} onPick={(place) => { void addStop(place) }}>
        <p className="cockpit-dialog__note">Es un sitio por el que pasas antes de llegar: para echar gasolina, recoger a alguien… Se guarda con este viaje y se quita sola al pasar por ella.</p>
        <Towns towns={towns} disabled={disabled} onPick={(town) => { void addStop(town) }} />
        {initialView === 'go' && back}
      </PlaceSearch>}
      {view === 'origin' && <PlaceSearch key="origin" label="Buscar salida" known={known} {...search} onPick={leaveFrom}>
        <div className="cockpit-places">
          <PlaceButton icon="locate" title="Donde estoy ahora" detail="Para conducir: la app te va guiando" disabled={disabled} onClick={() => leaveFrom(null)} />
          {known.filter((place) => 'at' in place).map((place) => <PlaceButton key={placeKey(place)} icon={place.label === FIXED_NAMES.home ? 'home' : place.label === FIXED_NAMES.work ? 'briefcase' : 'history'} title={place.label} detail={place.address} disabled={disabled} onClick={() => leaveFrom(place)} />)}
        </div>
        <Towns towns={towns} disabled={disabled} onPick={leaveFrom} />
        <p className="cockpit-dialog__note">Si sales de otro sitio, verás la ruta, los kilómetros y el tiempo antes de ir. Para que te guíe, la salida tiene que ser donde estás.</p>
      </PlaceSearch>}
      {(view === 'home' || view === 'work') && <PlaceSearch key={view} label="Buscar dirección" {...search} onPick={(place) => saveFixed(view, place)}>
        <button type="button" className="cockpit-button cockpit-button--secondary" disabled={disabled} onClick={() => { void saveHere(view) }}><Icon name="locate" size={20} />{busy ? busy.text : 'Estoy ahí ahora: usar mi posición'}</button>
        <p className="cockpit-dialog__note">Se guarda solo en esta tablet y en las copias de seguridad que hagas.</p>
        {back}
      </PlaceSearch>}
      {view === 'town' && <PlaceSearch key="town" label="Buscar pueblo o sitio" known={known} {...search} onPick={addTown}>
        <p className="cockpit-dialog__note">Tendrá su botón en la ventana de la ruta, para ir con un toque.</p>
        {back}
      </PlaceSearch>}
      {view === 'search' && <>
        <p className="cockpit-dialog__note">Tendrá su botón en la ventana de la ruta: al tocarlo salen los que hay cerca.</p>
        <NewSearch kinds={SERVICE_KINDS.filter((kind) => !searches.some((other) => isSameSearch(other, kind)))} onAdd={addSearch} />
        {back}
      </>}
      {view === 'edit' && <>
        <EditChips title="Buscar cerca: toca uno para quitarlo" group="Quitar búsquedas" names={searches} removeLabel={(name) => `Quitar ${name}`} addLabel="Añadir otro"
          onRemove={(index) => change({ ...places, searches: searches.toSpliced(index, 1) }, `Botón quitado: ${searches[index]}.`)} onAdd={() => show('search')}
          onReset={places.searches && (() => change({ ...places, searches: undefined }, 'Han vuelto los botones de siempre.'))} />
        <EditChips title="Pueblos: toca uno para quitarlo" group="Quitar pueblos" names={towns.map(({ label }) => label)} removeLabel={(name) => `Quitar el pueblo ${name}`} addLabel="Añadir un pueblo"
          onRemove={(index) => change({ ...places, towns: towns.toSpliced(index, 1) }, `Pueblo quitado: ${towns[index].label}.`)} onAdd={() => show('town')}
          onReset={places.towns && (() => change({ ...places, towns: undefined }, 'Han vuelto los pueblos de siempre.'))} />
        <h3 className="cockpit-dialog__section">Tus destinos</h3>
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
      {view !== 'edit' && view !== 'search' && <p className="cockpit-dialog__note cockpit-dialog__source">{view === 'go' || view === 'origin' || view === 'stop' || view === 'town' ? 'Al hablar, el navegador suele mandar la voz a Google para entenderla · Sugerencias al escribir: Photon (komoot) · ' : ''}Búsqueda: © colaboradores de OpenStreetMap y, si no aparece, CartoCiudad (© Instituto Geográfico Nacional) y Wikipedia · Ruta: OSRM o Valhalla (FOSSGIS)</p>}
    </DialogFrame>
  )
}
