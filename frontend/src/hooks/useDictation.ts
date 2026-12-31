import { useCallback, useEffect, useRef, useState } from 'react'
import { dictationProblem } from '../features/voice/dictation'

interface RecognitionResult { 0: { transcript: string }; isFinal: boolean }

interface Recognition extends EventTarget {
  lang: string
  continuous: boolean
  interimResults: boolean
  start(): void
  stop(): void
  abort(): void
  onresult: ((event: Event & { results: ArrayLike<RecognitionResult> }) => void) | null
  onerror: ((event: Event & { error?: string }) => void) | null
  onend: (() => void) | null
}

type RecognitionClass = new () => Recognition

const findRecognition = (): RecognitionClass | undefined => {
  if (typeof window === 'undefined') return undefined
  const scope = window as unknown as Partial<Record<'SpeechRecognition' | 'webkitSpeechRecognition', RecognitionClass>>
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition
}

/** Escucha una frase. El micrófono solo se abre al llamar a `start` y se cierra al terminar la frase. */
export function useDictation(onHeard: (text: string) => void, language = 'es-ES') {
  const [listening, setListening] = useState(false)
  /** Lo que se va entendiendo, para que se vea que oye. */
  const [partial, setPartial] = useState('')
  const [problem, setProblem] = useState('')
  const active = useRef<Recognition | null>(null)
  const heardRef = useRef(onHeard)
  useEffect(() => { heardRef.current = onHeard })

  useEffect(() => () => {
    const instance = active.current
    active.current = null
    instance?.abort()
  }, [])

  const stop = useCallback(() => { active.current?.stop() }, [])

  const start = useCallback(() => {
    const Recognizer = findRecognition()
    if (!Recognizer || active.current) return
    const instance = new Recognizer()
    let text = ''
    let failure: string | null = null
    instance.lang = language
    instance.continuous = false
    instance.interimResults = true
    instance.onresult = ({ results }) => {
      if (active.current !== instance) return
      text = Array.from(results, (result) => result[0].transcript).join(' ').replace(/\s+/g, ' ').trim()
      setPartial(text)
    }
    instance.onerror = ({ error = '' }) => { failure = error }
    instance.onend = () => {
      // Se ha cerrado la ventana: ya no se quiere nada.
      if (active.current !== instance) return
      active.current = null
      setListening(false)
      setPartial('')
      if (failure !== null) setProblem(dictationProblem(failure) ?? '')
      else if (text) heardRef.current(text)
      else setProblem(dictationProblem('no-speech')!)
    }
    active.current = instance
    setProblem('')
    setPartial('')
    try {
      instance.start()
      setListening(true)
    } catch {
      active.current = null
      setProblem(dictationProblem('')!)
    }
  }, [language])

  return { supported: findRecognition() !== undefined, listening, partial, problem, start, stop }
}
