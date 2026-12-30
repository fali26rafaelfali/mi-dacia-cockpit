import type { GeoJSONSource, GeoJSONSourceDiff, Map as MapLibreMap } from 'maplibre-gl'

export type Drawn = NonNullable<GeoJSONSourceDiff['add']>[number] & { id: number }

/**
 * Para lo que va pintado en el suelo. Por defecto MapLibre corta estos datos hasta el nivel 18 y el suelo de cerca llega
 * más allá: sin el mismo corte no lo reconoce y deja a la vista lo que había antes de cambiar.
 */
export const ON_THE_GROUND = { type: 'geojson' as const, maxzoom: 24 }

/** MapLibre se guarda algo de cada diferencia y no lo suelta: de vez en cuando se manda todo y empieza de cero. */
const START_OVER_AFTER = 2_000

/**
 * Lo que se dibuja sobre el mapa y cambia al conducir. Con relieve, `setData` obliga a pintar otra vez el suelo entero
 * aunque solo cambien unos metros; mandando la diferencia solo se repintan las teselas que toca.
 * Se considera igual lo que es el mismo objeto que la vez anterior.
 */
export function createDrawing(map: MapLibreMap, sourceId: string) {
  let drawn = new Map<number, Drawn>()
  let drawnOn: GeoJSONSource | undefined
  let changes = 0
  return (features: readonly Drawn[]): void => {
    const source = map.getSource(sourceId) as GeoJSONSource | undefined
    if (!source) return
    const next = new Map<number, Drawn>()
    // Con dos iguales MapLibre no acepta diferencias: vale el primero.
    for (const feature of features) if (!next.has(feature.id)) next.set(feature.id, feature)
    const before = drawn
    drawn = next
    // La primera vez se borra lo de la ruta anterior. Y si la tarjeta gráfica se reinicia, el mapa estrena sus fuentes.
    if (source !== drawnOn || changes >= START_OVER_AFTER) {
      drawnOn = source
      changes = 0
      source.setData({ type: 'FeatureCollection', features: [...next.values()] })
      return
    }
    const remove = [...before.keys()].filter((id) => !next.has(id))
    const add = [...next.values()].filter((feature) => before.get(feature.id) !== feature)
    if (!remove.length && !add.length) return
    changes += 1
    source.updateData({ remove, add })
  }
}
