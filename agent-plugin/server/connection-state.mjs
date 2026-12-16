import { edgeKinds } from '../shared/graph.mjs'
import { AgentError } from './model.mjs'

const sides = ['left', 'right', 'top', 'bottom']
const nodeId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

export function readConnection(value) {
  const { from, to, label, kind, fromSide, toSide } = value ?? {}
  if (typeof from !== 'string' || typeof to !== 'string' || !nodeId.test(from) || !nodeId.test(to) || from === to
    || typeof label !== 'string' || label.length > 120 || !edgeKinds.includes(kind)
    || !sides.includes(fromSide) || !sides.includes(toSide) || Object.keys(value).length !== 6) {
    throw new AgentError('请指定连线的起点、终点、条件、类型及两端方向。', 400, 'INVALID_LAYOUT_CONNECTION')
  }
  // Canonical field order keeps retries independent of the caller's object property order.
  return { from, to, label, kind, fromSide, toSide }
}

export function sameEdge(a, b) {
  return a.from === b.from && a.to === b.to && a.label === b.label && a.kind === b.kind
}

export function requireAddedConnection(session, operations, edit, connection) {
  const changes = edit?.edit.changes
  const op = operations[0].op
  const mind = session.diagramType === 'mindmap'
  const added = changes?.edgesAdded
  const old = changes?.edgesRemoved[0]
  // A handle drag replaces exactly one endpoint of one existing flow edge.
  // Compare the committed graph diff, not a caller-provided edge index.
  const reconnect = !mind && op === 'updateEdge' && changes?.edgesRemoved.length === 1
    && (old.from === connection.from) !== (old.to === connection.to)
    && old.label === connection.label && old.kind === connection.kind
  if (operations.length !== 1 || !(reconnect || op === (mind ? 'moveBranch' : 'addEdge'))
    || added?.length !== 1 || !sameEdge(added[0], connection)) {
    throw new AgentError('连接方向必须对应本次新增或改接的连线。', 422, 'INVALID_GRAPH_EDIT')
  }
}

// A previous edge without sides is the inverse of choosing manual sides for the first time.
export function setConnection(layout, value) {
  const connections = layout.connections ?? []
  const index = connections.findIndex(item => sameEdge(item, value))
  const old = connections[index]
  if (old?.fromSide === value.fromSide && old?.toSide === value.toSide) return
  if (!value.fromSide) connections.splice(index, 1)
  else if (index < 0) connections.push(value)
  else connections[index] = value
  if (connections.length) layout.connections = connections
  else delete layout.connections
  const { from, to, label, kind } = value
  return old ?? { from, to, label, kind }
}

// Graph diffs carry node names for logging. Keep only edge identity and sides in layout.
// A single condition change (including AI remove+add) is unambiguous even among parallel edges.
export function connectionMapper({ nodesRemoved, edgesRemoved, edgesAdded }) {
  const removed = new Set(nodesRemoved.map(node => node.id))
  return item => {
    if (removed.has(item.from) || removed.has(item.to)) return
    if (!edgesRemoved.some(edge => sameEdge(edge, item))) return item
    const pair = edge => edge.from === item.from && edge.to === item.to
    const replacements = edgesAdded.filter(pair)
    if (replacements.length !== 1 || edgesRemoved.filter(pair).length !== 1) return
    const { label, kind } = replacements[0]
    return { ...item, label, kind }
  }
}
