import type { DiagnosticItem, StatusItem, SystemState, TripData, VehicleAlert } from './cockpit.types'
import type { CarId } from '../core/cars'
import { decimal } from '../core/format'
import { Car3D } from '../features/map/Car3D'
import type { ThenInstruction } from '../features/map/navigation'
import type { RouteLane } from '../features/map/types'
import { ARROW_ICONS } from './arrowIcons'
import { Icon, type IconName } from './Icon'

const stateLabels: Record<SystemState, string> = {
  ok: 'Correcto',
  warning: 'Atención',
  error: 'Error',
  offline: 'Sin conexión',
}

const NO_DATA = '–'

/** Un dato: icono y nombre arriba, cifra debajo y, si tiene escala, una barra. */
function Tile({ icon, label, value, unit, ratio, wide = false }: { icon: IconName; label: string; value: string; unit?: string; ratio?: number; wide?: boolean }) {
  return (
    <div className={wide ? 'cockpit-tile cockpit-tile--wide' : 'cockpit-tile'}>
      <span><Icon name={icon} size={16} />{label}</span>
      <strong>{value}{unit && value !== NO_DATA && <em> {unit}</em>}</strong>
      {ratio !== undefined && <i className="cockpit-bar"><b style={{ width: `${Math.min(Math.max(ratio, 0), 1) * 100}%` }} /></i>}
    </div>
  )
}

export interface VehicleStatusProps {
  car: CarId
  dataMode?: 'demo' | 'gps' | 'obd'
  fuelPercent?: number
  rangeKm: number
  batteryVoltage?: number
  tirePressureBar?: number[]
  alerts?: VehicleAlert[]
  onAlertsClick?: () => void
  /** Días que llevan los datos sin copia de seguridad, si toca avisar. No es un aviso del coche. */
  backupDays?: number | null
  onBackupClick?: () => void
  coolantC?: number
  tripKm?: number
  /** Sin OBD el panel cuenta el viaje, que es lo que se sabe. */
  journey?: Journey
}

export interface Journey {
  destination: string
  /** null mientras no se sabe. */
  remainingKm: number | null
  /** De 0 a 1. */
  progress: number
  elapsedS: number
  averageKmh: number
  altitudeM: number | null
}

const shortDuration = (seconds: number) => {
  const minutes = Math.floor(seconds / 60)
  return minutes < 60 ? { value: String(minutes), unit: 'min' } : { value: `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`, unit: 'h' }
}

export function VehicleStatus({
  car,
  dataMode = 'demo',
  fuelPercent,
  rangeKm,
  batteryVoltage,
  tirePressureBar = [2.3, 2.3, 2.2, 2.2],
  alerts = [],
  onAlertsClick,
  backupDays = null,
  onBackupClick,
  coolantC,
  tripKm = 0,
  journey,
}: VehicleStatusProps) {
  const journeyOnly = dataMode === 'gps' && journey !== undefined
  const engineAvailable = dataMode !== 'gps'
  const fuel = engineAvailable && fuelPercent !== undefined ? Math.min(Math.max(fuelPercent, 0), 100) : undefined
  const show = (number: number | undefined, decimals = 0) => engineAvailable && number !== undefined ? decimal(number, decimals) : NO_DATA
  return (
    <section className="cockpit-card cockpit-vehicle-status" aria-labelledby="vehicle-status-title">
      <div className="cockpit-card__heading">
        <h2 id="vehicle-status-title">{journeyOnly ? 'Tu viaje' : 'Estado del coche'}</h2>
        <span className={alerts.length ? 'cockpit-badge cockpit-badge--warning' : 'cockpit-badge cockpit-badge--ok'}>
          {alerts.length ? alerts.length === 1 ? '1 aviso' : `${alerts.length} avisos` : dataMode === 'obd' ? 'OBD real' : engineAvailable ? 'Todo correcto' : 'GPS real'}
        </span>
      </div>
      {alerts.length > 0 && <button type="button" className={`cockpit-alert cockpit-alert--${alerts[0].level}`} onClick={onAlertsClick}>
        <Icon name="wrench" size={18} /><span><strong>{alerts[0].title}</strong> {alerts[0].description}</span>{alerts.length > 1 && <b>+{alerts.length - 1}</b>}<Icon name="chevron" size={16} />
      </button>}
      {backupDays !== null && <button type="button" className="cockpit-alert" onClick={onBackupClick}>
        <Icon name="backup" size={18} /><span><strong>Copia de seguridad</strong> {backupDays} días de datos sin guardar</span><Icon name="chevron" size={16} />
      </button>}
      <Car3D car={car} />
      {journeyOnly ? <>
        <div className="cockpit-fuel">
          <div className="cockpit-fuel__meta">
            <span><Icon name="flag" size={18} />Recorrido</span><strong>{journey.remainingKm === null ? NO_DATA : `${Math.round(journey.progress * 100)} %`}</strong>
          </div>
          <div className="cockpit-bar" role="progressbar" aria-label="Recorrido hecho" aria-valuenow={journey.remainingKm === null ? 0 : Math.round(journey.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
            <b style={{ width: `${journey.remainingKm === null ? 0 : journey.progress * 100}%` }} />
          </div>
          <p>{journey.remainingKm === null ? 'Buscando el camino' : <><strong>{decimal(journey.remainingKm)} km</strong> hasta</>} {journey.remainingKm === null ? `hacia ${journey.destination}` : journey.destination}</p>
        </div>
        <div className="cockpit-tiles cockpit-status-grid">
          <Tile icon="road" label="Viaje" value={decimal(tripKm)} unit="km" />
          <Tile icon="clock" label="Duración" {...shortDuration(journey.elapsedS)} />
          <Tile icon="gauge" label="Media" value={journey.averageKmh > 0 ? String(Math.round(journey.averageKmh)) : NO_DATA} unit="km/h" />
          <Tile icon="mountain" label="Altitud" value={journey.altitudeM === null ? NO_DATA : String(Math.round(journey.altitudeM))} unit="m" />
        </div>
      </> : <>
      <div className={fuel !== undefined && fuel < 15 ? 'cockpit-fuel cockpit-fuel--low' : 'cockpit-fuel'}>
        <div className="cockpit-fuel__meta">
          <span><Icon name="fuel" size={18} />Combustible</span><strong>{fuel === undefined ? NO_DATA : `${Math.round(fuel)} %`}</strong>
        </div>
        <div className="cockpit-bar" role="progressbar" aria-label="Nivel de combustible" aria-valuenow={fuel ?? 0} aria-valuemin={0} aria-valuemax={100}>
          <b style={{ width: `${fuel ?? 0}%` }} />
        </div>
        <p><strong>{fuel === undefined ? 'Sin lectura' : `${rangeKm} km`}</strong> {fuel === undefined ? 'de combustible por OBD' : 'de autonomía estimada'}</p>
      </div>
      <div className="cockpit-tiles cockpit-status-grid">
        <Tile icon="road" label="Viaje" value={decimal(tripKm)} unit="km" />
        <Tile icon="thermometer" label="Refrigerante" value={show(coolantC)} unit="°C" />
        <Tile icon="battery" label="Batería" value={show(batteryVoltage, 1)} unit="V" />
        <Tile icon="tire" label="Neumáticos" value={dataMode === 'demo' ? decimal(Math.min(...tirePressureBar)) : NO_DATA} unit="bar" />
      </div>
      </>}
    </section>
  )
}

export interface DriveHudProps {
  /** Sustituye a la indicación de giro cuando no se puede guiar. */
  notice?: { title: string; detail: string }
  instruction: string
  /** «En 40 metros», «Durante 2 kilómetros»… */
  distanceLabel: string
  arrow: string
  /** El giro que viene justo después de este. */
  then?: ThenInstruction | null
  /** Un radar o una zona de bajas emisiones que está al llegar. */
  roadAlert?: { icon: IconName; title: string; detail?: string } | null
  destination: string
  /** «1 parada», si las hay antes de llegar. */
  stops?: string
  arrivalTime: string
  /** null mientras no se sabe. */
  remainingKm: number | null
  headingDeg: number
  lanes?: RouteLane[]
  /** Al tocar la barra de llegada. */
  onTripClick?: () => void
}

const laneIcon = (indications: string[]): IconName => {
  const value = indications.join(' ')
  if (value.includes('uturn')) return 'uturn'
  if (value.includes('left')) return value.includes('slight') ? 'slightLeft' : 'left'
  if (value.includes('right')) return value.includes('slight') ? 'slightRight' : 'right'
  return 'straight'
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO']
const compassPoint = (degrees: number) => COMPASS[Math.round((((degrees % 360) + 360) % 360) / 45) % 8]

export function DriveHud({ notice, instruction, distanceLabel, arrow, then, roadAlert, destination, stops, arrivalTime, remainingKm, headingDeg, lanes = [], onTripClick }: DriveHudProps) {
  return (
    <section className="cockpit-drive-hud" aria-labelledby="route-title">
      <div className={notice ? 'cockpit-turn cockpit-turn--notice' : 'cockpit-turn'}>
        <span className="cockpit-turn__arrow"><Icon name={notice ? 'alert' : ARROW_ICONS[arrow] ?? 'straight'} size={34} /></span>
        <div className="cockpit-turn__text"><small>{notice?.detail ?? distanceLabel}</small><h2 id="route-title">{notice?.title ?? instruction}</h2></div>
        {!notice && lanes.length > 0 && <div className="cockpit-lanes" aria-label="Carriles recomendados">
          {lanes.map((lane, index) => <span className={lane.valid ? 'is-valid' : ''} key={`${lane.indications.join('-')}-${index}`}><Icon name={laneIcon(lane.indications)} size={20} /></span>)}
        </div>}
        {!notice && then && <p className="cockpit-turn__then"><span>Luego</span><Icon name={ARROW_ICONS[then.arrow] ?? 'straight'} size={22} /><strong>{then.text}</strong><span>a {then.distance}</span></p>}
        {roadAlert && <p className="cockpit-turn__alert"><Icon name={roadAlert.icon} size={24} /><strong>{roadAlert.title}</strong>{roadAlert.detail && <span>{roadAlert.detail}</span>}</p>}
      </div>
      <button type="button" className="cockpit-eta" title="Paradas, peajes y hora de llegada" onClick={onTripClick}>
        <span><small>Llegada</small><strong>{arrivalTime}</strong></span>
        <span><small>Restantes</small><strong>{remainingKm === null ? NO_DATA : `${decimal(remainingKm)} km`}</strong></span>
        <span><small>Destino{stops && <b> · {stops}</b>}</small><strong>{destination}</strong></span>
        <span><small>Rumbo</small><strong>{compassPoint(headingDeg)} {Math.round(headingDeg)}°</strong></span>
      </button>
    </section>
  )
}

export interface TripPanelProps {
  trip: TripData
  onReset?: () => void
  dataMode?: 'demo' | 'gps' | 'obd'
}

export function TripPanel({ trip, onReset, dataMode = 'demo' }: TripPanelProps) {
  const totalSeconds = Math.round(trip.durationSeconds ?? trip.durationMinutes * 60)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const demo = dataMode === 'demo'
  // En real sale de los repostajes apuntados; sin ellos no se inventa.
  const knownConsumption = demo || trip.consumptionL100Km > 0
  return (
    <section className="cockpit-card">
      <div className="cockpit-card__heading">
        <div><h2>Viaje actual</h2><small>{demo ? 'Datos de demostración' : dataMode === 'obd' ? 'GPS y OBD reales' : 'GPS real'}</small></div>
        {onReset && <button className="cockpit-chip-button" type="button" onClick={onReset}><Icon name="reset" size={16} />Reiniciar</button>}
      </div>
      <div className="cockpit-tiles">
        <Tile icon="road" label="Distancia" value={decimal(trip.distanceKm)} unit="km" />
        <Tile icon="clock" label="Duración" value={`${hours ? `${hours}h ` : ''}${minutes}m ${String(seconds).padStart(2, '0')}s`} />
        <Tile icon="gauge" label="Media" value={String(trip.averageKmh)} unit="km/h" />
        <Tile icon="activity" label="Máxima" value={String(Math.round(trip.maxSpeedKmh ?? 0))} unit="km/h" />
        <Tile icon="fuel" label={demo ? 'Consumo' : 'Gasto medio'} value={knownConsumption ? decimal(trip.consumptionL100Km) : NO_DATA} unit="l/100" />
        <Tile icon="euro" label={demo ? 'Coste' : 'Coste aprox.'} value={knownConsumption ? decimal(trip.costEuro ?? 0, 2) : NO_DATA} unit="€" />
      </div>
      <h3>Conducción</h3>
      <div className="cockpit-tiles">
        <Tile icon="gear" label="Marcha" value={trip.gear ?? NO_DATA} />
        <Tile icon="compass" label="Rumbo" value={trip.headingDeg === undefined ? NO_DATA : `${Math.round(trip.headingDeg)}°`} />
        <Tile icon="mountain" label="Altitud" value={trip.altitudeM === undefined ? NO_DATA : String(Math.round(trip.altitudeM))} unit="m" />
        <Tile icon="slope" label="Pendiente" value={trip.gradePercent === undefined ? NO_DATA : decimal(trip.gradePercent)} unit="%" />
        <Tile icon="leaf" label="Conducción eco" value={demo ? String(Math.round(trip.ecoScore ?? 100)) : NO_DATA} unit="/ 100" ratio={demo ? (trip.ecoScore ?? 100) / 100 : undefined} wide />
      </div>
    </section>
  )
}

export interface EnginePanelProps {
  dataMode?: 'demo' | 'gps' | 'obd'
  coolantC?: number
  oilC?: number
  instantConsumption?: number
  ecoScore?: number
  batteryVoltage?: number
  engineLoadPercent?: number
  throttlePercent?: number
  intakeC?: number
  averageConsumption?: number
  runtimeSeconds?: number
  onConnect?: () => void
  connectLabel?: string
  obdError?: string | null
  /** Hay adaptador, pero el coche aún no ha contestado o no contesta. */
  waitingCar?: 'searching' | 'silent'
}

export function EnginePanel({ dataMode = 'demo', coolantC, oilC, instantConsumption, ecoScore, batteryVoltage, engineLoadPercent, throttlePercent, intakeC, averageConsumption, runtimeSeconds, onConnect, connectLabel = 'Conectar OBD para datos reales', obdError, waitingCar }: EnginePanelProps) {
  const known = (number: number | undefined) => dataMode === 'gps' ? undefined : number
  const value = (number: number | undefined, decimals = 0) => {
    const reading = known(number)
    return reading === undefined ? NO_DATA : decimal(reading, decimals)
  }
  /** Barra solo si hay lectura; `from` y `to` son los extremos de la escala. */
  const ratio = (number: number | undefined, from: number, to: number) => {
    const reading = known(number)
    return reading === undefined ? undefined : (reading - from) / (to - from)
  }
  return (
    <section className="cockpit-card">
      <div className="cockpit-card__heading">
        <div><h2>Motor</h2><small>{dataMode === 'demo' ? 'Datos de demostración' : dataMode === 'obd' ? 'Datos reales por Bluetooth' : waitingCar ? 'Adaptador conectado' : 'Conecta el OBD para ver datos'}</small></div>
        <span className={dataMode === 'obd' ? 'cockpit-badge cockpit-badge--ok' : 'cockpit-badge'}>{dataMode === 'demo' ? 'Demo' : dataMode === 'obd' ? 'OBD real' : waitingCar ? 'Sin datos' : 'Sin OBD'}</span>
      </div>
      {obdError && <p className="cockpit-gps-error">{obdError}</p>}
      {dataMode === 'gps' && waitingCar && <p className="cockpit-alert" role="status"><Icon name="plug" size={18} />{waitingCar === 'silent'
        ? <span><strong>El coche no contesta</strong> Pon el contacto o arranca. Lo sigo intentando solo.</span>
        : <span><strong>Buscando el coche</strong> Con el contacto puesto. En uno antiguo puede tardar unos segundos.</span>}</p>}
      {onConnect && dataMode !== 'obd' && <button className="cockpit-button cockpit-button--secondary" type="button" onClick={onConnect}><Icon name="plug" size={20} />{connectLabel}</button>}
      <div className="cockpit-tiles">
        <Tile icon="thermometer" label="Refrigerante" value={value(coolantC)} unit="°C" ratio={ratio(coolantC, 40, 120)} />
        <Tile icon="oil" label="Aceite" value={value(oilC)} unit="°C" ratio={ratio(oilC, 40, 140)} />
        <Tile icon="engine" label="Carga motor" value={value(engineLoadPercent)} unit="%" ratio={ratio(engineLoadPercent, 0, 100)} />
        <Tile icon="gauge" label="Acelerador" value={value(throttlePercent)} unit="%" ratio={ratio(throttlePercent, 0, 100)} />
        <Tile icon="fuel" label="Gasto ahora" value={value(instantConsumption, 1)} unit="l/100" />
        <Tile icon="activity" label="Gasto medio" value={value(averageConsumption, 1)} unit="l/100" />
        <Tile icon="air" label="Admisión" value={value(intakeC)} unit="°C" />
        <Tile icon="battery" label="Batería" value={value(batteryVoltage, 1)} unit="V" />
        <Tile icon="clock" label="Motor activo" value={value(runtimeSeconds === undefined ? undefined : runtimeSeconds / 60)} unit="min" />
        <Tile icon="leaf" label="Eco" value={value(ecoScore)} unit="/ 100" />
      </div>
      {onConnect && dataMode === 'obd' && <button className="cockpit-button cockpit-button--secondary" type="button" onClick={onConnect}><Icon name="plug" size={20} />{connectLabel}</button>}
    </section>
  )
}

export interface DiagnosticsPanelProps {
  items: DiagnosticItem[]
  lastCheck?: string
  onRunDiagnostics?: () => void
}

export function DiagnosticsPanel({ items, lastCheck = 'Ahora', onRunDiagnostics }: DiagnosticsPanelProps) {
  const healthy = items.filter((item) => item.state === 'ok').length
  return (
    <section className="cockpit-card cockpit-diagnostics" aria-labelledby="diagnostics-title">
      <div className="cockpit-card__heading">
        <div><small>Última comprobación: {lastCheck}</small><h2 id="diagnostics-title">Diagnóstico</h2></div>
        <span className="cockpit-badge cockpit-badge--ok">{healthy}/{items.length} sistemas</span>
      </div>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <span className={`cockpit-state cockpit-state--${item.state}`} aria-hidden="true" />
            <div><strong>{item.label}</strong><span>{item.detail}</span></div>
            <small>{stateLabels[item.state]}</small>
          </li>
        ))}
      </ul>
      {onRunDiagnostics && <button type="button" className="cockpit-button cockpit-button--secondary" onClick={onRunDiagnostics}>Ejecutar diagnóstico</button>}
    </section>
  )
}

export function StatusStrip({ items }: { items: StatusItem[] }) {
  return (
    <div className="cockpit-status-strip" aria-label="Indicadores rápidos">
      {items.map((item) => <div key={item.id}><Icon name={item.icon} size={18} /><small>{item.label}</small><strong>{item.value}</strong></div>)}
    </div>
  )
}
