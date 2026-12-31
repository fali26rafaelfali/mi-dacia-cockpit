import type { FixedPlace } from '../places/places'

/** De lo que se dice de viva voz a lo que se busca. */

const ASKING = /^(?:(?:oye|vale|venga|por favor)[, ]+)*(?:(?:quiero|quisiera|me gustaría|tengo que|vamos a|voy a)\s+ir|ll[eé]vame|vamos|voy|ir|navega(?:r)?|b[uú]sca(?:me|r)?|pon(?:me|er)?(?:\s+(?:la\s+)?ruta)?|(?:la\s+)?ruta|c[oó]mo\s+(?:llego|se\s+va|se\s+llega|ir|voy))(?=\s)/i
const TOWARDS = /^\s*(?:al|a|hasta|hacia|para)(?=\s)\s*/i
/**
 * Delante de estas palabras el artículo sobra para buscar. De un pueblo no se quita: «La Línea» o «Los Barrios» se
 * llaman así.
 */
const PLAIN_ARTICLE = /^(?:el|la|los|las|un|una|mi)\s+(?=(?:calle|avenida|plaza|paseo|carretera|urbanizaci[oó]n|pol[ií]gono|gasolinera|farmacia|supermercado|aparcamiento|parking|cajero|banco|taller|lavadero|hospital|restaurante|cafeter[ií]a|bar|hotel|playa|estaci[oó]n|aeropuerto|puerto|centro|casa|trabajo)(?:s|es)?\b)/i
const COURTESY = /[,\s]+(?:por favor|gracias)$/i

export interface SpokenDestination {
  /** Si se ha pedido ir a uno de los sitios guardados. */
  fixed?: FixedPlace
  /** Lo que hay que escribir en el buscador. */
  query: string
}

export function spokenDestination(heard: string): SpokenDestination {
  const text = heard.trim().replace(/[.?!¿¡]+/g, '').replace(COURTESY, '')
  const asked = text.replace(ASKING, '').replace(TOWARDS, '')
  // «al trabajo», «a mi casa»: la preposición también puede venir sin verbo delante.
  const query = asked.trim().replace(PLAIN_ARTICLE, '').trim()
  if (/^casa$/i.test(query)) return { fixed: 'home', query: 'Casa' }
  if (/^(?:trabajo|curro|oficina)$/i.test(query)) return { fixed: 'work', query: 'Trabajo' }
  return { query }
}

/** Por qué no se ha entendido, según el código que da el navegador. Null si no hay nada que decir. */
export function dictationProblem(code: string): string | null {
  if (code === 'aborted') return null
  if (code === 'not-allowed' || code === 'service-not-allowed') return 'La tablet no deja usar el micrófono. Actívalo en los permisos del navegador para esta página.'
  if (code === 'no-speech') return 'No se ha oído nada. Toca el micrófono y di el destino.'
  if (code === 'audio-capture') return 'No se encuentra el micrófono de la tablet.'
  if (code === 'network') return 'Para entender la voz hace falta conexión, y ahora no hay. Escribe el destino.'
  return 'No se ha podido usar la voz ahora. Escribe el destino o vuelve a intentarlo.'
}
