import { expect, test } from 'vitest'
import { FAST, SLOW, adapterVoltage, readValue, supportedPids } from '../features/obd/readings'

const reading = (pid: number) => [...FAST, ...SLOW].find((one) => one.pid === pid)!

test('interpreta respuestas ELM327 con espacios y saltos de línea', () => {
  expect(readValue(reading(0x0c), '41 0C 1A F8\r\n>')).toBe(1726)
  expect(readValue(reading(0x0d), 'SEARCHING...\r41 0D 3C\r>')).toBe(60)
  expect(readValue(reading(0x0d), 'SEARCHING...410D3C')).toBe(60)
  expect(readValue(reading(0x0d), 'BUS INIT: OK\r410D3C')).toBe(60)
  expect(readValue(reading(0x05), '\0\r41057B\r41057C')).toBe(83)
})

test('lo que no es una respuesta entera a esa pregunta no vale', () => {
  for (const response of ['NO DATA\r>', 'UNABLE TO CONNECT', 'STOPPED', '?', '', 'CAN ERROR', '4105']) expect(readValue(reading(0x05), response)).toBeUndefined()
  // Solo ha llegado la mitad de las revoluciones.
  expect(readValue(reading(0x0c), '410C1A')).toBeUndefined()
  // La respuesta atrasada de otra pregunta lleva dentro los mismos números.
  expect(readValue(reading(0x05), '410C410530')).toBeUndefined()
})

test('entiende qué datos sabe dar el coche, conteste una centralita o dos', () => {
  const leon = supportedPids('BUS INIT: OK\r4100BE3EB810', 0)
  expect([0x04, 0x05, 0x0c, 0x0d, 0x0f, 0x11].every((pid) => leon.has(pid))).toBe(true)
  expect(leon.has(0x20)).toBe(false)
  const both = supportedPids('410080000000\r410000000001', 0)
  expect([...both]).toEqual([0x01, 0x20])
  expect([...supportedPids('412000020001', 0x20)]).toEqual([0x2f, 0x40])
  expect(supportedPids('NO DATA', 0).size).toBe(0)
})

test('la tensión que mide el adaptador solo vale si es de una batería de coche', () => {
  expect(adapterVoltage('12.4V')).toBe(12.4)
  expect(adapterVoltage('14.1')).toBe(14.1)
  for (const response of ['0.0V', '?', 'ELM327 v1.5', '']) expect(adapterVoltage(response)).toBeUndefined()
})
