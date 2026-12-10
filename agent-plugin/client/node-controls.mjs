const right = (box) => box.x + box.w
const bottom = (box) => box.y + box.h
const clamp = (value, min, max) => Math.max(min, Math.min(value, max))

function overlapArea(a, b) {
  const width = Math.min(right(a), right(b)) - Math.max(a.x, b.x)
  const height = Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y)
  return Math.max(0, width) * Math.max(0, height)
}

function routeBoxes(points, margin) {
  return points.slice(1).map((b, index) => {
    const a = points[index]
    return {
      x: Math.min(a.x, b.x) - margin,
      y: Math.min(a.y, b.y) - margin,
      w: Math.abs(a.x - b.x) + 2 * margin,
      h: Math.abs(a.y - b.y) + 2 * margin,
    }
  })
}

export function flowObstacles(geometry, { margin = 4, arrows = true } = {}) {
  return [
    ...geometry.nodes,
    ...geometry.edges.flatMap(({ points, label }) => [
      ...routeBoxes(points, margin),
      ...(arrows ? [{ x: points.at(-1).x - 9, y: points.at(-1).y - 9, w: 18, h: 18 }] : []),
      ...(label ? [label, ...routeBoxes(label.leader?.points ?? [], margin)] : []),
    ]),
  ]
}

function buttonCandidates(node, size, kind) {
  const radius = size / 2
  const around = [
    [right(node), node.y - 4], [node.x, node.y - 4],
    [right(node) + radius + 5, node.y + 6], [node.x - radius - 5, node.y + 6],
    [right(node) + radius + 5, bottom(node) - 5], [node.x - radius - 5, bottom(node) - 5],
    [right(node), bottom(node) + 4], [node.x, bottom(node) + 4],
    [right(node) + radius + 6, node.cy], [node.x - radius - 6, node.cy],
    [node.cx, node.y - radius - 7], [node.cx, bottom(node) + radius + 7],
  ]
  if (kind === 'child') around.unshift(
    [right(node) - radius - 3, bottom(node) - radius - 2],
    [right(node) + radius + 5, bottom(node) - 5],
    [right(node), bottom(node) + 4],
    [node.x + radius + 3, bottom(node) - radius - 2],
  )
  if (kind === 'note' && node.shape === 'diamond') {
    around.unshift([node.cx, node.y + radius + 9])
  }
  return around.map(([x, y]) => ({ x: x - radius, y: y - radius, w: size, h: size }))
}

function nodeCaptionBox(node) {
  const lineCount = node.lines.length
  const inset = node.shape === 'diamond' ? 18 : 14
  const height = node.fontSize * (1.32 * (lineCount - 1) + 1)
  return { x: node.x + inset, y: node.cy - height / 2 - 1, w: node.w - 2 * inset, h: height + 2 }
}

// The SVG and orthogonal routing stay unchanged. Reserve independent HTML
// buttons in free space, allowing contact with the owner's empty corners.
export function placeNodeControls(geometry, details, scale) {
  const { nodes, viewBox } = geometry
  const obstacles = flowObstacles(geometry)
  const size = clamp(24 * scale, 10, 24) / scale
  const controls = []
  const edge = viewBox.x + viewBox.width
  const lowerEdge = viewBox.y + viewBox.height
  let extraWidth = 0
  for (const node of nodes) {
    const hasChild = Object.hasOwn(details, node.id) && details[node.id]?.childId
    const blockers = [...obstacles.filter((box) => box !== node), nodeCaptionBox(node)]
    for (const kind of hasChild ? ['note', 'child'] : ['note']) {
      const clear = (box) => !blockers.some((blocker) => overlapArea(box, blocker))
        && !controls.some((other) => overlapArea(box, other))
      let box = buttonCandidates(node, size, kind)
        .map((candidate) => ({ ...candidate,
          x: clamp(candidate.x, viewBox.x, edge - size),
          y: clamp(candidate.y, viewBox.y, lowerEdge - size),
        }))
        .find(clear)
      // Dense diagrams still expose every control. Use the right margin
      // when the immediate vicinity is occupied by routes or text.
      if (!box) {
        box = { x: edge + 8, y: clamp(node.cy - size / 2, viewBox.y, lowerEdge - size), w: size, h: size }
        while (!clear(box)) box.x += size + 4
        extraWidth = Math.max(extraWidth, right(box) - edge + 8)
      }
      controls.push({ ...box, nodeId: node.id, kind })
    }
  }
  return { controls, extraWidth }
}

export function placeNoteCard(trigger, card, area, occupied) {
  const gap = 8
  const positions = [
    [right(trigger) + 10, trigger.y - 6],
    [trigger.x - card.w - 10, trigger.y - 6],
    [right(trigger) + 10, bottom(trigger) - card.h + 6],
    [trigger.x - card.w - 10, bottom(trigger) - card.h + 6],
    [trigger.x + (trigger.w - card.w) / 2, bottom(trigger) + 10],
    [trigger.x + (trigger.w - card.w) / 2, trigger.y - card.h - 10],
    [area.x + gap, trigger.y - 6],
    [right(area) - card.w - gap, trigger.y - 6],
  ]
  let nearest
  for (const [left, top] of positions) {
    const box = {
      x: clamp(left, area.x + gap, right(area) - card.w - gap),
      y: clamp(top, area.y + gap, bottom(area) - card.h - gap),
      ...card,
    }
    const score = overlapArea(box, trigger) + occupied.reduce((sum, item) => sum + overlapArea(box, item), 0)
    if (!score) return { x: box.x, y: box.y, overlap: false }
    if (!nearest || score < nearest.score) nearest = { x: box.x, y: box.y, score }
  }
  return { x: nearest.x, y: nearest.y, overlap: true }
}
