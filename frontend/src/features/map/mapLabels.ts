import type { ExpressionSpecification, Map as MapLibreMap } from 'maplibre-gl'

/** Países, ciudades y mares, en español. Lo demás, como lo pone en los carteles de la carretera. */
const KNOWN_IN_SPANISH = /^(label_(country|state|city)|water|airport)/

export function labelText(layerId: string): ExpressionSpecification {
  const local: ExpressionSpecification[] = [['get', 'name:latin'], ['get', 'name']]
  return ['coalesce', ...(KNOWN_IN_SPANISH.test(layerId) ? [['get', 'name:es'] as ExpressionSpecification] : []), ...local]
}

/** El estilo del mapa viene rotulado en inglés: «Spain», «Seville», «Lisbon». */
export function labelInSpanish(map: MapLibreMap): void {
  for (const layer of map.getStyle().layers) {
    if (layer.type === 'symbol' && JSON.stringify(layer.layout?.['text-field'] ?? '').includes('name_en')) map.setLayoutProperty(layer.id, 'text-field', labelText(layer.id))
  }
}
