import { formatKm } from '../../core/format'

/** El mensaje para quien espera. Sin posición ni dirección: solo a dónde se va, a qué hora se llega y cuánto queda. */
export function arrivalMessage({ destination, arrivalTime, remainingKm, stops }: {
  destination: string
  /** «18:45». */
  arrivalTime: string
  remainingKm: number
  stops: number
}): string {
  const pause = stops ? ` Antes hago ${stops === 1 ? 'una parada' : `${stops} paradas`}, que no ${stops === 1 ? 'está contada' : 'están contadas'}.` : ''
  return `Voy hacia ${destination}. Llego sobre las ${arrivalTime}: me quedan ${formatKm(remainingKm * 1000)}.${pause} La hora la calcula el navegador, sin contar el tráfico.`
}

/** Abre WhatsApp con el mensaje escrito. Se elige a quién y se envía desde allí: la app no manda nada sola. */
export const whatsappLink = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`
