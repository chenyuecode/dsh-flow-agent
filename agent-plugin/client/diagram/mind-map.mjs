import { mindTree, mindBranchLayout } from '../../shared/mind-tree.mjs'
import { placeManualNodes, wrapNodeLabel } from './flow.mjs'
import { routeFixedEdges } from './router.mjs'
import { layoutTwoSided } from './vendor/markmap-layout.mjs'
import { escapeXml, roundedPolylinePath } from './vendor/svg.mjs'

const screenColors = ['#74CBF5', '#78DAC1', '#B6ADF4', '#F4BF80']
const paperColors = ['#337A9F', '#297D6C', '#7163AB', '#9B672E']
const padding = 24
const lineHeight = 23
// Use part of the existing 13-unit text inset on each side, without
// changing topic boxes, saved positions, folding layout or exported SVG.
export const mindToggleInset = 11
const normal = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }
const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }

function port(node, side) {
  const [dx, dy] = normal[side]
  return { x: node.cx + dx * node.w / 2, y: node.cy + dy * node.h / 2 }
}

function facingSide(parent, child) {
  const dx = Math.abs(child.cx - parent.cx), dy = Math.abs(child.cy - parent.cy)
  const gapX = dx - (parent.w + child.w) / 2, gapY = dy - (parent.h + child.h) / 2
  // Only compare opposite pairs with an open gap on their respective axis.
  if (gapX <= 0 || (gapY > 0 && Math.hypot(dx, gapY) < Math.hypot(gapX, dy))) {
    return child.cy < parent.cy ? 'top' : 'bottom'
  }
  return child.cx < parent.cx ? 'left' : 'right'
}

const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

// The convex hull of a cubic contains the curve. Subdivide only ambiguous
// spans, including very long links where a fixed number of samples misses boxes.
function touchesBox([a, b, c, d], node, gap, depth = 0) {
  if (Math.max(a.x, b.x, c.x, d.x) <= node.x - gap || Math.min(a.x, b.x, c.x, d.x) >= node.x + node.w + gap
    || Math.max(a.y, b.y, c.y, d.y) <= node.y - gap || Math.min(a.y, b.y, c.y, d.y) >= node.y + node.h + gap) return false
  if (depth >= 9) return true
  const ab = middle(a, b), bc = middle(b, c), cd = middle(c, d)
  const left = middle(ab, bc), right = middle(bc, cd), center = middle(left, right)
  return touchesBox([a, ab, left, center], node, gap, depth + 1) || touchesBox([center, right, cd, d], node, gap, depth + 1)
}

function branchCurve(nodes, parent, child, fromSide, toSide) {
  const a = port(parent, fromSide), d = port(child, toSide)
  const [ax, ay] = normal[fromSide], [dx, dy] = normal[toSide]
  const run = (d.x - a.x) * ax + (d.y - a.y) * ay
  const rise = (a.x - d.x) * dx + (a.y - d.y) * dy
  const same = fromSide === toSide
  if (!same && (run <= 0 || rise <= 0)) return null
  // A free pair keeps Markmap's original midpoint handles. For two ports on
  // the same side, bow outward beyond both boxes instead of doubling back.
  const bow = Math.min(84, Math.max(32, Math.abs(ax ? d.y - a.y : d.x - a.x) * .36))
  const out = same ? bow + Math.max(0, run) : run / 2
  const back = same ? bow + Math.max(0, rise) : rise / 2
  const points = [a, { x: a.x + ax * out, y: a.y + ay * out }, { x: d.x + dx * back, y: d.y + dy * back }, d]
  return nodes.some(n => touchesBox(points, n, n === parent || n === child ? -1e-7 : 3)) ? null : points
}

// In a tall fan the curve may graze another child even when the column
// between levels is clear. Check a rounded elbow before searching the grid.
function branchElbow(nodes, parent, child, fromSide, toSide) {
  const sign = normal[fromSide][0]
  if (!sign || opposite[fromSide] !== toSide) return null
  const a = port(parent, fromSide), d = port(child, toSide)
  if (a.y === d.y || (d.x - a.x) * sign < 26) return null
  const x = (a.x + d.x) / 2
  const points = [a, {x, y:a.y}, {x, y:d.y}, d]
  // Include the 8-unit round corners plus 3 units of clearance.
  for (let i = 1; i < points.length; i++) {
    const start = points[i-1], end = points[i]
    const left = Math.min(start.x, end.x) - 11, right = Math.max(start.x, end.x) + 11
    const top = Math.min(start.y, end.y) - 11, bottom = Math.max(start.y, end.y) + 11
    if (nodes.some(n => n !== parent && n !== child && n.x < right && n.x + n.w > left &&
        n.y < bottom && n.y + n.h > top)) return null
  }
  return points
}

function branchEdges(nodes, moved, connections) {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const links = Array.isArray(connections) ? connections : []
  const edges = []
  for (const child of nodes) {
    if (!child.parentId) continue
    const parent = byId.get(child.parentId)
    const saved = links.find(link => link?.from === parent.id && link.to === child.id
      && !link.label && (!link.kind || link.kind === 'normal'))
    const side = moved.has(parent.id) || moved.has(child.id) ? facingSide(parent, child) : child.direction
    const fromSide = typeof saved?.fromSide === 'string' && Object.hasOwn(normal, saved.fromSide) ? saved.fromSide : side
    const toSide = typeof saved?.toSide === 'string' && Object.hasOwn(normal, saved.toSide) ? saved.toSide : opposite[side]
    const curve = branchCurve(nodes, parent, child, fromSide, toSide)
    const points = curve ?? branchElbow(nodes, parent, child, fromSide, toSide)
    edges.push({ from: parent.id, to: child.id, fromSide, toSide, points, cubic: !!curve })
  }
  const detours = edges.filter(edge => !edge.points)
  if (detours.length) {
    // A 14-unit sibling gap in a mind map admits the flow router's 26-unit
    // leads at double resolution. Convert back before layout or export.
    const boxes = nodes.map(n => ({ id: n.id, x: n.x * 2, y: n.y * 2, w: n.w * 2, h: n.h * 2, cx: n.cx * 2, cy: n.cy * 2 }))
    // Reserve existing straight runs and elbows directly, without routing them again.
    const reserved = []
    for (const { cubic, fromSide, toSide, points } of edges) {
      if (!points) continue
      if (cubic && (opposite[fromSide] !== toSide || (points[0].x !== points[3].x && points[0].y !== points[3].y))) continue
      reserved.push((cubic ? [points[0], points[3]] : points).map(p => ({ x:p.x*2, y:p.y*2 })))
    }
    const routes = routeFixedEdges(boxes, detours, reserved)
    detours.forEach((edge, i) => {
      // If inherited coordinates leave no route through the surrounding topics,
      // keep the requested ports and still route outside the two endpoint boxes.
      const route = routes[i] ?? routeFixedEdges(boxes.filter(n => n.id === edge.from || n.id === edge.to), [edge])[0]
      if (!route) throw new Error(`无法定位脑图连线端口（${edge.from} → ${edge.to}）。`)
      edge.points = route.points.map(({ x, y }) => ({ x: x / 2, y: y / 2 }))
    })
  }
  return edges
}

export function renderMindMap(graph, measurer, folded, branches = mindBranchLayout(graph), positions, connections = []) {
  const root = mindTree(graph)
  if (!root) return null
  const textById = new Map()
  const sizes = new Map()
  const measure = (topic, depth, branch, parents) => {
    const text = wrapNodeLabel(topic.label, depth === 0 ? 205 : 178, measurer, depth < 2)
    const path = [...parents, topic.label]
    textById.set(topic.id, { ...text, branch, path })
    sizes.set(topic.id, {
      width: Math.max(depth === 0 ? 96 : 62, Math.ceil(text.width) + (depth === 0 ? 40 : 26)),
      height: text.lines.length * lineHeight + (depth === 0 ? 24 : depth === 1 ? 17 : 10),
    })
    topic.children.forEach(child => measure(child, depth + 1, depth ? branch : branches[child.id].color, path))
  }
  measure(root, 0, 0, [])
  const placed = layoutTwoSided(root, { sizes, folded, levelGap: 36, siblingGap: 14, branchSide: child => branches[child.id].side })
  const nodes = placed.nodes.map(({ node, rect, parent, depth, direction, folded: closed }) => ({
    id: node.id, label: node.label, lines: textById.get(node.id).lines, branch: textById.get(node.id).branch, path: textById.get(node.id).path,
    depth, parentId: parent?.node.id, direction, closed, children: node.children.length,
    x: rect.x, y: rect.y, w: rect.width, h: rect.height, cx: rect.x + rect.width / 2, cy: rect.y + rect.height / 2,
  }))
  const moved = new Set()
  if (placeManualNodes(nodes, positions)) {
    const byId = new Map(nodes.map(node => [node.id, node]))
    for (const node of nodes) {
      const old = placed.byId.get(node.id).rect
      if (old.x !== node.x || old.y !== node.y) moved.add(node.id)
      if (node.parentId) node.direction = node.cx >= byId.get(node.parentId).cx ? 'right' : 'left'
    }
  }
  const edges = branchEdges(nodes, moved, connections)
  const points = edges.flatMap(edge => edge.points)
  const x = Math.min(...nodes.map(n => n.x), ...points.map(p => p.x)) - padding
  const y = Math.min(...nodes.map(n => n.y), ...points.map(p => p.y)) - padding
  const viewBox = { x, y,
    width: Math.max(...nodes.map(n => n.x + n.w), ...points.map(p => p.x)) + padding - x,
    height: Math.max(...nodes.map(n => n.y + n.h), ...points.map(p => p.y)) + padding - y }
  const geometry = { diagramType: 'mindmap', nodes, edges, viewBox }
  return { geometry, svg: mindMapSvg(geometry, graph.title) }
}

export function mindMapSvg(geometry, title, { width, height, white = false, paper = false, nativePdf = false, fontSize = 17 } = {}) {
  const { nodes, viewBox: box } = geometry
  const byId = new Map(nodes.map(node => [node.id, node]))
  const colors = paper ? paperColors : screenColors
  const font = nativePdf ? 'STHeiti' : "system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif"
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escapeXml(title)}" width="${width ?? box.width}" height="${height ?? box.height}" viewBox="${box.x} ${box.y} ${box.width} ${box.height}">`]
  if (white) parts.push(`<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" fill="#ffffff"/>`)
  const scale = fontSize / 17
  for (const edge of geometry.edges) {
    const node = byId.get(edge.to)
    const points = scale === 1 ? edge.points : edge.points.map(p => ({ x: p.x * scale, y: p.y * scale }))
    const d = edge.cubic ? `M ${points[0].x} ${points[0].y} C ${points.slice(1).map(p => p.x + ' ' + p.y).join(' ')}`
      : roundedPolylinePath(points, 8 * scale)
    parts.push(`<path data-from="${edge.from}" data-to="${node.id}" data-mind-branch="${node.branch}" d="${d}" data-from-side="${edge.fromSide}" data-to-side="${edge.toSide}" fill="none" stroke="${colors[node.branch]}" stroke-width="${node.depth === 1 ? 3 : 2}"/>`)
  }
  for (const node of nodes) {
    const root = node.depth === 0
    const fill = root ? '#145684' : paper ? '#F1F6FA' : '#113452'
    const ink = root || !paper ? '#F5FAFF' : '#17364E'
    const border = root ? (paper ? '#245779' : '#8AD6FF') : colors[node.branch]
    const indent = !paper && !nativePdf && node.children ? (node.direction === 'left' ? 6 : -6) * scale : 0
    const x = node.x + node.w / 2 + indent, y = node.y + node.h / 2
    parts.push(`<g data-mind-topic="${node.id}" data-mind-branch="${root ? 'root' : node.branch}"><rect x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" rx="${root ? 13 : 8}" fill="${fill}" stroke="${border}" stroke-width="${node.depth < 2 ? 1.8 : 1}"/>`)
    node.lines.forEach((line, i) => {
      const baseline = y + ((i - (node.lines.length - 1) / 2) * lineHeight + 5.8) * (fontSize / 17)
      parts.push(`<text x="${x}" y="${baseline}" text-anchor="middle" font-family="${font}" font-size="${fontSize}" font-weight="${node.depth < 2 ? 600 : 400}" fill="${ink}">${escapeXml(line)}</text>`)
    })
    parts.push('</g>')
  }
  return (parts.join('') + '</svg>').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '\uFFFD')
}
