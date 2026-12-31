import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { commonDevice, fakeAdapter, fakeDevice, kia, leon, shortUuid, type FakeCar } from '../features/obd/fakeCar'
import { useObd } from './useObd'

let device: ReturnType<typeof fakeDevice>

const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator), { bluetooth: { requestDevice: async () => device } }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function plugInto(car: FakeCar, with_ = commonDevice(car)) {
  device = with_
  const { result } = renderHook(() => useObd())
  await act(async () => { void result.current.connect(); await vi.advanceTimersByTimeAsync(200) })
  return result
}

test('con el Kia lee todo lo que sabe dar, incluida la batería', async () => {
  const car = kia()
  const obd = await plugInto(car)
  expect(obd.current).toMatchObject({ connected: true, car: 'searching', data: {} })
  await wait(6_000)
  expect(obd.current).toMatchObject({ car: 'live', error: null, data: { speedKph: 90, rpm: 2000, coolantC: 83, intakeC: 20, batteryVoltage: 14.09 } })
  expect(obd.current.data.fuelPercent).toBeCloseTo(50.2, 1)
  expect(obd.current.data).not.toHaveProperty('oilC')
  expect(car.sent).not.toContain('015C')
})

test('al León le deja el tiempo que necesita sin interrumpirle, y no le pregunta lo que no sabe', async () => {
  const car = leon()
  const obd = await plugInto(car)
  await wait(11_000)
  expect(obd.current).toMatchObject({ connected: true, car: 'searching' })
  expect(car.sent.filter((command) => !command.startsWith('AT'))).toEqual(['0100'])
  await wait(12_000)
  expect(obd.current).toMatchObject({ car: 'live', data: { speedKph: 50, rpm: 800, coolantC: 50, batteryVoltage: 13.8 } })
  expect(car.sent.filter((command) => ['012F', '0142', '015C', '0120'].includes(command))).toEqual([])
})

test('con el contacto quitado lo dice, y empieza a leer solo al ponerlo', async () => {
  const car = { ...leon(), ignition: false }
  const obd = await plugInto(car)
  await wait(13_000)
  expect(obd.current).toMatchObject({ connected: true, car: 'silent', data: {} })
  car.ignition = true
  await wait(20_000)
  expect(obd.current).toMatchObject({ car: 'live', data: { speedKph: 50 } })
  car.ignition = false
  await wait(3_000)
  expect(obd.current.data.speedKph).toBeUndefined()
  await wait(13_000)
  expect(obd.current).toMatchObject({ connected: true, car: 'silent', data: {} })
})

test('borra la velocidad cuando se corta el Bluetooth', async () => {
  const obd = await plugInto(kia())
  await wait(3_000)
  expect(obd.current.data.speedKph).toBe(90)
  await act(async () => { device.dispatchEvent(new Event('gattserverdisconnected')); await vi.advanceTimersByTimeAsync(5_000) })
  expect(obd.current).toMatchObject({ connected: false, data: {} })
})

test('borra la velocidad si el adaptador sigue conectado pero no contesta, y la recupera', async () => {
  const car = kia()
  const obd = await plugInto(car)
  await wait(3_000)
  car.mute = true
  await wait(3_000)
  expect(obd.current).toMatchObject({ connected: true, data: {} })
  expect(obd.current.car).not.toBe('live')
  car.mute = false
  await wait(6_000)
  expect(obd.current).toMatchObject({ car: 'live', data: { speedKph: 90 } })
})

test('desconectar mientras busca y volver a conectar no deja restos de lo anterior', async () => {
  const obd = await plugInto(leon())
  await wait(5_000)
  act(() => obd.current.disconnect())
  expect(obd.current).toMatchObject({ connected: false, connecting: false })
  device = commonDevice(leon())
  await act(async () => { void obd.current.connect(); await vi.advanceTimersByTimeAsync(200) })
  // Aquí vencía la espera de la primera conexión.
  await wait(16_000)
  expect(obd.current).toMatchObject({ connected: true, car: 'live', data: { speedKph: 50 } })
})

test('reconoce un Vgate iCar Pro y una copia que usa otros nombres', async () => {
  const silent = (id: string) => Object.assign(fakeAdapter(kia()), { uuid: shortUuid(id) })
  // El que escucha y el que escribe son distintos: lo escrito en uno se contesta por el otro.
  const pair = (notifyId: string, writeId: string) => {
    const notify = Object.assign(fakeAdapter(kia()), { uuid: shortUuid(notifyId), properties: { notify: true } })
    const write = Object.assign(new EventTarget(), { uuid: shortUuid(writeId), properties: { write: true }, startNotifications: async () => notify, writeValue: notify.writeValue, writeValueWithoutResponse: async () => { throw new Error('No admite escribir sin recibo') } })
    return [notify, write]
  }
  const vgate = await plugInto(kia(), fakeDevice({ [shortUuid('18f0')]: pair('2af0', '2af1') }))
  await wait(3_000)
  expect(vgate.current).toMatchObject({ car: 'live', data: { speedKph: 90 } })
  const copy = await plugInto(kia(), fakeDevice({ [shortUuid('fff0')]: [silent('fff9'), ...pair('fffa', 'fffb')] }))
  await wait(3_000)
  expect(copy.current).toMatchObject({ car: 'live', data: { speedKph: 90 } })
})

test('si no conoce el adaptador lo dice claro y no se queda a medias', async () => {
  const obd = await plugInto(kia(), fakeDevice({ [shortUuid('180f')]: [] }))
  expect(obd.current).toMatchObject({ connected: false, connecting: false })
  expect(obd.current.error).toContain('no reconoce este adaptador')
})
