import { afterEach, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useDictation } from './useDictation'

afterEach(() => vi.unstubAllGlobals())

class FakeRecognition {
  static last: FakeRecognition
  lang = ''
  onresult: ((event: unknown) => void) | null = null
  onerror: ((event: { error: string }) => void) | null = null
  onend: (() => void) | null = null
  start = vi.fn()
  stop = vi.fn(() => this.onend?.())
  abort = vi.fn(() => this.onend?.())
  constructor() { FakeRecognition.last = this }
  hear(...parts: string[]) { this.onresult?.({ results: parts.map((transcript) => ({ 0: { transcript }, isFinal: false })) }) }
}

test('enseña lo que va oyendo y entrega la frase al terminar, una vez', () => {
  vi.stubGlobal('webkitSpeechRecognition', FakeRecognition)
  const heard = vi.fn()
  const { result } = renderHook(() => useDictation(heard))
  expect(result.current).toMatchObject({ supported: true, listening: false })
  act(() => result.current.start())
  expect(FakeRecognition.last.lang).toBe('es-ES')
  expect(result.current.listening).toBe(true)
  act(() => FakeRecognition.last.hear('llévame a'))
  expect(result.current.partial).toBe('llévame a')
  expect(heard).not.toHaveBeenCalled()
  act(() => FakeRecognition.last.hear('llévame a', 'Estepona'))
  act(() => FakeRecognition.last.onend!())
  expect(heard.mock.calls).toEqual([['llévame a Estepona']])
  expect(result.current).toMatchObject({ listening: false, partial: '', problem: '' })
})

test('explica los fallos y el silencio, y permite volver a intentarlo', () => {
  vi.stubGlobal('webkitSpeechRecognition', FakeRecognition)
  const heard = vi.fn()
  const { result } = renderHook(() => useDictation(heard))
  act(() => result.current.start())
  act(() => { FakeRecognition.last.onerror!({ error: 'not-allowed' }); FakeRecognition.last.onend!() })
  expect(result.current.problem).toContain('permisos')
  act(() => result.current.start())
  expect(result.current.problem).toBe('')
  act(() => FakeRecognition.last.onend!())
  expect(result.current.problem).toContain('No se ha oído nada')
  expect(heard).not.toHaveBeenCalled()
})

test('al cerrar la ventana se cierra el micrófono y no se busca nada', () => {
  vi.stubGlobal('webkitSpeechRecognition', FakeRecognition)
  const heard = vi.fn()
  const { result, unmount } = renderHook(() => useDictation(heard))
  act(() => result.current.start())
  act(() => FakeRecognition.last.hear('Estepona'))
  unmount()
  expect(FakeRecognition.last.abort).toHaveBeenCalled()
  expect(heard).not.toHaveBeenCalled()
})

test('sin reconocimiento en el navegador lo dice y no hace nada', () => {
  const { result } = renderHook(() => useDictation(vi.fn()))
  expect(result.current.supported).toBe(false)
  act(() => result.current.start())
  expect(result.current.listening).toBe(false)
})
