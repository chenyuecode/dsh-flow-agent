import { layoutDoc } from './vendor/layout.mjs'
import { measureLine, wrapText } from './vendor/metrics.mjs'
import { renderSvg } from './vendor/svg.mjs'
import { routeFlowEdges } from './router.mjs'
import { MAX_LAYOUT_COORDINATE } from '../../shared/flow-layout-limits.mjs'

const fontSize = 17
const step = { fill: '#0D3056', stroke: '#6288AB', strokeWidth: 1.5 }
const decision = { fill: '#164573', stroke: '#65CBFF', strokeWidth: 1.7 }
const exception = { fill: '#482E39', stroke: '#FF8A79', strokeWidth: 1.7 }
const mainColor = '#65CBFF'
const exceptionColor = '#FF8A79'
const exceptionText = '#FF9989'
const supplementColor = '#FFBC68'

// Existing graphs store both replenishment and rejection as "exception".
// Recolour only an identified shortage leading to a replenishment action.
// The saved edge kind continues to control routing, editing and exports.
const shortage = /不足|不够|短缺|欠缺|缺少|缺失|缺料|缺货|缺件|不齐|未齐|未备齐|不完整|待补|需补|\b(?:insufficient|missing|shortage)\b/iu
const replenishment = /采购|采买|申购|调拨|补[充齐足全交领录购货料件办签]|备料|申领|\b(?:purchase|replenish|restock|procure)\b/iu
const rejection = /不通过|未通过|驳回|拒绝|否决|不予|退回|终止|取消|失败|报废|不合格|无需|不必|不需要|禁止|跳过|\b(?:reject(?:ed)?|fail(?:ed)?|cancel(?:led)?)\b/iu

function isSupplement(edge, source, target) {
  if (edge.kind !== 'exception' || source.kind !== 'decision' || target.kind !== 'step') return false
  const condition = (edge.label ?? '').trim()
  if (!replenishment.test(target.label) || rejection.test(condition) || rejection.test(target.label)) return false
  return shortage.test(condition) || (/^(?:否|无|没有|no)$/iu.test(condition) && /足够|充足|齐全|备齐|够用|完整/.test(source.label))
}

const point = (x, y) => ({ x, y })
const right = (box) => box.x + box.w
const bottom = (box) => box.y + box.h
const edgePriority = (kind) => kind === 'normal' ? 0 : 1
const gapBetweenColumns = 36
const manualNodeGap = 26
const horizontalPadding = 13
const verticalPadding = 16
const chineseWords = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh-CN', { granularity: 'word' }) : null
const containsHan = /\p{Script=Han}/u
const trailingMark = /^[，。！？、：；）》】〕…,.!?:;%]+$/u

function wrapChinese(paragraph, maxWidth, getWidth) {
  if (getWidth(paragraph) <= maxWidth) return [paragraph]
  if (!chineseWords || !containsHan.test(paragraph)) return null
  const units = []
  for (const { segment } of chineseWords.segment(paragraph)) {
    if (units.length && (trailingMark.test(segment) || !segment.trim())) {
      units[units.length - 1] += segment
    } else {
      units.push(segment)
    }
  }

  // Find word breaks with similar line widths. Giving every line the
  // same cost discourages a short, isolated final character.
  const widths = units.map(getWidth)
  if (widths.some((width) => width > maxWidth)) return null
  const cost = Array(units.length + 1).fill(Infinity)
  const next = Array(units.length)
  cost[units.length] = 0
  for (let start = units.length - 1; start >= 0; start -= 1) {
    let width = 0
    for (let end = start + 1; end <= units.length; end += 1) {
      width += widths[end - 1]
      if (width > maxWidth) break
      const orphan = width <= fontSize ? maxWidth * maxWidth * 4 : 0
      const candidate = (maxWidth - width) ** 2 + orphan + cost[end]
      if (candidate < cost[start]) {
        cost[start] = candidate
        next[start] = end
      }
    }
  }
  const lines = []
  for (let start = 0; start < units.length; start = next[start]) {
    lines.push(units.slice(start, next[start]).join('').trimEnd())
  }
  return lines
}

// The upstream wrapper preserves explicit newlines and CJK words. Break a
// single oversized token too, so identifiers and URLs stay inside a node.
export function wrapNodeLabel(label, maxWidth, measurer, bold = false) {
  const measure = measurer && ((text, style) => measurer(text, { ...style, bold }))
  const style = { fontSize }
  const getWidth = (text) => measureLine(text, style, measure)
  const paragraphs = label.split('\n')
  const balanced = paragraphs.map((line) => wrapChinese(line, maxWidth, getWidth)
    ?? wrapText(line, style, { maxWidth, measurer: measure }).lines).flat()
  const lines = balanced.flatMap((line) => {
    if (getWidth(line) <= maxWidth) return [line]
    const slices = []
    let current = ''
    let width = 0
    for (const char of line) {
      const advance = getWidth(char)
      if (current && width + advance > maxWidth) {
        slices.push(current)
        current = ''
        width = 0
      }
      current += char
      width += advance
    }
    if (current) slices.push(current)
    return slices
  })
  const width = Math.max(...lines.map(getWidth))
  return { lines, width }
}

function nodeDocument(node, showException, measurer, portDemand, branchDemand, parallelDemand) {
  const isDecision = node.kind === 'decision'
  const type = isDecision ? decision : step
  const text = wrapNodeLabel(node.label, 122, measurer, isDecision)
  // For diamonds, reserve the taper at the first and last text baselines.
  // Only busy hubs grow. Reserve room on four sides for distinct arrows,
  // including flows made mostly of parallel links or return loops.
  const perimeterSpace = portDemand > 16 ? 24 + 12 * Math.ceil(portDemand / 4) : 0
  const parallelSpace = parallelDemand > 16 ? 20 + 10 * (parallelDemand + 1) : 0
  const branchSpace = branchDemand > 3 ? 20 + 24 * Math.ceil((branchDemand - 1) / 2) : 0
  const height = isDecision
    ? Math.max(100, 64 + text.lines.length * 28, perimeterSpace, branchSpace)
    : Math.max(52, 22 + text.lines.length * 23, perimeterSpace, branchSpace)
  const taper = isDecision ? height / (height - (text.lines.length - 1) * 22 - 18) : 1
  const width = Math.ceil(Math.max(isDecision ? 165 : 116, (text.width + (isDecision ? 10 : 30)) * taper, perimeterSpace, parallelSpace))
  return {
    id: node.id,
    label: text.lines.join('\n'),
    shape: isDecision ? 'diamond' : 'rounded',
    align: 'center',
    bold: isDecision,
    mono: false,
    dashed: false,
    fontSize,
    color: '#F4F7FF',
    ...type,
    ...(showException ? exception : {}),
    size: [width, height],
    lines: text.lines,
  }
}

function placeNodes(geometry, edgeList) {
  const byId = new Map(geometry.nodes.map((node) => [node.id, node]))
  const rows = []
  for (const node of geometry.nodes) (rows[node.layer] ??= []).push(node)
  const incoming = new Map(geometry.nodes.map(({ id }) => [id, []]))
  const outgoing = new Map(geometry.nodes.map(({ id }) => [id, []]))
  for (const edge of edgeList) {
    const source = byId.get(edge.from)
    const target = byId.get(edge.to)
    if (edge.kind === 'return' || source.layer >= target.layer) continue
    incoming.get(edge.to).push(edge)
    outgoing.get(edge.from).push(edge)
  }

  // Favor the uninterrupted normal path when a correction adds a new branch.
  const main = new Set()
  let current = rows[0].find((node) => outgoing.get(node.id).some((edge) => edge.kind === 'normal')) ?? rows[0][0]
  while (current) {
    main.add(current.id)
    const onward = outgoing.get(current.id).find((edge) => edge.kind === 'normal')
    current = onward ? byId.get(onward.to) : undefined
  }

  const widths = []
  for (const row of rows) {
    const preferences = row.map((node) => {
      const edges = incoming.get(node.id)
      const parent = edges.find((edge) => edge.kind === 'normal') ?? edges[0]
      const branches = parent?.kind === 'exception' && outgoing.get(parent.from).some(({ to }) => to !== node.id)
      const mainNode = main.has(node.id)
      return {
        node,
        order: mainNode ? 0 : parent?.kind === 'normal' ? 1 : 2,
        column: mainNode ? 0 : parent ? byId.get(parent.from).column + Number(branches) : 0,
      }
    }).sort((a, b) => a.order - b.order || a.column - b.column || a.node.index - b.node.index)
    const used = new Set()
    for (const { node, column } of preferences) {
      let available = column
      while (used.has(available)) available += 1
      used.add(available)
      node.column = available
      widths[available] = Math.max(widths[available] ?? 0, node.w)
    }
  }

  const centers = []
  const gutters = []
  let left = 0
  for (let column = 0; column < widths.length; column += 1) {
    const width = widths[column] ?? 0
    centers.push(left + width / 2)
    gutters.push(left + width + gapBetweenColumns / 2)
    left += width + gapBetweenColumns
  }

  const bands = []
  let top = 0
  for (const [index, row] of rows.entries()) {
    let lowest = top
    for (const node of row) {
      const inputs = incoming.get(node.id)
      const sideBranch = inputs.length > 0 && inputs.every((edge) => edge.kind === 'exception')
        && inputs.some((edge) => {
          const source = byId.get(edge.from)
          return source.layer === node.layer - 1 && source.shape === 'diamond' && source.column < node.column
        })
      const previous = rows[index - 1]?.find((item) => item.column === node.column)
      const topInColumn = previous ? bottom(previous) + 16 : 0
      const start = sideBranch ? Math.max(topInColumn, top - 42) : top
      node.cx = centers[node.column]
      node.x = node.cx - node.w / 2
      node.y = start
      node.cy = node.y + node.h / 2
      lowest = Math.max(lowest, bottom(node))
    }
    bands.push({ top: Math.min(...row.map(({ y }) => y)), bottom: lowest })
    // Keep space for arrows and labels, including the entry lane of loops.
    top = lowest + 40
  }
  return { byId, bands, gutters }
}

function isLayoutPosition(position) {
  return Number.isFinite(position?.x) && Number.isFinite(position?.y)
    && Math.abs(position.x) <= MAX_LAYOUT_COORDINATE && Math.abs(position.y) <= MAX_LAYOUT_COORDINATE
}

// A candidate center inside this rectangle leaves too little room for a
// route to exit either node and turn clear of the other box.
function blockedCenters(node, other) {
  const dx = (node.w + other.w) / 2 + manualNodeGap
  const dy = (node.h + other.h) / 2 + manualNodeGap
  return { left: other.cx - dx, right: other.cx + dx, top: other.cy - dy, bottom: other.cy + dy }
}

function blocks(box, { x, y }) {
  return box.left < x && x < box.right && box.top < y && y < box.bottom
}

export function canPlaceNode(nodes, nodeId, position) {
  if (!isLayoutPosition(position)) return false
  const node = nodes.find(({ id }) => id === nodeId)
  return Boolean(node && !nodes.some((other) => other !== node && blocks(blockedCenters(node, other), position)))
}

function nearestFreeCenter(node, desired, occupied) {
  const boxes = occupied.map((other) => blockedCenters(node, other))
  if (!boxes.some((box) => blocks(box, desired))) return desired
  // The nearest free point is on a blocker face, or at intersecting faces
  // when another blocker covers that face. Search closer coordinates first.
  const xs = [...new Set([desired.x, ...boxes.flatMap(({ left, right }) => [left, right])])]
    .sort((a, b) => Math.abs(a - desired.x) - Math.abs(b - desired.x) || a - b)
  const ys = [...new Set([desired.y, ...boxes.flatMap(({ top, bottom }) => [top, bottom])])]
    .sort((a, b) => Math.abs(a - desired.y) - Math.abs(b - desired.y) || a - b)
  let best
  let distance = Infinity
  for (const x of xs) {
    const dx = (x - desired.x) ** 2
    if (dx >= distance) break
    for (const y of ys) {
      const displacement = dx + (y - desired.y) ** 2
      if (displacement >= distance) break
      const candidate = point(x, y)
      if (boxes.some((box) => blocks(box, candidate))) continue
      best = candidate
      distance = displacement
      break
    }
  }
  return best
}

function moveCenter(node, { x, y }) {
  Object.assign(node, { cx: x, cy: y, x: x - node.w / 2, y: y - node.h / 2 })
}

export function placeManualNodes(nodes, saved) {
  if (!saved || typeof saved !== 'object') return false
  const fixed = nodes.filter(({ id }) => Object.hasOwn(saved, id) && isLayoutPosition(saved[id]))
  if (!fixed.length) return false
  // Saved nodes keep priority after a graph edit. Resolve conflicting old
  // anchors in spatial order, independent of the graph's node order.
  fixed.sort((a, b) => saved[a.id].y - saved[b.id].y || saved[a.id].x - saved[b.id].x
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const occupied = []
  for (const node of fixed) {
    moveCenter(node, nearestFreeCenter(node, saved[node.id], occupied))
    occupied.push(node)
  }
  const fixedNodes = new Set(fixed)
  const displaced = []
  for (const node of nodes) {
    if (fixedNodes.has(node)) continue
    const center = point(node.cx, node.cy)
    if (fixed.some((other) => blocks(blockedCenters(node, other), center))) displaced.push(node)
    else occupied.push(node)
  }
  for (const node of displaced) {
    moveCenter(node, nearestFreeCenter(node, point(node.cx, node.cy), occupied))
    occupied.push(node)
  }
  return true
}

function intersects(a, b, margin = 0) {
  return a.x < right(b) + margin && b.x < right(a) + margin
    && a.y < bottom(b) + margin && b.y < bottom(a) + margin
}

function segmentBoxes(points) {
  return points.slice(1).map((last, index) => {
    const first = points[index]
    return {
      x: Math.min(first.x, last.x),
      y: Math.min(first.y, last.y),
      w: Math.abs(first.x - last.x),
      h: Math.abs(first.y - last.y),
      first,
      last,
    }
  })
}

function routeEdges(geometry, placement, edges, measurer, parallelCounts, supplements, connections) {
  const routes = routeFlowEdges(geometry.nodes, placement, edges, parallelCounts, connections)
  return edges.map((edge, index) => {
    const { points, gaps, crossingMarks } = routes[index]
    const color = supplements.has(edge) ? supplementColor : edge.kind === 'normal' ? mainColor : exceptionColor
    const label = edge.label ? wrapNodeLabel(edge.label, 130, measurer) : null
    const endAngle = Math.atan2(points.at(-1).y - points.at(-2).y, points.at(-1).x - points.at(-2).x)
    return {
      from: edge.from,
      to: edge.to,
      kind: 'polyline',
      semanticKind: edge.kind,
      displayRole: supplements.has(edge) ? 'supplement' : edge.kind === 'normal' ? 'main' : edge.kind === 'return' ? 'return' : 'reject',
      points,
      gaps,
      crossingMarks,
      endAngle,
      color,
      arrow: 'end',
      arrowShape: 'triangle',
      width: edge.kind === 'normal' ? 1.6 : 1.7,
      style: edge.kind === 'return' ? 'dashed' : 'solid',
      label: label && { lines: label.lines, color: color === exceptionColor ? exceptionText : color,
        fontSize, w: label.width + 10, h: label.lines.length * 21.25 + 4 },
    }
  })
}

function positions(edge, label) {
  const segments = segmentBoxes(edge.points)
  const preferHorizontal = edge.semanticKind !== 'normal'
  const place = (segment) => {
    const horizontal = segment.h === 0
    const span = horizontal ? segment.w : segment.h
    const score = (horizontal === preferHorizontal ? 40 : 0) + Math.min(120, span)
    return { ...segment, horizontal, score }
  }
  const result = []
  for (const segment of segments.map(place).sort((a, b) => b.score - a.score)) {
    const { x, y, w, h, horizontal } = segment
    const offsets = edge.semanticKind === 'return' ? [0.64, 0.45, 0.8, 0.3, 0.16] : [0.5, 0.7, 0.3, 0.86, 0.14]
    for (const ratio of offsets) {
      if (horizontal) {
        result.push(point(x + w * ratio - label.w / 2, y - label.h - 6))
        result.push(point(x + w * ratio - label.w / 2, y + 5))
      } else {
        result.push(point(x + 7, y + h * ratio - label.h / 2))
        result.push(point(x - label.w - 7, y + h * ratio - label.h / 2))
      }
    }
  }
  return result
}

function leaderCrossings(points, paths) {
  const gaps = []
  for (const [index, segment] of segmentBoxes(points).entries()) {
    const horizontal = segment.h === 0
    for (const path of paths) {
      if (horizontal === (path.h === 0)) continue
      const x = horizontal ? path.x : segment.x
      const y = horizontal ? segment.y : path.y
      const span = horizontal ? x - segment.x : y - segment.y
      const length = horizontal ? segment.w : segment.h
      const alongPath = horizontal ? y - path.y : x - path.x
      if (span > 1 && length - span > 1 && alongPath >= 0 && alongPath <= path.w + path.h) {
        gaps.push({ x, y, segment: index, radius: Math.min(2.8, span / 2, (length - span) / 2) })
      }
    }
  }
  return gaps
}

// Dense parallel paths may need a callout in the margin. Its faint leader
// starts on the labeled edge, clears text and nodes, and skips across strokes.
function marginLabel(edge, label, occupied, paths, left, rightEdge) {
  const leaders = []
  for (const segment of segmentBoxes(edge.points)) {
    const horizontal = segment.h === 0
    for (const ratio of [0.5, 0.3, 0.7, 0.16, 0.84]) {
      const anchor = point(segment.x + segment.w * ratio, segment.y + segment.h * ratio)
      for (const shift of horizontal ? [-10, 10, -20, 20] : [0]) {
        const y = anchor.y + shift
        for (const direction of [1, -1]) {
          const outer = direction === 1 ? rightEdge : left
          const rail = outer + direction * 10
          const near = outer + direction * 20
          const x = direction === 1 ? near : near - label.w
          let top = y - label.h / 2
          let candidate = { ...label, x, y: top }
          for (const box of occupied.toSorted((a, b) => a.y - b.y)) {
            if (!intersects(candidate, box, 4)) continue
            top = bottom(box) + 5
            candidate = { ...candidate, y: top }
          }
          const endY = top + label.h / 2
          const points = [anchor, point(anchor.x, y), point(rail, y), point(rail, endY), point(near, endY)]
            .filter((position, index, all) => index === 0 || position.x !== all[index - 1].x || position.y !== all[index - 1].y)
          const segments = segmentBoxes(points)
          if (segments.some((item) => occupied.some((box) => intersects(item, box, 2)))) continue
          if (segments.some((item) => paths.some((path) => item.h === path.h && item.h === 0
            ? Math.abs(item.y - path.y) < 2 && item.x < right(path) && path.x < right(item)
            : item.w === path.w && item.w === 0 && Math.abs(item.x - path.x) < 2 && item.y < bottom(path) && path.y < bottom(item)))) continue
          const gaps = leaderCrossings(points, paths)
          const cost = Math.abs(near - anchor.x) + Math.abs(endY - anchor.y) + 10 * gaps.length
          leaders.push({ ...candidate, cost, leader: { points, gaps } })
        }
      }
    }
  }
  leaders.sort((a, b) => a.cost - b.cost)
  return leaders[0]
}

function topOrBottomLabel(edge, label, occupied, paths, top, bottomEdge) {
  const swapPoint = ({ x, y }) => point(y, x)
  const swapBox = ({ x, y, w, h }) => ({ x: y, y: x, w: h, h: w })
  const transposed = marginLabel({ ...edge, points: edge.points.map(swapPoint) }, swapBox(label),
    occupied.map(swapBox), paths.map(swapBox), top, bottomEdge)
  if (!transposed) return null
  return {
    ...label,
    ...swapBox(transposed),
    cost: transposed.cost,
    leader: {
      points: transposed.leader.points.map(swapPoint),
      gaps: transposed.leader.gaps.map((gap) => ({ ...gap, ...swapPoint(gap) })),
    },
  }
}

function positionLabels(geometry, manual) {
  const occupied = [...geometry.nodes]
  const allPaths = geometry.edges.flatMap(({ points }) => segmentBoxes(points))
  const left = Math.min(...geometry.nodes.map(({ x }) => x), ...allPaths.map(({ x }) => x))
  const rightEdge = Math.max(...geometry.nodes.map(right), ...allPaths.map(right))
  const top = Math.min(...geometry.nodes.map(({ y }) => y), ...allPaths.map(({ y }) => y))
  const bottomEdge = Math.max(...geometry.nodes.map(bottom), ...allPaths.map(bottom))
  let fallbackY = Math.min(...geometry.nodes.map(({ y }) => y))
  for (const edge of geometry.edges) {
    const label = edge.label
    if (!label) continue
    const clean = positions(edge, label).map((candidate) => ({ ...label, ...candidate }))
      .find((candidate) => !occupied.some((box) => intersects(candidate, box, 3))
        && !allPaths.some((line) => intersects(candidate, line, 4)))
    const callout = clean ? null : marginLabel(edge, label, occupied, allPaths, left, rightEdge)
      ?? (manual ? topOrBottomLabel(edge, label, occupied, allPaths, top, bottomEdge) : null)
    if (clean || callout) {
      Object.assign(label, clean ?? callout)
    } else {
      const anchor = edge.points.reduce((best, next) => next.x > best.x ? next : best)
      fallbackY = Math.max(fallbackY, anchor.y - label.h / 2)
      let candidate = { ...label, x: rightEdge + 20, y: fallbackY }
      for (const box of occupied.toSorted((a, b) => a.y - b.y)) {
        if (intersects(candidate, box, 4)) candidate.y = bottom(box) + 5
      }
      fallbackY = bottom(candidate) + 5
      const points = [anchor, point(candidate.x - 8, anchor.y),
        point(candidate.x - 8, candidate.y + label.h / 2), point(candidate.x, candidate.y + label.h / 2)]
      Object.assign(label, candidate, { leader: { points, gaps: leaderCrossings(points, allPaths) } })
    }
    label.background = 'none'
    occupied.push(label)
  }
}

function sizeCanvas(geometry, manual) {
  const boxes = [
    ...geometry.nodes,
    ...geometry.edges.flatMap(({ points, label }) => label ? [...segmentBoxes(points), label] : segmentBoxes(points)),
  ]
  if (manual) {
    for (const { label } of geometry.edges) {
      if (label?.leader) boxes.push(...segmentBoxes(label.leader.points))
    }
  }
  const minX = Math.min(...boxes.map(({ x }) => x))
  const minY = Math.min(...boxes.map(({ y }) => y))
  return {
    x: minX - horizontalPadding,
    y: minY - verticalPadding,
    width: Math.max(...boxes.map(right)) - minX + horizontalPadding * 2,
    height: Math.max(...boxes.map(bottom)) - minY + verticalPadding * 2,
  }
}

export function renderFlow(graph, measurer, manualPositions = {}, connections = []) {
  if (!graph?.nodes?.length) return null
  const nodeOrder = new Map(graph.nodes.map(({ id }, index) => [id, index]))
  const edges = graph.edges.filter(({ from, to }) => nodeOrder.has(from) && nodeOrder.has(to))
  const byNodeAndCondition = [...edges].sort((a, b) => nodeOrder.get(a.from) - nodeOrder.get(b.from)
    || nodeOrder.get(a.to) - nodeOrder.get(b.to) || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0)
    || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0))
  const ranking = byNodeAndCondition.filter(({ kind }) => kind !== 'return')
    .sort((a, b) => edgePriority(a.kind) - edgePriority(b.kind))
  const portDemand = new Map(graph.nodes.map(({ id }) => [id, 0]))
  const children = new Map(graph.nodes.map(({ id }) => [id, new Set()]))
  const parents = new Map(graph.nodes.map(({ id }) => [id, new Set()]))
  const parallelCounts = new Map(graph.nodes.map(({ id }) => [id, new Map()]))
  for (const { from, to, kind } of edges) {
    portDemand.set(from, portDemand.get(from) + 1)
    portDemand.set(to, portDemand.get(to) + 1)
    if (kind === 'return' || from === to) continue
    children.get(from).add(to)
    parents.get(to).add(from)
    const peers = parallelCounts.get(from)
    peers.set(to, (peers.get(to) ?? 0) + 1)
  }
  const parallelDemand = new Map(graph.nodes.map(({ id }) => [id, 0]))
  for (const [from, peers] of parallelCounts) {
    for (const [to, count] of peers) {
      parallelDemand.set(from, Math.max(parallelDemand.get(from), count))
      parallelDemand.set(to, Math.max(parallelDemand.get(to), count))
    }
  }
  const supplements = new Set(ranking.filter(edge =>
    isSupplement(edge, graph.nodes[nodeOrder.get(edge.from)], graph.nodes[nodeOrder.get(edge.to)])))
  const supplementArrival = new Set([...supplements].map(({ to }) => to))
  const normalArrival = new Set(ranking.filter(({ kind }) => kind === 'normal').map(({ to }) => to))
  const exceptionArrival = new Set(ranking.filter(edge => edge.kind === 'exception' && !supplements.has(edge)).map(({ to }) => to))
  const doc = {
    title: graph.title,
    theme: 'dark',
    direction: 'TB',
    canvas: { grid: 1, padding: 0, nodeSpacing: gapBetweenColumns, rankSpacing: 40 },
    nodes: graph.nodes.map((node) => {
      const inferredException = node.kind === 'step' && node.tone === undefined
        && exceptionArrival.has(node.id) && !normalArrival.has(node.id)
      const onlySupplement = supplementArrival.has(node.id) && !exceptionArrival.has(node.id)
      const showException = (node.tone === 'exception' || inferredException) && !onlySupplement
      return nodeDocument(node, showException, measurer, portDemand.get(node.id),
        Math.max(children.get(node.id).size, parents.get(node.id).size), parallelDemand.get(node.id))
    }),
    edges: ranking.map((edge) => ({ ...edge, fromSide: 'auto', toSide: 'auto' })),
    groups: [],
    legend: [],
  }
  const geometry = layoutDoc(doc, { measurer })
  const placement = placeNodes(geometry, ranking)
  placement.manual = placeManualNodes(geometry.nodes, manualPositions)
  for (const [index, node] of geometry.nodes.entries()) {
    node.lines = doc.nodes[index].lines
    node.displayRole = node.fill === exception.fill ? 'correction' : node.shape === 'diamond' ? 'decision' : 'step'
  }
  geometry.edges = routeEdges(geometry, placement, byNodeAndCondition, measurer, parallelCounts, supplements, connections)
  positionLabels(geometry, placement.manual)
  const rendered = new Map(byNodeAndCondition.map((edge, index) => [edge, geometry.edges[index]]))
  geometry.edges = edges.map((edge) => rendered.get(edge))
  geometry.viewBox = sizeCanvas(geometry, placement.manual)
  return { geometry, svg: renderSvg(doc, geometry, { background: false }) }
}

// The host renders the PDF. Replay only the widths measured by the
// canvas so line breaks and routes use the same font metrics on both sides.
export function flowMeasurer(widths, measure) {
  return (text, style) => {
    const key = `${style.fontSize}/${style.bold ? 1 : 0}/${text}`
    const cached = widths[key]
    if (Number.isFinite(cached) && cached >= 0 && cached <= 20000) return cached
    if (measure) {
      const width = measure(text, style)
      widths[key] = width
      return width
    }
  }
}

export function renderExportSvg(geometry, title, { white = false, width, height, nativePdf = false } = {}) {
  // A narrow outline keeps the approved cyan, amber and coral visible on
  // white paper as well as when the transparent PNG is placed on a slide.
  const edges = geometry.edges.flatMap(edge => [
    { ...edge, color: '#27425C', width: edge.width + 1.3, label: null },
    { ...edge, label: edge.label && { ...edge.label, background: '#0D3056' } },
  ])
  const svg = renderSvg({ title, theme: 'light' }, { ...geometry, edges }, { background: white, width, height, nativePdf })
  // Unlike zooming the interactive canvas, resizing a file should also scale its strokes.
  return svg.replaceAll(' vector-effect="non-scaling-stroke"', '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '\uFFFD')
}
