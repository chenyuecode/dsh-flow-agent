import { splitBranches, leafCount } from '../client/diagram/vendor/markmap-layout.mjs'

// Stored edges point from a topic to its child, in sibling order.
export function mindTree(graph) {
  if (!graph.nodes.length) return null
  const topics = new Map(graph.nodes.map(({ id, label }) => [id, { id, label, children: [] }]))
  for (const { from, to } of graph.edges) topics.get(from).children.push(topics.get(to))
  return topics.get(graph.nodes[0].id)
}

export function mindTopicPath(graph, id) {
  const labels = new Map(graph.nodes.map(node => [node.id, node.label]))
  if (!labels.has(id)) return null
  const parents = new Map(graph.edges.map(edge => [edge.to, edge.from]))
  const path = []
  for (let current = id; current !== undefined; current = parents.get(current)) path.push(labels.get(current))
  return path.reverse()
}

export function currentMindTargetPath(session, ref) {
  if (!ref || !session || ref.revision > session.revision) return null
  const removed = session.turns.some(turn => turn.afterRevision > ref.revision && turn.edits?.some(edit =>
    edit.rebuiltMindMap || edit.changes.nodesRemoved.some(node => node.id === ref.id)))
  return removed ? null : mindTopicPath(session.graph, ref.id)
}

export function mindEditImpact(edit) {
  const c = edit.changes
  const unlinked = new Set(c.edgesRemoved.map(edge => edge.to))
  const moved = new Set([...c.edgesAdded.filter(edge => unlinked.has(edge.to)).map(edge => edge.to), ...(edit.movedTopicIds ?? [])])
  const parts = [[c.nodesAdded.length,'新增'],[c.nodesUpdated.length,'改名'],[moved.size,'移动'],[c.nodesRemoved.length,'删除']]
  return {
    text: parts.filter(([n]) => n).map(([n, verb]) => `${verb} ${n} 个主题`).join(' · ') || '调整了主题顺序',
    ids: [...c.nodesAdded.map(n => n.id), ...c.nodesUpdated.map(n => n.after.id), ...moved],
  }
}

// Seed a legacy map using its original Markmap split. Subsequent edits only
// assign a side and colour to new first-level branches, in document order.
export function mindBranchLayout(graph, previous = {}) {
  const children = mindTree(graph)?.children ?? []
  if (!children.some(node => Object.hasOwn(previous, node.id))) {
    const split = splitBranches(children)
    return Object.fromEntries(children.map((node, i) => [node.id, { side: i < split ? 'right' : 'left', color: i % 4 }]))
  }
  const layout = new Map()
  const weights = { left: 0, right: 0 }
  const colors = [0, 0, 0, 0]
  function assign(node, entry) {
    layout.set(node.id, entry)
    weights[entry.side] += leafCount(node)
    colors[entry.color]++
  }
  for (const node of children) if (Object.hasOwn(previous, node.id)) assign(node, previous[node.id])
  for (const node of children) {
    if (!layout.has(node.id)) assign(node, { side: weights.right <= weights.left ? 'right' : 'left', color: colors.indexOf(Math.min(...colors)) })
  }
  return Object.fromEntries(layout)
}
