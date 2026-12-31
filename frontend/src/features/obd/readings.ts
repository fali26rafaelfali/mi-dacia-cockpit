/** Lo que se le pregunta al coche por la toma de diagnóstico y cómo se entiende lo que contesta. */
export interface ObdData {
  speedKph?: number
  rpm?: number
  coolantC?: number
  oilC?: number
  fuelPercent?: number
  engineLoadPercent?: number
  throttlePercent?: number
  intakeC?: number
  batteryVoltage?: number
}

export interface Reading {
  /** Número del dato en la norma OBD-II. */
  pid: number
  key: keyof ObdData
  value(bytes: number[]): number
}

const percent = ([a]: number[]) => a * 100 / 255
const celsius = ([a]: number[]) => a - 40

/** Cambian a cada momento: se preguntan en todas las vueltas. */
export const FAST: readonly Reading[] = [
  { pid: 0x0d, key: 'speedKph', value: ([a]) => a },
  { pid: 0x0c, key: 'rpm', value: ([a, b]) => (a * 256 + b) / 4 },
]

/** De estas se pregunta una por vuelta: en un coche antiguo cada respuesta tarda y la velocidad no puede esperar a todas. */
export const SLOW: readonly Reading[] = [
  { pid: 0x05, key: 'coolantC', value: celsius },
  { pid: 0x2f, key: 'fuelPercent', value: percent },
  { pid: 0x04, key: 'engineLoadPercent', value: percent },
  { pid: 0x11, key: 'throttlePercent', value: percent },
  { pid: 0x0f, key: 'intakeC', value: celsius },
  { pid: 0x42, key: 'batteryVoltage', value: ([a, b]) => (a * 256 + b) / 1000 },
  { pid: 0x5c, key: 'oilC', value: celsius },
]

const hex = (value: number) => value.toString(16).toUpperCase().padStart(2, '0')
export const commandFor = (pid: number) => `01${hex(pid)}`

/** Los bytes de cada centralita que contesta, en su línea: puede haber más de una. */
function answers(response: string, pid: number): number[][] {
  const header = `41${hex(pid)}`
  return response.toUpperCase().split(/[\r\n>]+/).flatMap((line) => {
    // «SEARCHING...» puede venir pegado delante de la respuesta y tiene letras que parecen cifras.
    const clean = line.replace(/SEARCHING|BUS ?INIT/g, '').replace(/[^0-9A-F]/g, '')
    // Tiene que empezar así: la respuesta atrasada de otra pregunta puede llevar dentro esos mismos números.
    if (!clean.startsWith(header)) return []
    const bytes = clean.slice(header.length).match(/../g)
    return bytes ? [bytes.map((byte) => Number.parseInt(byte, 16))] : []
  })
}

export function readValue({ pid, value }: Reading, response: string): number | undefined {
  return answers(response, pid).map(value).find(Number.isFinite)
}

/** El coche dice en grupos de 32 qué datos sabe dar; el último de cada grupo dice si hay otro. Vacío: no ha contestado. */
export function supportedPids(response: string, first: number): Set<number> {
  const found = new Set<number>()
  for (const bytes of answers(response, first)) {
    bytes.slice(0, 4).forEach((byte, index) => {
      for (let bit = 0; bit < 8; bit += 1) if (byte & (0x80 >> bit)) found.add(first + index * 8 + bit + 1)
    })
  }
  return found
}

/** Lo que mide el propio adaptador en la toma («12.4V»): vale para cualquier coche, aunque no conteste. */
export function adapterVoltage(response: string): number | undefined {
  const volts = Number(/(\d{1,2}\.\d+)\s*V?/i.exec(response)?.[1])
  return volts >= 6 && volts <= 18 ? volts : undefined
}
