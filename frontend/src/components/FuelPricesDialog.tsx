import { useEffect, useState } from 'react'
import type { KnownPosition } from '../core/emergency'
import { decimal, formatKm } from '../core/format'
import { FUEL_TYPES, type FuelStation, type FuelType } from '../core/types'
import { FUELS, isStationOpen, loadFuelPrices, nearbyStations, provincesNear, type FuelPrices } from '../features/fuel/fuelPrices'
import { distanceBetween } from '../features/map/route'
import type { Coordinate } from '../features/map/types'
import { useMeasuredPosition } from '../hooks/useMeasuredPosition'
import { DialogFrame } from './DialogFrame'
import { Choices } from './Fields'
import { Icon } from './Icon'

const RADII = [5, 10, 25]
const MAX_SHOWN = 30
/** En marcha, una posición de hace más de cinco minutos ya no dice qué hay cerca. */
const FRESH_MS = 5 * 60_000
/** La lista no se reordena bajo el dedo: solo se rehace al alejarse esto. */
const RECENTER_M = 1_000

interface Loaded {
  request: string
  prices: FuelPrices | null
}

function openLabel(station: FuelStation, now: Date) {
  const open = isStationOpen(station.hours, now)
  const hours = station.hours === 'L-D: 24H' ? 'Abierta 24 horas' : station.hours
  return `${open === null ? '' : open ? station.hours === 'L-D: 24H' ? '' : 'Abierta ahora · ' : 'Cerrada ahora · '}${hours ?? 'Sin horario'}`
}

export function FuelPricesDialog({ lastKnown, destination, fuel, onFuelChange, onGo, onClose }: {
  lastKnown: KnownPosition | null
  destination: { label: string; coordinate: Coordinate }
  fuel: FuelType
  onFuelChange: (fuel: FuelType) => void
  onGo: (from: Coordinate, station: FuelStation) => Promise<void>
  onClose: () => void
}) {
  const { position, searching, now } = useMeasuredPosition(lastKnown)
  const [here, setHere] = useState<Coordinate | null>(null)
  const [area, setArea] = useState<'here' | 'destination'>('here')
  const [radiusKm, setRadiusKm] = useState(10)
  const [sort, setSort] = useState<'price' | 'distance'>('price')
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [routing, setRouting] = useState<string | null>(null)
  const [routeError, setRouteError] = useState('')

  const measured: Coordinate | null = position && now - position.timestamp <= FRESH_MS ? [position.longitude, position.latitude] : null
  if (measured && (!here || distanceBetween(here, measured) > RECENTER_M)) setHere(measured)

  const center = area === 'here' ? here : destination.coordinate
  // Siempre las provincias del radio mayor: así cambiar de radio no vuelve a descargar nada.
  const provinces = center ? provincesNear(center, RADII[RADII.length - 1]).join(',') : ''
  const request = `${provinces}|${fuel}|${attempt}`
  const current = loaded?.request === request ? loaded : null

  useEffect(() => {
    if (!provinces) return
    let wanted = true
    loadFuelPrices(provinces.split(','), fuel)
      .then((prices) => { if (wanted) setLoaded({ request, prices }) })
      .catch(() => { if (wanted) setLoaded({ request, prices: null }) })
    return () => { wanted = false }
  }, [provinces, fuel, request])

  const all = current?.prices && center ? nearbyStations(current.prices.stations, fuel, center, radiusKm, sort) : []
  const stations = all.slice(0, MAX_SHOWN)
  const cheapest = Math.min(...all.map(({ price }) => price))
  const dearest = Math.max(...all.map(({ price }) => price))
  const saving = dearest - cheapest
  const published = /^(\d+)\/(\d+)\/\d+ (\d+:\d+)/.exec(current?.prices?.publishedAt ?? '')
  const date = new Date(now)

  const go = async (station: FuelStation) => {
    if (!here) return
    setRouting(station.id)
    setRouteError('')
    try {
      await onGo(here, station)
    } catch {
      setRouteError('No se pudo calcular la ruta. Comprueba la conexión y vuelve a intentarlo.')
      setRouting(null)
    }
  }

  const waiting = !center ? searching ? 'Buscando tu posición por GPS…' : 'Sin señal GPS. Puedes mirar los precios de tu destino.'
    : !provinces ? 'Solo hay precios oficiales de España.'
    : !current ? 'Consultando precios oficiales…'
    : ''

  return (
    <DialogFrame title="Gasolineras" eyebrow={published ? `Precios oficiales · ${published[1]}/${published[2]} a las ${published[3]}` : 'Precios oficiales del Ministerio'} icon="fuel" className="cockpit-dialog--wide" closeLabel="Cerrar" onClose={onClose}>
      <div className="cockpit-filters">
        <Choices label="Zona" value={area} onChange={setArea} options={[{ value: 'here', label: 'Cerca de mí' }, { value: 'destination', label: `En ${destination.label}` }]} />
        <Choices label="Orden" value={sort} onChange={setSort} options={[{ value: 'price', label: 'Más baratas' }, { value: 'distance', label: 'Más cerca' }]} />
        <Choices label="Distancia máxima" value={radiusKm} onChange={setRadiusKm} options={RADII.map((value) => ({ value, label: `${value} km` }))} />
        <label className="cockpit-select"><span>Combustible</span>
          <select value={fuel} onChange={(event) => onFuelChange(event.target.value as FuelType)}>{FUEL_TYPES.map((type) => <option key={type} value={type}>{FUELS[type].label}</option>)}</select>
        </label>
      </div>
      {waiting && <p role="status">{waiting}</p>}
      {current && !current.prices && <>
        <p className="cockpit-dialog__error" role="alert">No se han podido consultar los precios. Puede ser la conexión de la tablet o el servicio del Ministerio.</p>
        <button type="button" className="cockpit-button cockpit-button--secondary" onClick={() => setAttempt((count) => count + 1)}><Icon name="reset" size={20} />Volver a intentarlo</button>
      </>}
      {current?.prices && all.length === 0 && <p>No hay gasolineras con {FUELS[fuel].label} a menos de {radiusKm} km. Prueba con más distancia.</p>}
      {routeError && <p className="cockpit-dialog__error" role="alert">{routeError}</p>}
      {all.length > 1 && <p className="cockpit-dialog__note">
        {all.length} gasolineras. {saving > 0 && `De la más barata a la más cara hay ${decimal(saving, 3)} € por litro: ${decimal(saving * 40, 2)} € en 40 litros. `}Distancias en línea recta.
      </p>}
      <div className="cockpit-list">{stations.map(({ station, price, distanceM }) => <article key={station.id}>
        <div><strong>{station.name}</strong><small>{station.address}{station.municipality && ` · ${station.municipality}`}</small><small>{openLabel(station, date)}</small></div>
        <span><b className={price === cheapest ? 'cockpit-price cockpit-price--best' : 'cockpit-price'}>{decimal(price, 3)} €</b><small>A {formatKm(distanceM)}</small></span>
        <div className="cockpit-list__actions">
          {here && <button type="button" className="cockpit-chip-button" disabled={routing !== null} onClick={() => { void go(station) }}><Icon name="route" size={16} />{routing === station.id ? 'Calculando ruta…' : 'Ir aquí'}</button>}
          <a className="cockpit-chip-button" href={`https://www.google.com/maps/search/?api=1&query=${station.latitude},${station.longitude}`} target="_blank" rel="noreferrer"><Icon name="pin" size={16} />Ver en Google Maps</a>
        </div>
      </article>)}</div>
      {all.length > MAX_SHOWN && <p className="cockpit-dialog__note">Se muestran las {MAX_SHOWN} primeras.</p>}
    </DialogFrame>
  )
}
