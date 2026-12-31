import { useEffect, useId, useRef, useState } from 'react'
import type { KnownPosition } from '../core/emergency'
import { formatKm } from '../core/format'
import type { Destination } from '../core/types'
import { GLYPHS } from '../features/map/businessIcons'
import type { Business } from '../features/map/businessSigns'
import { distanceBetween } from '../features/map/route'
import type { Coordinate } from '../features/map/types'
import { loadDetails, type BusinessDetails } from '../features/places/businessDetails'
import { assertFar, findPosition, routeProblem } from '../features/places/goThere'
import { Icon } from './Icon'

/** Sin tocarla se cierra sola: conduciendo no hay que andar cerrando cosas. */
const CLOSE_AFTER_MS = 12_000

/** De diez en diez metros: el número no baila con cada dato del GPS. */
const formatDistance = (metres: number) => metres < 995 ? `${Math.max(10, Math.round(metres / 10) * 10)} m` : formatKm(metres)

function Chip({ kind }: { kind: Business['kind'] }) {
  return (
    <svg className="cockpit-business__chip" viewBox="0 0 44 44" aria-hidden="true">
      <rect width="44" height="44" rx="12" fill={kind.colour} />
      <g transform="translate(8 8) scale(1.1667)" fill="#fff" stroke="#fff" strokeLinecap="round" strokeLinejoin="round">
        {GLYPHS[kind.glyph].map(({ d, stroke }) => stroke
          ? <path key={d} d={d} fill="none" strokeWidth={stroke} />
          : <path key={d} d={d} fillRule="evenodd" stroke="none" />)}
      </g>
    </svg>
  )
}

function Details({ details }: { details: BusinessDetails | 'loading' | 'failed' }) {
  if (details === 'loading') return <p className="cockpit-business__note">Buscando horario y teléfono…</p>
  if (details === 'failed') return <p className="cockpit-business__note">No se ha podido consultar el horario ni el teléfono.</p>
  if (!details.hours.length && !details.phones.length) return <p className="cockpit-business__note">OpenStreetMap no tiene su horario ni su teléfono.</p>
  return <>
    {details.hours.length > 0 && <div className="cockpit-business__row">
      <Icon name="clock" size={18} />
      <div>{details.hours.map((line) => <span key={line}>{line.replaceAll('–', '\u2060–\u2060')}</span>)}{details.rawHours && <small>Horario tal como está en OpenStreetMap</small>}</div>
    </div>}
    {details.phones.map((phone) => <a key={phone} className="cockpit-business__row cockpit-business__phone" href={`tel:${phone.replace(/[^\d+]/g, '')}`}><Icon name="phone" size={18} /><span>{phone}</span></a>)}
  </>
}

/** Lo que se sabe del negocio que se ha tocado en el mapa. */
export function BusinessCard({ business, from, lastKnown, onGo, onStop, onClose }: {
  business: Business
  /** Dónde está el coche; sin saberlo no se da distancia. */
  from: Coordinate | null
  lastKnown: KnownPosition | null
  /** El mismo camino que al elegir destino en la ventana de rutas. */
  onGo: (here: Coordinate, to: Destination) => Promise<void>
  /** Pasar por aquí sin perder el destino. Solo si hay un viaje al que añadir la parada. */
  onStop?: (place: Destination) => Promise<void>
  onClose: () => void
}) {
  const titleId = useId()
  const cardRef = useRef<HTMLElement>(null)
  const openRef = useRef(true)
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose })
  const [details, setDetails] = useState<BusinessDetails | 'loading' | 'failed'>('loading')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [touches, setTouches] = useState(0)
  const { name, kind, coordinate } = business

  useEffect(() => {
    openRef.current = true
    const card = cardRef.current
    const before = document.activeElement
    card?.focus({ preventScroll: true })
    return () => {
      openRef.current = false
      // Solo si el foco seguía aquí: si se ha ido a otra cosa, no se le quita.
      if ((card?.contains(document.activeElement) || document.activeElement === document.body) && before instanceof HTMLElement) before.focus({ preventScroll: true })
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    loadDetails(business, controller.signal)
      .then((found) => { if (!controller.signal.aborted) setDetails(found) })
      .catch(() => { if (!controller.signal.aborted) setDetails('failed') })
    return () => controller.abort()
  }, [business])

  // En el teléfono sale debajo del mapa y puede no caber entera.
  useEffect(() => { cardRef.current?.scrollIntoView?.({ block: 'nearest' }) }, [details, error])

  // La cuenta vuelve a empezar al tocar la tarjeta y al llegar los datos. Buscando la ruta no se cierra.
  useEffect(() => {
    if (busy) return
    const timer = window.setTimeout(() => closeRef.current(), CLOSE_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [busy, error, details, touches])

  useEffect(() => {
    const press = ({ key }: KeyboardEvent) => { if (key === 'Escape') closeRef.current() }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [])

  const to: Destination = { label: name, address: name === kind.label ? undefined : kind.label, coordinate }
  const stop = async () => {
    setError('')
    setBusy('Añadiendo la parada…')
    try {
      await onStop!(to)
      if (openRef.current) onClose()
    } catch (reason) {
      if (!openRef.current) return
      setError(routeProblem(reason, to))
      setBusy('')
    }
  }
  const go = async () => {
    setError('')
    setBusy('Buscando tu posición…')
    try {
      const { coordinate: here } = await findPosition(lastKnown)
      if (!openRef.current) return
      assertFar(here, to)
      setBusy('Calculando ruta…')
      await onGo(here, to)
      if (openRef.current) onClose()
    } catch (reason) {
      if (!openRef.current) return
      setError(routeProblem(reason, to))
      setBusy('')
    }
  }

  const touch = () => setTouches((count) => count + 1)
  return (
    <section className="cockpit-business" role="dialog" aria-labelledby={titleId} tabIndex={-1} ref={cardRef} onPointerDown={touch} onKeyDown={touch}>
      <header>
        <Chip kind={kind} />
        <div>
          <h2 id={titleId}>{name}</h2>
          <p>{name !== kind.label && <strong>{kind.label}</strong>}{from && <span>A {formatDistance(distanceBetween(from, coordinate))} en línea recta</span>}</p>
        </div>
        <button type="button" className="cockpit-icon-button" aria-label="Cerrar" onClick={onClose}><Icon name="close" size={22} /></button>
      </header>
      <div className="cockpit-business__details" role="status"><Details details={details} /></div>
      {error && <p className="cockpit-business__error" role="alert">{error}</p>}
      {onStop && !busy
        ? <div className="cockpit-form-actions">
          <button type="button" className="cockpit-button" onClick={() => { void stop() }}><Icon name="plus" size={20} />Parar aquí</button>
          <button type="button" className="cockpit-button cockpit-button--secondary" onClick={() => { void go() }}><Icon name="route" size={20} />Cómo llegar</button>
        </div>
        : <button type="button" className="cockpit-button" disabled={busy !== ''} onClick={() => { void go() }}><Icon name="route" size={20} />{busy || 'Cómo llegar'}</button>}
    </section>
  )
}
