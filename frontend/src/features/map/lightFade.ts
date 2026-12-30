import type { LandscapeLight } from './landscapeLight'

/** El tiempo no cambia de golpe: la luz del paisaje va de una a otra en unos segundos. */

/** Segundos en los que se recorre buena parte del camino. */
const EASE_S = 2.2
const STEP_MS = 90
/** Si la pestaña estuvo tapada, no se da un salto al volver. */
const LONGEST_S = .3
/** Diferencia que ya no se distingue, sobre 1. */
const SAME = .002

/** Lo que se cuenta en metros va por proporciones: de 30 km a 3 se nota tanto como de 3 a 300 m. */
const BY_PARTS: readonly (keyof LandscapeLight)[] = ['visibilityM']
/** El giro del sol: por el lado corto. */
const TURNS: readonly (keyof LandscapeLight)[] = ['azimuthDeg']

const blend = (from: number, to: number, amount: number) => from + (to - from) * amount

/** Una luz entre dos. */
export function mixLight(from: LandscapeLight, to: LandscapeLight, amount: number): LandscapeLight {
  if (amount >= 1) return to
  const mixed: Record<string, unknown> = {}
  for (const name of Object.keys(to) as (keyof LandscapeLight)[]) {
    const [a, b] = [from[name], to[name]]
    if (typeof a !== 'number' || typeof b !== 'number') mixed[name] = (a as readonly number[]).map((part, index) => blend(part, (b as readonly number[])[index], amount))
    else if (BY_PARTS.includes(name)) mixed[name] = a * (b / a) ** amount
    else if (TURNS.includes(name)) mixed[name] = (a + (((b - a) % 360 + 540) % 360 - 180) * amount + 360) % 360
    else mixed[name] = blend(a, b, amount)
  }
  return mixed as unknown as LandscapeLight
}

/** Lo que falta para llegar, sobre 1, en lo que más se diferencie. */
export function lightGap(from: LandscapeLight, to: LandscapeLight): number {
  let gap = 0
  for (const name of Object.keys(to) as (keyof LandscapeLight)[]) {
    const [a, b] = [from[name], to[name]]
    if (typeof a !== 'number' || typeof b !== 'number') (a as readonly number[]).forEach((part, index) => { gap = Math.max(gap, Math.abs(part - (b as readonly number[])[index])) })
    else if (BY_PARTS.includes(name)) gap = Math.max(gap, Math.abs(Math.log(a / b)) / 4)
    else if (TURNS.includes(name)) gap = Math.max(gap, Math.abs(((b - a) % 360 + 540) % 360 - 180) / 90)
    else gap = Math.max(gap, Math.abs(a - b) / (name === 'heightDeg' ? 90 : 1))
  }
  return gap
}

/** Lleva la luz hasta la que toca, a pasos que no se ven. `show` recibe cada una. */
export function createLightFade(show: (light: LandscapeLight) => void) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let shown: LandscapeLight | null = null
  let goal: LandscapeLight | null = null
  let last = 0
  const step = () => {
    timer = null
    if (!shown || !goal) return
    const now = performance.now()
    const dt = Math.min(LONGEST_S, (now - last) / 1000)
    last = now
    shown = lightGap(shown, goal) < SAME ? goal : mixLight(shown, goal, 1 - Math.exp(-dt / EASE_S))
    show(shown)
    if (shown !== goal) timer = setTimeout(step, STEP_MS)
  }
  const stop = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  return {
    stop,
    to(from: LandscapeLight, light: LandscapeLight) {
      if (goal === light) return
      shown = from
      goal = light
      if (timer !== null) return
      last = performance.now()
      timer = setTimeout(step, STEP_MS)
    },
  }
}
