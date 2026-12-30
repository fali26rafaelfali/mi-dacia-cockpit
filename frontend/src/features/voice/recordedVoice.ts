/** Voz grabada: `voz.json` dice qué frases hay y en qué trozo de `voz.bin`, que las lleva todas seguidas. */
interface VoiceIndex {
  /** Lo que hay que citar de quien hizo la voz. */
  credit?: string
  type: string
  phrases: Record<string, [start: number, length: number]>
}

export interface RecordedVoice {
  credit?: string
  /** Null si esa frase no está grabada. */
  clip(phrase: string): Blob | null
}

export function readVoice(index: VoiceIndex, sound: Blob): RecordedVoice {
  return {
    credit: index.credit,
    clip(phrase) {
      const place = Object.hasOwn(index.phrases, phrase) ? index.phrases[phrase] : null
      return place && sound.slice(place[0], place[0] + place[1], index.type)
    },
  }
}

/** Null si no hay grabación o no se puede descargar: entonces habla la voz de la tablet. */
export async function loadRecordedVoice(signal: AbortSignal): Promise<RecordedVoice | null> {
  try {
    // El mapa va primero: la voz puede esperar.
    const [index, sound] = await Promise.all(['voz.json', 'voz.bin'].map((file) => fetch(`${import.meta.env.BASE_URL}${file}`, { signal, priority: 'low' })))
    return index.ok && sound.ok ? readVoice(await index.json() as VoiceIndex, await sound.blob()) : null
  } catch {
    return null
  }
}
