import { afterEach, expect, test, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { selectNavigationVoice, useSpeech } from './useSpeech'

afterEach(() => vi.unstubAllGlobals())

test('prefiere una voz natural española si está disponible', () => {
  const voices = [
    { name: 'English Natural', lang: 'en-US', default: true },
    { name: 'Español', lang: 'es-ES' },
    { name: 'Google español', lang: 'es-ES' },
  ] as SpeechSynthesisVoice[]
  expect(selectNavigationVoice(voices, 'es-ES')?.name).toBe('Google español')
  expect(selectNavigationVoice([], 'es-ES')).toBeUndefined()
})

/** Una grabación con una sola frase y un reproductor de mentira. */
function stubRecording(canPlay = true) {
  const players: { src: string; onended?: () => void; paused: boolean }[] = []
  vi.stubGlobal('fetch', async (url: string) => url.endsWith('.json')
    ? Response.json({ type: 'audio/ogg', phrases: { 'Ahora, gira a la derecha': [0, 4] } })
    : new Response('sonido'))
  vi.stubGlobal('Audio', class {
    paused = false
    onended?: () => void
    src: string
    constructor(src: string) { this.src = src; players.push(this) }
    play() { return canPlay ? Promise.resolve() : Promise.reject(new Error('no se puede')) }
    pause() { this.paused = true }
  })
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:voz', revokeObjectURL: vi.fn() })
  const synthesis = { speaking: false, pending: false, cancel: vi.fn(), speak: vi.fn(), getVoices: () => [] }
  vi.stubGlobal('speechSynthesis', synthesis)
  vi.stubGlobal('SpeechSynthesisUtterance', class { text: string; constructor(text: string) { this.text = text } })
  return { players, synthesis }
}

test('dice la frase grabada, y la voz de la tablet solo lo que no está grabado', async () => {
  const { players, synthesis } = stubRecording()
  const { result } = renderHook(() => useSpeech('es-ES', true))
  await waitFor(() => expect(result.current.recordedVoice).not.toBeNull())
  act(() => { expect(result.current.speak('Ahora, gira a la derecha hacia Calle Sol', true, 'Ahora, gira a la derecha')).toBe(true) })
  expect(players).toHaveLength(1)
  expect(synthesis.speak).not.toHaveBeenCalled()
  // Mientras suena el giro, un aviso secundario se calla.
  act(() => { expect(result.current.speak('Circulas por Cuenca', false)).toBe(false) })
  players[0].onended!()
  act(() => { expect(result.current.speak('Circulas por Cuenca', false)).toBe(true) })
  expect(synthesis.speak.mock.calls.map(([{ text }]) => text)).toEqual(['Circulas por Cuenca'])
  // Un giro nuevo corta el que estuviera sonando.
  act(() => { result.current.speak('Ahora, gira a la derecha'); result.current.speak('Ahora, gira a la derecha') })
  expect(players.map(({ paused }) => paused)).toEqual([false, true, false])
  act(() => result.current.stopSpeaking())
  expect(players[2].paused).toBe(true)
})

test('si la grabación no se puede reproducir, el giro lo dice la voz de la tablet', async () => {
  const { synthesis } = stubRecording(false)
  const { result } = renderHook(() => useSpeech('es-ES', true))
  await waitFor(() => expect(result.current.recordedVoice).not.toBeNull())
  act(() => { result.current.speak('Ahora, gira a la derecha hacia Calle Sol', true, 'Ahora, gira a la derecha') })
  await waitFor(() => expect(synthesis.speak.mock.calls.map(([{ text }]) => text)).toEqual(['Ahora, gira a la derecha hacia Calle Sol']))
})

test('con la voz natural quitada habla siempre la de la tablet', async () => {
  const { players, synthesis } = stubRecording()
  const { result } = renderHook(() => useSpeech('es-ES', false))
  await waitFor(() => expect(result.current.recordedVoice).not.toBeNull())
  act(() => { result.current.speak('Ahora, gira a la derecha') })
  expect(players).toHaveLength(0)
  expect(synthesis.speak).toHaveBeenCalledTimes(1)
})

test('no encola localidades durante un giro y permite detener los avisos', () => {
  const synthesis = { speaking: true, pending: false, cancel: vi.fn(), speak: vi.fn(), getVoices: () => [] }
  vi.stubGlobal('speechSynthesis', synthesis)
  vi.stubGlobal('SpeechSynthesisUtterance', class { text: string; constructor(text: string) { this.text = text } })
  const { result } = renderHook(() => useSpeech())
  act(() => { expect(result.current.speak('Circulas por San Roque', false)).toBe(false) })
  expect(synthesis.speak).not.toHaveBeenCalled()
  act(() => { expect(result.current.speak('Ahora, gira a la derecha')).toBe(true) })
  expect(synthesis.cancel).toHaveBeenCalledTimes(1)
  expect(synthesis.speak).toHaveBeenCalledTimes(1)
  act(() => result.current.stopSpeaking())
  expect(synthesis.cancel).toHaveBeenCalledTimes(2)
})

