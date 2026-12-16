import { AgentError } from './model.mjs'
import { rootIdOf, sessionFor } from './scopes.mjs'
import { isPending, touchSession } from './store.mjs'

export function sessionHistory(state) {
  return Object.values(state.sessions)
    .filter((session) => !session.parentId)
    .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
    .map(({ id, title, customTitle, updatedAt, historyStatus = 'active', diagramType }) => ({
      id,
      title: customTitle ?? title,
      updatedAt,
      status: historyStatus,
      ...(diagramType && { diagramType }),
    }))
}

export function manageSession(state, { sessionId, operation, expectedUpdatedAt, title }) {
  const root = sessionFor(state, sessionId)
  if (root.parentId) throw new AgentError('请在历史对话中管理整段会话。', 400, 'HISTORY_ROOT_REQUIRED')
  if (root.updatedAt !== expectedUpdatedAt)
    throw new AgentError('对话刚刚有更新，请核对最新记录后再操作。', 409, 'HISTORY_CHANGED')
  const status = root.historyStatus ?? 'active'
  if (operation === 'rename') {
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) {
      throw new AgentError('会话名称须为 1 至 120 个字符。', 400, 'INVALID_SESSION_TITLE')
    }
    if (status === 'deleted') throw new AgentError('请先恢复这段对话。', 409, 'SESSION_IN_TRASH')
    root.customTitle = title.trim()
  } else {
    const next = { archive: 'archived', delete: 'deleted', restore: 'active' }[operation]
    if (
      !['archive', 'delete', 'restore'].includes(operation) ||
      (operation === 'archive' && status !== 'active') ||
      next === status
    ) {
      throw new AgentError('请按当前会话状态选择操作。', 400, 'INVALID_HISTORY_ACTION')
    }
    if (
      Object.values(state.sessions).some((scope) => rootIdOf(scope) === root.id && scope.turns.some(isPending))
    ) {
      throw new AgentError('这段会话仍有一轮正在处理，请完成后再操作。', 409, 'SESSION_BUSY')
    }
    root.historyStatus = next
  }
  touchSession(state, root)
  const sessions = sessionHistory(state)
  if (!sessions.some((s) => s.id === state.currentId && s.status === 'active')) {
    state.currentId = sessions.find((s) => s.status === 'active')?.id ?? null
  }
  return { value: { sessions, currentId: state.currentId } }
}
