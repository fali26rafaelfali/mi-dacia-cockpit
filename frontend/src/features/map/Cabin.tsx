import type { RefObject } from 'react'
import { Icon, type IconName } from '../../components/Icon'
import { decimal } from '../../core/format'
import { CABIN, CABIN_PX, cabinImage, placeFlatOn, placeOn, type CabinLayout } from './seatView'

export interface DashReadings {
  speedKph: number
  /** Sin OBD no se sabe. */
  rpm?: number
  arrow: IconName
  /** «40 metros»; vacío si no se puede guiar. */
  distance: string
  arrivalTime: string
  remainingKm: number
}

const CLUSTER = { width: 492, height: 200 }
const SCREEN = { width: 400, height: 240 }
const WHEEL_PX = 640
const PLACES = {
  cluster: placeFlatOn(CABIN.cluster, CLUSTER.width, CLUSTER.height),
  screen: placeFlatOn(CABIN.screen, SCREEN.width, SCREEN.height),
  wheel: placeOn(CABIN.wheel, WHEEL_PX, WHEEL_PX),
}
const MAX_RPM = 7_000
const RED_RPM = 5_500

/** «1,2 kilómetros» no cabe en un reloj. */
const short = (distance: string) => distance.replace(/ kil[óo]metros?/, ' km').replace(/ metros?/, ' m')

/** Interior del coche. Los datos son los mismos de los relojes de siempre, así que el lector de pantalla no los repite. */
export function Cabin({ layout, wheelRef, dash }: { layout: CabinLayout; wheelRef: RefObject<HTMLImageElement | null>; dash: DashReadings }) {
  const { image: box } = layout
  const turning = Math.min(1, (dash.rpm ?? 0) / MAX_RPM)
  return (
    <div className="cockpit-cabin" aria-hidden="true" style={{ width: CABIN_PX.width, height: CABIN_PX.height, transform: `translate(${box.left}px, ${box.top}px) scale(${box.width / CABIN_PX.width})` }}>
      <img className="cockpit-cabin__shell" src={cabinImage('cabina')} alt="" />
      <div className="cockpit-cabin__cluster" style={{ ...CLUSTER, transform: PLACES.cluster }}>
        <svg viewBox="0 0 492 200" width="492" height="200">
          <path className="cockpit-cabin__scale" d="M57 172A56 56 0 1 1 143 172" pathLength={100} />
          <path className="cockpit-cabin__scale cockpit-cabin__scale--red" d="M57 172A56 56 0 1 1 143 172" pathLength={100} strokeDasharray={`0 ${RED_RPM / MAX_RPM * 100} 100`} />
          <path className="cockpit-cabin__revs" d="M57 172A56 56 0 1 1 143 172" pathLength={100} strokeDasharray={`${turning * 100} 200`} />
          <text x="100" y="146" fontSize="42">{dash.rpm === undefined ? '–' : decimal(dash.rpm / 1000)}</text>
          <text className="cockpit-cabin__unit" x="100" y="172" fontSize="16">×1000 rpm</text>
          <text x="250" y="148" fontSize="100" letterSpacing="-4">{Math.round(dash.speedKph)}</text>
          <text className="cockpit-cabin__unit" x="250" y="180" fontSize="23">km/h</text>
        </svg>
        <div className="cockpit-cabin__next"><Icon name={dash.arrow} size={62} /><strong>{short(dash.distance)}</strong></div>
      </div>
      <div className="cockpit-cabin__screen" style={{ ...SCREEN, transform: PLACES.screen }}>
        <p><Icon name={dash.arrow} size={104} /><strong>{short(dash.distance)}</strong></p>
        <p><span><small>Llegada</small>{dash.arrivalTime}</span><span><small>Restan</small>{decimal(dash.remainingKm)} km</span></p>
      </div>
      <div className="cockpit-cabin__wheel" style={{ width: WHEEL_PX, height: WHEEL_PX, transform: PLACES.wheel }}><img ref={wheelRef} src={cabinImage('volante')} alt="" /></div>
    </div>
  )
}
