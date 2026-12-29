import { useId } from 'react'

const CENTER = 120
const START_ANGLE = 140
const SWEEP = 260
const ARC_RADIUS = 104

interface GaugeProps {
  /** Sin valor (por ejemplo, rpm sin OBD) se muestra una raya, nunca un cero inventado. */
  value?: number
  max: number
  label: string
  unit: string
  /** Cada cuánto se rotula la escala. */
  majorStep: number
  /** Marcas pequeñas entre dos rótulos. */
  minorPerMajor: number
  /** Divide los rótulos: 1000 hace que 6000 rpm se lea como 6. */
  scale?: number
  scaleLabel: string
  redFrom?: number
  className: string
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)
const angleOf = (ratio: number) => START_ANGLE + ratio * SWEEP

function pointAt(ratio: number, radius: number) {
  const radians = angleOf(ratio) * Math.PI / 180
  return { x: CENTER + Math.cos(radians) * radius, y: CENTER + Math.sin(radians) * radius }
}

function arcPath(fromRatio: number, toRatio: number) {
  const from = pointAt(fromRatio, ARC_RADIUS)
  const to = pointAt(toRatio, ARC_RADIUS)
  const largeArc = (toRatio - fromRatio) * SWEEP > 180 ? 1 : 0
  return `M ${from.x.toFixed(2)} ${from.y.toFixed(2)} A ${ARC_RADIUS} ${ARC_RADIUS} 0 ${largeArc} 1 ${to.x.toFixed(2)} ${to.y.toFixed(2)}`
}

function Gauge({ value, max, label, unit, majorStep, minorPerMajor, scale = 1, scaleLabel, redFrom, className }: GaugeProps) {
  const id = useId()
  const reading = value === undefined ? undefined : Math.round(Math.max(value, 0))
  const ratio = clamp(value ?? 0, 0, max) / max
  const steps = max / majorStep * minorPerMajor
  const isRed = (mark: number) => redFrom !== undefined && mark >= redFrom
  const inRedZone = value !== undefined && isRed(value)

  return (
    <figure
      className={`cockpit-gauge ${className}${reading === undefined ? ' cockpit-gauge--empty' : ''}${inRedZone ? ' cockpit-gauge--red' : ''}`}
      aria-label={reading === undefined ? `${label}: sin datos` : `${label}: ${reading} ${unit}`}
    >
      <svg viewBox="0 0 240 240" aria-hidden="true">
        <defs>
          <linearGradient id={`${id}bezel`} x1="0" y1="0" x2="0" y2="1">
            <stop className="cockpit-gauge__bezel-top" offset="0" />
            <stop className="cockpit-gauge__bezel-bottom" offset="1" />
          </linearGradient>
          <radialGradient id={`${id}face`} cx=".5" cy=".38" r=".7">
            <stop className="cockpit-gauge__face-light" offset="0" />
            <stop className="cockpit-gauge__face-dark" offset="1" />
          </radialGradient>
        </defs>
        <circle cx={CENTER} cy={CENTER} r="116.5" fill={`url(#${id}face)`} stroke={`url(#${id}bezel)`} strokeWidth="3" />
        <path className="cockpit-gauge__track" d={arcPath(0, 1)} />
        {redFrom !== undefined && <path className="cockpit-gauge__red-zone" d={arcPath(redFrom / max, 1)} />}
        <path className="cockpit-gauge__progress" d={arcPath(0, 1)} pathLength="100" strokeDasharray={`${ratio * 100} 200`} />
        {Array.from({ length: steps + 1 }, (_, index) => {
          const mark = index * majorStep / minorPerMajor
          const major = index % minorPerMajor === 0
          const outer = pointAt(mark / max, 96)
          const inner = pointAt(mark / max, major ? 87 : 91.5)
          return <line className={`cockpit-gauge__tick${major ? ' cockpit-gauge__tick--major' : ''}${isRed(mark) ? ' cockpit-gauge__tick--red' : ''}`} key={mark} x1={outer.x} y1={outer.y} x2={inner.x} y2={inner.y} />
        })}
        {/* La aguja pasa por detrás de los números para que siempre se lean. */}
        <path className="cockpit-gauge__needle" style={{ transform: `rotate(${angleOf(ratio)}deg)` }} d="M168 116.6 L222 119 L222 121 L168 123.4 Z" />
        {Array.from({ length: max / majorStep + 1 }, (_, index) => {
          const mark = index * majorStep
          const { x, y } = pointAt(mark / max, 74)
          return <text className={`cockpit-gauge__number${isRed(mark) ? ' cockpit-gauge__number--red' : ''}`} key={mark} x={x} y={y}>{mark / scale}</text>
        })}
        <circle className="cockpit-gauge__hub" cx={CENTER} cy={CENTER} r="53" />
        <text className="cockpit-gauge__value" x={CENTER} y="111">{reading ?? '–'}</text>
        <text className="cockpit-gauge__unit" x={CENTER} y="147">{unit}</text>
        <text className="cockpit-gauge__label" x={CENTER} y="205">{reading === undefined ? 'Sin OBD' : scaleLabel}</text>
      </svg>
    </figure>
  )
}

export function Speedometer({ speed, warningKph }: { speed: number; /** Aviso que ha elegido el conductor: desde ahí la esfera va en rojo. */ warningKph?: number }) {
  return <Gauge className="cockpit-gauge--speed" value={speed} max={200} label="Velocidad" unit="km/h" majorStep={20} minorPerMajor={4} scaleLabel="Velocidad" redFrom={warningKph} />
}

export function Tachometer({ rpm }: { rpm?: number }) {
  return <Gauge className="cockpit-gauge--rpm" value={rpm} max={8000} label="Motor" unit="rpm" majorStep={1000} minorPerMajor={4} scale={1000} scaleLabel="× 1000" redFrom={6000} />
}
