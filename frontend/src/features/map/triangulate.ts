import { doubleArea, type Ring } from './vectorTile'

interface Node {
  /** Posición del punto dentro de la lista de todos los contornos seguidos. */
  index: number
  x: number
  y: number
  previous: Node
  next: Node
}

/** Positivo si se tuerce hacia dentro siguiendo un contorno exterior. */
const turn = (a: Node, b: Node, c: Node) => (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)

function insert(index: number, x: number, y: number, after: Node | null): Node {
  const node = { index, x, y } as Node
  node.previous = after ?? node
  node.next = after ? after.next : node
  node.previous.next = node
  node.next.previous = node
  return node
}

function remove(node: Node): Node {
  node.previous.next = node.next
  node.next.previous = node.previous
  return node.next
}

function inside(a: Node, b: Node, c: Node, { x, y }: Node): boolean {
  return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= 0
    && (c.x - b.x) * (y - b.y) - (c.y - b.y) * (x - b.x) >= 0
    && (a.x - c.x) * (y - c.y) - (a.y - c.y) * (x - c.x) >= 0
}

const same = (a: Node, b: Node) => a.x === b.x && a.y === b.y

function isEar(ear: Node): boolean {
  const { previous: a, next: c } = ear
  if (turn(a, ear, c) <= 0) return false
  for (let node = c.next; node !== a; node = node.next) {
    if (same(node, a) || same(node, ear) || same(node, c)) continue
    if (inside(a, ear, c, node) && turn(node.previous, node, node.next) <= 0) return false
  }
  return true
}

/** Lista circular con el contorno en el sentido pedido. */
function link(ring: Ring, start: number, clockwise: boolean): Node | null {
  const forward = doubleArea(ring) > 0 === clockwise
  let last: Node | null = null
  for (let step = 0; step < ring.length; step += 2) {
    const at = forward ? step : ring.length - 2 - step
    last = insert(start + at / 2, ring[at], ring[at + 1], last)
  }
  return last
}

/** ¿Se ven los dos puntos sin que se cruce ningún lado? */
function visible(from: Node, to: Node, outline: Node): boolean {
  let node = outline
  do {
    const next = node.next
    if (!same(node, from) && !same(next, from) && !same(node, to) && !same(next, to)) {
      const side = (p: Node, q: Node, r: Node) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x))
      if (side(from, to, node) !== side(from, to, next) && side(node, next, from) !== side(node, next, to)) return false
    }
    node = next
  } while (node !== outline)
  return true
}

/** Los puntos por los que ya pasa un corte están dos veces: solo vale la copia que mira hacia ese lado. */
function opensTo(corner: Node, target: Node): boolean {
  const before = turn(corner.previous, corner, target) >= 0
  const after = turn(corner, corner.next, target) >= 0
  return turn(corner.previous, corner, corner.next) > 0 ? before && after : before || after
}

/** Une un patio con el contorno mediante un corte de ida y vuelta, y así queda un solo contorno. */
function joinHole(outline: Node, hole: Node): Node {
  let leftmost = hole
  for (let node = hole.next; node !== hole; node = node.next) if (node.x < leftmost.x) leftmost = node
  const candidates: { node: Node; distance: number }[] = []
  let node = outline
  do {
    candidates.push({ node, distance: (node.x - leftmost.x) ** 2 + (node.y - leftmost.y) ** 2 })
    node = node.next
  } while (node !== outline)
  candidates.sort((a, b) => a.distance - b.distance)
  const bridge = candidates.find(({ node: at }) => opensTo(at, leftmost) && visible(leftmost, at, outline) && visible(leftmost, at, hole))?.node
  if (!bridge) return outline
  const bridgeNext = bridge.next
  const back = insert(leftmost.index, leftmost.x, leftmost.y, leftmost.previous)
  const again = insert(bridge.index, bridge.x, bridge.y, back)
  again.next = bridgeNext
  bridgeNext.previous = again
  bridge.next = leftmost
  leftmost.previous = bridge
  return outline
}

/** Triángulos de un polígono con patios: índices de tres en tres sobre todos sus puntos seguidos. */
export function triangulate(rings: readonly Ring[]): number[] {
  const triangles: number[] = []
  let outline = link(rings[0], 0, true)
  let start = rings[0].length / 2
  const holes: Node[] = []
  for (const ring of rings.slice(1)) {
    const hole = link(ring, start, false)
    if (hole) holes.push(hole)
    start += ring.length / 2
  }
  if (!outline) return triangles
  for (const hole of holes) outline = joinHole(outline, hole)

  let ear = outline
  let stop = ear
  let careless = false
  // Un contorno imposible no puede dejar colgado el proceso: al agotarse la paciencia se queda como esté.
  for (let patience = 50 + 4 * start * start; patience > 0 && ear.previous !== ear.next; patience -= 1) {
    const { previous, next } = ear
    // Los puntos en línea recta o repetidos no dan superficie: se quitan sin más.
    if (same(ear, next) || turn(previous, ear, next) === 0) {
      ear = remove(ear).previous
      stop = ear
      continue
    }
    if (careless ? turn(previous, ear, next) > 0 : isEar(ear)) {
      triangles.push(previous.index, ear.index, next.index)
      remove(ear)
      careless = false
      // Saltarse el siguiente reparte mejor los triángulos: salen menos astillas.
      ear = next.next
      stop = next.next
      continue
    }
    ear = next
    if (ear !== stop) continue
    // Contornos que se cruzan a sí mismos: se corta por donde se pueda en vez de dejar el tejado a medias.
    if (careless) break
    careless = true
  }
  return triangles
}
