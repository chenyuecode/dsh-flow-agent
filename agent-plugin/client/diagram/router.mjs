const point = (x, y) => ({ x, y })
const right = (node) => node.x + node.w
const bottom = (node) => node.y + node.h
const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

const east = 0
const west = 1
const south = 2
const north = 3
const directions = [east, west, south, north]
const directionBySide = new Map([['right', east], ['left', west], ['bottom', south], ['top', north]])
const opposite = (direction) => direction ^ 1
const horizontal = (direction) => direction < 2
const clearance = 8
const turnCost = 15
const crossingCost = 295
// Prefer a few extra bends to moving a terminal off the midpoint. A
// crossing still costs more than moving both ends to neighbouring ports.
const offsetCost = 80
const gapRadius = 6

function segments(points) {
  return points.slice(1).map((end, index) => {
    const start = points[index]
    const alongX = start.y === end.y
    const a = alongX ? start.x : start.y
    const b = alongX ? end.x : end.y
    return { alongX, lane: alongX ? start.y : start.x, low: Math.min(a, b), high: Math.max(a, b), index }
  }).filter(({ low, high }) => high > low)
}

function simplify(points) {
  return points.filter((current, index) => {
    if (index === 0 || index === points.length - 1) return true
    const previous = points[index - 1]
    const next = points[index + 1]
    return !(previous.x === current.x && current.x === next.x)
      && !(previous.y === current.y && current.y === next.y)
  })
}

class OccupiedPaths {
  constructor() {
    this.horizontal = []
    this.vertical = []
  }

  add(points) {
    for (const segment of segments(points)) {
      (segment.alongX ? this.horizontal : this.vertical).push(segment)
    }
  }
}

// Each searched row or column is sliced once. A move checks only the
// obstacles and existing strokes that actually meet that line.
function lanes(nodes, occupied, { strokeClearance, junctionClearance, soften }) {
  const cache = [new Map(), new Map()]
  function line(alongX, lane) {
    const cached = cache[Number(alongX)]
    if (cached.has(lane)) return cached.get(lane)
    const obstacles = []
    for (const node of nodes) {
      const acrossLow = alongX ? node.y : node.x
      const acrossHigh = alongX ? bottom(node) : right(node)
      if (lane > acrossLow - clearance && lane < acrossHigh + clearance) {
        obstacles.push({
          node,
          low: (alongX ? node.x : node.y) - clearance,
          high: (alongX ? right(node) : bottom(node)) + clearance,
        })
      }
    }
    const parallel = []
    const touches = []
    const crossings = []
    for (const segment of alongX ? occupied.horizontal : occupied.vertical) {
      if (Math.abs(segment.lane - lane) < strokeClearance) parallel.push(segment)
    }
    for (const segment of alongX ? occupied.vertical : occupied.horizontal) {
      if (lane > segment.low + junctionClearance && lane < segment.high - junctionClearance) {
        crossings.push(segment.lane)
      } else if (lane >= segment.low - 1 && lane <= segment.high + 1) {
        touches.push(segment.lane)
      }
    }
    const data = { obstacles, parallel, touches, crossings }
    cached.set(lane, data)
    return data
  }

  function cost(alongX, lane, first, last, ownNode = null, protect = false) {
    const low = Math.min(first, last)
    const high = Math.max(first, last)
    const data = line(alongX, lane)
    for (const obstacle of data.obstacles) {
      if (obstacle.node !== ownNode && low < obstacle.high && high > obstacle.low) return Infinity
    }
    let penalty = 0
    for (const segment of data.parallel) {
      if (low < segment.high && high > segment.low) {
        if (!soften) return Infinity
        penalty += 800 + 12 * (Math.min(high, segment.high) - Math.max(low, segment.low))
      }
    }
    for (const position of data.touches) {
      if (position < low || position > high) continue
      if (!soften) return Infinity
      penalty += 2 * crossingCost
    }
    for (const position of data.crossings) {
      if (position < low || position > high) continue
      if (protect && !soften) return Infinity
      // A crossing exactly on a grid coordinate is charged only once.
      if (position < high || protect) penalty += crossingCost
    }
    return penalty
  }

  function canTurn(x, y) {
    if (soften) return true
    return [line(true, y), line(false, x)].every(({ crossings, touches }, index) => {
      const coordinate = index === 0 ? x : y
      return !crossings.some((value) => Math.abs(value - coordinate) < junctionClearance)
        && !touches.some((value) => Math.abs(value - coordinate) < junctionClearance)
    })
  }
  return { cost, canTurn }
}

function port(node, direction, offset, incoming) {
  const alongX = horizontal(direction)
  const towardHigh = direction === east || direction === south
  const sign = towardHigh ? 1 : -1
  const halfDepth = alongX ? node.w / 2 : node.h / 2
  const halfLength = alongX ? node.h / 2 : node.w / 2
  const depth = node.shape === 'diamond' ? halfDepth * (1 - Math.abs(offset) / halfLength) : halfDepth
  // Keep both terminals on the contour. The two straight leads fit in the
  // minimum 26-unit gap, with a little extra room for the arrow at the end.
  const outsideDepth = Math.max(halfDepth + clearance, depth + (incoming ? 14 : 12))
  const place = (position) => alongX
    ? point(node.cx + position * sign, node.cy + offset)
    : point(node.cx + offset, node.cy + position * sign)
  return { terminal: place(depth), outside: place(outsideDepth), direction, offset }
}

function manualSidePreferences(node, other, kind, incoming) {
  const dx = other.cx - node.cx
  const dy = other.cy - node.cy
  const side = dx < 0 ? west : east
  const vertical = dy < 0 ? north : south
  const separateX = Math.abs(dx) >= (node.w + other.w) / 2
  const separateY = Math.abs(dy) >= (node.h + other.h) / 2
  const branch = kind === 'exception' && !incoming && node.shape === 'diamond'
  const useSide = separateX && (!separateY || Math.abs(dx) > Math.abs(dy) || branch)
  const primary = useSide ? side : vertical
  const secondary = useSide ? vertical : side
  return [[primary, 0], [secondary, 29], [opposite(secondary), 42], [opposite(primary), 58]]
}

function sidePreferences(node, other, kind, incoming, fanOffset, manual) {
  const dx = other.cx - node.cx
  const dy = other.y - node.y
  const side = dx < 0 ? west : east
  if (manual && node !== other && kind !== 'return') return manualSidePreferences(node, other, kind, incoming)
  if (kind === 'return' || node.layer === other.layer || (incoming ? dy > 0 : dy < 0)) {
    // A self-loop needs distinct exit and entry points on its outer side.
    const outer = node === other || incoming || dx <= 0 ? east : west
    const shoulder = node === other ? (incoming ? -1 : 1) : 0
    return [
      [outer, 0, 22 * shoulder], [opposite(outer), 12, 22 * shoulder],
      [incoming ? north : south, 37, 18 * shoulder], [incoming ? south : north, 44, 18 * shoulder],
    ]
  }
  const vertical = incoming ? north : south
  if (fanOffset !== undefined || (kind === 'exception' && !incoming && node.shape === 'diamond' && dx !== 0)) {
    const verticalOffset = fanOffset === undefined ? 0 : Math.sign(dx) * 12
    return [[side, 0, fanOffset ?? 0], [vertical, 34, verticalOffset], [opposite(side), 55, 0], [opposite(vertical), 65, verticalOffset]]
  }
  return [[vertical, 0], [side, 29], [opposite(side), 42], [opposite(vertical), 58]]
}

function ports(node, other, kind, incoming, taken, drawing, options) {
  const result = []
  const fanOffset = incoming ? options.fanInOffset : options.fanOutOffset
  const fixed = options.pin
  const preferences = fixed ? [[incoming ? fixed.end : fixed.start, 0, 0]]
    : sidePreferences(node, other, kind, incoming, fanOffset, options.manual)
  const centered = !!fixed || (node !== other && fanOffset === undefined)
  for (const [direction, sideCost, preferred = 0] of preferences) {
    const extent = (horizontal(direction) ? node.h : node.w) / 2 - 9
    const spacing = options.portSpacing
    // While dragging just one endpoint, the other one can sit on an offset
    // lane of a parallel route. Keep the preview attached to its actual spot.
    const anchor = options.exact && (incoming ? options.toSpot : options.fromSpot)
    const shifts = [anchor ? (horizontal(direction) ? anchor.y - node.cy : anchor.x - node.cx) : 0]
    for (let index = 1; !options.exact && index * spacing <= extent; index += 1) {
      shifts.push(index * spacing, -index * spacing)
    }
    shifts.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred))
    let choices = 0
    for (const offset of shifts) {
      if (node === other && (!fixed || fixed.start === fixed.end) && (incoming ? offset >= 0 : offset <= 0)) continue
      if (taken.some((existing) => existing.direction === direction && Math.abs(existing.offset - offset) < spacing)) continue
      const candidate = port(node, direction, offset, incoming)
      const { terminal, outside } = candidate
      const alongX = horizontal(direction)
      const lane = alongX ? terminal.y : terminal.x
      const penalty = drawing.cost(alongX, lane, alongX ? terminal.x : terminal.y,
        alongX ? outside.x : outside.y, node, true)
      if (!Number.isFinite(penalty)) continue
      const offsetWeight = !fixed && fanOffset !== undefined && sideCost === 0 ? 3 : 0.64
      const offCenter = centered && offset !== 0 ? offsetCost : 0
      result.push({ ...candidate, cost: sideCost + offCenter + Math.abs(offset - preferred) * offsetWeight + distance(terminal, outside) + penalty })
      choices += 1
      if (choices === options.portsPerSide) break
    }
  }
  return result
}

class SearchQueue {
  items = []

  push(item) {
    const items = this.items
    let index = items.length
    while (index > 0) {
      const parent = (index - 1) >> 1
      if (item.estimate >= items[parent].estimate) break
      items[index] = items[parent]
      index = parent
    }
    items[index] = item
  }

  pop() {
    const items = this.items
    const first = items[0]
    const last = items.pop()
    if (items.length === 0) return first
    let index = 0
    while (2 * index + 1 < items.length) {
      let child = 2 * index + 1
      if (child + 1 < items.length && items[child + 1].estimate < items[child].estimate) child += 1
      if (last.estimate <= items[child].estimate) break
      items[index] = items[child]
      index = child
    }
    items[index] = last
    return first
  }
}

function coordinates(nodes, placement, occupied, start, end, options) {
  const { source, target } = options
  const spread = options.full ? Infinity : 145
  const xLow = Math.min(source.x, target.x) - spread
  const xHigh = Math.max(right(source), right(target)) + spread
  const yLow = Math.min(source.y, target.y) - spread
  const yHigh = Math.max(bottom(source), bottom(target)) + spread
  const xs = new Set()
  const ys = new Set()
  const addX = (x) => { if (x >= xLow && x <= xHigh) xs.add(x) }
  const addY = (y) => { if (y >= yLow && y <= yHigh) ys.add(y) }
  for (const node of nodes) {
    if (node.x > xHigh || right(node) < xLow || node.y > yHigh || bottom(node) < yLow) continue
    addX(node.x - clearance)
    addX(right(node) + clearance)
    addY(node.y - clearance)
    addY(bottom(node) + clearance)
  }
  if (placement.manual) {
    const gapCenter = (axis, extent, add) => {
      const [a, b] = source[axis] < target[axis] ? [source, target] : [target, source]
      const endOfA = a[axis] + a[extent]
      if (endOfA + 2 * clearance <= b[axis]) add((endOfA + b[axis]) / 2)
    }
    gapCenter('x', 'w', addX)
    gapCenter('y', 'h', addY)
  } else {
    for (const x of placement.gutters) addX(x)
    for (let layer = 1; layer < placement.bands.length; layer += 1) {
      const before = placement.bands[layer - 1].bottom
      const after = placement.bands[layer].top
      if (after >= before + 2 * clearance) addY((before + after) / 2)
    }
    const middle = (bottom(source) + target.y) / 2
    if (source.layer < target.layer && middle > bottom(source)) addY(middle)
  }
  for (const { outside } of [...start, ...end]) {
    addX(outside.x)
    addY(outside.y)
  }
  if (options.full && !options.soften) {
    for (const { lane, low, high } of occupied.horizontal) {
      if (low <= xHigh && high >= xLow) {
        addY(lane - 10)
        addY(lane + 10)
      }
    }
    for (const { lane, low, high } of occupied.vertical) {
      if (low <= yHigh && high >= yLow) {
        addX(lane - 10)
        addX(lane + 10)
      }
    }
  }
  for (const rail of [20, 32, 44, 56]) {
    addX(placement.left - rail)
    addX(placement.right + rail)
    addY(placement.top - rail)
    addY(placement.bottom + rail)
  }
  return [[...xs].sort((a, b) => a - b), [...ys].sort((a, b) => a - b)]
}

// A* on a rectilinear grid of box margins, branch lanes, and edge ports.
// State includes arrival direction so a corner has a cost and an arrow
// cannot be approached backwards. The graph itself remains untouched.
function search(nodes, placement, occupied, source, target, kind, used, options) {
  const drawing = lanes(nodes, occupied, options)
  const starts = ports(source, target, kind, false, used.get(source.id), drawing, options)
  const ends = ports(target, source, kind, true, used.get(target.id), drawing, options)
  if (starts.length === 0 || ends.length === 0) return null
  const [xs, ys] = coordinates(nodes, placement, occupied, starts, ends, { ...options, source, target })
  const xIndex = new Map(xs.map((x, index) => [x, index]))
  const yIndex = new Map(ys.map((y, index) => [y, index]))
  const vertex = (x, y) => x + y * xs.length
  const locate = ({ x, y }) => vertex(xIndex.get(x), yIndex.get(y))
  const goals = new Map()
  for (const end of ends) {
    const id = locate(end.outside)
    const portsAtPoint = goals.get(id) ?? []
    portsAtPoint.push(end)
    goals.set(id, portsAtPoint)
  }
  const queue = new SearchQueue()
  const previous = new Map()
  const heuristic = (x, y) => {
    let remaining = Infinity
    for (const { outside, cost } of ends) {
      remaining = Math.min(remaining, Math.abs(xs[x] - outside.x) + Math.abs(ys[y] - outside.y) + cost)
    }
    return remaining
  }
  function add(x, y, direction, cost, from, start) {
    const id = vertex(x, y) * 4 + direction
    if (previous.get(id)?.cost <= cost) return
    const item = { id, x, y, direction, cost, from, start, estimate: cost + heuristic(x, y) }
    previous.set(id, item)
    queue.push(item)
  }
  for (const start of starts) {
    add(xIndex.get(start.outside.x), yIndex.get(start.outside.y), start.direction, start.cost, null, start)
  }
  let best = null
  let limit = Infinity
  let expanded = 0
  while (queue.items.length && expanded < options.maxExpansions) {
    const current = queue.pop()
    if (current.estimate >= limit) break
    if (current !== previous.get(current.id)) continue
    expanded += 1
    const { x, y, cost, direction } = current
    for (const end of goals.get(vertex(x, y)) ?? []) {
      if (direction === end.direction || (direction !== opposite(end.direction) && !drawing.canTurn(xs[x], ys[y]))) continue
      const total = cost + end.cost + (direction === opposite(end.direction) ? 0 : turnCost)
      if (total < limit) {
        limit = total
        best = { current, end }
      }
    }
    let turnAllowed
    for (const nextDirection of directions) {
      if (nextDirection === opposite(direction)) continue
      const turn = direction !== nextDirection
      if (turn) {
        turnAllowed ??= drawing.canTurn(xs[x], ys[y])
        if (!turnAllowed) continue
      }
      const nextX = x + (nextDirection === east ? 1 : nextDirection === west ? -1 : 0)
      const nextY = y + (nextDirection === south ? 1 : nextDirection === north ? -1 : 0)
      if (nextX < 0 || nextX >= xs.length || nextY < 0 || nextY >= ys.length) continue
      const alongX = horizontal(nextDirection)
      const lane = alongX ? ys[y] : xs[x]
      const a = alongX ? xs[x] : ys[y]
      const b = alongX ? xs[nextX] : ys[nextY]
      const extra = drawing.cost(alongX, lane, a, b)
      if (!Number.isFinite(extra)) continue
      const backtrack = !placement.manual && kind !== 'return' && source.layer < target.layer && nextDirection === north ? 0.35 : 0
      add(nextX, nextY, nextDirection, cost + Math.abs(a - b) * (1 + backtrack) + extra + (turn ? turnCost : 0), current, current.start)
    }
  }
  if (!best) return null
  const { end, current } = best
  const points = []
  for (let step = current; step; step = step.from) points.push(point(xs[step.x], ys[step.y]))
  points.push(current.start.terminal)
  points.reverse()
  points.push(end.terminal)
  return { points: simplify(points), start: current.start, end, cost: limit }
}

const standard = { strokeClearance: 5, junctionClearance: 9, portSpacing: 12, portsPerSide: 3, maxExpansions: 12_000 }
const expanded = { ...standard, full: true, portsPerSide: 5, maxExpansions: 15_000 }
const crowded = { ...expanded, strokeClearance: 2, junctionClearance: 5, portSpacing: 6 }
const emergency = { ...crowded, soften: true, maxExpansions: Infinity }

// On a clear stacked pair, direct links can all use distinct aligned
// ports. Allow marked crossings of previously pinned paths, but never
// overlaps or contacts with an existing bend.
function parallelDrop(nodes, occupied, source, target, used) {
  const spacing = 10
  const drawing = lanes(nodes, occupied, standard)
  const extent = Math.floor((Math.min(source.w, target.w) / 2 - 9) / spacing)
  for (let lane = 0; lane <= 2 * extent; lane += 1) {
    const offset = Math.ceil(lane / 2) * spacing * (lane % 2 === 0 ? -1 : 1)
    if (used.get(source.id).some((other) => other.direction === south && Math.abs(other.offset - offset) < spacing)
      || used.get(target.id).some((other) => other.direction === north && Math.abs(other.offset - offset) < spacing)) continue
    const start = port(source, south, offset, false)
    const end = port(target, north, offset, true)
    const x = start.terminal.x
    if (start.outside.y >= end.outside.y
      || !Number.isFinite(drawing.cost(false, x, start.terminal.y, start.outside.y, source))
      || !Number.isFinite(drawing.cost(false, x, start.outside.y, end.outside.y))
      || !Number.isFinite(drawing.cost(false, x, end.outside.y, end.terminal.y, target))) continue
    return { points: [start.terminal, end.terminal], start, end }
  }
  return null
}

// A moved pair can still face each other across a common span, even when
// its centers differ or the target is above or left of the source.
function manualParallelDrop(nodes, occupied, source, target, used) {
  const spacing = 10
  const drawing = lanes(nodes, occupied, standard)
  const [vertical, side] = [target.cy > source.cy ? south : north, target.cx > source.cx ? east : west]
  for (const direction of [vertical, side]) {
    const alongX = horizontal(direction)
    const axis = alongX ? 'x' : 'y'
    const across = alongX ? 'y' : 'x'
    const depth = alongX ? 'w' : 'h'
    const length = alongX ? 'h' : 'w'
    const middle = alongX ? 'cy' : 'cx'
    const inDirection = opposite(direction)
    const positive = direction === south || direction === east
    const exit = source[axis] + (positive ? source[depth] : 0)
    const entry = target[axis] + (positive ? 0 : target[depth])
    if ((positive ? entry - exit : exit - entry) < 2 * clearance) continue
    const midpoint = (exit + entry) / 2
    const lower = Math.max(source[across], target[across]) + 9
    const upper = Math.min(source[across] + source[length], target[across] + target[length]) - 9
    const extent = Math.floor((upper - lower) / (2 * spacing))
    for (let index = 0; index <= 2 * extent; index += 1) {
      const lane = (lower + upper) / 2 + Math.ceil(index / 2) * spacing * (index % 2 === 0 ? -1 : 1)
      const start = port(source, direction, lane - source[middle], false)
      const end = port(target, inDirection, lane - target[middle], true)
      if (used.get(source.id).some((other) => other.direction === direction && Math.abs(other.offset - start.offset) < spacing)
        || used.get(target.id).some((other) => other.direction === inDirection && Math.abs(other.offset - end.offset) < spacing)) continue
      if (!Number.isFinite(drawing.cost(alongX, lane, start.terminal[axis], midpoint, source))
        || !Number.isFinite(drawing.cost(alongX, lane, midpoint, end.terminal[axis], target))) continue
      start.terminal[across] = lane
      end.terminal[across] = lane
      return { points: [start.terminal, end.terminal], start, end }
    }
  }
  return null
}

// When the facing span fills, nest parallel links along the two free outer
// sides. A wider link uses ports farther from the gap and a farther rail.
function manualParallelWrap(nodes, occupied, source, target, used) {
  const spacing = 10
  const inset = 9
  const drawing = lanes(nodes, occupied, standard)
  const separation = [
    { positive: target.cx > source.cx, gap: Math.max(target.x - right(source), source.x - right(target)), sides: [north, south] },
    { positive: target.cy > source.cy, gap: Math.max(target.y - bottom(source), source.y - bottom(target)), sides: [west, east] },
  ].sort((a, b) => b.gap - a.gap)
  let best = null
  for (const { positive, gap, sides } of separation) {
    if (gap < 2 * clearance) continue
    const sign = positive ? 1 : -1
    for (const side of sides) {
      const alongX = horizontal(side)
      const depth = alongX ? 'w' : 'h'
      const length = alongX ? 'h' : 'w'
      const axis = alongX ? 'x' : 'y'
      const outward = side === east || side === south ? 1 : -1
      const outer = outward > 0 ? Math.max(source[axis] + source[depth], target[axis] + target[depth])
        : Math.min(source[axis], target[axis])
      const extent = Math.floor((Math.min(source[length], target[length]) - 2 * inset) / spacing)
      for (let index = 0; index <= extent; index += 1) {
        const startOffset = sign * (source[length] / 2 - inset - index * spacing)
        const endOffset = -sign * (target[length] / 2 - inset - index * spacing)
        if (used.get(source.id).some((other) => other.direction === side && Math.abs(other.offset - startOffset) < spacing)
          || used.get(target.id).some((other) => other.direction === side && Math.abs(other.offset - endOffset) < spacing)) continue
        const start = port(source, side, startOffset, false)
        const end = port(target, side, endOffset, true)
        const rail = outer + outward * (20 + index * spacing)
        const a = { ...start.terminal, [axis]: rail }
        const b = { ...end.terminal, [axis]: rail }
        const points = [start.terminal, a, b, end.terminal]
        const cost = distance(start.terminal, a) + distance(a, b) + distance(b, end.terminal)
        if (best?.cost <= cost) break
        const clear = segments(points).every(({ alongX, lane, low, high, index }) =>
          drawing.cost(alongX, lane, low, high, index === 0 ? source : index === 2 ? target : null, true) === 0)
        if (!clear) continue
        best = { points, start, end, cost }
        break
      }
    }
  }
  return best
}

function simpleLoop(nodes, occupied, node, kind, used) {
  const drawing = lanes(nodes, occupied, standard)
  const starts = ports(node, node, kind, false, used, drawing, standard)
  const ends = ports(node, node, kind, true, used, drawing, standard)
  let best = null
  for (const start of starts) {
    const side = start.direction
    const alongX = horizontal(side)
    const sign = side === east || side === south ? 1 : -1
    const crossAxis = alongX ? 'x' : 'y'
    const rails = alongX ? occupied.vertical : occupied.horizontal
    const outside = start.outside[crossAxis]
    const extraRails = rails.map(({ lane }) => lane + sign * 10).filter((lane) => sign * (lane - outside) > 0)
    const candidates = [...new Set([outside, outside + sign * 12, ...extraRails])]
      .sort((a, b) => sign * (a - b))
    for (const end of ends.filter((candidate) => candidate.direction === side)) {
      for (const rail of candidates) {
        if (sign * (rail - end.outside[crossAxis]) < 0) continue
        const first = { ...start.outside, [crossAxis]: rail }
        const last = { ...end.outside, [crossAxis]: rail }
        const points = [start.terminal, first, last, end.terminal]
        const cost = start.cost + end.cost + distance(start.outside, first)
          + distance(first, last) + distance(last, end.outside)
        if (best?.cost <= cost) break
        if (!drawing.canTurn(first.x, first.y) || !drawing.canTurn(last.x, last.y)) continue
        const clear = segments(points).every(({ alongX, lane, low, high, index }) =>
          drawing.cost(alongX, lane, low, high, index === 1 ? null : node, true) === 0)
        if (!clear) continue
        best = { points, start, end, cost }
        break
      }
    }
  }
  return best
}

function priority(edge, source, target, manual) {
  if (manual) {
    if (edge.kind === 'return' || source === target) return 2
    return edge.kind === 'normal' && (source.cx === target.cx || source.cy === target.cy) ? 0 : 1
  }
  if (edge.kind === 'return' || source.layer >= target.layer) return 2
  return edge.kind === 'normal' && source.column === target.column ? 0 : 1
}

function markCrossings(routes) {
  const below = []
  for (const route of routes) {
    const lines = segments(route.points)
    for (const earlier of below) {
      for (const a of earlier.lines) {
        for (const b of lines) {
          if (a.alongX === b.alongX || b.lane <= a.low || b.lane >= a.high
            || a.lane <= b.low || a.lane >= b.high) continue
          const cross = a.alongX ? point(b.lane, a.lane) : point(a.lane, b.lane)
          const radius = Math.min(gapRadius, (a.lane - b.low) * 0.8, (b.high - a.lane) * 0.8)
          route.gaps.push({ ...cross, segment: b.index, radius })
          if (earlier.route.kind === 'return') {
            earlier.route.crossingMarks.push({ ...cross, alongX: a.alongX, radius: Math.min(3, radius) })
          }
        }
      }
    }
    below.push({ route, lines })
  }
}

// Sibling paths nest outward. At a split, farther branches leave above
// nearer ones. At a merge, farther branches join below nearer ones.
function orderFanPorts(pending) {
  const groups = new Map()
  function collect(item, node, other, keyName) {
    const side = Math.sign(other.column - node.column)
    const key = JSON.stringify([keyName, node.id, other.layer, side])
    const siblings = groups.get(key) ?? []
    siblings.push({ item, node, other, keyName })
    groups.set(key, siblings)
  }
  for (const item of pending) {
    const { edge, source, target } = item
    if (edge.kind === 'return' || source.layer >= target.layer || source.column === target.column) continue
    collect(item, source, target, 'fanOutOffset')
    collect(item, target, source, 'fanInOffset')
  }
  for (const group of groups.values()) {
    const distinct = new Map(group.map((entry) => [entry.other.id, entry]))
    const siblings = [...distinct.values()]
    if (siblings.length < 3) continue
    const { node, keyName } = siblings[0]
    const extent = Math.floor((node.h / 2 - 9) / 12)
    const limit = Math.min(extent, Math.ceil((siblings.length - 1) / 2))
    for (const [index, { item }] of siblings.entries()) {
      const offset = (limit - Math.round(2 * limit * index / (siblings.length - 1))) * 12
      item[keyName] = keyName === 'fanOutOffset' ? offset : -offset
    }
  }
}

function edgeKey({ from, to, kind, label }) {
  return JSON.stringify([from, to, kind, label])
}

function requestedPorts(link) {
  const start = directionBySide.get(link?.fromSide)
  const end = directionBySide.get(link?.toSide)
  return start === undefined || end === undefined ? null : { start, end }
}

function routingBounds(nodes, placement) {
  return {
    ...placement,
    left: Math.min(...nodes.map(({ x }) => x)),
    right: Math.max(...nodes.map(right)),
    top: Math.min(...nodes.map(({ y }) => y)),
    bottom: Math.max(...nodes.map(bottom)),
  }
}

// Mind-map siblings may share their first or last leg. Keep both anchors
// exact and penalise shared strokes while still forbidding node interiors.
export function routeFixedEdges(nodes, edges, reserved = []) {
  const byId = new Map(nodes.map(node => [node.id, node]))
  const used = new Map(nodes.map(node => [node.id, []]))
  const bounds = routingBounds(nodes, { manual: true })
  const occupied = new OccupiedPaths()
  for (const points of reserved) occupied.add(points)
  return edges.map(edge => {
    const source = byId.get(edge.from)
    const target = byId.get(edge.to)
    const pin = requestedPorts(edge)
    if (!source || !target || source === target || !pin) return null
    const find = options => search(nodes, bounds, occupied, source, target, 'normal', used,
      { ...options, manual: true, exact: true, soften: true, pin, fromSpot:edge.fromSpot, toSpot:edge.toSpot })
    const route = find(standard) ?? find(expanded) ?? find(emergency)
    if (!route) return null
    occupied.add(route.points)
    return { points: route.points }
  })
}

export function routeFlowEdges(nodes, placement, edges, parallelCounts, connections = []) {
  const occupied = new OccupiedPaths()
  const used = new Map(nodes.map(({ id }) => [id, []]))
  const byId = placement.byId
  const pins = new Map()
  for (const link of Array.isArray(connections) ? connections : []) {
    const pin = requestedPorts(link)
    if (pin) pins.set(edgeKey(link), pin)
  }
  const pending = edges.map((edge, index) => {
    const source = byId.get(edge.from)
    const target = byId.get(edge.to)
    const pin = pins.get(edgeKey(edge))
    return { index, edge, source, target, pin, priority: priority(edge, source, target, placement.manual) }
  }).sort((a, b) => Number(!!b.pin) - Number(!!a.pin) || a.priority - b.priority
    || (placement.manual ? a.source.cy - b.source.cy || a.target.cy - b.target.cy
      : a.source.layer - b.source.layer || a.target.layer - b.target.layer)
    || Math.abs(a.source.cx - a.target.cx) - Math.abs(b.source.cx - b.target.cx)
    || a.source.cx - b.source.cx || a.target.cx - b.target.cx || a.index - b.index)
  const bounds = routingBounds(nodes, placement)
  if (!placement.manual) orderFanPorts(pending)
  const result = []
  for (const { index, edge, source, target, pin, fanOutOffset, fanInOffset } of pending) {
    const find = (options) => search(nodes, bounds, occupied, source, target, edge.kind, used,
      { ...options, fanOutOffset, fanInOffset, manual: placement.manual })
    const multiplicity = parallelCounts.get(source.id).get(target.id) ?? 0
    // Reserve requested ports before automatic links. Only offset a requested
    // endpoint when occupied or inaccessible, then fall back to other sides.
    let route
    if (pin) route = find({ ...standard, pin, exact: true }) ?? find({ ...expanded, pin, exact: true })
    if (!route && multiplicity > 16 && edge.kind !== 'return') {
      if (placement.manual) route = manualParallelDrop(nodes, occupied, source, target, used)
        ?? manualParallelWrap(nodes, occupied, source, target, used)
      else if (source.layer < target.layer && source.cx === target.cx) route = parallelDrop(nodes, occupied, source, target, used)
    }
    if (!route && pin) {
      route = find({ ...standard, pin }) ?? find({ ...expanded, pin }) ?? find({ ...crowded, pin })
    }
    if (!route && source === target) route = simpleLoop(nodes, occupied, source, edge.kind, used.get(source.id))
    route ??= find(standard) ?? find(expanded) ?? find(crowded) ?? find(emergency)
    if (!route) throw new Error(`无法定位流程连线端口（${edge.from} → ${edge.to}）。`)
    occupied.add(route.points)
    used.get(source.id).push(route.start)
    used.get(target.id).push(route.end)
    result.push({ index, kind: edge.kind, points: route.points, gaps: [], crossingMarks: [] })
  }
  markCrossings(result)
  return result.sort((a, b) => a.index - b.index)
}
