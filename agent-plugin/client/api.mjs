export const name = '流程梳理智能体'
import packageInfo from '../package.json' with { type: 'json' }

export const version = packageInfo.version
export const maxTextLength = 30000

const servicePath = 'api/scene-flow-agent/request'
const fallbackDrafts = { currentId: '', currentRootId: '', drafts: {}, pending: {}, mindTargets: {} }
const storageKey = 'dsh.scene-flow-agent.workspace.v1'

class ServiceError extends Error {
  constructor(message, code, status = 0) {
    super(message)
    this.name = 'FlowAgentServiceError'
    this.code = code
    this.status = status
  }
}

export function createApi(fetcher = globalThis.fetch.bind(globalThis)) {
  const events = []
  async function request(action, fields = {}, signal) {
    const started = Date.now()
    try {
      let response
      try {
        response = await fetcher(servicePath, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action, ...fields }),
          signal,
        })
      } catch {
        if (signal?.aborted) throw signal.reason
        throw new ServiceError('暂时无法连接流程服务，请重试。', 'network')
      }
      let value
      try {
        value = await response.json()
      } catch {
        if (signal?.aborted) throw signal.reason
        throw new ServiceError('流程服务连接异常，请重试。', 'invalid-response', response.status)
      }
      if (!response.ok || !value || typeof value !== 'object') {
        throw new ServiceError(
          typeof value?.error === 'string' ? value.error : '流程服务暂时无法完成此操作。',
          typeof value?.code === 'string' ? value.code : 'service-error',
          response.status,
        )
      }
      return value
    } catch (error) {
      if (!signal?.aborted || error.name === 'TimeoutError') {
        events.push({
          action,
          code: error.name === 'TimeoutError' ? 'timeout'
            : typeof error.code === 'string' && /^[a-z0-9_.-]{1,80}$/i.test(error.code) ? error.code : 'unexpected',
          status: error.status || 0,
          durationMs: Date.now() - started,
          time: new Date().toISOString(),
        })
        if (events.length > 40) events.shift()
      }
      throw error
    }
  }
  return { request, events }
}

export function matchesSend(turn, sessionId, transaction) {
  return !turn.manual && !turn.undoOf && turn.id === transaction.requestId && (turn.sourceId ?? sessionId) === sessionId
    && (turn.text === undefined || turn.text === transaction.text)
    && turn.targetTopic?.id === transaction.targetTopic?.id && turn.targetTopic?.revision === transaction.targetTopic?.revision
}

export async function recoverSend(request, sessionId, transaction) {
  try {
    const value = await request('getSession', { sessionId })
    const known = value.session.turns.find(turn => matchesSend(turn, sessionId, transaction))
    // A queued turn may still move to a child. Replay the idempotent
    // request so recovery can learn the same destination as the first send.
    if (known && known.status !== 'queued') return value
  } catch (error) {
    if (error.code !== 'SUBFLOW_ARCHIVED') throw error
  }
  return request('send', sendFields(sessionId, transaction))
}

export function sendFields(sessionId, { requestId, text, targetTopic }) {
  return { sessionId, requestId, text, ...(targetTopic && { targetTopic }) }
}

export function sendNavigationTarget(result, transaction, origin, selected, startVisit, currentVisit) {
  return transaction?.followOnCompletion !== false && !result.session?.archived
    && result.navigateTo && result.navigateTo === result.session?.id
    && origin === selected && startVisit === currentVisit ? result.navigateTo : null
}

export function workspaceJournal() {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(storageKey) ?? 'null')
    return {
      currentId: typeof value?.currentId === 'string' ? value.currentId : fallbackDrafts.currentId,
      currentRootId: typeof value?.currentRootId === 'string' ? value.currentRootId : fallbackDrafts.currentRootId,
      drafts: value?.drafts ?? fallbackDrafts.drafts,
      pending: value?.pending ?? fallbackDrafts.pending,
      mindTargets: value?.mindTargets ?? fallbackDrafts.mindTargets,
    }
  } catch {
    return { ...fallbackDrafts }
  }
}

export function saveJournal(journal) {
  try { globalThis.localStorage?.setItem(storageKey, JSON.stringify(journal)) } catch { /* session state stays in memory */ }
}

export function createRequestId() {
  return globalThis.crypto?.randomUUID?.() ?? Array.from(
    globalThis.crypto.getRandomValues(new Uint8Array(16)),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('')
}

export function downloadText(filename, mime, content) {
  downloadBlob(filename, new Blob([content], { type: mime || 'text/plain;charset=utf-8' }))
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.download = String(filename).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
  link.href = url
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
}

export function diagnosticReport(api, session, settings, failure, serviceContent) {
  const client = {
    version,
    reactVersion: api.reactVersion ?? null,
    generatedAt: new Date().toISOString(),
    events: api.events.slice(),
  }
  if (serviceContent !== undefined) {
    const serviceReport = JSON.parse(serviceContent)
    if (!serviceReport || typeof serviceReport !== 'object' || Array.isArray(serviceReport) || !serviceReport.service) {
      throw new Error('服务未返回诊断记录。')
    }
    return { ...serviceReport, scope: 'service-and-client', client }
  }
  return {
    scope: 'client-only',
    pluginVersion: version,
    generatedAt: client.generatedAt,
    sessionId: session?.id ?? null,
    rootId: session?.rootId ?? session?.id ?? null,
    layerIds: session?.trail?.map(({ id }) => id) ?? (session?.id ? [session.id] : []),
    revision: session?.revision ?? null,
    settings: {
      provider: settings?.provider || '',
      model: settings?.model || '',
      reasoningEffort: settings?.reasoningEffort || '',
    },
    serviceError: {
      code: failure?.name === 'TimeoutError' ? 'timeout' : failure?.code || 'unavailable',
      status: failure?.status || 0,
    },
    client,
  }
}
