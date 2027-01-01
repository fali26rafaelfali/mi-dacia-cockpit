// Rotondas del Campo de Gibraltar para llevarlas dentro de la app: node scripts/rotondas-zona.mjs
// Pide las calles de la zona a la copia pública de OpenStreetMap de la Universidad de Friburgo (QLever) y deja solo
// los anillos cerrados y lo que los toca, recortado.
import { writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'

const OUT = new URL('../src/features/map/zoneRoundabouts.json', import.meta.url)
const AREA = 'POLYGON((-5.85 36.0,-5.22 36.0,-5.22 36.5,-5.85 36.5,-5.85 36.0))'
const QUERY = `PREFIX osmkey: <https://www.openstreetmap.org/wiki/Key:>
PREFIX geo: <http://www.opengis.net/ont/geosparql#>
PREFIX geof: <http://www.opengis.net/def/function/geosparql/>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
PREFIX osm: <https://www.openstreetmap.org/>
SELECT ?w ?hw ?junction ?oneway ?service ?wkt WHERE {
  ?w osmkey:highway ?hw . ?w rdf:type osm:way . ?w geo:hasGeometry/geo:asWKT ?wkt .
  FILTER(geof:sfIntersects(?wkt, "${AREA}"^^geo:wktLiteral))
  OPTIONAL { ?w osmkey:junction ?junction } OPTIONAL { ?w osmkey:oneway ?oneway } OPTIONAL { ?w osmkey:service ?service }
}`
const response = await fetch('https://qlever.dev/api/osm-planet', { method: 'POST', headers: { 'Content-Type': 'application/sparql-query', Accept: 'application/sparql-results+json' }, body: QUERY, signal: AbortSignal.timeout(50_000) })
if (!response.ok) throw new Error(`QLever respondió ${response.status}`)
const rows = (await response.json()).results.bindings.map((row) => Object.fromEntries(Object.entries(row).map(([name, { value }]) => [name, value])))
if (rows.length < 20_000) throw new Error(`Solo han llegado ${rows.length} calles: no se cambia nada`)

const ROADS = /^((motorway|trunk|primary|secondary|tertiary)(_link)?|unclassified|residential|living_street|service)$/
const AROUND_M = 45
const ways = new Map()
for (const { w, hw, junction, oneway, service, wkt } of rows) {
  if (!ROADS.test(hw) || /^(parking_aisle|driveway)$/.test(service ?? '')) continue
  // Una vía cerrada llega como polígono: vale su contorno de fuera.
  const line = /^(?:LINESTRING\(|POLYGON\(\()([^()]+)\)/.exec(wkt)?.[1]
  if (!line) { console.log('geometría rara', w, wkt.slice(0, 30)); continue }
  const points = line.split(',').map((pair) => pair.trim().split(' ').map((v) => Math.round(Number(v) * 1e7)))
  ways.set(Number(w.split('/').pop()), { hw, oneway, ring: /^(roundabout|circular)$/.test(junction ?? ''), points })
}
const key = (p) => p.join()
const open = [...ways].filter(([, v]) => v.ring).map(([id, { points }]) => ({ ids: [id], points }))
const total = open.length
const rings = []
let broken = 0
while (open.length) {
  const ring = open.pop()
  for (;;) {
    const last = key(ring.points.at(-1))
    if (last === key(ring.points[0])) { rings.push(ring); break }
    const next = open.findIndex(({ points }) => key(points[0]) === last)
    if (next < 0) { broken += 1; break }
    const [{ ids, points }] = open.splice(next, 1)
    ring.ids.push(...ids); ring.points = [...ring.points, ...points.slice(1)]
  }
}
const metres = (a, b) => Math.hypot((a[0] - b[0]) * 1e-7 * 111195 * Math.cos(36.2 * Math.PI / 180), (a[1] - b[1]) * 1e-7 * 111195)
/** Distancia de un punto a un tramo. */
const toSegment = (p, a, b) => {
  const k = Math.cos(36.2 * Math.PI / 180), f = (q) => [(q[0] - p[0]) * k, q[1] - p[1]]
  const [ax, ay] = f(a), [bx, by] = f(b), dx = bx - ax, dy = by - ay
  const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(ax + dx * t, ay + dy * t) * 1e-7 * 111195
}
const used = new Map() // id -> [desde, hasta]
const list = []
for (const { ids, points } of rings) {
  const loose = points.slice(1)
  const centre = [0, 1].map((i) => loose.reduce((s, p) => s + p[i], 0) / loose.length)
  const radius = Math.max(...loose.map((p) => metres(p, centre)))
  if (radius > 90) continue
  const near = []
  for (const [id, { points: line, ring }] of ways) {
    if (ids.includes(id)) { used.set(id, [0, line.length - 1]); near.push(id); continue }
    if (ring) continue
    if (Math.abs(line[0][1] - centre[1]) > 4e5) continue
    let from = -1, to = -1, touches = false
    for (let i = 1; i < line.length; i += 1) {
      const d = toSegment(centre, line[i - 1], line[i])
      if (d < radius + 1) touches = true
      if (d < radius + AROUND_M) { if (from < 0) from = i - 1; to = i }
    }
    if (!touches) continue
    const [a, b] = used.get(id) ?? [from, to]
    used.set(id, [Math.min(a, from), Math.max(b, to)]); near.push(id)
  }
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1])
  list.push({ box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], near })
}
const kinds = [...new Set([...used.keys()].map((id) => ways.get(id).hw))].sort()
const index = new Map([...used.keys()].map((id, i) => [id, i]))
const sense = (v) => v === '-1' ? 2 : /^(yes|true|1)$/.test(v ?? '') ? 1 : 0
const data = {
  source: '© colaboradores de OpenStreetMap, ODbL 1.0 (openstreetmap.org/copyright)', date: new Date().toISOString().slice(0, 10), kinds,
  // id, tipo, sentido (1 el dibujado, 2 al revés), es anillo, y los puntos: el primero entero y los demás por diferencia, en 1e-7 grados.
  ways: [...used].map(([id, [from, to]]) => { const { hw, oneway, ring, points } = ways.get(id); const cut = points.slice(from, to + 1); return [id, kinds.indexOf(hw), sense(oneway), ring ? 1 : 0, cut.flatMap((p, i) => i ? [p[0] - cut[i - 1][0], p[1] - cut[i - 1][1]] : p)] }),
  // Recuadro del anillo (oeste, sur, este, norte) y qué calles lo tocan.
  rings: list.map(({ box, near }) => [...box, near.map((id) => index.get(id))]),
}
const text = JSON.stringify(data) + '\n'
writeFileSync(OUT, text)
console.log({ tramos: total, cerradas: rings.length, sinCerrar: broken, guardadas: list.length, calles: used.size, KB: Math.round(text.length / 1024), comprimidoKB: Math.round(gzipSync(text).length / 1024) })
