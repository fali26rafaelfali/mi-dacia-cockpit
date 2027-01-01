import { CAR_IDS, CARS, carImage } from '../core/cars'
import { SPEED_WARNING_RANGE } from '../core/storage'
import { FUEL_TYPES, type CockpitSettings, type EnvironmentalLabel } from '../core/types'
import { CAMERAS_DATE } from '../features/alerts/data'
import { FUELS } from '../features/fuel/fuelPrices'
import type { RecordedVoice } from '../features/voice/recordedVoice'
import type { TrafficStatus } from '../features/traffic/useTraffic'
import { DialogFrame } from './DialogFrame'
import { Switch } from './Fields'
import { Icon } from './Icon'
import { TrafficSettings } from './TrafficSettings'

const DEFAULT_WARNING_KPH = 120
const STEP_KPH = 5
const LABELS: [label: EnvironmentalLabel, name: string][] = [['none', 'No tiene'], ['B', 'B, amarilla'], ['C', 'C, verde'], ['ECO', 'ECO'], ['0', '0, azul']]
const camerasDate = new Date(`${CAMERAS_DATE}T12:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })

export function SettingsDialog({ settings, onChange, onAvoidTolls, voiceSupported, recordedVoice, onTestVoice, wakeWanted, wakeLabel, onToggleWake, trafficKey, onTrafficKey, trafficStatus, onClose }: {
  settings: CockpitSettings
  onChange: (patch: Partial<CockpitSettings>) => void
  /** También cambia la ruta que se esté siguiendo. */
  onAvoidTolls: (avoid: boolean) => void
  voiceSupported: boolean
  /** Null si no hay voz grabada: entonces solo puede hablar la de la tablet. */
  recordedVoice: RecordedVoice | null
  onTestVoice: () => void
  wakeWanted: boolean
  wakeLabel: string
  onToggleWake: () => void
  trafficKey: string
  onTrafficKey: (key: string) => boolean
  trafficStatus: TrafficStatus
  onClose: () => void
}) {
  const { voiceEnabled, speedWarningKph, fuelType, labels } = settings
  const car = CARS[settings.car]
  const changeLabel = (label: string) => onChange({ labels: { ...labels, [settings.car]: label ? label as EnvironmentalLabel : undefined } })
  const changeSpeed = (step: number) => onChange({ speedWarningKph: Math.min(SPEED_WARNING_RANGE.max, Math.max(SPEED_WARNING_RANGE.min, (speedWarningKph ?? DEFAULT_WARNING_KPH) + step)) })
  return (
    <DialogFrame title="Ajustes" eyebrow="Se guardan en esta tablet" icon="sliders" closeLabel="Cerrar" onClose={onClose}>
      <fieldset className="cockpit-cars">
        <legend>Coche que llevas</legend>
        {CAR_IDS.map((id) => <label key={id}>
          <img src={carImage(CARS[id].images.portrait)} alt="" />
          <input type="radio" name="car" value={id} checked={settings.car === id} onChange={() => onChange({ car: id })} />
          <span><strong>{CARS[id].brand}</strong> <small>{CARS[id].model}</small></span>
        </label>)}
      </fieldset>
      <label className="cockpit-select cockpit-select--row"><span>Etiqueta ambiental del {car.brand}</span>
        <select value={labels[settings.car] ?? ''} onChange={(event) => changeLabel(event.target.value)}>
          <option value="">No lo sé</option>
          {LABELS.map(([label, name]) => <option key={label} value={label}>{name}</option>)}
        </select>
      </label>
      {!labels[settings.car] && <p className="cockpit-dialog__note">Con ella la app sabe en qué zonas puede entrar. Gasolina: B si se matriculó desde 2001 y C desde 2006. Diésel: B desde 2006 y C desde septiembre de 2015. Más antiguos, ninguna. La buena es la que diga la DGT con la matrícula.</p>}
      <Switch label="Voz" detail={voiceSupported ? 'Giros, localidades, lluvia y avisos' : 'Este navegador no tiene voz'} checked={voiceEnabled} onChange={(checked) => onChange({ voiceEnabled: checked })} />
      {voiceEnabled && recordedVoice && <>
        <Switch label="Voz natural" detail={settings.recordedVoice ? 'Grabada: no dice los nombres de las calles' : 'Habla la de la tablet, que sí dice las calles'} checked={settings.recordedVoice} onChange={(checked) => onChange({ recordedVoice: checked })} />
        {settings.recordedVoice && recordedVoice.credit && <p className="cockpit-dialog__note">{recordedVoice.credit}</p>}
      </>}
      {voiceEnabled && voiceSupported && <button type="button" className="cockpit-button cockpit-button--secondary" onClick={onTestVoice}><Icon name="volume" size={20} />Probar la voz</button>}
      <Switch label="Aviso de velocidad" detail="Avisa al pasar la velocidad que tú elijas" checked={speedWarningKph !== null} onChange={(checked) => onChange({ speedWarningKph: checked ? DEFAULT_WARNING_KPH : null })} />
      {speedWarningKph !== null && <>
        <div className="cockpit-stepper" role="group" aria-label="Velocidad del aviso">
          <button type="button" className="cockpit-icon-button" aria-label="Bajar 5 km/h" disabled={speedWarningKph <= SPEED_WARNING_RANGE.min} onClick={() => changeSpeed(-STEP_KPH)}><Icon name="minus" /></button>
          <output>{speedWarningKph} <small>km/h</small></output>
          <button type="button" className="cockpit-icon-button" aria-label="Subir 5 km/h" disabled={speedWarningKph >= SPEED_WARNING_RANGE.max} onClick={() => changeSpeed(STEP_KPH)}><Icon name="plus" /></button>
        </div>
        <p className="cockpit-dialog__note">El velocímetro se pone en rojo{voiceEnabled ? ' y lo dice la voz' : ''}. No es el límite de la carretera: la app no lo conoce, así que mira siempre las señales.</p>
      </>}
      <Switch label="Radares y zonas de bajas emisiones" detail="Avisa antes de llegar, también sin cobertura" checked={settings.radarAlertsEnabled} onChange={(checked) => onChange({ radarAlertsEnabled: checked })} />
      {settings.radarAlertsEnabled && <p className="cockpit-dialog__note">Son los radares fijos y de tramo que publica la DGT (lista del {camerasDate}). Faltan los móviles, los municipales y los de Cataluña y el País Vasco, y puede faltar alguna zona: mandan siempre las señales. Datos: DGT, CC BY 4.0, y OpenStreetMap.</p>}
      <TrafficSettings enabled={settings.trafficEnabled} onEnabled={(trafficEnabled) => onChange({ trafficEnabled })} apiKey={trafficKey} onKey={onTrafficKey} status={trafficStatus} />
      <Switch label="Bloquear en marcha" detail="Solo quedan el destino por voz y el SOS" checked={settings.lockWhileMoving} onChange={(checked) => onChange({ lockWhileMoving: checked })} />
      <label className="cockpit-select cockpit-select--row"><span>Combustible del coche</span>
        <select value={fuelType} onChange={(event) => onChange({ fuelType: event.target.value as CockpitSettings['fuelType'] })}>{FUEL_TYPES.map((type) => <option key={type} value={type}>{FUELS[type].label}</option>)}</select>
      </label>
      <Switch label="Evitar peajes" detail="Las rutas van por carreteras gratis si se puede" checked={settings.avoidTolls} onChange={onAvoidTolls} />
      <Switch label="Guardar dónde aparco" detail="Se apunta solo al llegar al destino con REAL GPS" checked={settings.autoParking} onChange={(checked) => onChange({ autoParking: checked })} />
      <Switch label="Pantalla siempre encendida" detail={wakeLabel} checked={wakeWanted} onChange={onToggleWake} />
    </DialogFrame>
  )
}
