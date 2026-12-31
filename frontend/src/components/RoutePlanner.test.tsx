import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { RoutePlanner } from './RoutePlanner'

const page = { title: 'Basílica de San Inventado (Pueblo)', description: 'iglesia de Burgos', coordinates: [{ lat: 42.3, lon: -3.7, globe: 'earth' }] }

/** Lo que contesta OpenStreetMap (null: no responde) y lo que sabe Wikipedia. */
function open(mapped: object[] | null, pages: object[]) {
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.startsWith('/geocode')) return mapped ? new Response(JSON.stringify(mapped)) : new Response('', { status: 502 })
    return new Response(JSON.stringify(url.startsWith('https://es.wikipedia.org') ? { query: { pages } } : []))
  })
  const onPlacesChange = vi.fn(() => true)
  render(<RoutePlanner places={{ home: null, work: null, recent: [] }} onPlacesChange={onPlacesChange} lastKnown={null} near={[-5.35, 36.17]} onGoFromHere={vi.fn()} onRoute={vi.fn()} onStop={vi.fn()} onRemoveStop={vi.fn()} onClose={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: /^Casa/ }))
  return onPlacesChange
}
const search = (query: string) => {
  fireEvent.change(screen.getByLabelText('Buscar dirección'), { target: { value: query } })
  fireEvent.click(screen.getByRole('button', { name: 'Buscar' }))
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

test('lo que el mapa no conoce por ese nombre se busca en otro sitio, avisando de que es solo parecido', async () => {
  const saved = open([], [page])
  search('Basílica de San Otro y San Inventado')
  const place = await screen.findByRole('button', { name: /Basílica de San Inventado/ }, { timeout: 3_000 })
  expect(screen.getByRole('status').textContent).toMatch(/^Con ese nombre exacto no aparece/)
  fireEvent.click(place)
  expect(saved).toHaveBeenCalledWith(expect.objectContaining({ home: expect.objectContaining({ label: 'Basílica de San Inventado', coordinate: [-3.7, 42.3] }) }))
})

test('si el mapa no responde vale el refuerzo, y si tampoco sabe nada se dice que ha fallado', async () => {
  open(null, [page])
  search('Basílica San Inventado')
  await screen.findByRole('button', { name: /Basílica de San Inventado/ }, { timeout: 3_000 })
  expect(screen.getByRole('status').textContent).toMatch(/^1 resultado/)
  search('Ermita Desconocida')
  expect((await screen.findByRole('alert', {}, { timeout: 3_000 })).textContent).toMatch(/^No se ha podido buscar/)
})
