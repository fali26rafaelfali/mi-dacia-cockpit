import { expect, test } from 'vitest'
import { buildDriveRoute } from './route'
import { carriedStage, formatNavigationDistance, getGuidancePresentation, getNavigationInstruction, getRemainingSeconds, getVoiceGuidance, shouldAnnounceGuidance } from './navigation'

test('describe una rotonda con número de salida y distancia profesional', () => {
  const route = buildDriveRoute([[-5.45, 36.14], [-5.44, 36.145], [-5.43, 36.15]], 'osrm', [
    { distanceM: 300, name: 'Avenida de España', type: 'depart', modifier: 'straight' },
    { distanceM: 200, name: 'A-7', type: 'roundabout', modifier: 'right', exit: 2 },
    { distanceM: 0, name: '', type: 'arrive', modifier: 'straight' },
  ])
  const navigation = getNavigationInstruction(route, 0, 'San Roque')
  expect(navigation.instruction).toBe('En la rotonda, toma la segunda salida hacia A-7')
  expect(navigation.arrow).toBe('⟳')
  expect(navigation.distanceM).toBeGreaterThan(500)
})

test('da una instrucción de voz precisa antes y al entrar en una rotonda', () => {
  const route = buildDriveRoute([[-5.45, 36.14], [-5.44, 36.145], [-5.43, 36.15]], 'osrm', [
    { distanceM: 300, name: 'Avenida de España', type: 'depart', modifier: 'straight' },
    { distanceM: 200, name: 'A-7', type: 'roundabout', modifier: 'right', exit: 2 },
  ])
  const first = getNavigationInstruction(route, 0, 'San Roque')
  const near = getNavigationInstruction(route, first.maneuver!.distanceM - 100, 'San Roque')
  const now = getNavigationInstruction(route, first.maneuver!.distanceM - 20, 'San Roque')

  expect(getVoiceGuidance(near, 'Avenida de España')).toEqual({
    stage: 'near',
    message: 'En 100 metros, entra en la rotonda y toma la segunda salida hacia A-7',
    recorded: 'En 100 metros, entra en la rotonda y toma la segunda salida',
  })
  expect(getVoiceGuidance(now, 'Avenida de España')).toEqual({
    stage: 'now',
    message: 'En la rotonda, toma la segunda salida hacia A-7',
    recorded: 'En la rotonda, toma la segunda salida',
  })
})

test('no habla de nuevo mientras está saliendo de la rotonda', () => {
  const route = buildDriveRoute([[-5.45, 36.14], [-5.44, 36.145], [-5.43, 36.15]], 'osrm', [
    { distanceM: 100, name: 'Avenida de España', type: 'depart', modifier: 'straight' },
    { distanceM: 60, name: 'A-7', type: 'exit roundabout', modifier: 'right' },
  ])
  const navigation = getNavigationInstruction(route, 0, 'San Roque')
  expect(getVoiceGuidance(navigation, 'Rotonda')).toBeNull()
})

test('formatea metros y kilómetros para lectura rápida', () => {
  expect(formatNavigationDistance(497)).toBe('500 metros')
  expect(formatNavigationDistance(1_000)).toBe('1 kilómetro')
  expect(formatNavigationDistance(1_240)).toBe('1,2 kilómetros')
})

test('mantiene recto cuando el giro está lejos y muestra el giro a 100 metros', () => {
  const route = buildDriveRoute([[-5.45, 36.14], [-5.44, 36.145], [-5.43, 36.15]], 'osrm', [
    { distanceM: 900, name: 'Calle Real', type: 'depart', modifier: 'straight' },
    { distanceM: 100, name: 'Calle Sol', type: 'turn', modifier: 'left' },
  ])
  const far = getNavigationInstruction(route, 0, 'Destino')
  expect(getGuidancePresentation(far, 'Calle Real', 'Destino')).toMatchObject({ instruction: 'Continúa recto por Calle Real', arrow: '↑', approachingTurn: false })
  const close = getNavigationInstruction(route, far.maneuver!.distanceM - 100, 'Destino')
  expect(getGuidancePresentation(close, 'Calle Real', 'Destino')).toMatchObject({ instruction: 'Gira a la izquierda hacia Calle Sol', arrow: '←', approachingTurn: true })
})


test('usa la distancia actual y adelanta el aviso a velocidad alta', () => {
  const route = buildDriveRoute([[-5.45, 36.14], [-5.43, 36.15]], 'osrm', [
    { distanceM: 900, name: 'A-7', type: 'depart', modifier: 'straight' },
    { distanceM: 100, name: 'Calle Sol', type: 'turn', modifier: 'left' },
  ])
  const turn = route.maneuvers[0].distanceM
  const close = getNavigationInstruction(route, turn - 60, 'Destino')
  expect(getVoiceGuidance(close, 'A-7', 20)?.message).toBe('En 60 metros, gira a la izquierda hacia Calle Sol')
  const highway = getNavigationInstruction(route, turn - 300, 'Destino')
  expect(getVoiceGuidance(highway, 'A-7', 100)?.stage).toBe('near')
  expect(getVoiceGuidance(highway, 'A-7', 30)?.stage).toBe('far')
  // Lo grabado no dice calles y redondea a la distancia más cercana que hay.
  expect(getVoiceGuidance(close, 'A-7', 20)?.recorded).toBe('En 50 metros, gira a la izquierda')
  expect(getVoiceGuidance(highway, 'A-7', 30)?.recorded).toBe('Continúa 300 metros por esta vía')
})

test('no repite ni retrocede a avisos anteriores cuando oscila el GPS', () => {
  expect(shouldAnnounceGuidance(undefined, 'near')).toBe(true)
  expect(shouldAnnounceGuidance('near', 'near')).toBe(false)
  expect(shouldAnnounceGuidance('near', 'far')).toBe(false)
  expect(shouldAnnounceGuidance('near', 'now')).toBe(true)
  expect(shouldAnnounceGuidance('now', 'near')).toBe(false)
})

test('al cambiar de ruta solo calla el giro que acaba de decir', () => {
  const turn = { distanceM: 30, coordinate: [-5.35, 36.17] as const, type: 'turn', modifier: 'left', roadName: 'Calle Sol' }
  const last = { maneuver: turn, stage: 'now' as const, atMs: 100_000 }
  // Misma esquina, aunque en la ruta nueva quede a otra distancia de la salida.
  expect(carriedStage(last, { ...turn, distanceM: 12 }, 'now', 105_000)).toBe('now')
  expect(carriedStage(last, turn, 'near', 105_000)).toBe('now')
  expect(carriedStage({ ...last, stage: 'near' }, turn, 'now', 105_000)).toBe('near')
  expect(carriedStage(null, turn, 'now', 105_000)).toBeUndefined()
  expect(carriedStage(last, { ...turn, modifier: 'right' }, 'now', 105_000)).toBeUndefined()
  expect(carriedStage(last, { ...turn, roadName: 'Calle Luna' }, 'now', 105_000)).toBeUndefined()
  expect(carriedStage(last, { ...turn, coordinate: [-5.351, 36.17] }, 'now', 105_000)).toBeUndefined()
  // Se lo pasó y vuelve a él: hay que decirlo otra vez.
  expect(carriedStage(last, turn, 'far', 105_000)).toBeUndefined()
  expect(carriedStage(last, turn, 'now', 131_000)).toBeUndefined()
})

test('calcula el tiempo restante con los tiempos del servicio de rutas', () => {
  const route = buildDriveRoute([[-5.45, 36.14], [-5.43, 36.15]], 'osrm', [
    { distanceM: 500, durationS: 100, name: 'Calle Real', type: 'depart', modifier: 'straight' },
    { distanceM: 500, durationS: 20, name: 'A-7', type: 'turn', modifier: 'left' },
    { distanceM: 0, durationS: 0, name: '', type: 'arrive', modifier: 'straight' },
  ])
  expect(getRemainingSeconds(route, 0)).toBeCloseTo(120)
  expect(getRemainingSeconds(route, route.distanceM / 4)).toBeCloseTo(70)
  expect(getRemainingSeconds(route, route.distanceM / 2)).toBeCloseTo(20)
  expect(getRemainingSeconds(route, route.distanceM)).toBe(0)
})

test('no inventa un tiempo restante si el servicio no lo da', () => {
  const route = buildDriveRoute([[-5.45, 36.14], [-5.43, 36.15]], 'fallback')
  expect(getRemainingSeconds(route, 0)).toBeNull()
})

test('en una calle sin nombre indica el destino con una frase correcta', () => {
  const route = buildDriveRoute([[-5.45, 36.14], [-5.44, 36.145], [-5.43, 36.15]], 'osrm', [
    { distanceM: 900, name: '', type: 'depart', modifier: 'straight' },
    { distanceM: 100, name: 'Calle Sol', type: 'turn', modifier: 'left' },
  ])
  const far = getNavigationInstruction(route, 0, 'San Roque')
  expect(getGuidancePresentation(far, '', 'San Roque').instruction).toBe('Continúa recto hacia San Roque')
})
