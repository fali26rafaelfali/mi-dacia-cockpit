export const formatKm = (meters: number) => `${(meters / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 })} km`

/** Decimales con coma, como en el resto de la app. */
export const decimal = (value: number, digits = 1) => value.toLocaleString('es-ES', { minimumFractionDigits: digits, maximumFractionDigits: digits })

/** 2026-12-29-215200: en los nombres de archivo ordena solo y se lee de un vistazo. */
export const fileStamp = (timestamp: number) => new Date(timestamp).toLocaleString('sv-SE').replace(' ', '-').replaceAll(':', '')
