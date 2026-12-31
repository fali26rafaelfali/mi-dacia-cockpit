/**
 * Rehace los datos de radares fijos y de zonas de bajas emisiones: `node scripts/avisos-dgt.mjs` desde `frontend`.
 *
 * Salen del Punto de Acceso Nacional de la DGT (nap.dgt.es, CC BY 4.0). Van dentro de la app porque ese servidor no deja
 * que se los pida un navegador, y así avisan también sin cobertura. Solo son los radares que la propia DGT publica: ni
 * los móviles, ni los de los ayuntamientos, ni los de Cataluña y el País Vasco.
 */
import { writeFileSync } from 'node:fs'

const NAP = 'https://nap.dgt.es/datex2'
const CAMERAS_URL = `${NAP}/dgt/PredefinedLocationsPublication/radares/content.xml`
const ZONES_URL = `${NAP}/v3/dgt/zbe/ControledZonePublication/`
const OUT = new URL('../src/features/alerts/', import.meta.url)
const DEGREE_M = 111_320

const read = async (url) => {
  const response = await fetch(url, { headers: { 'User-Agent': 'radares-y-zbe/1.0' }, signal: AbortSignal.timeout(40_000) })
  if (!response.ok) throw new Error(`${response.status} en ${url}`)
  return response.text()
}
const first = (text, pattern) => pattern.exec(text)?.[1]?.trim()
const all = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1].trim())
const round = (value, decimals = 5) => Number(Number(value).toFixed(decimals))
const flat = (a, b) => [(b[0] - a[0]) * DEGREE_M * Math.cos(a[1] * Math.PI / 180), (b[1] - a[1]) * DEGREE_M]
const distance = (a, b) => Math.hypot(...flat(a, b))
const bearing = (a, b) => { const [x, y] = flat(a, b); return (Math.atan2(x, y) * 180 / Math.PI + 360) % 360 }

/* ---------- Radares ---------- */

const camerasXml = await read(CAMERAS_URL)
const cameras = camerasXml.split(/<_0:predefinedLocation id="/).slice(1).map((block) => {
  const latitudes = all(block, /latitude>([\d.-]+)</g).map(Number)
  const longitudes = all(block, /longitude>([\d.-]+)</g).map(Number)
  // En los de tramo la lista da primero el final (`to`) y después el principio (`from`).
  const points = latitudes.map((latitude, index) => [longitudes[index], latitude]).reverse()
  return {
    points,
    road: first(block, /roadNumber>([^<]+)/) ?? '',
    km: all(block, /referencePointDistance>([\d.]+)</g).map((metres) => Number(metres) / 1000),
    /** Vigila a los que van hacia donde crecen los kilómetros. */
    growing: first(block, /directionRelative>([^<]+)/) === 'positive',
    dual: /AUTOV|CIRCUNV|T[ÚU]NEL/.test(first(block, /singularity>([^<]+)/) ?? ''),
  }
}).filter(({ points }) => points.length)

// La lista no siempre dice que una autovía lo es: las de una o dos cifras tienen todas dos calzadas (la A-397 no).
for (const camera of cameras) camera.dual ||= /^(?:A|AP|R)-\d{1,2}$/.test(camera.road)

/** Puntos de los que se sabe la carretera y el kilómetro. */
const marks = cameras.flatMap(({ points, road, km }) => points.map((at, index) => ({ at, road, km: km[index] })))
/**
 * Hacia dónde va quien pasa por ese radar. La lista solo dice si es el sentido en el que crecen los kilómetros, así que
 * se mira hacia dónde queda otro punto conocido de la misma carretera. Null si no hay ninguno cerca.
 */
function headingOf({ points: [at], road, km: [km], growing }) {
  const near = marks.filter((mark) => mark.road === road && Math.abs(mark.km - km) > .4)
    .map((mark) => ({ ...mark, metres: distance(at, mark.at) }))
    // Más lejos en línea recta que por carretera no puede ser: es otra carretera con el mismo nombre.
    .filter(({ metres, km: other }) => metres > 300 && metres < 60_000 && metres / 1000 <= Math.abs(other - km) * 1.15 + .5)
    .sort((a, b) => a.metres - b.metres)[0]
  if (!near) return null
  return Math.round((bearing(at, near.at) + ((near.km > km) === growing ? 0 : 180)) % 360)
}

const seen = new Set()
const cameraRows = cameras.flatMap((camera) => {
  const [start, end] = camera.points
  const heading = headingOf(camera)
  const row = [round(start[0]), round(start[1]), heading, camera.dual ? 1 : 0, camera.road, ...(end ? [round(end[0]), round(end[1]), Math.round(Math.abs(camera.km[1] - camera.km[0]) * 1000)] : [])]
  // En una misma cabina salen a veces varios, uno por carril.
  const key = [round(start[0], 3), round(start[1], 3), camera.growing, camera.road, row.length].join()
  if (seen.has(key)) return []
  seen.add(key)
  return [row]
})

/* ---------- Zonas de bajas emisiones ---------- */

const LABELS = { 'Sin distintivo': 'none', B: 'B', C: 'C', ECO: 'ECO', 0: '0' }
/** Barcelona.xml son unas calles de 8 a 12 que caen dentro de la de las Rondas: daría el aviso dos veces. */
const SKIPPED = new Set(['Barcelona.xml'])
const NAMES = {
  'Madrid (Madrid ZBE)': 'Madrid', 'Madrid (ZBEDEP Plaza Elíptica)': 'Madrid, Plaza Elíptica', 'Madrid (ZBEDPE  Distrito Centro)': 'Madrid, Distrito Centro',
  'ZBE Rondes Barcelona': 'Barcelona', 'ZBE SEVILLA CARTUJA': 'Sevilla, isla de la Cartuja', 'Cerdanyola del Valles': 'Cerdanyola del Vallès',
  'ZBE Sant Cugat del Valles': 'Sant Cugat del Vallès', 'Sant Joan Despi': 'Sant Joan Despí', 'Castellon ZBE': 'Castellón', 'ZBE El Prat del Llobregat': 'El Prat de Llobregat',
  'Ayuntamiento de Malaga ZBE': 'Málaga', Valencia: 'València', 'ZBE Donostia / San Sebastián': 'Donostia', 'Ayuntamiento de Oviedo - Anillo Interior': 'Oviedo',
}
/** Lo que ha cambiado después de publicarse la lista. */
const NOTES = { Málaga: 'Desde octubre de 2026 no multan por una sentencia: compruébalo' }

const cleanName = (name, file) => NAMES[name] ?? (file === 'LasRozas.xml' ? `Las Rozas, ${name}` : name.replace(/^(?:ZBE|Ayuntamiento de)\s+|\s+ZBE$/g, '').replace(' - ', ', '))

/** Quita los puntos que no cambian el contorno en más de `limitM` metros. */
function simplify(points, limitM) {
  if (points.length < 3) return points
  const [start, end] = [points[0], points.at(-1)]
  let worst = 0
  let at = 0
  const [ex, ey] = flat(start, end)
  const length = Math.hypot(ex, ey)
  for (let index = 1; index < points.length - 1; index += 1) {
    const [x, y] = flat(start, points[index])
    const off = length < 1 ? Math.hypot(x, y) : Math.abs(x * ey - y * ex) / length
    if (off > worst) { worst = off; at = index }
  }
  if (worst <= limitM) return [start, end]
  return [...simplify(points.slice(0, at + 1), limitM).slice(0, -1), ...simplify(points.slice(at), limitM)]
}
const areaM2 = (ring) => Math.abs(ring.reduce((sum, point, index) => {
  const [ax, ay] = flat(ring[0], point)
  const [bx, by] = flat(ring[0], ring[(index + 1) % ring.length])
  return sum + ax * by - bx * ay
}, 0)) / 2

const time = (text) => text.replace(/^0/, '')
/** «laborables de 7:00 a 20:00», o nada si es a todas horas. */
function hoursOf(text) {
  const periods = [...text.matchAll(/<com:validPeriod>([\s\S]*?)<\/com:validPeriod>/g)].map(([, period]) => ({
    holiday: /specialDayType/.test(period),
    from: first(period, /startTimeOfPeriod>(\d\d:\d\d)/),
    to: first(period, /endTimeOfPeriod>(\d\d:\d\d)/)?.replace(/(\d\d):59$/, (_, hour) => `${String(Number(hour) + 1).padStart(2, '0')}:00`),
  })).filter(({ from, to }) => from !== to)
  const [working, holidays] = [periods.find(({ holiday }) => !holiday), periods.find(({ holiday }) => holiday)]
  if (!working || (working.from === '00:00' && working.to === '24:00' && holidays)) return undefined
  const same = holidays && holidays.from === working.from && holidays.to === working.to
  return `${same ? '' : 'laborables '}de ${time(working.from)} a ${time(working.to)}${holidays && !same ? `, festivos de ${time(holidays.from)} a ${time(holidays.to)}` : ''}`
}

const listing = await read(ZONES_URL)
const files = [...new Set(all(listing, /href="([^"?/]+\.xml)"/g).map(decodeURIComponent))].filter((file) => !SKIPPED.has(file))
const zones = []
for (const file of files) {
  const xml = await read(ZONES_URL + encodeURIComponent(file))
  for (const text of xml.split('<conz:controlledZone id=').slice(1)) {
    if (first(text, /<conz:status>(\w+)/) !== 'active') continue
    const name = cleanName(first(text, /<conz:name>[\s\S]*?<com:value lang[^>]*>([^<]*)/) ?? file, file)
    if (zones.some((zone) => zone.name === name)) continue
    const stickers = all(text, /NonCodableCondition">[\s\S]*?<com:value lang[^>]*>([^<]*)/g).flatMap((label) => LABELS[label] ?? [])
    const rings = text.split('<loc:openlrPolygonCorners>').slice(1).map((part) => {
      const corners = part.split('</loc:openlrPolygonCorners>')[0]
      const latitudes = all(corners, /latitude>([\d.-]+)</g).map(Number)
      return simplify(all(corners, /longitude>([\d.-]+)</g).map((longitude, index) => [Number(longitude), latitudes[index]]), 6)
    }).filter((ring) => ring.length > 3 && areaM2(ring) > 1_500)
    if (!rings.length) continue
    zones.push({
      name,
      /*
       * Cada ayuntamiento rellena la lista a su manera: casi todos ponen las etiquetas que NO pueden entrar, pero alguno
       * parece poner las que sí, o todas. Si aparece la 0, que puede entrar en cualquier sitio, no se sabe qué significa.
       */
      banned: stickers.includes('none') && !stickers.includes('0') ? stickers : null,
      hours: hoursOf(text),
      from: first(text, /overallStartTime>([\d-]{10})/),
      note: NOTES[name],
      rings: rings.map((ring) => ring.map(([longitude, latitude]) => [round(longitude), round(latitude)])),
    })
  }
}

/*
 * La Línea no está en la lista de la DGT. El contorno es aproximado, trazado por dentro de las calles que la cierran y
 * que son de paso libre: avenida de España, plaza de la Constitución, Clavel, Granada, López de Ayala y Salvador Dalí
 * (geometría de OpenStreetMap; ordenanza en el BOP de Cádiz 155, de 12 de agosto de 2024). Multa desde febrero de 2026.
 */
zones.push({
  name: 'La Línea, centro',
  banned: ['none'],
  from: '2026-02-01',
  rings: [[
    [-5.35233, 36.1612], [-5.35232, 36.1615], [-5.3525, 36.16175], [-5.3524, 36.16229], [-5.3523, 36.16271], [-5.35213, 36.16348], [-5.35198, 36.16438],
    [-5.35, 36.16436], [-5.3486, 36.16435], [-5.34795, 36.16431], [-5.34807, 36.1637], [-5.34822, 36.16299], [-5.34834, 36.16251], [-5.34843, 36.16211],
    [-5.34851, 36.16165], [-5.3486, 36.1613], [-5.34895, 36.1606], [-5.34925, 36.16042], [-5.3498, 36.1606], [-5.35016, 36.16069], [-5.35075, 36.16079], [-5.35197, 36.16105],
    [-5.35233, 36.1612],
  ]],
})
zones.sort((a, b) => a.name.localeCompare(b.name, 'es'))

const lines = (items) => `[\n${items.map((item) => JSON.stringify(item)).join(',\n')}\n]`
const date = first(camerasXml, /publicationTime>([\d-]{10})/)
if (cameraRows.length < 500 || zones.length < 40) throw new Error(`Muy pocos datos: ${cameraRows.length} radares y ${zones.length} zonas. No se cambia nada.`)
writeFileSync(new URL('cameras.json', OUT), `{"date":"${date}","cameras":${lines(cameraRows)}}\n`)
writeFileSync(new URL('zones.json', OUT), `{"zones":${lines(zones)}}\n`)
console.log(`${cameraRows.length} radares (${cameraRows.filter((row) => row.length > 5).length} de tramo, ${cameraRows.filter((row) => row[2] !== null).length} con sentido), lista del ${date}`)
console.log(`${zones.length} zonas, ${zones.reduce((sum, { rings }) => sum + rings.flat().length, 0)} puntos`)
for (const { name, banned, hours, from, rings } of zones) console.log(`  ${name} | ${banned ?? '¿?'} | ${hours ?? 'siempre'} | ${from} | ${rings.length} contornos`)
