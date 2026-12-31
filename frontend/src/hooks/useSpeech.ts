import { useCallback, useEffect, useRef, useState } from 'react'
import { loadRecordedVoice, type RecordedVoice } from '../features/voice/recordedVoice'

export function selectNavigationVoice(voices: SpeechSynthesisVoice[], language: string): SpeechSynthesisVoice | undefined {
  const lang = language.toLowerCase()
  return voices.filter((voice) => voice.lang.toLowerCase().split('-')[0] === lang.split('-')[0])
    .sort((a, b) => {
      const score = (voice: SpeechSynthesisVoice) =>
        (/\b(pablo|jorge|diego|alvaro|álvaro|andres|andrés|carlos|male|masculin[oa])\b/i.test(voice.name) ? 1000 : 0) +
        (voice.lang.toLowerCase() === lang ? 100 : 0) +
        (/natural|neural|google/i.test(voice.name) ? 20 : 0) + (voice.default ? 1 : 0)
      return score(b) - score(a)
    })[0]
}

/** Con `useRecorded` habla la voz grabada, y la de la tablet solo dice lo que no esté grabado. */
export function useSpeech(language = 'es-ES', useRecorded = true) {
  const [recordedVoice, setRecordedVoice] = useState<RecordedVoice | null>(null)
  const playing = useRef<HTMLAudioElement | null>(null)
  /** El navegador no deja sonar nada hasta que se toca la pantalla. */
  const blocked = useRef(false)
  const synthesisSupported = typeof window !== 'undefined' && 'speechSynthesis' in window

  useEffect(() => {
    const controller = new AbortController()
    void loadRecordedVoice(controller.signal).then((voice) => { if (voice && !controller.signal.aborted) setRecordedVoice(voice) })
    return () => controller.abort()
  }, [])

  const stopSpeaking = useCallback(() => {
    playing.current?.pause()
    playing.current = null
    if (synthesisSupported) window.speechSynthesis.cancel()
  }, [synthesisSupported])

  const synthesize = useCallback(
    (text: string) => {
      if (!synthesisSupported) return false
      const utterance = new SpeechSynthesisUtterance(text)
      const voice = selectNavigationVoice(window.speechSynthesis.getVoices(), language)
      if (voice) utterance.voice = voice
      utterance.lang = voice?.lang ?? language
      utterance.rate = 0.98
      utterance.pitch = 1
      utterance.volume = 1
      window.speechSynthesis.speak(utterance)
      return true
    },
    [language, synthesisSupported],
  )

  const speak = useCallback(
    (text: string, interrupt = true, recorded = text) => {
      // Los anuncios secundarios se descartan si hay una maniobra hablando.
      if (!interrupt && (playing.current || (synthesisSupported && (window.speechSynthesis.speaking || window.speechSynthesis.pending)))) return false
      if (interrupt) stopSpeaking()
      const clip = useRecorded ? recordedVoice?.clip(recorded) : null
      if (!clip) return synthesize(text)
      const audio = new Audio(URL.createObjectURL(clip))
      playing.current = audio
      const finish = (failed: boolean) => {
        URL.revokeObjectURL(audio.src)
        if (playing.current !== audio) return
        playing.current = null
        if (failed) synthesize(text)
      }
      audio.onended = () => finish(false)
      audio.onerror = () => finish(true)
      audio.play().then(() => { blocked.current = false }, (reason: unknown) => {
        blocked.current = reason instanceof DOMException && reason.name === 'NotAllowedError'
        finish(true)
      })
      return true
    },
    [recordedVoice, stopSpeaking, synthesisSupported, synthesize, useRecorded],
  )

  useEffect(() => () => stopSpeaking(), [stopSpeaking])

  return {
    synthesisSupported,
    stopSpeaking,
    speak,
    recordedVoice,
    isBlocked: useCallback(() => blocked.current, []),
  }
}
