import { expect, test } from 'vitest'
import { CAR_IDS, CARS } from './cars'

const files = Object.keys(import.meta.glob('/public/*.webp')).map((path) => path.split('/').pop())

test.each(CAR_IDS)('el %s tiene todas sus imágenes y cabe girado en su recuadro', (id) => {
  const { images: { views, ...others }, lengthM, frameM } = CARS[id]
  const sheets = ['3d', 'near', 'height'].flatMap((sheet) => [`${views}-${sheet}`, `${views}-${sheet}-paisaje`])
  for (const name of [...sheets, ...Object.values(others)]) expect(files).toContain(`${name}.webp`)
  // En diagonal, con 1,85 m de ancho.
  expect(Math.hypot(lengthM, 1.85)).toBeLessThan(frameM)
})
