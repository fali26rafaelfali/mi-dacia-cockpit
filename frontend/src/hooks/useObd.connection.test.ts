import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useObd } from './useObd'

let mute: boolean
let device: EventTarget & { gatt?: unknown }

beforeEach(() => {
  vi.useFakeTimers()
  mute = false
  const characteristic = Object.assign(new EventTarget(), {
    value: undefined as DataView | undefined,
    startNotifications: async () => characteristic,
    writeValue: async (bytes: BufferSource) => {
      if (mute) return
      const command = new TextDecoder().decode(bytes as Uint8Array).trim()
      const reply = command === '010D' ? '410D5A' : command.startsWith('AT') ? 'OK' : 'NO DATA'
      window.setTimeout(() => {
        characteristic.value = new DataView(new TextEncoder().encode(`${reply}\r>`).buffer)
        characteristic.dispatchEvent(new Event('characteristicvaluechanged'))
      }, 10)
    },
  })
  const server = {
    connected: true,
    connect: async () => server,
    getPrimaryService: async () => ({ getCharacteristic: async () => characteristic }),
    disconnect: () => undefined,
  }
  device = Object.assign(new EventTarget(), { name: 'OBD de prueba', gatt: server })
  vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator), { bluetooth: { requestDevice: async () => device } }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

async function connected() {
  const hook = renderHook(() => useObd())
  await act(async () => { void hook.result.current.connect(); await vi.advanceTimersByTimeAsync(3_000) })
  expect(hook.result.current.connected).toBe(true)
  expect(hook.result.current.data.speedKph).toBe(90)
  return hook
}

test('borra la velocidad cuando se corta el Bluetooth', async () => {
  const { result } = await connected()
  await act(async () => { device.dispatchEvent(new Event('gattserverdisconnected')); await vi.advanceTimersByTimeAsync(5_000) })
  expect(result.current.connected).toBe(false)
  expect(result.current.data).toEqual({})
})

test('borra la velocidad si el adaptador sigue conectado pero no contesta, y la recupera', async () => {
  const { result } = await connected()
  mute = true
  await act(async () => { await vi.advanceTimersByTimeAsync(3_000) })
  expect(result.current.data.speedKph).toBeUndefined()
  mute = false
  await act(async () => { await vi.advanceTimersByTimeAsync(6_000) })
  expect(result.current.data.speedKph).toBe(90)
})
