import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useWakeLock } from './useWakeLock'

type FakeLock = EventTarget & { released: boolean; release: () => Promise<void> }
let locks: FakeLock[]
let deny: boolean

beforeEach(() => {
  locks = []
  deny = false
  const request = async () => {
    if (deny) throw new DOMException('no', 'NotAllowedError')
    const lock: FakeLock = Object.assign(new EventTarget(), {
      released: false,
      release: async () => { lock.released = true; lock.dispatchEvent(new Event('release')) },
    })
    locks.push(lock)
    return lock
  }
  vi.stubGlobal('navigator', Object.assign(Object.create(window.navigator), { wakeLock: { request } }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const settle = (action: () => unknown = () => undefined) => act(async () => { await action() })

test('lo pide al abrir y otra vez al volver a la app', async () => {
  const { result } = renderHook(() => useWakeLock(true))
  await settle()
  expect(result.current.active).toBe(true)
  await settle(() => locks[0].release())
  expect(result.current.active).toBe(false)
  await settle(() => document.dispatchEvent(new Event('visibilitychange')))
  expect(result.current.active).toBe(true)
  expect(locks).toHaveLength(2)
})

test('no dice que está activo si el navegador lo deniega, y reintenta al tocar', async () => {
  deny = true
  const { result } = renderHook(() => useWakeLock(true))
  await settle()
  expect(result.current.active).toBe(false)
  deny = false
  await settle(() => document.dispatchEvent(new Event('pointerdown')))
  expect(result.current.active).toBe(true)
})

test('lo suelta al desactivarlo', async () => {
  const { result, rerender } = renderHook(({ on }) => useWakeLock(on), { initialProps: { on: true } })
  await settle()
  rerender({ on: false })
  await settle()
  expect(locks[0].released).toBe(true)
  expect(result.current.active).toBe(false)
})
