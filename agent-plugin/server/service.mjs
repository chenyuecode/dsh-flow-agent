import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { applyOperations, diffGraph, emptyGraph, GRAPH_LIMITS, GraphCapacityError, GraphEditError, sameGraph } from '../shared/graph.mjs'
import { formatLog } from '../shared/log.mjs'
import { readConnection, requireAddedConnection } from './connection-state.mjs'
import { diagnostics, reportableConfig } from './diagnostics.mjs'
import { exportDiagramPdf } from './diagram-pdf.mjs'
import { applyLayoutRequest, reconcileLayout, requireLayoutRevision } from './layout-state.mjs'
import { AgentError } from './model.mjs'
import { applyMindOperations } from './mind-map.mjs'
import { rememberMindEdit, resolveMindTarget, sameTarget, targetRef, undoMindEdit } from './mind-turn.mjs'
import { resolveNodeInput } from './node-input.mjs'
import { buildPrompt, checkProposal, correctionHint, decodeReply } from './prompt.mjs'
import {
  addSession, checkedNode, detachRemovedNodes, ensureSubflow, MAX_TEXT_LENGTH, publicSession, requireActive,
  rootIdOf, saveNodeNote, scopeTrail, sessionFor, UNTITLED,
} from './scopes.mjs'
import { manageSession, sessionHistory } from './session-history.mjs'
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
  const wholeDiagram = '整图|整张(?:图|流程图|脑图|思维导图)|整[个幅](?:流程图?|脑图|思维导图)|全流程|流程图|脑图|思维导图|这张图|一遍'
  const direct = new RegExp(
    `^(?:(?:现在|那就|请你|请|帮我|麻烦你|我想|我要|我需要|我确认|确认|整体)\\s*)*(?:`
    + `(?:(?:重做|重画|重建|重新梳理|重新整理|重新绘制|重新画|清空|从头梳理|从头开始|推倒重来)(?:${wholeDiagram})?)|`
    + `(?:把|将)(?:目前的|当前的?)?(?:${wholeDiagram})(?:重做|重画|重建|重新梳理|重新绘制|清空))$`, 'u',
  )
  return request.split(/[，,：:；;。.!！]/u).some(clause => direct.test(clause.trim()))
    || /^(?:please\s+)?(?:replace (?:the )?(?:(?:whole|entire) )?(?:graph|workflow)|start over)\b/iu.test(request)
}

function editGraph(session, turn, response, previous, manual = false) {
  const mind = session.diagramType === 'mindmap'
  if (session.graph.nodes.length && response.operations.some(item => item?.op === (mind ? 'createMap' : 'replaceGraph'))
    && !requestedRebuild(turn.modelText ?? turn.text, previous)) {
    throw new AgentError(mind ? '请确认是否需要重做整张脑图。' : '请确认是否需要重做整张流程图。', 409, REPLACEMENT_CONFIRMATION)
  }
  const removedIds = new Set(response.operations.filter(op => op?.op === 'removeNode').map(op => op.id))
  let next
  try {
    if (manual && mind && response.operations.length === 1 && response.operations[0]?.op === 'clearMap') {
      if (response.operations[0].id !== session.graph.nodes[0]?.id) throw new GraphEditError('请选择当前中心主题。')
      next = emptyGraph()
    } else next = mind ? applyMindOperations(session.graph, response.operations, turn.targetTopic?.id, removedIds) : applyOperations(session.graph, response.operations)
  } catch (error) {
    if (!(error instanceof GraphEditError)) throw error
    // Capacity cannot be fixed by retrying the same request or dropping branches.
    if (error instanceof GraphCapacityError) throw new AgentError(error.message, 422, error.code)
    if (manual) throw new AgentError(error.message, 422, 'INVALID_GRAPH_EDIT')
    const index = error.message.match(/^第 (\d{1,3}) 项操作/u)?.[1]
    throw new AgentError(
      index ? `模型返回的第 ${index} 项改图操作未通过校验，本轮未提交。` : '模型返回的改图操作未通过校验，本轮未提交。',
      422,
      'INVALID_GRAPH_EDIT',
    )
  }
  const changes = diffGraph(session.graph, next, removedIds)
  if (!changes.nodesRemoved.length && sameGraph(session.graph, next)) return null
  const edit = { before: session.revision, after: session.revision + 1, changes }
  if (mind && session.graph.nodes.length && response.operations[0].op === 'createMap') edit.rebuiltMindMap = true
  if (mind && changes.edgeOrder) {
    edit.movedTopicIds = response.operations.filter(op => op.op === 'moveBranch')
      .map(op => op.id === '@selected' ? turn.targetTopic?.id : op.id)
  }
  return { graph: next, edit }
}

function commitGraphEdit(state, session, turn, edit, time, connection) {
  if (session.diagramType === 'mindmap') rememberMindEdit(session, turn.id, edit)
  detachRemovedNodes(state, session, edit.edit.changes.nodesRemoved, time)
  reconcileLayout(session, edit.edit.changes, { connection })
  delete session.pendingNodeInput
  if (edit.graph.title && edit.graph.title !== session.graph.title) session.title = edit.graph.title
  session.graph = edit.graph
  session.revision = edit.edit.after
  turn.afterRevision = session.revision
  turn.edits.push(edit.edit)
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
  const { id, graph, revision, diagramType } = session
  return { id, graph, revision, turns, diagramType }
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
      case 'newSession': return this.newSession(body.title, body.diagramType)
      case 'listHistory': {
        const state = await this.store.read()
        return { sessions: sessionHistory(state), currentId: state.currentId }
      }
      case 'manageSession': return this.store.update(state => manageSession(state, body))
      case 'editDiagram': return this.editDiagram(body)
      case 'getSession': return this.getSession(body.sessionId)
      case 'updateLayout': return this.updateLayout(body)
      case 'setNodeNote': return this.setNodeNote(body.sessionId, body.nodeId, body.note, body.expectedNote, body.expectedRevision)
      case 'openSubflow': return this.openSubflow(body.sessionId, body.nodeId, body.expectedRevision)
      case 'send': return this.send(body.sessionId, body.requestId, body.text, body.targetTopic)
      case 'undoMindTurn': {
        requestToken(body.requestId)
        return this.store.update(state => {
          const session = sessionFor(state, body.sessionId)
          requireActive(session, state)
          const changed = undoMindEdit(state, session, body)
          return { changed, value: { session: publicSession(state, session) } }
        })
      }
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
      if (Object.keys(state.sessions).length) return { changed: false }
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
    const state = await this.store.read()
    const { currentId, settings } = state
    return {
      sessions: sessionHistory(state).filter(s => s.status === 'active').map(({ status, ...s }) => s),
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

  async newSession(title, diagramType = 'flow') {
    if (!['flow', 'mindmap'].includes(diagramType)) throw new AgentError('请选择流程图或脑图。', 400, 'INVALID_DIAGRAM_TYPE')
    if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.length > 120)) {
      throw new AgentError('会话标题须为 1 至 120 个字符。', 400, 'INVALID_SESSION_TITLE')
    }
    return this.store.update(state => ({ value: { session: publicSession(state, addSession(state, title?.trim(), { diagramType })) } }))
  }

  async getSession(id) {
    const state = await this.store.read()
    const session = sessionFor(state, id)
    requireActive(session, state)
    return { session: publicSession(state, session) }
  }

  async editDiagram({ sessionId, requestId, expectedRevision, operations, connection: input, expectedLayoutRevision }) {
    requestToken(requestId)
    if (!Array.isArray(operations) || !operations.length || operations.length > GRAPH_LIMITS.operations) {
      throw new AgentError('请选择要保存的改动。', 400, 'INVALID_GRAPH_EDIT')
    }
    const connection = input === undefined ? undefined : readConnection(input)
    const identity = [expectedRevision, operations]
    if (connection) identity.push(expectedLayoutRevision, connection)
    const signature = createHash('sha256').update(JSON.stringify(identity)).digest('hex')
    return this.store.update(state => {
      const session = sessionFor(state, sessionId)
      requireActive(session, state)
      const existing = session.turns.find(turn => turn.id === requestId)
      if (existing) {
        if (existing.manualSignature !== signature) throw new AgentError('此请求编号已用于其他操作。', 409, 'REQUEST_ID_CONFLICT')
        return { changed: false, value: { session: publicSession(state, session) } }
      }
      if (expectedRevision !== session.revision) throw new AgentError('图已更新，请重新读取后再编辑。', 409, 'GRAPH_REVISION_CHANGED')
      if (connection) requireLayoutRevision(session, expectedLayoutRevision)
      if (session.turns.some(isPending)) throw new AgentError('请等当前一轮完成后再手动编辑。', 409, 'SESSION_BUSY')
      const time = Date.now()
      const turn = {
        id: requestId, time, manualSignature: signature, text: '手动编辑' + (session.diagramType === 'mindmap' ? '脑图' : '流程图'),
        beforeRevision: session.revision, afterRevision: session.revision, edits: [], questions: [], errors: [],
        model: { selected: null, actual: null, startedAt: null, finishedAt: null, durationMs: null, errorCode: null },
      }
      const edit = editGraph(session, turn, { operations }, undefined, true)
      if (connection) requireAddedConnection(session, operations, edit, connection)
      if (!edit) return { changed: false, value: { session: publicSession(state, session) } }
      commitGraphEdit(state, session, turn, edit, time, connection)
      if (session.title === UNTITLED && edit.graph.nodes.length) session.title = labelFromText(edit.graph.nodes[0].label)
      session.turns.push(turn)
      finishLocalTurn(state, session, turn, '已保存第 ' + session.revision + ' 版。')
      return { value: { session: publicSession(state, session) } }
    })
  }

  async updateLayout(request) {
    requestToken(request.requestId)
    return this.store.update(state => {
      const session = sessionFor(state, request.sessionId)
      requireActive(session, state)
      const changed = applyLayoutRequest(state, session, request)
      return { changed, value: { session: publicSession(state, session) } }
    })
  }

  async setNodeNote(id, nodeId, note, expectedNote, expectedRevision) {
    return this.store.update(state => {
      const session = sessionFor(state, id)
      requireActive(session, state)
      const node = checkedNode(session, nodeId, expectedRevision)
      const changed = saveNodeNote(state, session, node, note, expectedNote)
      return { changed, value: { session: publicSession(state, session) } }
    })
  }

  async openSubflow(id, nodeId, expectedRevision) {
    return this.store.update(state => {
      const parent = sessionFor(state, id)
      requireActive(parent, state)
      if (parent.diagramType === 'mindmap') throw new AgentError('请在脑图对话中添加子主题。', 400, 'MINDMAP_SUBFLOW')
      const node = checkedNode(parent, nodeId, expectedRevision)
      const { child, created } = ensureSubflow(state, parent, node)
      return { changed: created, value: { session: publicSession(state, child), parent: publicSession(state, parent) } }
    })
  }

  send(id, requestId, text, selectedTopic) {
    requestToken(requestId)
    const reference = targetRef(selectedTopic)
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
      if (existing.text !== text || !sameTarget(existing.targetTopic, reference)) throw conflict()
      return existing.task
    }
    const admission = this.store.update(state => {
      const session = requestScope(state, id, requestId)
      requireActive(sessionFor(state, rootIdOf(session)), state)
      const prior = requestTurn(session, id, requestId)
      if (prior) {
        if (prior.undoOf || prior.manualSignature || prior.text !== text || !sameTarget(prior.targetTopic, reference)) throw conflict()
        return { changed: false, value: false }
      }
      requireActive(session)
      const targetTopic = resolveMindTarget(session, reference)
      const time = Date.now()
      const model = { selected: state.settings, actual: null, startedAt: null, finishedAt: null, durationMs: null, errorCode: null }
      session.turns.push({
        owner: this.store.owner, id: requestId, text, reply: '', status: 'queued', time, beforeRevision: session.revision,
        afterRevision: session.revision, edits: [], questions: [], errors: [], model, ...(targetTopic && { targetTopic }),
      })
      touchSession(state, session, time)
      return { value: true }
    })
    const task = (async () => {
      const owned = await admission
      return this.runTurn(id, requestId, owned)
    })()
    this.#requests.set(key, { text, targetTopic: reference, task })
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
        if (turn.targetTopic) {
          try {
            turn.targetTopic = resolveMindTarget(session, turn.targetTopic)
          } catch (error) {
            finishLocalTurn(state, session, turn, error.message, true)
            return { value: { result: outcome(state, session, originId) } }
          }
        }
        if (!turn.sourceId && session.diagramType !== 'mindmap') {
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
    let reply, edit, failure, retryReason
    try {
      const onPrepared = async actual => {
        await this.store.update(state => {
          const current = sessionFor(state, id)
          const active = requestTurn(current, originId, requestId)
          if (active?.status !== 'running' || active.owner !== this.store.owner || current.revision !== turn.beforeRevision)
            throw new AgentError('图已更新，请读取最新图。', 409, 'GRAPH_REVISION_CHANGED')
          active.model.actual = reportableConfig(actual)
          if (retryReason) active.model.retryReason = retryReason
          touchSession(state, current)
        })
      }
      // One turn has one owner and a single atomic commit. A second proposal
      // is only allowed after a failed validation or an interrupted transport.
      let hint
      for (;;) {
        if (signal.aborted) throw new AgentError('模型请求已取消。', 400, 'ABORTED')
        try {
          const result = await this.model.invoke(turn.model.selected, buildPrompt(session, index, trail, hint), signal, onPrepared)
          reply = decodeReply(result.text, session.diagramType)
          if (reply.action === 'edit') {
            const proposal = editGraph(session, turn, reply, session.turns[index - 1])
            if (proposal) checkProposal(session, turn, reply.operations, proposal.graph)
            edit = proposal
          }
          break
        } catch (error) {
          hint = correctionHint(error)
          if (retryReason || signal.aborted || (!hint && error.code !== 'TRANSPORT')) throw error
          if (error.code === 'TRANSPORT') await delay(450, undefined, { signal })
          const latest = sessionFor(await this.store.read(), id)
          const active = requestTurn(latest, originId, requestId)
          if (active?.status !== 'running' || active.owner !== this.store.owner || latest.revision !== turn.beforeRevision) throw error
          retryReason = error.code
        }
      }
    } catch (error) {
      failure = signal.aborted ? new AgentError('模型请求已取消。', 400, 'ABORTED') : clearError(error)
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
      if (retryReason) completed.model.retryReason = retryReason
      if (failure?.code === REPLACEMENT_CONFIRMATION) {
        completed.reply = failure.message
        completed.questions.push(failure.message)
      } else if (failure) {
        completed.reply = failure.message
        completed.errors.push(failure.message)
      } else {
        completed.reply = reply.action === 'edit' && !edit ? `本轮提交的操作与当前${current.diagramType === 'mindmap' ? '脑图' : '流程图'}相同。` : reply.reply
        if (reply.action === 'clarify') completed.questions.push(reply.reply)
        if (edit) commitGraphEdit(state, current, completed, edit, finishedAt)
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
    requireActive(session, state)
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
