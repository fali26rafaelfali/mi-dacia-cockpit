import type { ReactNode } from 'react'
import type { MapWeather } from '../features/map/MapEnvironment'
import type { CockpitTab } from './cockpit.types'
import { DialogFrame } from './DialogFrame'
import { Icon, type IconName } from './Icon'

export interface HeaderProps {
  time: Date
  title: string
  connected: boolean
  statusLabel: string
  profileName: string
  onMenuClick: () => void
  /** El tiempo que hace por donde va el coche, junto a la hora. `notice`: «Lluvia en unos 12 km». */
  weather?: { weather: MapWeather | null; notice: string | null } | null
  /** Controles y datos que van en el centro de la barra. */
  children?: ReactNode
}

const weatherIcon = ({ code, isDay, label, wet }: MapWeather): IconName => {
  if (wet) return label === 'Nieve' ? 'snow' : 'rain'
  return code === 0 ? isDay ? 'sun' : 'moon' : 'cloud'
}

export function Header({ time, title, connected, statusLabel, profileName, onMenuClick, weather, children }: HeaderProps) {
  const formattedTime = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' }).format(time)

  return (
    <header className="cockpit-header">
      <button className="cockpit-icon-button" type="button" onClick={onMenuClick} aria-label="Abrir menú"><Icon name="menu" /></button>
      <div className="cockpit-header__brand">
        <span className="cockpit-header__mark"><Icon name="car" /></span>
        <div>
          <h1>{title}</h1>
          <span>{profileName}</span>
        </div>
      </div>
      {children}
      <div className="cockpit-header__status" aria-label="Estado del vehículo">
        <span className={connected ? 'cockpit-dot cockpit-dot--ok' : 'cockpit-dot'} />
        <span>{statusLabel}</span>
      </div>
      {weather?.weather && <div className="cockpit-header__weather" role="group" aria-label="Tiempo por donde va el coche">
        <Icon name={weatherIcon(weather.weather)} size={24} />
        <strong>{Math.round(weather.weather.temperatureC)} °C</strong>
        <small className={weather.notice ? 'is-coming' : undefined}>{weather.notice ?? weather.weather.label}</small>
      </div>}
      <time className="cockpit-header__time" dateTime={time.toISOString()}>{formattedTime}</time>
    </header>
  )
}

export interface TabsProps {
  activeTab: CockpitTab
  onChange: (tab: CockpitTab) => void
}

const tabItems: Array<{ id: CockpitTab; label: string; icon: IconName }> = [
  { id: 'drive', label: 'Coche', icon: 'car' },
  { id: 'trip', label: 'Viaje', icon: 'road' },
  { id: 'engine', label: 'Motor', icon: 'engine' },
]

export function Tabs({ activeTab, onChange }: TabsProps) {
  return (
    <div className="cockpit-segmented cockpit-tabs" role="tablist" aria-label="Información del vehículo">
      {tabItems.map((tab) => (
        <button
          type="button"
          role="tab"
          id={`cockpit-tab-${tab.id}`}
          aria-selected={activeTab === tab.id}
          aria-controls={`cockpit-panel-${tab.id}`}
          tabIndex={activeTab === tab.id ? 0 : -1}
          className={activeTab === tab.id ? 'is-active' : ''}
          key={tab.id}
          onClick={() => onChange(tab.id)}
        >
          <Icon name={tab.icon} size={18} />{tab.label}
        </button>
      ))}
    </div>
  )
}

export interface QuickAction {
  id: string
  label: string
  icon: IconName
  onClick: () => void
}

export function QuickActions({ actions }: { actions: QuickAction[] }) {
  return (
    <nav className="cockpit-quick-actions" aria-label="Acciones rápidas">
      {actions.map((action) => (
        <button type="button" onClick={action.onClick} key={action.id}>
          <Icon name={action.icon} size={24} />
          <span>{action.label}</span>
        </button>
      ))}
    </nav>
  )
}

/** Lo único que se puede tocar en marcha, y en grande. */
export function MovingActions({ onVoice, onSos }: { onVoice: () => void; onSos: () => void }) {
  return (
    <nav className="cockpit-quick-actions cockpit-quick-actions--moving" aria-label="Acciones en marcha" data-on-the-move>
      <button type="button" onClick={onVoice}><Icon name="mic" size={28} /><span>Decir destino</span></button>
      <button type="button" onClick={onSos}><Icon name="phone" size={28} /><span>SOS</span></button>
    </nav>
  )
}

/** Navegando en el móvil el mapa lo ocupa todo: aquí queda lo que no puede faltar. */
export function PhoneDrive({ speed, warningKph, error, locked, onPause, onVoice, onSos }: {
  speed: number
  /** Aviso que ha elegido el conductor. */
  warningKph?: number
  error?: string | null
  /** En marcha con el GPS: hacen falta el micrófono y la emergencia. */
  locked: boolean
  onPause: () => void
  onVoice: () => void
  onSos: () => void
}) {
  const shown = Math.round(speed)
  return (
    <>
      <div className={warningKph !== undefined && shown >= warningKph ? 'cockpit-phone-speed is-fast' : 'cockpit-phone-speed'} role="img" aria-label={`Velocidad: ${shown} km/h`}><strong>{shown}</strong><small>km/h</small></div>
      {error && <p className="cockpit-gps-error cockpit-phone-error">{error}</p>}
      <nav className="cockpit-phone-actions" aria-label="Acciones en marcha" data-on-the-move>
        {locked && <button type="button" aria-label="SOS" className="is-sos" onClick={onSos}><Icon name="phone" size={24} /></button>}
        {locked && <button type="button" aria-label="Decir destino" onClick={onVoice}><Icon name="mic" size={26} /></button>}
        <button type="button" aria-label="Pausar" className="is-main" onClick={onPause}><Icon name="pause" size={26} /></button>
      </nav>
    </>
  )
}

export interface SideMenuItem {
  id: string
  label: string
  subtitle?: string
  icon: IconName
  danger?: boolean
  state?: string
  onSelect: () => void
}

export interface SideMenuSection {
  id: string
  label: string
  hint?: string
  items: SideMenuItem[]
}

export interface SideMenuProps {
  open: boolean
  onClose: () => void
  sections: SideMenuSection[]
  vehicleName: string
}

export function SideMenu({ open, onClose, sections, vehicleName }: SideMenuProps) {
  if (!open) return null
  return (
    <div className="cockpit-drawer-layer">
      <button type="button" className="cockpit-scrim" onClick={onClose} aria-label="Cerrar menú" />
      <aside className="cockpit-side-menu" aria-label="Menú principal">
        <div className="cockpit-side-menu__head">
          <span className="cockpit-header__mark"><Icon name="car" /></span>
          <div><strong>Menú</strong><small>{vehicleName}</small></div>
          <button type="button" className="cockpit-icon-button" onClick={onClose} aria-label="Cerrar menú"><Icon name="close" /></button>
        </div>
        <nav>
          {sections.map((section) => (
            <section className="cockpit-side-menu__section" key={section.id}>
              <h2>{section.label}{section.hint && <small>{section.hint}</small>}</h2>
              {section.items.map((item) => (
                <button className={item.danger ? 'cockpit-side-menu__item cockpit-side-menu__item--danger' : 'cockpit-side-menu__item'} type="button" key={item.id} onClick={() => { item.onSelect(); onClose() }}>
                  <Icon name={item.icon} />
                  <span className="cockpit-side-menu__copy"><strong>{item.label}</strong>{item.subtitle && <small>{item.subtitle}</small>}</span>
                  {item.state && <span className="cockpit-side-menu__state">{item.state}</span>}
                </button>
              ))}
            </section>
          ))}
        </nav>
      </aside>
    </div>
  )
}

export function ToolDialog({ title, text, icon = 'info', danger, onClose }: { title: string; text: string; icon?: IconName; danger?: boolean; onClose: () => void }) {
  return (
    <DialogFrame title={title} icon={icon} danger={danger} onClose={onClose}>
      <p>{text}</p>
      <button type="button" className="cockpit-button" onClick={onClose}>Cerrar</button>
    </DialogFrame>
  )
}
