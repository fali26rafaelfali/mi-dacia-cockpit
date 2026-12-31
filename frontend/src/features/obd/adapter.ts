export interface BleCharacteristic extends EventTarget {
  uuid?: string
  value?: DataView
  properties?: { notify?: boolean; indicate?: boolean; write?: boolean; writeWithoutResponse?: boolean }
  startNotifications(): Promise<BleCharacteristic>
  writeValue(value: BufferSource): Promise<void>
  writeValueWithoutResponse?(value: BufferSource): Promise<void>
}
interface BleService {
  getCharacteristic(uuid: string): Promise<BleCharacteristic>
  getCharacteristics?(): Promise<BleCharacteristic[]>
}
export interface BleServer { connected: boolean; connect(): Promise<BleServer>; getPrimaryService(uuid: string): Promise<BleService>; disconnect(): void }
export interface BleDevice extends EventTarget { name?: string; gatt?: BleServer }
export interface BleApi { requestDevice(options: { acceptAllDevices: boolean; optionalServices: string[] }): Promise<BleDevice> }

/** Por dónde se habla con el adaptador: uno para escuchar y otro para escribir. */
export interface Channel { notify: BleCharacteristic; write: BleCharacteristic }

const short = (uuid: string) => `0000${uuid}-0000-1000-8000-00805f9b34fb`

/** Cada fabricante usa los suyos. El navegador solo deja ver los servicios pedidos de antemano. */
const FAMILIES = [
  { service: short('fff0'), notify: short('fff1'), write: short('fff2') },
  { service: short('ffe0'), notify: short('ffe1'), write: short('ffe1') },
  // Vgate iCar Pro.
  { service: short('18f0'), notify: short('2af0'), write: short('2af1') },
  { service: '6e400001-b5a3-f393-e0a9-e50e24dcca9e', notify: '6e400003-b5a3-f393-e0a9-e50e24dcca9e', write: '6e400002-b5a3-f393-e0a9-e50e24dcca9e' },
  { service: 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', notify: 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f', write: 'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f' },
  { service: '49535343-fe7d-4ae5-8fa9-9fafd205e455', notify: '49535343-1e4d-4bd9-ba61-23c647249616', write: '49535343-8841-43f4-a8d4-ecbe34729bb3' },
]
export const ADAPTER_SERVICES = FAMILIES.map(({ service }) => service)

/** Hay copias que usan un servicio conocido con otros nombres dentro: se elige por lo que cada uno sabe hacer. */
async function guessChannel(service: BleService): Promise<Channel | null> {
  const all = await service.getCharacteristics?.() ?? []
  const notify = all.find(({ properties }) => properties?.notify || properties?.indicate)
  const writable = all.filter(({ properties }) => properties?.write || properties?.writeWithoutResponse)
  const write = writable.find((characteristic) => characteristic !== notify) ?? writable[0]
  return notify && write ? { notify, write } : null
}

export async function findChannel(server: BleServer): Promise<Channel | null> {
  for (const family of FAMILIES) {
    const service = await server.getPrimaryService(family.service).catch(() => null)
    if (!service) continue
    try {
      return { notify: await service.getCharacteristic(family.notify), write: await service.getCharacteristic(family.write) }
    } catch {
      const channel = await guessChannel(service).catch(() => null)
      if (channel) return channel
    }
  }
  return null
}

/** Unos adaptadores solo admiten escribir esperando el recibo y otros solo sin esperarlo. */
export function writeTo(characteristic: BleCharacteristic, bytes: BufferSource): Promise<void> {
  const { properties } = characteristic
  const withReceipt = properties?.write && !properties.writeWithoutResponse
  return characteristic.writeValueWithoutResponse && !withReceipt ? characteristic.writeValueWithoutResponse(bytes) : characteristic.writeValue(bytes)
}
