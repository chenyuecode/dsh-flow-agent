import { createHash } from 'node:crypto'
import { MAX_LAYOUT_COORDINATE } from '../shared/flow-layout-limits.mjs'
import { AgentError } from './model.mjs'
import { touchSession } from './store.mjs'

const UNDO_LIMIT = 50
const RECEIPT_LIMIT = 128

export function publicLayout(session) {
  const { positions = {}, revision = 0, undo = [] } = session.layout ?? {}
  return { positions, revision, canUndo: undo.length > 0 }
}

function validRevision(value) {
  return Number.isSafeInteger(value) && value >= 0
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

// Undo entries hold previous positions. Null restores a node to automatic layout.
function applyOperation(layout, operation, nodeId, position) {
  const { positions, undo } = layout
  if (operation === 'undo') {
    const previous = undo.pop()
    if (!previous) return false
    layout.positions = Object.fromEntries(Object.entries({ ...positions, ...previous }).filter(([, value]) => value !== null))
    return true
  }

  if (operation === 'reset') {
    if (!Object.keys(positions).length) return false
    undo.push(positions)
    layout.positions = {}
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
  if (!['move', 'undo', 'reset'].includes(operation)) {
    throw new AgentError('请选择移动、撤销或恢复自动排版。', 400, 'INVALID_LAYOUT_OPERATION')
  }
  if (!validRevision(expectedRevision) || !validRevision(expectedLayoutRevision)) {
    throw new AgentError('请提供有效的图版本和布局版本。', 400, 'INVALID_LAYOUT_REVISION')
  }
  if (operation === 'move' && (typeof nodeId !== 'string' || nodeId.length > 64)) throw missingNode()
  const position = operation === 'move' ? movePosition(request.position) : undefined
  const payload = operation === 'move' ? [nodeId, position.x, position.y] : []
  const signature = createHash('sha256').update(JSON.stringify([operation, expectedRevision, expectedLayoutRevision, ...payload])).digest('hex')
  const layout = session.layout ?? { positions: {}, revision: 0, undo: [], receipts: [] }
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
  if (expectedLayoutRevision !== layout.revision) {
    throw new AgentError('布局已更新，请刷新后重试。', 409, 'LAYOUT_REVISION_CHANGED')
  }
  if (operation === 'move' && !session.graph.nodes.some(node => node.id === nodeId)) throw missingNode()

  if (applyOperation(layout, operation, nodeId, position)) {
    layout.revision++
    touchSession(state, session)
  }
  // An evicted retry of a successful edit still carries an earlier revision.
  layout.receipts.push({ id: requestId, signature })
  if (layout.receipts.length > RECEIPT_LIMIT) layout.receipts.shift()
  session.layout = layout
  return true
}

export function forgetLayoutNodes(session, removed) {
  const { layout } = session
  if (!layout || !removed.length) return
  let changed = false
  for (const positions of [layout.positions, ...layout.undo]) {
    for (const { id } of removed) {
      if (!Object.hasOwn(positions, id)) continue
      delete positions[id]
      changed = true
    }
  }
  if (!changed) return
  layout.undo = layout.undo.filter(previous => Object.keys(previous).length > 0)
  layout.revision++
}
