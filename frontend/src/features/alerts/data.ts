import { readCamera, type Camera, type CameraRow } from './cameras'
import type { Zone } from './zones'

/** Lo que rehace `scripts/avisos-dgt.mjs`. Va dentro de la app, así que avisa también sin cobertura. */
export interface AlertData {
  cameras: Camera[]
  zones: Zone[]
}

/** El día de la lista de radares. Aquí a mano para enseñarlo en Ajustes sin cargarla; una prueba mira que coincida. */
export const CAMERAS_DATE = '2025-12-18'

export async function loadAlertData(): Promise<AlertData> {
  const [cameras, zones] = await Promise.all([import('./cameras.json'), import('./zones.json')])
  return { cameras: (cameras.default.cameras as CameraRow[]).map(readCamera), zones: zones.default.zones as unknown as Zone[] }
}
