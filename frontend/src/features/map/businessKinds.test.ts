import { expect, test } from 'vitest'
import { GLYPHS } from './businessIcons'
import { businessKind, businessName } from './businessKinds'

test('cada negocio con su nombre en español y lo del conductor primero', () => {
  expect(businessKind('fuel', 'fuel')).toMatchObject({ label: 'Gasolinera', glyph: 'pump', tier: 1 })
  expect(businessKind('fuel', 'charging_station')).toMatchObject({ label: 'Punto de recarga eléctrica', group: 'charging' })
  expect(businessKind('hospital', 'clinic')).toMatchObject({ label: 'Centro médico', group: 'hospital' })
  expect(businessKind('shop', 'car_repair')).toMatchObject({ label: 'Taller mecánico', tier: 1 })
  expect(businessKind('shop', 'hairdresser')).toMatchObject({ label: 'Peluquería', tier: 3 })
  expect(businessKind('bus', 'bus_stop')).toMatchObject({ tier: 4 })
  const weight = (subclass: string) => businessKind('', subclass)!.weight
  expect(weight('fuel')).toBeGreaterThan(weight('restaurant'))
  expect(weight('pharmacy')).toBeGreaterThan(weight('hotel'))
})

test('un tipo que no se conoce tira del grupo, y lo que no es un sitio no sale', () => {
  expect(businessKind('shop', 'candles')).toMatchObject({ label: 'Tienda' })
  expect(businessKind('office', 'insurance')).toMatchObject({ label: 'Oficina', tier: 4 })
  for (const [tileClass, subclass] of [['gate', 'gate'], ['swimming', 'swimming_pool'], ['waste_basket', 'waste_basket'], ['garden', 'garden'], [undefined, undefined]]) {
    expect(businessKind(tileClass, subclass)).toBeNull()
  }
})

test('sin nombre solo sale lo que se entiende sin él', () => {
  expect(businessName(businessKind('fuel', 'fuel')!, undefined, null)).toBe('Gasolinera')
  expect(businessName(businessKind('parking', 'parking')!, undefined)).toBeNull()
  expect(businessName(businessKind('shop', 'bakery')!, '  ', 'Horno Sol ')).toBe('Horno Sol')
})

test('todos los dibujos existen y el blanco se lee sobre el color de la chapa', () => {
  const light = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((at) => { const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255; return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4 })
    return .2126 * r + .7152 * g + .0722 * b
  }
  for (const subclass of ['fuel', 'charging_station', 'parking', 'pharmacy', 'hospital', 'car_repair', 'car', 'supermarket', 'convenience', 'clothes', 'restaurant', 'cafe', 'hotel', 'bank', 'school', 'museum', 'sports_centre', 'station', 'police', 'townhall', 'park', 'cemetery', 'fire_station']) {
    const kind = businessKind('', subclass)!
    expect(GLYPHS[kind.glyph].length, subclass).toBeGreaterThan(0)
    expect(1.05 / (light(kind.colour) + .05), subclass).toBeGreaterThan(4)
  }
})
