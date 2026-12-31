import type { Destination } from '../../core/types'
import { searchWords } from './search'

/*
 * Las capitales de provincia a las que se llega por carretera, con su punto (Wikidata, CC0). Salen al momento y sin
 * conexión, y delante de los negocios y barrios que se llaman igual. Quien escribe «Álava» quiere ir a su capital.
 * [ciudad, provincia si se llama de otra forma, longitud, latitud]
 */
const CITIES: readonly (readonly [string, string, number, number])[] = [
  ['A Coruña', '', -8.3961, 43.3711], ['Albacete', '', -1.8558, 38.9956], ['Alicante', '', -.4831, 38.3453], ['Almería', '', -2.4637, 36.8341],
  ['Ávila', '', -4.6962, 40.6543], ['Badajoz', '', -6.9706, 38.8779], ['Barcelona', '', 2.1769, 41.3825], ['Bilbao', 'Vizcaya', -2.935, 43.2631],
  ['Burgos', '', -3.6997, 42.3408], ['Cáceres', '', -6.3711, 39.4731], ['Cádiz', '', -6.2975, 36.535], ['Castellón de la Plana', '', -.0374, 39.986],
  ['Ciudad Real', '', -3.9291, 38.9863], ['Córdoba', '', -4.78, 37.89], ['Cuenca', '', -2.1344, 40.0717], ['Girona', 'Gerona', 2.8167, 41.9833],
  ['Granada', '', -3.6, 37.175], ['Guadalajara', '', -3.1667, 40.6333], ['Huelva', '', -6.95, 37.25], ['Huesca', '', -.4084, 42.1406],
  ['Jaén', '', -3.7889, 37.7697], ['León', '', -5.5669, 42.5989], ['Lleida', 'Lérida', .6333, 41.6167], ['Logroño', 'La Rioja', -2.4454, 42.4671],
  ['Lugo', '', -7.5572, 43.0117], ['Madrid', '', -3.7033, 40.4169], ['Málaga', '', -4.4167, 36.7167], ['Murcia', '', -1.1307, 37.9922],
  ['Ourense', 'Orense', -7.8641, 42.3356], ['Oviedo', 'Asturias', -5.8423, 43.3634], ['Palencia', '', -4.5333, 42.0167], ['Pamplona', 'Navarra', -1.6432, 42.8169],
  ['Pontevedra', '', -8.6437, 42.4316], ['Salamanca', '', -5.6642, 40.965], ['San Sebastián', 'Guipúzcoa', -1.98, 43.32], ['Santander', 'Cantabria', -3.8044, 43.4647],
  ['Segovia', '', -4.1183, 40.9481], ['Sevilla', '', -5.995, 37.3886], ['Soria', '', -2.4667, 41.7667], ['Tarragona', '', 1.2528, 41.1175],
  ['Teruel', '', -1.1065, 40.3456], ['Toledo', '', -4.0333, 39.8667], ['Valencia', '', -.3764, 39.47], ['Valladolid', '', -4.7286, 41.652],
  ['Vitoria-Gasteiz', 'Álava', -2.6731, 42.8467], ['Zamora', '', -5.7556, 41.5033], ['Zaragoza', '', -.8793, 41.6565],
]

export const CAPITALS: Destination[] = CITIES.map(([label, province, longitude, latitude]) => ({ label, address: province ? `Capital de ${province}` : 'Capital de provincia', coordinate: [longitude, latitude] }))

/** «Álava» o «asturias»: la capital de la provincia que se ha escrito, si se llama de otra forma. */
export function capitalOf(query: string): Destination | undefined {
  const asked = searchWords(query).join(' ')
  const index = CITIES.findIndex(([, province]) => province && searchWords(province).join(' ') === asked)
  return CAPITALS[index]
}
