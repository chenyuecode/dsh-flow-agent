import { randomUUID } from 'node:crypto'
import { emptyGraph } from '../shared/graph.mjs'
import { mindBranchLayout } from '../shared/mind-tree.mjs'
import { publicLayout } from './layout-state.mjs'
import { AgentError } from './model.mjs'
import { failPendingTurn, isPending, touchSession } from './store.mjs'

export const UNTITLED = '新建会话'
export const MAX_TEXT_LENGTH = 30_000
export const ARCHIVED_MESSAGE = '上级节点已移除，此子流程已归档。'

export function sessionFor(state, id) {
  if (typeof id !== 'string' || !Object.hasOwn(state.sessions, id)) {
    throw new AgentError('找不到此流程会话。', 404, 'SESSION_NOT_FOUND')
  }
  return state.sessions[id]
}

export function requireActive(session, state) {
  const status = state?.sessions[rootIdOf(session)]?.historyStatus
  if (status === 'archived' || status === 'deleted') {
    throw new AgentError('这段对话已归档或移入回收站，请从历史对话恢复后再继续。', 410, 'SESSION_INACTIVE')
  }
  if (session.archivedTrail) throw new AgentError(ARCHIVED_MESSAGE, 410, 'SUBFLOW_ARCHIVED')
}

export function rootIdOf(session) {
  return session.rootId ?? session.id
}

export function scopeTrail(state, session) {
  if (session.archivedTrail) return session.archivedTrail
  const trail = []
  let scope = session
  while (scope.parentId) {
    const parent = sessionFor(state, scope.parentId)
    const node = parent.graph.nodes.find(item => item.id === scope.parentNodeId)
    trail.push({ id: scope.id, label: node.label })
    scope = parent
  }
  return [{ id: scope.id, label: scope.diagramType === 'mindmap' ? '脑图' : '主流程' }, ...trail.reverse()]
}

export function publicSession(state, session) {
  const rootId = rootIdOf(session)
  return {
    id: session.id,
    title: session.customTitle ?? session.title,
    ...(session.diagramType && { diagramType: session.diagramType }),
    ...(session.diagramType === 'mindmap' && {
      mindBranches: session.mindBranches ?? mindBranchLayout(session.graph),
      undoableTurnId: session.mindUndo?.at(-1)?.turnId ?? null,
    }),
    revision: session.revision,
    graph: session.graph,
    layout: publicLayout(session),
    turns: session.turns.map(({ owner, modelText, local, manualSignature, ...turn }) =>
      manualSignature ? { ...turn, manual: true } : turn),
    updatedAt: sessionFor(state, rootId).updatedAt,
    rootId,
    trail: scopeTrail(state, session),
    nodeDetails: session.nodeDetails ?? {},
    ...(session.archivedTrail ? { archived: true } : {}),
  }
}

export function addSession(state, title = UNTITLED, { parent, parentNode, diagramType = 'flow' } = {}) {
  const session = { id: randomUUID(), title, revision: 0, graph: emptyGraph(), turns: [], updatedAt: Date.now() }
  if (diagramType === 'mindmap') session.diagramType = diagramType
  if (parent) {
    session.rootId = rootIdOf(parent)
    session.parentId = parent.id
    session.parentNodeId = parentNode.id
  } else {
    state.currentId = session.id
  }
  state.sessions[session.id] = session
  return session
}

export function checkedNode(session, nodeId, expectedRevision) {
  requireActive(session)
  if (expectedRevision !== undefined && expectedRevision !== session.revision) {
    throw new AgentError('图版本已更新，请刷新后重试。', 409, 'GRAPH_REVISION_CHANGED')
  }
  const node = session.graph.nodes.find(item => item.id === nodeId)
  if (!node) throw new AgentError('找不到此流程节点。', 404, 'NODE_NOT_FOUND')
  return node
}

function nodeDetails(session, id) {
  if (session.nodeDetails && Object.hasOwn(session.nodeDetails, id)) return session.nodeDetails[id]
  return {}
}

export function saveNodeNote(state, session, node, note, expectedNote) {
  if (typeof note !== 'string' || note.length > MAX_TEXT_LENGTH) {
    throw new AgentError('说明须为 30,000 个字符以内的文本。', 400, 'INVALID_NODE_NOTE')
  }
  const details = nodeDetails(session, node.id)
  const before = details.note ?? ''
  if (expectedNote !== undefined && (expectedNote ?? '') !== before) {
    throw new AgentError('此节点的说明已更新，请刷新后再编辑。', 409, 'NODE_NOTE_CHANGED')
  }
  const after = note.trim() ? note : ''
  if (before === after) return false

  const entry = { ...details }
  if (after) entry.note = after
  else delete entry.note
  if (Object.keys(entry).length) session.nodeDetails = { ...session.nodeDetails, [node.id]: entry }
  else delete session.nodeDetails[node.id]
  const time = Date.now()
  const history = session.noteHistory ??= []
  history.push({
    time, nodeId: node.id, path: [...scopeTrail(state, session).map(item => item.label), node.label], before, after,
  })
  touchSession(state, session, time)
  return true
}

export function ensureSubflow(state, parent, node) {
  const details = nodeDetails(parent, node.id)
  if (details.childId) return { child: sessionFor(state, details.childId), created: false }
  const child = addSession(state, node.label, { parent, parentNode: node })
  parent.nodeDetails = { ...parent.nodeDetails, [node.id]: { ...details, childId: child.id } }
  touchSession(state, parent)
  return { child, created: true }
}

export function detachRemovedNodes(state, parent, removed, time) {
  for (const node of removed) {
    const details = nodeDetails(parent, node.id)
    if (!details.note && !details.childId) continue
    const trail = scopeTrail(state, parent)
    const detached = parent.detachedNodes ??= []
    detached.push({
      time, nodeId: node.id, path: [...trail.map(item => item.label), node.label], ...details,
    })
    if (details.childId) {
      const children = [sessionFor(state, details.childId)]
      for (const child of children) {
        child.archivedTrail = scopeTrail(state, child)
        delete child.pendingNodeInput
        touchSession(state, child, time)
        for (const turn of child.turns.filter(isPending)) {
          failPendingTurn(turn, child.revision, time, 'SUBFLOW_ARCHIVED', ARCHIVED_MESSAGE)
        }
        for (const { childId } of Object.values(child.nodeDetails ?? {})) {
          if (childId) children.push(sessionFor(state, childId))
        }
      }
    }
    delete parent.nodeDetails[node.id]
  }
}
