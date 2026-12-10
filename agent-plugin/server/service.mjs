import { setTimeout as delay } from 'node:timers/promises'
import { applyOperations, diffGraph, GraphEditError, sameGraph } from '../shared/graph.mjs'
import { formatLog } from '../shared/log.mjs'
import { diagnostics, reportableConfig } from './diagnostics.mjs'
import { exportDiagramPdf } from './diagram-pdf.mjs'
import { applyLayoutRequest, forgetLayoutNodes } from './layout-state.mjs'
import { AgentError } from './model.mjs'
import { resolveNodeInput } from './node-input.mjs'
import { buildPrompt, decodeReply } from './prompt.mjs'
import {
  addSession, checkedNode, detachRemovedNodes, ensureSubflow, MAX_TEXT_LENGTH, publicSession, requireActive,
  rootIdOf, saveNodeNote, scopeTrail, sessionFor, UNTITLED,
} from './scopes.mjs'
import { speechStatus, transcribe } from './speech.mjs'
import { failPendingTurn, isPending, SessionStore, touchSession } from './store.mjs'

const EMPTY_SETTINGS = Object.freeze({ provider: '', model: '', reasoningEffort: '' })
const REPLACEMENT_CONFIRMATION = 'GRAPH_REPLACEMENT_REQUIRES_CONFIRMATION'

function outboundSettings(settings) {
  return settings ? { ...EMPTY_SETTINGS, ...settings } : EMPTY_SETTINGS
}

function requestToken(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)) {
    throw new AgentError('本次发送需要有效的请求编号。', 400, 'INVALID_REQUEST_ID')
  }
  return value
}

function modelName(value) {
  if (typeof value !== 'string' || value.length > 250 || !value || value !== value.trim()) {
    throw new AgentError('请选择模型提供方和模型。', 400, 'INVALID_MODEL_CONFIG')
  }
  return value
}

function readModelConfig(value) {
  const { provider, model, reasoningEffort } = value ?? {}
  if (reasoningEffort !== undefined && reasoningEffort !== '') modelName(reasoningEffort)
  return { provider: modelName(provider), model: modelName(model), reasoningEffort }
}

function requestedRebuild(text, previous) {
  const request = text.trim().replace(/[。！.!]+$/u, '')
  if (/(?:不要|不用|无需|别|不必|不需要|不是要|取消|不同意)[^。！!，,；;]{0,16}(?:重做|重建|重画|从头|重新|推倒重来|清空)/u.test(request)
    || /\b(?:do not|don't|no need to|not)\s+(?:replace|restart|rebuild|start over)/iu.test(request)) return false
  if (previous?.model.errorCode === REPLACEMENT_CONFIRMATION
    && /^(?:是|是的|对|对的|好|好的|确认|确定|可以|同意|yes|confirm)$/iu.test(request)) return true
  const wholeDiagram = '整图|整张(?:图|流程图)|整个流程(?:图)?|全流程|流程图|这张图|一遍'
  const direct = new RegExp(
    `^(?:(?:现在|那就|请你|请|帮我|麻烦你|我想|我要|我需要|我确认|确认|整体)\\s*)*(?:`
    + `(?:(?:重做|重画|重建|重新梳理|重新整理|重新绘制|重新画|清空|从头梳理|从头开始|推倒重来)(?:${wholeDiagram})?)|`
    + `(?:把|将)(?:目前的|当前的?)?(?:${wholeDiagram})(?:重做|重画|重建|重新梳理|重新绘制|清空))$`, 'u',
  )
  return request.split(/[，,：:；;。.!！]/u).some(clause => direct.test(clause.trim()))
    || /^(?:please\s+)?(?:replace (?:the )?(?:(?:whole|entire) )?(?:graph|workflow)|start over)\b/iu.test(request)
}

function editGraph(session, turn, response, previous) {
  if (session.graph.nodes.length && response.operations.some(item => item?.op === 'replaceGraph')
    && !requestedRebuild(turn.modelText ?? turn.text, previous)) {
    throw new AgentError('请确认是否需要重做整张流程图。', 409, REPLACEMENT_CONFIRMATION)
  }
  let next
  try {
    next = applyOperations(session.graph, response.operations)
  } catch (error) {
    if (!(error instanceof GraphEditError)) throw error
    const index = error.message.match(/^第 (\d{1,3}) 项操作/u)?.[1]
    throw new AgentError(
      index ? `模型返回的第 ${index} 项改图操作未通过校验，本轮未提交。` : '模型返回的改图操作未通过校验，本轮未提交。',
      422,
      'INVALID_GRAPH_EDIT',
    )
  }
  const removedIds = new Set(response.operations.filter(operation => operation.op === 'removeNode').map(operation => operation.id))
  const beforeById = new Map(session.graph.nodes.map(node => [node.id, node]))
  const replacedNodes = next.nodes.filter(node => removedIds.has(node.id) && beforeById.has(node.id))
  if (replacedNodes.length === 0 && sameGraph(session.graph, next)) return null
  const changes = diffGraph(session.graph, next)
  if (replacedNodes.length) {
    changes.nodesAdded.push(...replacedNodes)
    changes.nodesRemoved.push(...replacedNodes.map(node => beforeById.get(node.id)))
    changes.nodesUpdated = changes.nodesUpdated.filter(({ before }) => !removedIds.has(before.id))
  }
  return { graph: next, edit: { before: session.revision, after: session.revision + 1, changes } }
}

function requestTurn(session, originId, requestId) {
  return session.turns.find(turn => turn.id === requestId && (turn.sourceId ?? session.id) === originId)
}

function requestScope(state, originId, requestId) {
  const origin = sessionFor(state, originId)
  const routes = origin.routedRequests
  return routes && Object.hasOwn(routes, requestId) ? sessionFor(state, routes[requestId]) : origin
}

function outcome(state, session, originId) {
  return {
    session: publicSession(state, session),
    ...(session.id !== originId
      ? { parent: publicSession(state, sessionFor(state, originId)), ...(!session.archivedTrail && { navigateTo: session.id }) }
      : {}),
  }
}

function finishLocalTurn(state, session, turn, reply, needsClarification = false) {
  turn.local = true
  turn.status = 'completed'
  turn.reply = reply
  if (needsClarification) turn.questions.push(reply)
  turn.model.finishedAt = Date.now()
  delete turn.owner
  touchSession(state, session, turn.model.finishedAt)
}

function logView(session) {
  const turns = session.turns.map(turn => ({
    ...turn,
    ...(turn.reply && !turn.errors.length && !turn.questions.length
      ? { notes: [`助手回复：${turn.reply}`] } : {}),
  }))
  const { id, graph, revision } = session
  return { id, graph, revision, turns }
}

function resolveRequestedNode(state, session, turn, index, admittedAtRevision) {
  const action = resolveNodeInput(turn.text, session.graph.nodes, session.pendingNodeInput, session.graph.edges)
  if (action?.kind === 'clarify') {
    if (action.pending) session.pendingNodeInput = action.pending
    else delete session.pendingNodeInput
    finishLocalTurn(state, session, turn, action.reply, true)
    return { value: { result: outcome(state, session, session.id) } }
  }

  delete session.pendingNodeInput
  if (!action) return null
  if (admittedAtRevision !== session.revision && session.turns.slice(0, index).some(previous =>
    previous.edits.some(({ after, changes }) =>
      after > admittedAtRevision && changes.nodesRemoved.some(({ id }) => id === action.nodeId)))) {
    finishLocalTurn(state, session, turn, '发出这句话后，原节点已移除。请按当前流程图重新点名。', true)
    return { value: { result: outcome(state, session, session.id) } }
  }
  const node = checkedNode(session, action.nodeId)
  if (action.kind === 'note') {
    const changed = saveNodeNote(state, session, node, action.note)
    finishLocalTurn(state, session, turn, changed ? '已更新节点说明。' : '节点说明保持现有内容。')
    return { value: { result: outcome(state, session, session.id) } }
  }

  const { child } = ensureSubflow(state, session, node)
  session.routedRequests = { ...session.routedRequests, [turn.id]: child.id }
  session.turns.splice(index, 1)
  turn.sourceId = session.id
  turn.modelText = action.content
  turn.beforeRevision = turn.afterRevision = child.revision
  child.turns.push(turn)
  touchSession(state, session)
  touchSession(state, child)
  if (action.content) return { value: { routed: true } }
  finishLocalTurn(state, child, turn, '已进入子流程。可以继续补充其中的步骤。')
  return { value: { result: outcome(state, child, session.id) } }
}

function clearError(error) {
  return error instanceof AgentError ? error : new AgentError('模型处理未完成。本轮流程图未更新。', 502, 'MODEL_ERROR')
}

function labelFromText(text) {
  return Array.from(text.trim().replace(/\s+/gu, ' ')).slice(0, 35).join('')
}

function responseFilename(kind, id) {
  return `流程梳理-${kind}-${id.slice(0, 8)}`
}

async function catalogLookup(model) {
  let timer
  try {
    return await Promise.race([model.catalog(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new AgentError('模型目录暂时不可用。', 503, 'MODEL_CATALOG_UNAVAILABLE')), 5_000)
    })])
  } finally {
    clearTimeout(timer)
  }
}

export class FlowAgentService {
  #lifetime = new AbortController()
  #requests = new Map()
  #catalogState = 'unchecked'

  constructor({ dataDir, model, getSpeech, pluginVersion }) {
    this.store = new SessionStore(dataDir)
    this.model = model
    this.getSpeech = getSpeech
    this.pluginVersion = pluginVersion
  }

  async request(body, signal) {
    switch (body.action) {
      case 'bootstrap': return this.bootstrap()
      case 'modelInfo': {
        const provider = modelName(body.provider)
        const model = modelName(body.model)
        const catalog = await catalogLookup(this.model)
        if (!catalog.available) {
          throw new AgentError('当前未连接 Harness 模型服务。', 503, 'MODEL_UNAVAILABLE')
        }
        if (!catalog.providers.find(item => item.id === provider)?.models.some(item => item.id === model)) {
          throw new AgentError('所选模型不在当前可用列表中，请重新选择。', 400, 'UNKNOWN_MODEL')
        }
        return this.model.info(provider, model, signal)
      }
      case 'setModel': return this.setModel(body.config, signal)
      case 'newSession': return this.newSession(body.title)
      case 'getSession': return this.getSession(body.sessionId)
      case 'updateLayout': return this.updateLayout(body)
      case 'setNodeNote': return this.setNodeNote(body.sessionId, body.nodeId, body.note, body.expectedNote, body.expectedRevision)
      case 'openSubflow': return this.openSubflow(body.sessionId, body.nodeId, body.expectedRevision)
      case 'send': return this.send(body.sessionId, body.requestId, body.text)
      case 'exportLog': return this.exportLog(body.sessionId, body.kind)
      case 'exportDiagramPdf': {
        const { session } = await this.getSession(body.sessionId)
        return exportDiagramPdf(session, body, AbortSignal.any([signal, this.#lifetime.signal]))
      }
      case 'transcribe': return transcribe(this.getSpeech(), body.audioBase64, AbortSignal.any([signal, this.#lifetime.signal]))
      default: throw new AgentError('找不到该操作。', 400, 'UNKNOWN_ACTION')
    }
  }

  async bootstrap() {
    await this.store.update(state => {
      if (state.currentId) return { changed: false }
      addSession(state)
    })
    let catalog = { available: false, providers: [] }
    try {
      catalog = await catalogLookup(this.model)
      this.#catalogState = !catalog.available ? 'unavailable'
        : catalog.providers.some(provider => provider.error) ? 'degraded' : 'ready'
    } catch {
      this.#catalogState = 'unavailable'
    }
    const known = await this.store.read()
    if (!known.settings && catalog.providers.some(provider => provider.models.length)) {
      const defaults = await this.defaultModel(catalog)
      if (defaults) await this.store.update(state => {
        if (state.settings) return { changed: false }
        state.settings = defaults
      })
    }
    const { currentId, sessions, settings } = await this.store.read()
    return {
      sessions: Object.values(sessions).filter(session => !session.parentId).sort((a, b) => b.updatedAt - a.updatedAt)
        .map(({ id, title, updatedAt }) => ({ id, title, updatedAt })),
      currentId,
      settings: outboundSettings(settings),
      catalog,
      speech: speechStatus(this.getSpeech()),
    }
  }

  async defaultModel(catalog) {
    const deadline = AbortSignal.timeout(5_000)
    for (const provider of catalog.providers) {
      for (const model of provider.models) {
        try {
          deadline.throwIfAborted()
          const info = await this.model.info(provider.id, model.id, deadline)
          const effort = info.defaultEffort ?? info.efforts[0]?.id
          return { provider: provider.id, model: model.id, ...(effort ? { reasoningEffort: effort } : {}) }
        } catch {
          if (deadline.aborted) return null
        }
      }
    }
    return null
  }

  async setModel(input, signal) {
    const settings = await this.model.validate(readModelConfig(input), signal)
    return this.store.update(state => {
      state.settings = settings
      return { value: { settings: outboundSettings(settings) } }
    })
  }

  async newSession(title) {
    if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.length > 120)) {
      throw new AgentError('会话标题须为 1 至 120 个字符。', 400, 'INVALID_SESSION_TITLE')
    }
    return this.store.update(state => ({ value: { session: publicSession(state, addSession(state, title?.trim())) } }))
  }

  async getSession(id) {
    const state = await this.store.read()
    const session = sessionFor(state, id)
    requireActive(session)
    return { session: publicSession(state, session) }
  }

  async updateLayout(request) {
    requestToken(request.requestId)
    return this.store.update(state => {
      const session = sessionFor(state, request.sessionId)
      requireActive(session)
      const changed = applyLayoutRequest(state, session, request)
      return { changed, value: { session: publicSession(state, session) } }
    })
  }

  async setNodeNote(id, nodeId, note, expectedNote, expectedRevision) {
    return this.store.update(state => {
      const session = sessionFor(state, id)
      const node = checkedNode(session, nodeId, expectedRevision)
      const changed = saveNodeNote(state, session, node, note, expectedNote)
      return { changed, value: { session: publicSession(state, session) } }
    })
  }

  async openSubflow(id, nodeId, expectedRevision) {
    return this.store.update(state => {
      const parent = sessionFor(state, id)
      const node = checkedNode(parent, nodeId, expectedRevision)
      const { child, created } = ensureSubflow(state, parent, node)
      return { changed: created, value: { session: publicSession(state, child), parent: publicSession(state, parent) } }
    })
  }

  send(id, requestId, text) {
    requestToken(requestId)
    if (typeof id !== 'string' || !id || typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT_LENGTH) {
      throw new AgentError('请输入 1 至 30,000 个字符的流程内容。', 400, 'INVALID_TEXT')
    }
    this.#lifetime.signal.throwIfAborted()
    const key = JSON.stringify([id, requestId])
    const existing = this.#requests.get(key)
    function conflict() {
      return new AgentError('此请求编号已用于不同的发送内容。', 409, 'REQUEST_ID_CONFLICT')
    }
    if (existing) {
      if (existing.text !== text) throw conflict()
      return existing.task
    }
    const admission = this.store.update(state => {
      const session = requestScope(state, id, requestId)
      const prior = requestTurn(session, id, requestId)
      if (prior) {
        if (prior.text !== text) throw conflict()
        return { changed: false, value: false }
      }
      requireActive(session)
      const time = Date.now()
      const model = { selected: state.settings, actual: null, startedAt: null, finishedAt: null, durationMs: null, errorCode: null }
      session.turns.push({
        owner: this.store.owner, id: requestId, text, reply: '', status: 'queued', time, beforeRevision: session.revision,
        afterRevision: session.revision, edits: [], questions: [], errors: [], model,
      })
      touchSession(state, session, time)
      return { value: true }
    })
    const task = (async () => {
      const owned = await admission
      return this.runTurn(id, requestId, owned)
    })()
    this.#requests.set(key, { text, task })
    task.catch(() => {}).finally(() => this.#requests.delete(key))
    return task
  }

  async claimTurn(originId, requestId, owned) {
    const signal = this.#lifetime.signal
    while (true) {
      const claimed = await this.store.update(state => {
        const session = requestScope(state, originId, requestId)
        const turn = requestTurn(session, originId, requestId)
        if (!isPending(turn)) {
          return { changed: false, value: { result: outcome(state, session, originId) } }
        }
        if (!owned || turn.owner !== this.store.owner) {
          if (signal.aborted) throw new AgentError('模型请求已取消。', 400, 'ABORTED')
          return { changed: false }
        }
        if (turn.status !== 'queued') return { changed: false }
        const index = session.turns.indexOf(turn)
        if (signal.aborted) {
          failPendingTurn(turn, session.revision, Date.now(), 'ABORTED', '模型请求已取消。')
          touchSession(state, session)
          return { value: { result: outcome(state, session, originId) } }
        }
        if (session.turns.slice(0, index).some(isPending)) return { changed: false }
        const admittedAtRevision = turn.beforeRevision
        turn.beforeRevision = session.revision
        turn.afterRevision = session.revision
        if (!turn.sourceId) {
          const routed = resolveRequestedNode(state, session, turn, index, admittedAtRevision)
          if (routed) return routed
        }
        turn.status = 'running'
        turn.model.startedAt = Date.now()
        touchSession(state, session, turn.model.startedAt)
        return { value: { session, turn, index, trail: scopeTrail(state, session) } }
      })
      if (claimed?.routed) continue
      if (claimed) return claimed
      await delay(120)
    }
  }

  async runTurn(originId, requestId, owned) {
    const work = await this.claimTurn(originId, requestId, owned)
    if (work.result) return work.result
    const { session, turn, index, trail } = work
    const id = session.id
    const signal = this.#lifetime.signal
    let reply, edit, failure
    try {
      if (signal.aborted) throw new AgentError('模型请求已取消。', 400, 'ABORTED')
      const result = await this.model.invoke(turn.model.selected, buildPrompt(session, index, trail), signal, async actual => {
        await this.store.update(state => {
          const current = sessionFor(state, id)
          const active = requestTurn(current, originId, requestId)
          if (active.status !== 'running' || active.owner !== this.store.owner) return { changed: false }
          active.model.actual = reportableConfig(actual)
          touchSession(state, current)
        })
      })
      reply = decodeReply(result.text)
      if (reply.action === 'edit') edit = editGraph(session, turn, reply, session.turns[index - 1])
    } catch (error) {
      failure = clearError(error)
    }
    const finishedAt = Date.now()
    return this.store.update(state => {
      const current = sessionFor(state, id)
      const completed = requestTurn(current, originId, requestId)
      if (completed.status !== 'running' || completed.owner !== this.store.owner) {
        return { changed: false, value: outcome(state, current, originId) }
      }
      delete completed.owner
      if (!failure && current.revision !== turn.beforeRevision) {
        failure = new AgentError('图版本已更新，请结合当前图重新提交此段内容。', 409, 'GRAPH_REVISION_CHANGED')
      }
      completed.status = failure?.code === REPLACEMENT_CONFIRMATION ? 'completed' : failure ? 'error' : 'completed'
      completed.model.finishedAt = finishedAt
      completed.model.durationMs = Math.max(0, finishedAt - completed.model.startedAt)
      completed.model.errorCode = failure?.code ?? null
      if (failure?.code === REPLACEMENT_CONFIRMATION) {
        completed.reply = failure.message
        completed.questions.push(failure.message)
      } else if (failure) {
        completed.reply = failure.message
        completed.errors.push(failure.message)
      } else {
        completed.reply = reply.action === 'edit' && !edit ? '本轮提交的操作与当前流程图相同。' : reply.reply
        if (reply.action === 'clarify') completed.questions.push(reply.reply)
        if (edit) {
          detachRemovedNodes(state, current, edit.edit.changes.nodesRemoved, finishedAt)
          forgetLayoutNodes(current, edit.edit.changes.nodesRemoved)
          delete current.pendingNodeInput
          current.graph = edit.graph
          current.revision = edit.edit.after
          completed.afterRevision = current.revision
          completed.edits.push(edit.edit)
          if (current.graph.title && current.graph.title !== session.graph.title) current.title = current.graph.title
        }
      }
      if (current.title === UNTITLED) current.title = labelFromText(completed.text)
      touchSession(state, current, finishedAt)
      return { value: outcome(state, current, originId) }
    })
  }

  async exportLog(id, kind) {
    const state = await this.store.read()
    const rootId = rootIdOf(sessionFor(state, id))
    const session = sessionFor(state, rootId)
    const scopes = Object.values(state.sessions).filter(scope => rootIdOf(scope) === rootId).map(scope => ({
      view: logView(scope),
      trail: scopeTrail(state, scope),
      archived: !!scope.archivedTrail,
      noteHistory: scope.noteHistory,
      detachedNodes: scope.detachedNodes,
    }))
    if (kind === 'conversation') {
      const hasDetails = scopes.length > 1 || session.noteHistory?.length || session.detachedNodes?.length
      return {
        filename: responseFilename('会话日志', rootId) + '.md',
        mime: 'text/markdown; charset=utf-8',
        content: formatLog(scopes[0].view, rootId, hasDetails ? scopes : [])
          .replace('# 流程梳理会话日志', '# 流程梳理智能体会话日志')
          .replace('- DSH 会话：', '- 智能体会话：'),
      }
    }
    if (kind === 'diagnostics') {
      const report = diagnostics({
        session, scopes, settings: state.settings, modelAvailable: !!this.model.llm, catalogState: this.#catalogState,
        speechState: speechStatus(this.getSpeech()).state, pluginVersion: this.pluginVersion,
      })
      return {
        filename: responseFilename('诊断日志', rootId) + '.json',
        mime: 'application/json; charset=utf-8',
        content: JSON.stringify(report, null, 2) + '\n',
      }
    }
    throw new AgentError('请选择会话日志或诊断日志。', 400, 'INVALID_EXPORT_KIND')
  }

  async close() {
    this.#lifetime.abort()
    await Promise.allSettled([...this.#requests.values()].map(({ task }) => task))
    await this.store.close()
  }
}
