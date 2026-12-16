import { GRAPH_LIMITS, MIND_TOPIC_LIMIT } from '../shared/diagram-limits.mjs'

function dimensions({ diagramType, graph }) {
  const mind = diagramType === 'mindmap'
  return {
    diagramType: mind ? 'mindmap' : 'flow',
    nodeCount: graph.nodes.length, edgeCount: graph.edges.length,
    nodeLimit: mind ? MIND_TOPIC_LIMIT : GRAPH_LIMITS.nodes,
    edgeLimit: mind ? MIND_TOPIC_LIMIT - 1 : GRAPH_LIMITS.edges,
  }
}

export function reportableConfig(config) {
  if (!config) return null
  const { provider, model, reasoningEffort, maxTokens } = config
  return {
    ...(typeof provider === 'string' ? { provider } : {}),
    ...(typeof model === 'string' ? { model } : {}),
    ...(typeof reasoningEffort === 'string' && reasoningEffort ? { reasoningEffort } : {}),
    ...(Number.isSafeInteger(maxTokens) && maxTokens > 0 ? { maxTokens } : {}),
  }
}

function reportableModel(model) {
  return {
    selected: reportableConfig(model.selected),
    actual: reportableConfig(model.actual),
    startedAt: model.startedAt,
    finishedAt: model.finishedAt,
    durationMs: model.durationMs,
    errorCode: model.errorCode,
    ...(model.retryReason && { attempts: 2, retryReason: model.retryReason }),
  }
}

function reportableTurns(turns) {
  return turns.map(({ status, time, beforeRevision, afterRevision, model, manualSignature }, index) => ({
    number: index + 1,
    ...(manualSignature && { manual: true }),
    status,
    time,
    beforeRevision,
    afterRevision,
    model: reportableModel(model),
  }))
}

export function diagnostics({ session, scopes, settings, modelAvailable, catalogState, speechState, pluginVersion }) {
  return {
    pluginVersion,
    exportedAt: new Date().toISOString(),
    service: { sessions: 'ready', model: modelAvailable ? 'available' : 'unavailable', catalog: catalogState, speech: speechState },
    settings: reportableConfig(settings),
    session: { id: session.id, revision: session.revision, totalTurns: session.turns.length, ...dimensions(session) },
    turns: reportableTurns(session.turns),
    scopes: scopes.map(({ view, trail, archived }) => ({
      id: view.id,
      trail: trail.map(({ id }) => id),
      archived,
      revision: view.revision,
      totalTurns: view.turns.length,
      ...dimensions(view),
      turns: reportableTurns(view.turns),
    })),
  }
}
