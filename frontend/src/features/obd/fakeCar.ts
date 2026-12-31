import type { BleCharacteristic } from './adapter'

/** Solo para las pruebas: un adaptador ELM327 con un coche detrás, que se porta como los de verdad. */
export interface FakeCar {
  /** Lo que tarda el adaptador en encontrar el coche la primera vez. */
  searchMs: number
  answerMs: number
  /** false: contacto quitado. */
  ignition: boolean
  /** El adaptador se queda mudo. */
  mute: boolean
  /** Respuesta a cada orden del coche, sin los saltos de línea. */
  replies: Record<string, string>
  volts: string
  /** Todo lo que ha recibido, por orden. */
  sent: string[]
}

/** Contesta a lo mismo que un diésel moderno por CAN, con dos centralitas. */
export const kia = (): FakeCar => ({
  searchMs: 300, answerMs: 20, ignition: true, mute: false, volts: '14.1V', sent: [],
  replies: { '0100': '4100BE3EA813\r410098180001', '0120': '41208007A011\r412000000001', '0140': '4140FED00400', '010D': '410D5A\r410D5A', '010C': '410C1F40', '0105': '41057B', '012F': '412F80', '0104': '410440', '0111': '411133', '010F': '410F3C', '0142': '4142370A' },
})

/** De 2001, por ISO 9141: tarda en dejarse encontrar, contesta despacio y sabe dar pocos datos. */
export const leon = (): FakeCar => ({
  searchMs: 12_000, answerMs: 250, ignition: true, mute: false, volts: '13.8V', sent: [],
  replies: { '0100': 'BUS INIT: OK\r4100BE3EB810', '010D': '410D32', '010C': '410C0C80', '0105': '41055A', '0104': '410430', '0111': '411126', '010F': '410F37' },
})

export function fakeAdapter(car: FakeCar) {
  let found = false
  let busy: number | null = null
  const send = (text: string) => {
    if (car.mute) return
    // Por Bluetooth llega a trozos de veinte bytes.
    for (let index = 0; index < text.length; index += 20) {
      characteristic.value = new DataView(new TextEncoder().encode(text.slice(index, index + 20)).buffer)
      characteristic.dispatchEvent(new Event('characteristicvaluechanged'))
    }
  }
  const later = (ms: number, text: () => string) => {
    busy = window.setTimeout(() => { busy = null; send(`${text()}\r\r>`) }, ms)
  }
  const receive = async (bytes: BufferSource) => {
    const command = new TextDecoder().decode(bytes as Uint8Array).trim()
    car.sent.push(command)
    if (busy !== null) {
      // Un ELM327 deja lo que estuviera haciendo en cuanto recibe algo.
      window.clearTimeout(busy)
      busy = null
      send('STOPPED\r\r>')
      return
    }
    if (command === 'ATZ') found = false
    if (command === 'ATRV') later(10, () => car.volts)
    else if (command.startsWith('AT')) later(10, () => command === 'ATZ' ? 'ELM327 v1.5' : 'OK')
    else if (found) {
      if (!car.ignition) found = false
      later(car.answerMs, () => car.ignition ? car.replies[command] ?? 'NO DATA' : 'NO DATA')
    } else {
      send('SEARCHING...')
      later(car.searchMs, () => {
        found = car.ignition
        return car.ignition ? `\r${car.replies[command] ?? 'NO DATA'}` : '\rUNABLE TO CONNECT'
      })
    }
  }
  const characteristic: BleCharacteristic = Object.assign(new EventTarget(), {
    value: undefined as DataView | undefined,
    startNotifications: async () => characteristic,
    writeValue: receive,
  })
  return characteristic
}

/** El dispositivo Bluetooth entero: cada servicio con sus características. */
export function fakeDevice(services: Record<string, BleCharacteristic[]>) {
  const missing = () => { throw new Error('No está') }
  const device = Object.assign(new EventTarget(), { name: 'OBD de prueba', gatt: server() })
  function server() {
    const gatt = {
      connected: true,
      connect: async () => gatt,
      getPrimaryService: async (uuid: string) => {
        const all = services[uuid] ?? missing()
        return { getCharacteristic: async (id: string) => all.find((one) => one.uuid === id) ?? missing(), getCharacteristics: async () => all }
      },
      disconnect: () => undefined,
    }
    return gatt
  }
  return device
}

const uuid = (short: string) => `0000${short}-0000-1000-8000-00805f9b34fb`

/** El caso corriente: un adaptador barato de la familia FFE0. */
export const commonDevice = (car: FakeCar) => fakeDevice({ [uuid('ffe0')]: [Object.assign(fakeAdapter(car), { uuid: uuid('ffe1') })] })
export { uuid as shortUuid }
