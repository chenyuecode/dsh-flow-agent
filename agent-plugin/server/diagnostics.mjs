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
  }
}

function reportableTurns(turns) {
  return turns.map(({ status, time, beforeRevision, afterRevision, model }, index) => ({
    number: index + 1,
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
    session: { id: session.id, revision: session.revision, totalTurns: session.turns.length },
    turns: reportableTurns(session.turns),
    scopes: scopes.map(({ view, trail, archived }) => ({
      id: view.id,
      trail: trail.map(({ id }) => id),
      archived,
      revision: view.revision,
      totalTurns: view.turns.length,
      turns: reportableTurns(view.turns),
    })),
  }
}
