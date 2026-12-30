import { afterEach, expect, test, vi } from 'vitest'
import { detailsQuery, loadDetails, readDetails, readHours, readPhones } from './businessDetails'

const place = (id: number, name = 'Taller Sol') => ({ id, name, coordinate: [10, 40] as const })

afterEach(() => { vi.unstubAllGlobals() })

test('traduce los horarios que entiende', () => {
  const lines = (text: string) => readHours(text).lines
  expect(lines('24/7')).toEqual(['Todos los días, las 24 horas'])
  expect(lines('Mo-Fr 09:00-14:00,17:00-20:30; Sa 10:00-14:00; Su,PH off')).toEqual(['Lun a vie: 9:00–14:00 y 17:00–20:30', 'Sáb: 10:00–14:00', 'Dom y festivos: cerrado'])
  expect(lines('Mo,We,Fr 10:00-13:00')).toEqual(['Lun, mié y vie: 10:00–13:00'])
  expect(lines('Mo-Fr 09:00-14:00, Sa 10:00-14:00')).toEqual(['Lun a vie: 9:00–14:00', 'Sáb: 10:00–14:00'])
  expect(lines('Jun-Sep: Mo-Su 10:00-22:00')).toEqual(['Jun a sep, todos los días: 10:00–22:00'])
  expect(lines('08:00-22:00')).toEqual(['Todos los días: 8:00–22:00'])
  expect(lines('')).toEqual([])
})

test('lo que no entiende del todo lo deja tal cual, sin traducir a medias', () => {
  for (const text of ['Mo-Fr 09:00-14:00; "previa cita"', 'Mo-Fr sunrise-sunset', 'Mo-Fr 09:00+', 'Lunes a viernes de 9 a 14', 'Mo[1] 10:00-12:00']) {
    expect(readHours(text)).toEqual({ lines: [text], raw: true })
  }
})

test('junta los teléfonos sin repetir y descarta lo que no lo es', () => {
  expect(readPhones({ phone: '+34 900 000 111; 900 000 112', 'contact:phone': '900000111' })).toEqual(['+34 900 000 111', '900 000 112'])
  expect(readPhones({ phone: 'llamar al timbre' })).toEqual([])
})

test('pregunta por el elemento exacto y por su nombre, sin que unas comillas rompan la consulta', () => {
  expect(detailsQuery(place(1234502, 'Bar "La Ola"'))).toBe('[out:json][timeout:8];(way(123450);nwr(around:60,40.000000,10.000000)["name"="Bar \\"La Ola\\""];);out tags 6;')
})

test('se queda con el elemento tocado, y si ya no es ese, con el del mismo nombre', () => {
  const other = { type: 'node', id: 9, tags: { name: 'Taller Sol', phone: '900 000 999' } }
  expect(readDetails([other, { type: 'node', id: 5, tags: { name: 'Taller Sol', phone: '900 000 555' } }], place(51)).phones).toEqual(['900 000 555'])
  expect(readDetails([{ type: 'node', id: 5, tags: { name: 'Otra cosa', phone: '900 000 555' } }, other], place(51)).phones).toEqual(['900 000 999'])
  expect(readDetails([], place(51))).toEqual({ hours: [], rawHours: false, phones: [] })
})

test('pregunta una sola vez por cada negocio y no se queda con un fallo', async () => {
  let broken = true
  const fetching = vi.fn(async () => broken ? new Response('', { status: 504 }) : new Response(JSON.stringify({ elements: [{ type: 'node', id: 7, tags: { name: 'Taller Sol', opening_hours: '24/7' } }] })))
  vi.stubGlobal('fetch', fetching)
  const signal = new AbortController().signal
  await expect(loadDetails(place(71), signal)).rejects.toThrow('504')
  broken = false
  expect((await loadDetails(place(71), signal)).hours).toEqual(['Todos los días, las 24 horas'])
  await loadDetails(place(71), signal)
  expect(fetching).toHaveBeenCalledTimes(2)
})

test('una respuesta cortada por tiempo no es «no hay datos»', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ elements: [], remark: 'runtime error: Query timed out' }))))
  await expect(loadDetails(place(81), new AbortController().signal)).rejects.toThrow('timed out')
})
