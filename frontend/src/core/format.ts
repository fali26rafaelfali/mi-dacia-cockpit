export const formatKm = (meters: number) => `${(meters / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 })} km`

/** De un vistazo: «450 m», «1,2 km». */
export const formatShortDistance = (meters: number) => meters >= 950 ? formatKm(meters) : `${Math.round(meters / 10) * 10} m`

/** Decimales con coma, como en el resto de la app. */
export const decimal = (value: number, digits = 1) => value.toLocaleString('es-ES', { minimumFractionDigits: digits, maximumFractionDigits: digits })

/** Kilómetros del cuadro, con punto de millar también en los de cuatro cifras. */
export const formatOdometer = (km: number) => `${Math.round(km).toLocaleString('es-ES', { useGrouping: 'always' })} km`

export const formatShortDate = (timestamp: number) => new Date(timestamp).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })

/** 2026-12-29-215200: en los nombres de archivo ordena solo y se lee de un vistazo. */
export const fileStamp = (timestamp: number) => new Date(timestamp).toLocaleString('sv-SE').replace(' ', '-').replaceAll(':', '')

/** Día local como AAAA-MM-DD, que es lo que usan los campos de fecha. */
export const dayKey = (timestamp: number) => new Date(timestamp).toLocaleDateString('sv-SE')

/** «38,5» o «38.5». Devuelve NaN si no es un número. */
export function parseDecimal(text: string): number {
  const clean = text.replace(/\s/g, '')
  return /^\d+([.,]\d+)?$/.test(clean) ? Number(clean.replace(',', '.')) : Number.NaN
}

/** Kilómetros enteros: admite «45320», «45.320» y «45 320». Devuelve NaN si no se entiende. */
export function parseOdometer(text: string): number {
  const clean = text.trim()
  return /^\d+$/.test(clean) || /^\d{1,3}([.\s]\d{3})+$/.test(clean) ? Number(clean.replace(/\D/g, '')) : Number.NaN
}
