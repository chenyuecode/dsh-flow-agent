import { createHash } from 'node:crypto'
import { MAX_LAYOUT_COORDINATE } from '../shared/flow-layout-limits.mjs'
import { connectionMapper, readConnection, sameEdge, setConnection } from './connection-state.mjs'
import { AgentError } from './model.mjs'
import { touchSession } from './store.mjs'

const UNDO_LIMIT = 50
const RECEIPT_LIMIT = 128

export function publicLayout(session) {
  const { positions = {}, revision = 0, undo = [], connections } = session.layout ?? {}
  return { positions, revision, canUndo: undo.length > 0, ...(connections?.length && { connections }) }
}

function emptyLayout() {
  return { positions: {}, revision: 0, undo: [], receipts: [] }
}

function validRevision(value) {
  return Number.isSafeInteger(value) && value >= 0
}

export function requireLayoutRevision(session, expected) {
  if (!validRevision(expected)) throw new AgentError('请提供有效的布局版本。', 400, 'INVALID_LAYOUT_REVISION')
  if (expected !== (session.layout?.revision ?? 0)) {
    throw new AgentError('布局已更新，请刷新后重试。', 409, 'LAYOUT_REVISION_CHANGED')
  }
}

function movePosition(position) {
  const { x, y } = position ?? {}
  if (![x, y].every(value => Number.isFinite(value) && Math.abs(value) <= MAX_LAYOUT_COORDINATE)) {
    throw new AgentError('节点坐标超出可保存的画布范围。', 400, 'INVALID_LAYOUT_POSITION')
  }
  return { x, y }
}

function missingNode() {
  return new AgentError('找不到此流程节点。', 404, 'NODE_NOT_FOUND')
}

// Older entries are plain position maps. "connections" itself is a valid node ID,
// but a saved node position can only be {x,y} or null, never an array.
function undoParts(entry) {
  return Array.isArray(entry.connections) ? entry : { positions: entry, connections: [] }
}

function applyOperation(layout, operation, nodeId, position, connection) {
  const { positions, undo } = layout
  if (operation === 'undo') {
    const previous = undo.pop()
    if (!previous) return false
    const prior = undoParts(previous)
    layout.positions = Object.fromEntries(Object.entries({ ...positions, ...prior.positions }).filter(([, value]) => value !== null))
    for (const item of prior.connections) setConnection(layout, item)
    return true
  }

  if (operation === 'reset') {
    if (!Object.keys(positions).length && !layout.connections?.length) return false
    undo.push(layout.connections?.length ? { positions, connections: layout.connections } : positions)
    layout.positions = {}
    delete layout.connections
  } else if (operation === 'connect') {
    const previous = setConnection(layout, connection)
    if (!previous) return false
    undo.push({ positions: {}, connections: [previous] })
  } else {
    const previous = Object.hasOwn(positions, nodeId) ? positions[nodeId] : null
    if (previous && previous.x === position.x && previous.y === position.y) return false
    undo.push({ [nodeId]: previous })
    layout.positions = { ...positions, [nodeId]: position }
  }
  if (undo.length > UNDO_LIMIT) undo.shift()
  return true
}

export function applyLayoutRequest(state, session, request) {
  const { operation, requestId, expectedRevision, expectedLayoutRevision, nodeId } = request
  if (!['move', 'connect', 'undo', 'reset'].includes(operation) || (operation !== 'connect' && request.connection !== undefined)) {
    throw new AgentError('请选择移动、连接、撤销或恢复自动排版。', 400, 'INVALID_LAYOUT_OPERATION')
  }
  if (!validRevision(expectedRevision) || !validRevision(expectedLayoutRevision)) {
    throw new AgentError('请提供有效的图版本和布局版本。', 400, 'INVALID_LAYOUT_REVISION')
  }
  if (operation === 'move' && (typeof nodeId !== 'string' || nodeId.length > 64)) throw missingNode()
  const position = operation === 'move' ? movePosition(request.position) : undefined
  const connection = operation === 'connect' ? readConnection(request.connection) : undefined
  const payload = operation === 'move' ? [nodeId, position.x, position.y] : connection ? [connection] : []
  const signature = createHash('sha256').update(JSON.stringify([operation, expectedRevision, expectedLayoutRevision, ...payload])).digest('hex')
  const layout = session.layout ?? emptyLayout()
  const receipt = layout.receipts.find(item => item.id === requestId)
  if (receipt) {
    if (receipt.signature !== signature) {
      throw new AgentError('此请求编号已用于不同的布局操作。', 409, 'REQUEST_ID_CONFLICT')
    }
    return false
  }
  if (expectedRevision !== session.revision) {
    throw new AgentError('图版本已更新，请刷新后重试。', 409, 'GRAPH_REVISION_CHANGED')
  }
  requireLayoutRevision(session, expectedLayoutRevision)
  if (operation === 'move' && !session.graph.nodes.some(node => node.id === nodeId)) throw missingNode()
  if (connection && !session.graph.edges.some(edge => sameEdge(edge, connection))) {
    throw new AgentError('找不到此连线，请刷新后重试。', 404, 'EDGE_NOT_FOUND')
  }

  if (applyOperation(layout, operation, nodeId, position, connection)) {
    layout.revision++
    touchSession(state, session)
  }
  // An evicted retry of a successful edit still carries an earlier revision.
  layout.receipts.push({ id: requestId, signature })
  if (layout.receipts.length > RECEIPT_LIMIT) layout.receipts.shift()
  session.layout = layout
  return true
}

// Apply graph cleanup and any new or restored sides as a single layout revision.
// A model may finish after a drag, so reconcile against the transaction's current layout.
export function reconcileLayout(session, changes, { connection, restore } = {}) {
  if (!session.layout && !connection && !restore) return
  const layout = session.layout ?? emptyLayout()
  let changed = false
  if (changes.nodesRemoved.length || changes.edgesRemoved.length) {
    const map = connectionMapper(changes)
    function prune({ positions, connections }) {
      for (const { id } of changes.nodesRemoved) {
        if (!Object.hasOwn(positions, id)) continue
        delete positions[id]
        changed = true
      }
      for (let i = (connections?.length ?? 0) - 1; i >= 0; i--) {
        const replacement = map(connections[i])
        if (replacement === connections[i]) continue
        if (replacement) connections[i] = replacement
        else connections.splice(i, 1)
        changed = true
      }
      return Object.keys(positions).length || connections?.length
    }
    prune(layout)
    if (!layout.connections?.length) delete layout.connections
    layout.undo = layout.undo.filter(entry => prune(undoParts(entry)))
  }
  if (connection && applyOperation(layout, 'connect', undefined, undefined, connection)) changed = true
  if (restore?.removedConnections?.length) {
    for (const item of restore.removedConnections) setConnection(layout, item)
    changed = true
  }
  if (Object.keys(restore?.removedPositions ?? {}).length) {
    Object.assign(layout.positions, restore.removedPositions)
    changed = true
  }
  if (!changed) return
  layout.revision++
  session.layout = layout
}
