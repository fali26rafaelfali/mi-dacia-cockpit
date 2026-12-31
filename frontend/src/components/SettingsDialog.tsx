import { CAR_IDS, CARS, carImage } from '../core/cars'
import { SPEED_WARNING_RANGE } from '../core/storage'
import { FUEL_TYPES, type CockpitSettings } from '../core/types'
import { FUELS } from '../features/fuel/fuelPrices'
import type { RecordedVoice } from '../features/voice/recordedVoice'
import { DialogFrame } from './DialogFrame'
import { Switch } from './Fields'
import { Icon } from './Icon'

const DEFAULT_WARNING_KPH = 120
const STEP_KPH = 5

export function SettingsDialog({ settings, onChange, onAvoidTolls, voiceSupported, recordedVoice, onTestVoice, wakeWanted, wakeLabel, onToggleWake, onClose }: {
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
  onClose: () => void
}) {
  const { voiceEnabled, speedWarningKph, fuelType } = settings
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
      <label className="cockpit-select cockpit-select--row"><span>Combustible del coche</span>
        <select value={fuelType} onChange={(event) => onChange({ fuelType: event.target.value as CockpitSettings['fuelType'] })}>{FUEL_TYPES.map((type) => <option key={type} value={type}>{FUELS[type].label}</option>)}</select>
      </label>
      <Switch label="Evitar peajes" detail="Las rutas van por carreteras gratis si se puede" checked={settings.avoidTolls} onChange={onAvoidTolls} />
      <Switch label="Guardar dónde aparco" detail="Se apunta solo al llegar al destino con REAL GPS" checked={settings.autoParking} onChange={(checked) => onChange({ autoParking: checked })} />
      <Switch label="Pantalla siempre encendida" detail={wakeLabel} checked={wakeWanted} onChange={onToggleWake} />
    </DialogFrame>
  )
}
