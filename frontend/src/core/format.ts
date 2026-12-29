export const formatKm = (meters: number) => `${(meters / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 })} km`

/** 2026-12-29-215200: en los nombres de archivo ordena solo y se lee de un vistazo. */
export const fileStamp = (timestamp: number) => new Date(timestamp).toLocaleString('sv-SE').replace(' ', '-').replaceAll(':', '')
