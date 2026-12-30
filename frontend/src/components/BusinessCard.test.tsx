import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { KnownPosition } from '../core/emergency'
import { businessKind } from '../features/map/businessKinds'
import { BusinessCard } from './BusinessCard'

let nextId = 1_000
const HERE: KnownPosition = { latitude: 40, longitude: 10, accuracyM: 5, timestamp: 0 }
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const show = (change: Partial<Parameters<typeof BusinessCard>[0]> = {}) => {
  const props = {
    business: { id: nextId += 10, name: 'Farmacia Sol', kind: businessKind('pharmacy', 'pharmacy')!, coordinate: [10, 40.01] as const },
    from: [10, 40] as const, lastKnown: { ...HERE, timestamp: Date.now() }, onGo: vi.fn(async () => undefined), onClose: vi.fn(), ...change,
  }
  return { ...props, ...render(<BusinessCard {...props} />) }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ elements: [{ tags: { name: 'Farmacia Sol', opening_hours: 'Mo-Fr 09:00-14:00', phone: '900 000 111' } }] }))))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('dice qué es, a qué distancia en línea recta, y su horario y teléfono', async () => {
  show()
  expect(screen.getByRole('dialog', { name: 'Farmacia Sol' })).toBe(document.activeElement)
  expect(screen.getByText('Farmacia')).toBeTruthy()
  expect(screen.getByText('A 1,1 km en línea recta')).toBeTruthy()
  expect(screen.getByText('Buscando horario y teléfono…')).toBeTruthy()
  await wait(0)
  expect(screen.getByText(/^Lun a vie/).textContent!.replaceAll('\u2060', '')).toBe('Lun a vie: 9:00–14:00')
  expect(screen.getByRole('link').getAttribute('href')).toBe('tel:900000111')
})

test('si la consulta falla, la tarjeta sigue valiendo', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('sin red') }))
  const { onGo } = show()
  await wait(0)
  expect(screen.getByText('No se ha podido consultar el horario ni el teléfono.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cómo llegar' }))
  await wait(0)
  expect(onGo).toHaveBeenCalledOnce()
})

test('sin saber dónde está el coche no inventa la distancia', () => {
  show({ from: null })
  expect(screen.queryByText(/en línea recta/)).toBeNull()
})

test('«Cómo llegar» sale de la posición del coche y al tener la ruta se cierra', async () => {
  const { onGo, onClose } = show()
  fireEvent.click(screen.getByRole('button', { name: 'Cómo llegar' }))
  await wait(0)
  expect(onGo).toHaveBeenCalledWith([10, 40], { label: 'Farmacia Sol', address: 'Farmacia', coordinate: [10, 40.01] })
  expect(onClose).toHaveBeenCalledOnce()
})

test('un fallo al calcular la ruta se explica y se puede volver a intentar', async () => {
  const { onClose } = show({ onGo: vi.fn(async () => { throw new TypeError('sin red') }) })
  fireEvent.click(screen.getByRole('button', { name: 'Cómo llegar' }))
  await wait(0)
  expect(screen.getByRole('alert').textContent).toContain('No se pudo calcular la ruta')
  expect((screen.getByRole('button', { name: 'Cómo llegar' }) as HTMLButtonElement).disabled).toBe(false)
  expect(onClose).not.toHaveBeenCalled()
})

test('se cierra sola a los segundos, pero no mientras se usa ni mientras busca la ruta', async () => {
  const { onClose } = show()
  await wait(11_000)
  fireEvent.pointerDown(screen.getByRole('dialog'))
  await wait(11_000)
  expect(onClose).not.toHaveBeenCalled()
  await wait(2_000)
  expect(onClose).toHaveBeenCalledOnce()
  cleanup()
  const slow = show({ onGo: () => new Promise<void>(() => undefined) })
  fireEvent.click(screen.getByRole('button', { name: 'Cómo llegar' }))
  await wait(60_000)
  expect(slow.onClose).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Calculando ruta…' })).toBeTruthy()
})

test('se cierra con Escape y con su botón, y el foco vuelve a donde estaba', () => {
  const before = document.body.appendChild(document.createElement('button'))
  before.focus()
  const { onClose, unmount } = show()
  fireEvent.keyDown(window, { key: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
  expect(onClose).toHaveBeenCalledTimes(2)
  unmount()
  expect(document.activeElement).toBe(before)
  before.remove()
})
