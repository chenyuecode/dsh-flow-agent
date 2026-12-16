import { diffGraph } from '../shared/graph.mjs'
import { currentMindTargetPath, mindBranchLayout } from '../shared/mind-tree.mjs'
import { connectionMapper } from './connection-state.mjs'
import { reconcileLayout } from './layout-state.mjs'
import { AgentError } from './model.mjs'
import { detachRemovedNodes } from './scopes.mjs'
import { isPending, touchSession } from './store.mjs'

export function targetRef(value) {
  if (value === undefined) return undefined
  if (!value || typeof value.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value.id)
    || !Number.isSafeInteger(value.revision) || value.revision < 0) {
    throw new AgentError('所选主题信息无效，请重新选择。', 400, 'INVALID_MIND_TARGET')
  }
  return { id: value.id, revision: value.revision }
}

export function sameTarget(a, b) {
  return a?.id === b?.id && a?.revision === b?.revision
}

export function resolveMindTarget(session, ref) {
  if (!ref) return undefined
  if (session.diagramType !== 'mindmap') throw new AgentError('只能在脑图中选择目标主题。', 400, 'INVALID_MIND_TARGET')
  const path = currentMindTargetPath(session, ref)
  if (!path) {
    throw new AgentError('原来选中的主题已变动，请重新选择主题后发送。', 409, 'MIND_TARGET_CHANGED')
  }
  return { ...ref, path }
}

export function rememberMindEdit(session, turnId, edit) {
  const branches = session.mindBranches ?? mindBranchLayout(session.graph)
  const removedDetails = Object.fromEntries(edit.edit.changes.nodesRemoved
    .filter(node => Object.hasOwn(session.nodeDetails ?? {}, node.id))
    .map(node => [node.id, session.nodeDetails[node.id]]))
  const stack = session.mindUndo ??= []
  const removedPositions = Object.fromEntries(edit.edit.changes.nodesRemoved
    .filter(node => Object.hasOwn(session.layout?.positions ?? {}, node.id))
    .map(node => [node.id, session.layout.positions[node.id]]))
  const retained = connectionMapper(edit.edit.changes)
  const removedConnections = session.layout?.connections?.filter(item => !retained(item))
  stack.push({ turnId, title: session.title, graph: session.graph, branches, removedDetails, removedPositions,
    ...(removedConnections?.length && { removedConnections }) })
  session.mindBranches = mindBranchLayout(edit.graph, branches)
}

export function undoMindEdit(state, session, { requestId, turnId, expectedRevision }) {
  if (session.diagramType !== 'mindmap') throw new AgentError('请在脑图中撤销改图。', 400, 'NOT_A_MIND_MAP')
  if (typeof turnId !== 'string' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
    throw new AgentError('请指定要撤销的改图轮次和当前版本。', 400, 'INVALID_MIND_UNDO')
  }
  const receipt = session.turns.find(turn => turn.id === requestId)
  if (receipt) {
    if (receipt.undoOf === turnId && receipt.beforeRevision === expectedRevision) return false
    throw new AgentError('此请求编号已用于其他操作。', 409, 'REQUEST_ID_CONFLICT')
  }
  if (session.turns.some(isPending)) throw new AgentError('请等当前改图完成后再撤销。', 409, 'MIND_TURN_PENDING')
  const saved = session.mindUndo?.at(-1)
  if (session.revision !== expectedRevision || !saved || saved.turnId !== turnId) {
    throw new AgentError('脑图已更新，请查看最新一轮后再撤销。', 409, 'STALE_MIND_UNDO')
  }
  const original = session.turns.find(turn => turn.id === turnId)
  const time = Date.now()
  const after = session.revision + 1
  const originalEdit = original.edits.at(-1)
  const changes = diffGraph(session.graph, saved.graph, new Set(originalEdit.changes.nodesRemoved.map(node => node.id)))
  const edit = { before: expectedRevision, after, changes }
  if (originalEdit.rebuiltMindMap) edit.rebuiltMindMap = true
  if (originalEdit.movedTopicIds) edit.movedTopicIds = originalEdit.movedTopicIds
  detachRemovedNodes(state, session, changes.nodesRemoved, time)
  reconcileLayout(session, changes, { restore: saved })
  if (Object.keys(saved.removedDetails).length) session.nodeDetails = { ...session.nodeDetails, ...saved.removedDetails }
  session.mindUndo.pop()
  session.graph = saved.graph
  session.title = saved.title
  session.mindBranches = saved.branches
  session.revision = after
  original.undoneAtRevision = after
  session.turns.push({
    id: requestId, local: true, undoOf: turnId, time, status: 'completed',
    text: '撤销本轮', reply: `已撤销第 ${original.afterRevision} 版的改动。`,
    beforeRevision: expectedRevision, afterRevision: after, edits: [edit],
    questions: [], errors: [], model: { selected: null, actual: null, startedAt: null, finishedAt: time, durationMs: null, errorCode: null },
  })
  touchSession(state, session, time)
  return true
}
