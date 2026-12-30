import type { Map as MapLibreMap } from 'maplibre-gl'
import { expect, test, vi } from 'vitest'
import { labelInSpanish, labelText } from './mapLabels'

test('los países y las ciudades salen en español; las calles y los pueblos, como en sus carteles', () => {
  const english = ['coalesce', ['get', 'name_en'], ['get', 'name']]
  const setLayoutProperty = vi.fn()
  labelInSpanish({
    getStyle: () => ({ layers: [
      { id: 'road', type: 'line' }, { id: 'highway-shield-non-us', type: 'symbol', layout: { 'text-field': ['get', 'ref'] } },
      { id: 'label_country_1', type: 'symbol', layout: { 'text-field': english } }, { id: 'label_town', type: 'symbol', layout: { 'text-field': english } },
    ] }), setLayoutProperty,
  } as unknown as MapLibreMap)
  expect(setLayoutProperty.mock.calls.map(([id]) => id)).toEqual(['label_country_1', 'label_town'])
  expect(JSON.stringify(labelText('label_city'))).toContain('name:es')
  expect(JSON.stringify(labelText('highway-name-minor'))).not.toContain('name:es')
})
