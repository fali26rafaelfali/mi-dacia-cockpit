import { expect, test } from 'vitest'
import { fitName, imageSize, PLATE_HEIGHT, plateWidth, shade } from './businessIcons'

/** Cada letra mide lo mismo: seis décimas de su tamaño. */
const measure = (text: string, fontPx: number) => text.length * fontPx * .6

test('un nombre corto va en una línea y uno largo se parte en dos parejas', () => {
  expect(fitName('Bar Sol', measure)).toEqual({ lines: ['Bar Sol'], widthPx: 63 })
  expect(fitName('Panificadora', measure).lines).toEqual(['Panificadora'])
  expect(fitName('Ferretería Sol', measure).lines).toEqual(['Ferretería', 'Sol'])
  expect(fitName('Restaurante La Encina', measure).lines).toEqual(['Restaurante', 'La Encina'])
})

test('lo que no cabe ni en dos líneas se corta con puntos suspensivos', () => {
  const { lines, widthPx } = fitName('Centro de Atención Integral del Automóvil de la Comarca', measure)
  expect(lines).toHaveLength(2)
  expect(lines[0]).toBe('Centro de')
  expect(lines[1].endsWith('…')).toBe(true)
  expect(widthPx).toBeLessThanOrEqual(124)
  expect(fitName('Supercalifragilisticoespialidoso', measure).lines).toEqual(['Supercalifragil…'])
})

test('la placa mide lo que su nombre, y con poste es más alta', () => {
  const text = fitName('Bar Sol', measure)
  expect(plateWidth(text)).toBe(PLATE_HEIGHT + 63 + 18)
  const heights = [false, true].map((tall) => imageSize(text, tall).height)
  expect(heights[1] - heights[0]).toBe(48)
})

test('aclara y oscurece sin cambiar de color', () => {
  expect(shade('#808080', .5)).toBe('#c0c0c0')
  expect(shade('#808080', -.5)).toBe('#404040')
})
