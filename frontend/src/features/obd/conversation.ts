import { FAST, SLOW, adapterVoltage, commandFor, readValue, supportedPids, type ObdData, type Reading } from './readings'

/** `searching`: aún no se sabe si el coche habla. `live`: contesta. `silent`: hay adaptador, pero el coche no dice nada. */
export type CarState = 'searching' | 'live' | 'silent'

export interface Conversation {
  /** Manda una orden y espera la respuesta entera. Falla si no llega a tiempo. */
  ask(command: string, timeoutMs?: number): Promise<string>
  /** false en cuanto se desconecta: no hay que contar nada más. */
  active(): boolean
  onState(state: CarState): void
  onReading(key: keyof ObdData, value: number | undefined): void
  /** Ya no vale nada de lo leído. */
  onLost(): void
}

/**
 * Los coches antiguos (el León, por ISO 9141) saludan a cinco baudios y el adaptador prueba antes otros sistemas.
 * Escribirle mientras busca corta la búsqueda: hay que esperar callado.
 */
export const SEARCH_MS = 20_000
const RETRY_MS = 5_000
/** Deja llegar una respuesta tardía para que no se confunda con la de la siguiente pregunta. */
const DRAIN_MS = 1_000
const BETWEEN_MS = 90
/** Vueltas seguidas sin que el coche diga nada antes de darlo por callado (contacto quitado). */
const SILENT_LAPS = 3

interface Question { command: string; key: keyof ObdData; fromCar: boolean; read(response: string): number | undefined }

const pause = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))
const questionFor = (reading: Reading): Question => ({ command: commandFor(reading.pid), key: reading.key, fromCar: true, read: (response) => readValue(reading, response) })
const ADAPTER_BATTERY: Question = { command: 'ATRV', key: 'batteryVoltage', fromCar: false, read: adapterVoltage }

/** Qué datos sabe dar el coche. null si no contesta. */
async function findCar(ask: Conversation['ask']): Promise<Set<number> | null> {
  const pids = supportedPids(await ask(commandFor(0), SEARCH_MS).catch(() => ''), 0)
  if (!pids.size) return null
  for (const first of [0x20, 0x40]) {
    if (!pids.has(first)) break
    const group = supportedPids(await ask(commandFor(first)).catch(() => ''), first)
    // Sin respuesta no se sabe: se preguntan todos y el que falte saldrá sin dato.
    if (!group.size) for (let pid = first + 1; pid <= first + 32; pid += 1) group.add(pid)
    group.forEach((pid) => pids.add(pid))
  }
  return pids
}

async function readUntilSilent({ ask, active, onReading }: Conversation, pids: Set<number>) {
  const known = ({ pid }: Reading) => pids.has(pid)
  const fast = FAST.filter(known).map(questionFor)
  const slow = SLOW.filter(known).map(questionFor)
  if (!slow.some(({ key }) => key === 'batteryVoltage')) slow.push(ADAPTER_BATTERY)
  let quietLaps = 0
  for (let lap = 0; active() && quietLaps < SILENT_LAPS; lap += 1) {
    let heard = false
    for (const question of [...fast, slow[lap % slow.length]]) {
      const response = await ask(question.command).catch(() => null)
      // Sin respuesta es el adaptador el que calla: todas las lecturas pueden ser antiguas.
      if (response === null || !active()) return
      // Un dato sin respuesta válida se queda vacío; no se conserva el valor anterior.
      const value = question.read(response)
      onReading(question.key, value)
      if (value !== undefined && question.fromCar) heard = true
      await pause(BETWEEN_MS)
    }
    // Una vuelta puede preguntar solo la batería al adaptador: eso no dice nada del coche.
    quietLaps = heard ? 0 : quietLaps + 1
  }
}

export async function talkToCar(conversation: Conversation) {
  const { ask, active, onState, onLost } = conversation
  onState('searching')
  while (active()) {
    const pids = await findCar(ask)
    if (!active()) return
    if (pids) {
      onState('live')
      await readUntilSilent(conversation, pids)
      if (!active()) return
      onLost()
      onState('searching')
      await pause(DRAIN_MS)
    } else {
      onState('silent')
      await pause(RETRY_MS)
    }
  }
}
