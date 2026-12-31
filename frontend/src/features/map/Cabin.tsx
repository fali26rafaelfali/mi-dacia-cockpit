import { useLayoutEffect, useRef, type RefObject } from 'react'
import { Icon, type IconName } from '../../components/Icon'
import { CARS, carImage, type CarId } from '../../core/cars'
import { decimal } from '../../core/format'
import { CABIN_PLACES, CABIN_PX, placeFlatOn, placeOn, type CabinLayout } from './seatView'
import { BLADES, bladePlace, watchWipers } from './wipers'

export interface DashReadings {
  speedKph: number
  /** Sin OBD no se sabe. */
  rpm?: number
  arrow: IconName
  /** «40 metros»; vacío si no se puede guiar. */
  distance: string
  arrivalTime: string
  /** null mientras no se sabe. */
  remainingKm: number | null
}

const CLUSTER = { width: 492, height: 200 }
const SCREEN = { width: 400, height: 240 }
const WHEEL_PX = 640
const placesIn = (car: CarId) => {
  const { cluster, screen, wheel, hood } = CABIN_PLACES[car]
  return {
    cluster: placeFlatOn(cluster, CLUSTER.width, CLUSTER.height),
    screen: placeFlatOn(screen, SCREEN.width, SCREEN.height),
    wheel: placeOn(wheel, WHEEL_PX, WHEEL_PX),
    hood,
  }
}
const PLACES: Record<CarId, ReturnType<typeof placesIn>> = { dacia: placesIn('dacia'), kia: placesIn('kia'), leon: placesIn('leon') }
const WIPER = { width: 600, height: 14 }
const MAX_RPM = 7_000
const RED_RPM = 5_500

/** «1,2 kilómetros» no cabe en un reloj. */
const short = (distance: string) => distance.replace(/ kil[óo]metros?/, ' km').replace(/ metros?/, ' m')

/** Interior del coche. Los datos son los mismos de los relojes de siempre, así que el lector de pantalla no los repite. */
export function Cabin({ car, layout, wheelRef, dash }: { car: CarId; layout: CabinLayout; wheelRef: RefObject<HTMLImageElement | null>; dash: DashReadings }) {
  const { image: box } = layout
  const { images } = CARS[car]
  const places = PLACES[car]
  const turning = Math.min(1, (dash.rpm ?? 0) / MAX_RPM)
  const wipersRef = useRef<(HTMLElement | null)[]>([])
  // Las mueve la lluvia en cada imagen, sin pasar por React.
  useLayoutEffect(() => watchWipers((angle) => BLADES.forEach((blade, index) => {
    const wiper = wipersRef.current[index]
    if (wiper) wiper.style.transform = placeOn(bladePlace(blade, angle), WIPER.width, WIPER.height)
  })), [])
  return (
    <div className="cockpit-cabin" aria-hidden="true" style={{ width: CABIN_PX.width, height: CABIN_PX.height, transform: `translate(${box.left}px, ${box.top}px) scale(${box.width / CABIN_PX.width})` }}>
      {/* El capó va aparte: las escobillas pasan por delante de él y por detrás del salpicadero. */}
      <img className="cockpit-cabin__hood" src={carImage(images.hood)} alt="" style={places.hood} />
      {BLADES.map((blade, index) => <i key={blade.x} className="cockpit-cabin__wiper" ref={(element) => { wipersRef.current[index] = element }} style={WIPER} />)}
      <img className="cockpit-cabin__shell" src={carImage(images.cabin)} alt="" />
      <div className="cockpit-cabin__cluster" style={{ ...CLUSTER, transform: places.cluster }}>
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
      <div className="cockpit-cabin__screen" style={{ ...SCREEN, transform: places.screen }}>
        <p><Icon name={dash.arrow} size={104} /><strong>{short(dash.distance)}</strong></p>
        <p><span><small>Llegada</small>{dash.arrivalTime}</span><span><small>Restan</small>{dash.remainingKm === null ? '–' : `${decimal(dash.remainingKm)} km`}</span></p>
      </div>
      <div className="cockpit-cabin__wheel" style={{ width: WHEEL_PX, height: WHEEL_PX, transform: places.wheel }}><img ref={wheelRef} src={carImage(images.wheel)} alt="" /></div>
    </div>
  )
}
