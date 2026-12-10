import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply, inject } from '../agent-plugin/index.mjs'
import packageInfo from '../agent-plugin/package.json' with { type: 'json' }

const config = { provider: 'test-provider', model: 'test-flow', reasoningEffort: 'medium' }
const oneStep = { id: 'submit', label: '经办人提交', kind: 'step' }
const answer = (reply, action = 'chat', operations = []) => ({ reply, action, operations })
const cleanupByTest = new WeakMap()

async function host(t, { llm, speech, home } = {}) {
  const directory = home ?? await mkdtemp(join(tmpdir(), 'dsh-flow-host-'))
  let cleanup = cleanupByTest.get(t)
  if (!cleanup) {
    cleanup = { directories: [], hosts: [] }
    cleanupByTest.set(t, cleanup)
    t.after(async () => {
      await Promise.all(cleanup.hosts.map(close => close?.()))
      await Promise.all(cleanup.directories.map(path => rm(path, { recursive: true, force: true })))
    })
  }
  if (!home) cleanup.directories.push(directory)
  let route
  let close
  const context = {
    llm,
    connection: { fetch: { register(handler) { route = handler } } },
    get(key) { assert.equal(key, 'speechToText'); return speech },
    effect(start) { close = start() },
  }
  apply(context, { dataDir: directory })
  cleanup.hosts.push(close)
  assert.equal(route.path, '/api/scene-flow-agent/request')
  assert.deepEqual(route.methods, ['POST'])
  const send = async (action, fields = {}) => {
    const response = await route.fetch(new Request('http://localhost' + route.path, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, ...fields }),
    }))
    return { status: response.status, body: await response.json() }
  }
  return {
    directory,
    async request(action, fields) {
      const result = await send(action, fields)
      assert.equal(result.status, 200, JSON.stringify(result.body))
      return result.body
    },
    send,
    close: () => close?.(),
  }
}

function modelFixture(handle, { prepare } = {}) {
  const requests = []
  return {
    requests,
    async listProviders() { return [{ id: config.provider, name: 'Test Provider' }] },
    async listModels() {
      return [{ id: config.model, name: 'Test Flow' },
        { id: 'image-only', name: 'Image', inputModalities: ['image'] }]
    },
    async resolveModelInfo() {
      return { reasoning: { efforts: [{ id: 'lowest' }, { id: 'medium', name: '中' }], defaultEffort: 'medium' } }
    },
    async prepareCall(selection) {
      return {
        config: { ...selection, maxTokens: 4096, privateKey: 'never-export-dsh-key', ...prepare },
        async *stream(request) {
          assert.deepEqual(request.tools, [])
          const prompt = request.messages[0].content[0].text
          const input = JSON.parse(prompt.split('本轮输入 JSON：\n').at(-1))
          requests.push({ selection, input })
          const value = await handle(input)
          yield { type: 'reasoning-delta', text: 'never-export-model-reasoning', index: 0 }
          const text = JSON.stringify(value)
          yield { type: 'text-delta', text, index: 1 }
          yield { type: 'block-end', index: 1, block: { type: 'text', text } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
}

const deferred = () => {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

test('PDF export uses the saved layer and revision, produces a vector document on Mac, and leaves the session intact', async t => {
  const graph = { title: '采购与审核', nodes: [oneStep], edges: [] }
  const llm = modelFixture(async () => answer('已记录。', 'edit', [{ op: 'replaceGraph', graph }]))
  const app = await host(t, { llm })
  const { currentId: sessionId } = await app.request('bootstrap')
  const fields = { sessionId, revision: 0, layoutRevision: 0, widths: {} }
  assert.equal((await app.send('exportDiagramPdf', fields)).body.code, 'EMPTY_DIAGRAM')
  const { session } = await app.request('send', { sessionId, requestId: 'for-pdf', text: '梳理采购流程。' })
  assert.equal((await app.send('exportDiagramPdf', fields)).status, 409)
  fields.revision = session.revision
  assert.equal((await app.send('exportDiagramPdf', { ...fields, layoutRevision: 1 })).status, 409)
  if (process.platform === 'darwin') {
    const { base64 } = await app.request('exportDiagramPdf', fields)
    const pdf = Buffer.from(base64, 'base64').toString('latin1')
    assert.ok(pdf.startsWith('%PDF-'))
    assert.match(pdf, /\/FontDescriptor/)
    assert.doesNotMatch(pdf, /\/Subtype\s*\/Image\b/)
    assert.match(pdf, /%%EOF\s*$/)
  }
  assert.deepEqual((await app.request('getSession', { sessionId })).session, session)
  assert.equal(llm.requests.length, 1)
})

test('bootstraps one private empty session with the exact advertised default effort', async t => {
  assert.deepEqual(inject, ['llm', 'connection'])
  const llm = modelFixture(async () => answer('你好'))
  const harness = await host(t, { llm })
  const first = await harness.request('bootstrap')
  const second = await harness.request('bootstrap')
  assert.deepEqual(first.settings, config)
  assert.deepEqual(first.catalog.providers[0].models, [{ id: config.model, name: 'Test Flow' }])
  assert.equal(first.currentId, second.currentId)
  assert.equal(second.sessions.length, 1)
  const info = await harness.request('modelInfo', config)
  assert.equal(info.defaultEffort, 'medium')
  assert.deepEqual(info.efforts, [{ id: 'lowest', name: 'lowest' }, { id: 'medium', name: '中' }])
  const { session } = await harness.request('getSession', { sessionId: first.currentId })
  assert.deepEqual(session.graph, { title: '', nodes: [], edges: [] })
  assert.deepEqual(session.turns, [])
  assert.equal(session.revision, 0)

  const created = await harness.request('newSession', { title: '另一场访谈' })
  await harness.request('getSession', { sessionId: first.currentId })
  assert.equal((await harness.request('bootstrap')).currentId, created.session.id)
  assert.equal((await harness.request('getSession', { sessionId: created.session.id })).session.title, '另一场访谈')
})

test('commits validated local edits once, preserves the user text and restores both exports from disk', async t => {
  const llm = modelFixture(async input => {
    const { revision, graph } = input
    if (revision === 0) return answer('已整理提交环节。', 'edit', [
      { op: 'setTitle', title: '入场申请' }, { op: 'addNode', node: oneStep },
    ])
    assert.equal(graph.nodes[0].id, 'submit')
    return answer('已调整提交人。', 'edit', [{ op: 'updateNode', id: 'submit', label: '申请人提交' }])
  })
  const application = await host(t, { llm })
  const { currentId: sessionId } = await application.request('bootstrap')
  const text = '  第一步经办人提交。\n'
  const first = await application.request('send', { sessionId, requestId: 'first', text })
  assert.equal(first.session.revision, 1)
  assert.equal(first.session.title, '入场申请')
  const [second, duplicate] = await Promise.all([
    application.request('send', { sessionId, requestId: 'second', text: '提交人改为申请人。' }),
    application.request('send', { sessionId, requestId: 'second', text: '提交人改为申请人。' }),
  ])
  assert.equal(second.session.revision, 2)
  assert.deepEqual(second.session, duplicate.session)
  assert.equal(llm.requests.length, 2)
  assert.equal(llm.requests[0].input.text, text)
  assert.equal(llm.requests[1].input.history[0].text, text)
  assert.equal(second.session.turns[0].text, text)
  assert.equal(second.session.turns[1].id, 'second')
  assert.deepEqual(second.session.graph.nodes, [{ ...oneStep, label: '申请人提交' }])
  assert.equal((await application.send('send', { sessionId, requestId: 'second', text: '不同内容' })).status, 409)
  await application.close()
  const reopened = await host(t, { llm, home: application.directory })
  const restored = await reopened.request('getSession', { sessionId })
  assert.deepEqual(restored.session, second.session)
  const persistentRetry = await reopened.request('send', { sessionId, requestId: 'second', text: '提交人改为申请人。' })
  assert.equal(persistentRetry.session.revision, 2)
  assert.equal(llm.requests.length, 2)
  const log = await reopened.request('exportLog', { sessionId, kind: 'conversation' })
  assert.match(log.filename, /\.md$/)
  assert.ok(log.content.includes(text))
  assert.match(log.content, /实际图变更/)
  assert.match(log.content, /修改节点：.*经办人提交.*申请人提交/)
  assert.match(log.content, /已调整提交人/)
  const diagnostics = await reopened.request('exportLog', { sessionId, kind: 'diagnostics' })
  assert.match(diagnostics.filename, /\.json$/)
  const parsed = JSON.parse(diagnostics.content)
  assert.equal(parsed.pluginVersion, packageInfo.version)
  assert.equal(parsed.turns[0].model.actual.maxTokens, 4096)
  assert.equal(parsed.turns[0].model.actual.reasoningEffort, 'medium')
  assert.ok(parsed.turns[0].model.finishedAt >= parsed.turns[0].model.startedAt)
  assert.ok(parsed.turns[0].model.durationMs >= 0)
  assert.doesNotMatch(diagnostics.content, /never-export|经办人|申请人提交|privateKey/)
})

test('an invalid graph batch, ambiguity and unrecognized input preserve the previous revision', async t => {
  const llm = modelFixture(async ({ text }) => {
    if (text === '开始') return answer('已建立。', 'edit', [{ op: 'addNode', node: oneStep }])
    if (text === '误改') return answer('已改。', 'edit', [
      { op: 'updateNode', id: 'submit', label: '这一步不会落盘' },
      { op: 'removeNode', id: 'nonexistent' },
    ])
    if (text === '挪一下') return answer('要把提交步骤移到哪个环节之前？', 'clarify')
    return answer('你好。')
  })
  const application = await host(t, { llm })
  const { currentId: sessionId } = await application.request('bootstrap')
  for (const [index, text] of ['开始', '误改', '挪一下', '你好'].entries()) {
    await application.request('send', { sessionId, requestId: String(index), text })
  }
  const { session } = await application.request('getSession', { sessionId })
  assert.equal(session.revision, 1)
  assert.deepEqual(session.graph.nodes, [oneStep])
  assert.equal(session.turns[1].status, 'error')
  assert.equal(session.turns[1].model.errorCode, 'INVALID_GRAPH_EDIT')
  assert.equal(session.turns[1].text, '误改')
  assert.deepEqual(session.turns[1].edits, [])
  assert.equal(session.turns[2].questions[0], '要把提交步骤移到哪个环节之前？')
  assert.equal(session.turns[2].afterRevision, 1)
  assert.equal(session.turns[3].reply, '你好。')
  assert.equal(session.turns[3].afterRevision, 1)
})

test('handles exact settings, rejects silent prepared model substitution and recovers history when catalog fails', async t => {
  const llm = modelFixture(async () => answer('should not be called'), { prepare: { model: 'different' } })
  const application = await host(t, { llm })
  const { currentId: sessionId } = await application.request('bootstrap')
  assert.equal((await application.send('setModel', { config: { ...config, reasoningEffort: 'missing' } })).status, 400)
  const { settings } = await application.request('setModel', { config: { ...config, reasoningEffort: 'lowest' } })
  assert.equal(settings.reasoningEffort, 'lowest')
  const { session } = await application.request('send', { sessionId, requestId: 'exact', text: '保留原话' })
  assert.equal(session.turns[0].model.selected.reasoningEffort, 'lowest')
  assert.equal(session.turns[0].model.actual.model, 'different')
  assert.equal(session.turns[0].model.errorCode, 'MODEL_CONFIG_MISMATCH')
  assert.equal(llm.requests.length, 0)
  llm.listProviders = async () => { throw Object.assign(new Error('private endpoint'), { code: 'CONFIG_TOKEN_123' }) }
  const offline = await application.request('bootstrap')
  assert.deepEqual(offline.catalog.providers, [])
  assert.equal(offline.currentId, sessionId)
  assert.equal(offline.settings.reasoningEffort, 'lowest')
  assert.equal((await application.request('getSession', { sessionId })).session.turns[0].text, '保留原话')
})

test('records a running turn before model work and serializes distinct requests in one session', async t => {
  const started = deferred()
  const release = deferred()
  const llm = modelFixture(async ({ text, revision }) => {
    if (text === '建立') {
      started.resolve()
      await release.promise
      return answer('已建立。', 'edit', [{ op: 'addNode', node: oneStep }])
    }
    assert.equal(revision, 1)
    return answer('已修改。', 'edit', [{ op: 'updateNode', id: 'submit', label: '申请人提交' }])
  })
  const application = await host(t, { llm })
  const { currentId: sessionId } = await application.request('bootstrap')
  const sendFirst = application.request('send', { sessionId, requestId: 'a', text: '建立' })
  await started.promise
  const sendNext = application.request('send', { sessionId, requestId: 'b', text: '改名' })
  const { session } = await application.request('getSession', { sessionId })
  assert.equal(session.turns[0].status, 'running')
  assert.equal(llm.requests.length, 1)
  const disk = new DatabaseSync(join(application.directory, 'state.sqlite'), { readOnly: true })
  const stored = disk.prepare('SELECT body FROM agent_state WHERE id = 1').get().body
  disk.close()
  assert.match(stored, /"text":"建立"/)
  assert.match(stored, /"status":"running"/)
  release.resolve()
  await sendFirst
  const last = await sendNext
  assert.equal(last.session.revision, 2)
  assert.equal(last.session.graph.nodes[0].label, '申请人提交')
})

function wave() {
  return Buffer.from('524946462600000057415645666d74201000000001000100803e0000007d00000200100064617461020000000000', 'hex')
}

test('uses native speech resolver and returns a draft without creating a conversation turn', async t => {
  let call
  const speech = {
    snapshot: () => ({ selection: { providerId: 'local' }, providers: [{ id: 'local', preparation: { phase: 'ready' } }] }),
    resolve({ audio }) { return { audio, language: 'zh', provider: { id: 'local' } } },
    async transcribe(spec, signal) { call = { spec, signal }; return { text: '口述流程' } },
  }
  const application = await host(t, { speech })
  const { currentId, speech: speechState } = await application.request('bootstrap')
  assert.equal(speechState.available, true)
  assert.deepEqual(await application.request('transcribe', { audioBase64: wave().toString('base64') }), { text: '口述流程' })
  assert.deepEqual(Buffer.from(call.spec.audio), wave())
  assert.equal(call.spec.language, 'zh')
  assert.equal(call.signal.aborted, false)
  assert.deepEqual((await application.request('getSession', { sessionId: currentId })).session.turns, [])
  assert.equal((await application.send('transcribe', { audioBase64: 'SGVsbG8=' })).body.code, 'INVALID_AUDIO')

  const withoutSpeech = await host(t)
  assert.equal((await withoutSpeech.request('bootstrap')).speech.available, false)
  assert.equal((await withoutSpeech.send('transcribe', { audioBase64: wave().toString('base64') })).body.code, 'SPEECH_UNAVAILABLE')
})

test('an idle native standby recognizer can accept a cold-start recording', async t => {
  const status = {
    selection: { providerId: 'sensevoice-local' },
    providers: [{ id: 'sensevoice-local', preparation: { phase: 'standby' } }],
  }
  const application = await host(t, {
    speech: {
      snapshot: () => status,
      resolve: ({ audio }) => ({ audio }),
      transcribe: async () => ({ text: '冷启动语音' }),
    },
  })
  const bootstrap = await application.request('bootstrap')
  assert.equal(bootstrap.speech.available, true)
  assert.equal(bootstrap.speech.maxDurationSeconds, 120)
  assert.equal(bootstrap.speech.maxAudioBytes, 4 * 1024 * 1024)
  const result = await application.request('transcribe', { audioBase64: wave().toString('base64') })
  assert.equal(result.text, '冷启动语音')
})

test('two loaded hosts share the write queue without recovering each other’s active turns', async t => {
  const started = deferred()
  const release = deferred()
  t.after(() => release.resolve())
  const firstModel = modelFixture(async () => {
    started.resolve()
    await release.promise
    return answer('建立提交环节。', 'edit', [{ op: 'addNode', node: oneStep }])
  })
  const secondModel = modelFixture(async ({ text, revision }) => {
    if (text === '独立新会话') return answer('你好。')
    assert.equal(revision, 1)
    return answer('已修改。', 'edit', [{ op: 'updateNode', id: 'submit', label: '申请人提交' }])
  })
  const first = await host(t, { llm: firstModel })
  const { currentId: sessionId } = await first.request('bootstrap')
  const sending = first.request('send', { sessionId, requestId: 'first-host', text: '建立' })
  await started.promise

  try {
    const second = await host(t, { llm: secondModel, home: first.directory })
    assert.equal((await second.request('getSession', { sessionId })).session.turns[0].status, 'running')
    const pending = second.request('send', { sessionId, requestId: 'second-host', text: '改名' })
    const { session: other } = await second.request('newSession', { title: '第二个现有流程' })
    await second.request('send', { sessionId: other.id, requestId: 'other-host', text: '独立新会话' })
    assert.equal(secondModel.requests.length, 1)
    release.resolve()
    await sending
    const edited = await pending
    assert.equal(edited.session.revision, 2)
    assert.equal(edited.session.graph.nodes[0].label, '申请人提交')
    const restored = await first.request('bootstrap')
    assert.equal(restored.sessions.length, 2)
    assert.equal(restored.currentId, other.id)
    await second.close()
  } finally {
    release.resolve()
    await sending
    await first.close()
  }
})

test('a process crash preserves the submitted text and the last committed diagram', { timeout: 10_000 }, async t => {
  const application = await host(t, {
    llm: modelFixture(async () => answer('提交环节已整理。', 'edit', [{ op: 'addNode', node: oneStep }])),
  })
  const { currentId: sessionId } = await application.request('bootstrap')
  await application.request('send', { sessionId, requestId: 'committed', text: '提交' })
  const entrypoint = new URL('../agent-plugin/index.mjs', import.meta.url)
  const script = `
    import { apply } from ${JSON.stringify(entrypoint.href)}
    let route
    const llm = {
      async prepareCall(config) {
        return { config, async *stream() {
          console.log('WAITING_FOR_MODEL')
          await new Promise(() => setInterval(() => {}, 1000))
        } }
      },
    }
    apply({
      llm,
      connection: { fetch: { register(handler) { route = handler } } },
      get() {},
      effect() {},
    }, { dataDir: ${JSON.stringify(application.directory)} })
    await route.fetch(new Request('http://localhost' + route.path, {
      method: 'POST',
      body: JSON.stringify({ action: 'send', sessionId: ${JSON.stringify(sessionId)}, requestId: 'crashed', text: '补充尚未完成' }),
    }))
  `
  const child = spawn(process.execPath, ['--input-type=module', '--eval', script], { stdio: ['ignore', 'pipe', 'inherit'] })
  const exited = once(child, 'exit')
  try {
    const [progress] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(5_000) })
    assert.match(progress.toString(), /WAITING_FOR_MODEL/)
    const active = await application.request('getSession', { sessionId })
    assert.equal(active.session.turns[1].status, 'running')
  } finally {
    child.kill('SIGKILL')
    await exited
  }
  const { session } = await application.request('getSession', { sessionId })
  assert.equal(session.revision, 1)
  assert.deepEqual(session.graph.nodes, [oneStep])
  assert.equal(session.turns[1].text, '补充尚未完成')
  assert.equal(session.turns[1].model.errorCode, 'INTERRUPTED')
  assert.equal(session.turns[1].status, 'error')
  const retry = await application.request('send', { sessionId, requestId: 'crashed', text: '补充尚未完成' })
  assert.equal(retry.session.turns.length, 2)
  assert.equal(retry.session.turns[1].model.errorCode, 'INTERRUPTED')
})

test('replacing an existing diagram requires an affirmative instruction or its explicit confirmation', async t => {
  const proposed = { op: 'replaceGraph', graph: { title: '新版', nodes: [{ id: 'review', label: '审查', kind: 'decision' }], edges: [] } }
  const application = await host(t, { llm: modelFixture(async ({ revision }) => revision === 0
    ? answer('提交环节已整理。', 'edit', [{ op: 'addNode', node: oneStep }])
    : answer('新版已整理。', 'edit', [proposed])) })
  const { currentId: sessionId } = await application.request('bootstrap')
  await application.request('send', { sessionId, requestId: 'original', text: '提交' })
  const innocent = await application.request('send', { sessionId, requestId: 'clarify', text: '不用重画，只改申请人。' })
  assert.equal(innocent.session.revision, 1)
  assert.deepEqual(innocent.session.graph.nodes, [oneStep])
  assert.equal(innocent.session.turns[1].questions.length, 1)
  const confirmed = await application.request('send', { sessionId, requestId: 'confirm', text: '确认。' })
  assert.equal(confirmed.session.revision, 2)
  assert.deepEqual(confirmed.session.graph, proposed.graph)
})
