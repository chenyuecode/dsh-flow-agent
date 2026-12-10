const epsilon = 1e-6
const near = (a, b) => Math.abs(a - b) <= epsilon
const same = (a, b) => near(a.x, b.x) && near(a.y, b.y)
const subtract = (a, b) => ({ x: a.x - b.x, y: a.y - b.y })
const cross = (a, b) => a.x * b.y - a.y * b.x
const at = (a, direction, t) => ({ x: a.x + t * direction.x, y: a.y + t * direction.y })
const interior = (t) => t > epsilon && t < 1 - epsilon
const onSegment = (t) => t >= -epsilon && t <= 1 + epsilon

function polylineSegments(points) {
  return points.slice(1).flatMap((b, index) => {
    const a = points[index]
    return same(a, b) ? [] : [{ a, b, direction: subtract(b, a) }]
  })
}

function intersectSegments(left, right) {
  const offset = subtract(right.a, left.a)
  const determinant = cross(left.direction, right.direction)
  if (!near(determinant, 0)) {
    const t = cross(offset, right.direction) / determinant
    const u = cross(offset, left.direction) / determinant
    if (!onSegment(t) || !onSegment(u)) return null
    return { kind: interior(t) && interior(u) ? 'crossing' : 'touch', point: at(left.a, left.direction, t) }
  }
  if (!near(cross(offset, left.direction), 0)) return null
  const axis = Math.abs(left.direction.x) >= Math.abs(left.direction.y) ? 'x' : 'y'
  const start = offset[axis] / left.direction[axis]
  const end = (right.b[axis] - left.a[axis]) / left.direction[axis]
  const enter = Math.max(0, Math.min(start, end))
  const exit = Math.min(1, Math.max(start, end))
  if (exit < enter - epsilon) return null
  const point = at(left.a, left.direction, enter)
  return near(enter, exit)
    ? { kind: 'touch', point }
    : { kind: 'overlap', point, end: at(left.a, left.direction, exit) }
}

function nodesAtPort(edge, point) {
  const nodes = []
  if (same(edge.points[0], point)) nodes.push(edge.from)
  if (same(edge.points.at(-1), point)) nodes.push(edge.to)
  return nodes
}

function realContacts(left, right) {
  const hits = []
  for (const first of left.segments) {
    for (const second of right.segments) {
      const hit = intersectSegments(first, second)
      if (!hit) continue
      if (hit.kind === 'touch') {
        const ports = nodesAtPort(left, hit.point)
        if (nodesAtPort(right, hit.point).some((id) => ports.includes(id))) continue
      }
      if (hits.some(({ kind, point }) => kind === hit.kind && same(point, hit.point))) continue
      hits.push(hit)
    }
  }
  return hits.filter((hit) => hit.kind !== 'touch' || !hits.some((other) => {
    if (other.kind !== 'overlap') return false
    const along = subtract(other.end, other.point)
    const offset = subtract(hit.point, other.point)
    const axis = Math.abs(along.x) >= Math.abs(along.y) ? 'x' : 'y'
    return near(cross(along, offset), 0) && onSegment(offset[axis] / along[axis])
  }))
}

function polygonFor(box) {
  const { x, y, w, h } = box
  if (box.shape === 'diamond') {
    return [{ x: x + w / 2, y }, { x: x + w, y: y + h / 2 },
      { x: x + w / 2, y: y + h }, { x, y: y + h / 2 }]
  }
  if (box.shape === 'rounded') {
    const radius = Math.min(8, w / 2, h / 2)
    const corners = [[x + w - radius, y + radius], [x + w - radius, y + h - radius],
      [x + radius, y + h - radius], [x + radius, y + radius]]
    return corners.flatMap(([cx, cy], corner) => Array.from({ length: 9 }, (_, step) => {
      const angle = (corner - 1 + step / 8) * Math.PI / 2
      return { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius }
    }))
  }
  return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]
}

function insideConvex(segment, polygon) {
  let enter = 0
  let exit = 1
  for (const [index, start] of polygon.entries()) {
    const side = subtract(polygon[(index + 1) % polygon.length], start)
    const rate = cross(side, segment.direction)
    const initial = cross(side, subtract(segment.a, start))
    if (near(rate, 0)) {
      if (initial <= epsilon) return false
      continue
    }
    const boundary = (epsilon - initial) / rate
    if (rate > 0) enter = Math.max(enter, boundary)
    else exit = Math.min(exit, boundary)
    if (enter >= exit - epsilon) return false
  }
  return enter < exit - epsilon
}

function polygonsOverlap(left, right) {
  const extents = (vertices, axis) => {
    const values = vertices.map((point) => cross(axis, point))
    return [Math.min(...values), Math.max(...values)]
  }
  return [left, right].every((polygon) => polygon.every((start, index) => {
    const axis = subtract(polygon[(index + 1) % polygon.length], start)
    const [lo, hi] = extents(left, axis)
    const [otherLo, otherHi] = extents(right, axis)
    return Math.min(hi, otherHi) - Math.max(lo, otherLo) > epsilon
  }))
}

export function edgeName(edge) {
  const label = edge.label?.lines?.join('')
  return label ? `${edge.from}→${edge.to}（${label}）` : `${edge.from}→${edge.to}`
}

export function auditGeometry(geometry) {
  const edges = geometry.edges.map((edge, index) => ({ ...edge, index, segments: polylineSegments(edge.points) }))
  const contacts = { crossing: [], overlap: [], touch: [], node: [], label: [] }
  const nodePolygons = geometry.nodes.map((node) => ({ id: node.id, polygon: polygonFor(node) }))
  const labels = edges.filter((edge) => edge.label).map((edge) => ({ edge, polygon: polygonFor(edge.label) }))
  for (const left of edges) {
    const name = edgeName(left)
    for (const right of edges.slice(left.index + 1)) {
      for (const { kind, ...hit } of realContacts(left, right)) {
        contacts[kind].push({ edges: [name, edgeName(right)], indices: [left.index, right.index], ...hit })
      }
    }
    for (const { id, polygon } of nodePolygons) {
      if (id === left.from || id === left.to) continue
      if (left.segments.some((segment) => insideConvex(segment, polygon))) contacts.node.push({ edge: name, node: id })
    }
  }
  for (const [index, { edge, polygon }] of labels.entries()) {
    const name = edgeName(edge)
    for (const other of labels.slice(index + 1)) {
      if (polygonsOverlap(polygon, other.polygon)) contacts.label.push({ label: name, otherLabel: edgeName(other.edge) })
    }
    for (const node of nodePolygons) {
      if (polygonsOverlap(polygon, node.polygon)) contacts.label.push({ label: name, node: node.id })
    }
    for (const line of edges) {
      if (line.segments.some((segment) => insideConvex(segment, polygon))) {
        contacts.label.push({ label: name, edge: edgeName(line) })
      }
    }
  }
  return contacts
}

function shifted(point, direction, length) {
  const scale = length / Math.hypot(direction.x, direction.y)
  return at(point, direction, scale)
}

export function auditEndpoints(geometry) {
  const nodes = new Map(geometry.nodes.map((node) => [node.id, polygonFor(node)]))
  return geometry.edges.flatMap((edge) => {
    const segments = polylineSegments(edge.points)
    const first = segments[0]
    const last = segments.at(-1)
    const issues = []
    if (!first) return [{ edge: edgeName(edge), port: 'empty' }]
    const before = shifted(first.a, first.direction, -8)
    const after = shifted(last.b, last.direction, 8)
    if (!insideConvex(polylineSegments([before, first.a])[0], nodes.get(edge.from))) {
      issues.push({ edge: edgeName(edge), port: 'source' })
    }
    if (!insideConvex(polylineSegments([last.b, after])[0], nodes.get(edge.to))) {
      issues.push({ edge: edgeName(edge), port: 'target' })
    }
    return issues
  })
}
