import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../agent-plugin/index.mjs'

const emptyGraph = { title: '', nodes: [], edges: [] }
const step = (id, label) => ({ id, label, kind: 'step' })
const fixtureGraph = {
  title: '书目准备',
  nodes: [step('purchase', '订书'), step('layout', '编目'), step('finish', '发放书签')],
  edges: [{ from: 'purchase', to: 'layout', label: '', kind: 'normal' }],
}
const edit = (...operations) => ({ reply: '已检查流程。', action: 'edit', operations })
const chat = { reply: '收到。', action: 'chat', operations: [] }
const config = { provider: 'fixture', model: 'workflow' }
const fixtureId = 'previous-session'
const tick = () => Promise.withResolvers()
const contexts = new WeakMap()

async function host(t, handle = () => chat) {
  let context = contexts.get(t)
  if (!context) {
    const dataDir = await mkdtemp(join(tmpdir(), 'dsh-subflow-test-'))
    const old = {
      format: 1, currentId: fixtureId, settings: config,
      sessions: { [fixtureId]: { id: fixtureId, title: fixtureGraph.title, revision: 2, graph: fixtureGraph, turns: [], updatedAt: 100 } },
    }
    await writeFile(join(dataDir, 'state.json'), JSON.stringify(old))
    context = { dataDir, cleanups: [] }
    contexts.set(t, context)
    t.after(async () => {
      await Promise.all(context.cleanups.map(close => close()))
      await rm(dataDir, { recursive: true, force: true })
    })
  }
  let route
  let closePromise
  const prompts = []
  const llm = {
    async listProviders() { return [{ id: config.provider }] },
    async listModels() { return [{ id: config.model }] },
    async resolveModelInfo() { return {} },
    async prepareCall(selection) {
      return {
        config: selection,
        async *stream(request) {
          const prompt = request.messages[0].content[0].text
          const input = JSON.parse(prompt.split('本轮输入 JSON：\n').at(-1))
          prompts.push(input)
          yield { type: 'text-delta', index: 0, text: JSON.stringify(await handle(input)) }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  apply({
    llm, get() {},
    connection: { fetch: { register(handler) { route = handler } } },
    effect(start) {
      const dispose = start()
      context.cleanups.push(() => closePromise ??= dispose())
    },
  }, { dataDir: context.dataDir })
  const raw = async (action, fields) => {
    const response = await route.fetch(new Request('http://localhost' + route.path, {
      method: 'POST', body: JSON.stringify({ action, ...fields }),
    }))
    return { status: response.status, body: await response.json() }
  }
  const call = async (action, fields) => {
    const result = await raw(action, fields)
    assert.equal(result.status, 200, JSON.stringify(result.body))
    return result.body
  }
  return {
    raw, call, prompts, close: context.cleanups.at(-1), dataDir: context.dataDir,
    get: id => call('getSession', { sessionId: id }).then(result => result.session),
    open: (id, nodeId, expectedRevision) => call('openSubflow', { sessionId: id, nodeId, expectedRevision }).then(result => result.session),
    send: (id, requestId, text) => call('send', { sessionId: id, requestId, text }),
    log: (id, kind = 'conversation') => call('exportLog', { sessionId: id, kind }).then(result => result.content),
  }
}

test('old records open as main workflows and keep their empty-text export byte for byte', async t => {
  const app = await host(t)
  const root = await app.get(fixtureId)
  assert.equal(root.rootId, fixtureId)
  assert.deepEqual(root.trail, [{ id: fixtureId, label: '主流程' }])
  assert.deepEqual(root.nodeDetails, {})
  assert.deepEqual(root.graph, fixtureGraph)
  assert.equal(root.revision, 2)
  assert.equal(await app.log(root.id), '# 流程梳理智能体会话日志\n\n- 智能体会话：previous-session\n- 当前流程：书目准备\n- 当前版本：2\n\n尚无已发送的用户消息。\n')
})

test('manual note on a terminal persists without model, new child, structural version or conversation turn', async t => {
  const app = await host(t)
  const note = '  私有终点说明\n交给读者之后签名。  '
  const fields = { sessionId: fixtureId, nodeId: 'finish', note, expectedRevision: 2, expectedNote: '' }
  const { session: updated } = await app.call('setNodeNote', fields)
  assert.equal(updated.revision, 2)
  assert.deepEqual(updated.graph, fixtureGraph)
  assert.deepEqual(updated.turns, [])
  assert.deepEqual(updated.nodeDetails.finish, { note })
  assert.equal(app.prompts.length, 0)
  const conflict = await app.raw('setNodeNote', { ...fields, note: '过期内容' })
  assert.equal(conflict.body.code, 'NODE_NOTE_CHANGED')
  await app.close()

  const reopened = await host(t)
  assert.deepEqual((await reopened.get(fixtureId)).nodeDetails.finish, { note })
  const { session: cleared } = await reopened.call('setNodeNote', { ...fields, note: '', expectedNote: note })
  assert.equal(cleared.nodeDetails.finish, undefined)
  assert.match(await reopened.log(fixtureId), /主流程 › 发放书签/u)
  assert.ok((await reopened.log(fixtureId)).includes(note))
  assert.doesNotMatch(await reopened.log(fixtureId, 'diagnostics'), /私有终点说明|发放书签/u)
})

test('concurrent opens share a child and nested scopes isolate graph, prompt history and history selector', async t => {
  const model = ({ graph, text }) => graph.nodes.length ? chat : edit({ op: 'addNode', node: step('compare', '选择版本') })
  const app = await host(t, model)
  const otherHost = await host(t, model)
  const [child, duplicate] = await Promise.all([app.open(fixtureId, 'purchase', 2), otherHost.open(fixtureId, 'purchase', 2)])
  assert.equal(duplicate.id, child.id)
  assert.equal(child.rootId, fixtureId)
  assert.deepEqual(child.trail, [{ id: fixtureId, label: '主流程' }, { id: child.id, label: '订书' }])
  assert.deepEqual(child.graph, emptyGraph)
  const { session: drawn } = await app.send(child.id, 'child', '订书内部先选书再选择版本')
  assert.equal(drawn.revision, 1)
  const grandchild = await app.open(child.id, 'compare', 1)
  const { session: completed } = await app.send(grandchild.id, 'grandchild', '只记录选择版本分支原话')
  assert.equal(completed.turns[0].text, '只记录选择版本分支原话')
  const prompt = app.prompts.at(-1)
  assert.deepEqual(prompt.graph, emptyGraph)
  assert.deepEqual(prompt.history, [])
  assert.deepEqual(prompt.scopePath, ['主流程', '订书', '选择版本'])
  const root = await app.get(fixtureId)
  assert.deepEqual(root.graph, fixtureGraph)
  assert.equal(root.revision, 2)
  assert.deepEqual(root.turns, [])
  const history = await app.call('bootstrap')
  assert.deepEqual(history.sessions.map(({ id }) => id), [fixtureId])
  assert.match(await app.log(grandchild.id), /主流程 › 订书 › 选择版本[\s\S]*只记录选择版本分支原话/u)
  const report = JSON.parse(await app.log(grandchild.id, 'diagnostics'))
  assert.deepEqual(report.scopes.find(scope => scope.id === grandchild.id).trail, [fixtureId, child.id, grandchild.id])
  await app.close()
  const restarted = await host(t)
  const reopenedChild = await restarted.open(fixtureId, 'purchase', 2)
  assert.equal(reopenedChild.id, child.id)
  assert.equal((await restarted.open(reopenedChild.id, 'compare', 1)).id, grandchild.id)
})

test('attachment follows rename and kept IDs but archives an explicit removal even with same-ID replacement', async t => {
  const app = await host(t, ({ text }) => {
    if (text === '把订书改名为订阅') return edit({ op: 'updateNode', id: 'purchase', label: '订阅' })
    if (text === '重画整图') return edit({ op: 'replaceGraph', graph: { ...fixtureGraph, nodes: [
      step('purchase', '确认书目'), step('layout', '确认书目'), step('finish', '发放书签'),
    ] } })
    if (text === '移除并重建订书') return edit(
      { op: 'removeNode', id: 'purchase' }, { op: 'addNode', node: step('purchase', '确认书目') }, { op: 'moveNode', id: 'purchase', beforeId: 'layout' },
      { op: 'addEdge', edge: fixtureGraph.edges[0] },
    )
    return edit({ op: 'addNode', node: step('rfq', '选书') })
  })
  await app.call('setNodeNote', { sessionId: fixtureId, nodeId: 'purchase', note: '已作旧批次订书说明' })
  const original = await app.open(fixtureId, 'purchase')
  await app.send(original.id, 'details', '旧子流程订书原话')
  await app.send(fixtureId, 'rename', '把订书改名为订阅')
  assert.equal((await app.get(original.id)).trail.at(-1).label, '订阅')
  await app.send(fixtureId, 'rebuild', '重画整图')
  assert.equal((await app.open(fixtureId, 'purchase')).id, original.id)
  const sameLabel = await app.open(fixtureId, 'layout')
  assert.notEqual(sameLabel.id, original.id)
  const { session: changed } = await app.send(fixtureId, 'replace', '移除并重建订书')
  assert.equal(changed.revision, 5)
  assert.equal(changed.nodeDetails.purchase, undefined)
  assert.equal(changed.nodeDetails.layout.childId, sameLabel.id)
  assert.equal((await app.raw('getSession', { sessionId: original.id })).body.code, 'SUBFLOW_ARCHIVED')
  const replacement = await app.open(fixtureId, 'purchase')
  assert.notEqual(replacement.id, original.id)
  assert.deepEqual(replacement.graph, emptyGraph)
  assert.deepEqual(replacement.turns, [])
  const markdown = await app.log(fixtureId)
  assert.match(markdown, /主流程 › 确认书目（已归档）[\s\S]*旧子流程订书原话/u)
  assert.match(markdown, /已作旧批次订书说明/u)
})

test('late cross-scope results cannot land on a recreated attachment, and a retried archived request is not replayed', { timeout: 5000 }, async t => {
  const started = tick()
  const finish = tick()
  const app = await host(t, async ({ text }) => {
    if (text === '先赋予旧子流程专有步骤') {
      started.resolve()
      await finish.promise
      return edit({ op: 'addNode', node: step('old-step', '旧流程不应落盘') })
    }
    if (text === '删除并重新添加订书节点') return edit(
      { op: 'removeNode', id: 'purchase' }, { op: 'addNode', node: step('purchase', '订书') },
    )
    if (text === '建立旧子流程定位节点') return edit({ op: 'addNode', node: step('old-nested', '原订书节点') })
    return chat
  })
  t.after(() => finish.resolve())
  const original = await app.open(fixtureId, 'purchase')
  await app.send(original.id, 'setup', '建立旧子流程定位节点')
  const nested = await app.open(original.id, 'old-nested')
  await app.send(nested.id, 'nested', '保留归档孙层原话')
  const raw = '细化订书，先赋予旧子流程专有步骤'
  const pending = app.send(fixtureId, 'route-once', raw)
  await Promise.race([started.promise, pending.then(() => assert.fail('没有路由到订书子图'))])
  await app.send(fixtureId, 'remove', '删除并重新添加订书节点')
  const current = await app.open(fixtureId, 'purchase')
  assert.notEqual(current.id, original.id)
  finish.resolve()
  const reply = await pending
  assert.equal(reply.navigateTo, undefined)
  assert.equal(reply.session.id, original.id)
  assert.equal(reply.session.turns[1].model.errorCode, 'SUBFLOW_ARCHIVED')
  assert.deepEqual((await app.get(current.id)).graph, emptyGraph)
  const reopened = await host(t)
  const retried = await reopened.send(fixtureId, 'route-once', raw)
  assert.equal(retried.session.id, original.id)
  assert.equal(retried.session.turns[1].text, raw)
  assert.equal(reopened.prompts.length, 0)
  const reports = JSON.parse(await reopened.log(fixtureId, 'diagnostics'))
  const scope = reports.scopes.find(item => item.id === original.id)
  assert.equal(scope.turns[1].model.errorCode, 'SUBFLOW_ARCHIVED')
  assert.equal((await reopened.raw('getSession', { sessionId: nested.id })).body.code, 'SUBFLOW_ARCHIVED')
  assert.match(await reopened.log(fixtureId), /主流程 › 订书 › 原订书节点（已归档）[\s\S]*保留归档孙层原话/u)
  assert.doesNotMatch(JSON.stringify(reports), /订书|旧流程|细化/u)
})

test('spoken point-and-clarify preserves full words and routes only the child instruction across a two-host retry', async t => {
  const app = await host(t, () => chat)
  const first = await app.send(fixtureId, 'point', '编目')
  assert.equal(first.session.turns[0].questions.length, 1)
  const second = await app.send(fixtureId, 'note', '写一句说明，按单核对书目')
  assert.equal(second.session.nodeDetails.layout.note, '按单核对书目')
  assert.equal(second.session.revision, 2)
  assert.equal(app.prompts.length, 0)
  await app.send(fixtureId, 'point-again', '编目')
  const otherHost = await host(t)
  const raw = '  先核对书目，再出刊。  '
  const [routed, replay] = await Promise.all([app.send(fixtureId, 'route', raw), otherHost.send(fixtureId, 'route', raw)])
  assert.equal(routed.navigateTo, routed.session.id)
  assert.equal(replay.navigateTo, routed.navigateTo)
  assert.equal(replay.session.turns.length, 1)
  assert.equal(replay.session.turns[0].text, raw)
  assert.equal(replay.parent.id, fixtureId)
  assert.deepEqual(replay.parent.turns.map(turn => turn.id), ['point', 'note', 'point-again'])
  assert.equal(app.prompts.length + otherHost.prompts.length, 1)
  const request = [...app.prompts, ...otherHost.prompts][0]
  assert.equal(request.text, '先核对书目，再出刊。')
  assert.deepEqual(request.history, [])
  const mismatch = await otherHost.raw('send', { sessionId: fixtureId, requestId: 'route', text: '不同内容' })
  assert.equal(mismatch.body.code, 'REQUEST_ID_CONFLICT')
  const sameToken = await otherHost.send(routed.session.id, 'route', '这个节点如何判断？')
  assert.deepEqual(sameToken.session.turns.map(turn => turn.text), [raw, '这个节点如何判断？'])
  assert.equal(sameToken.session.turns[0].sourceId, fixtureId)
  assert.equal(sameToken.session.turns[1].sourceId, undefined)
  assert.equal(otherHost.prompts.at(-1).history[0].text, '先核对书目，再出刊。')
})

test('a point-name visit and note are logged without exposing their content to later drawing calls', async t => {
  const app = await host(t)
  await app.send(fixtureId, 'explicit-note', '给订书写一句说明，私有书目备注')
  const entered = await app.send(fixtureId, 'enter', '细化订书')
  assert.equal(entered.navigateTo, entered.session.id)
  assert.deepEqual(entered.session.graph, emptyGraph)
  assert.equal(app.prompts.length, 0)
  await app.send(entered.session.id, 'literally', '请补充第一步内容')
  await app.send(fixtureId, 'unrelated', '还有哪些环节未明确？')
  assert.deepEqual(app.prompts.map(input => input.history), [[], []])
  const markdown = await app.log(fixtureId)
  assert.match(markdown, /给订书写一句说明，私有书目备注/u)
  assert.match(markdown, /主流程 › 订书[\s\S]*细化订书/u)
})

test('a queued point-name instruction is not applied to a node replaced after admission', { timeout: 5000 }, async t => {
  const started = tick()
  const finish = tick()
  const app = await host(t, async ({ text }) => {
    assert.equal(text, '更新原来订书节点')
    started.resolve()
    await finish.promise
    return edit({ op: 'removeNode', id: 'purchase' }, { op: 'addNode', node: step('purchase', '订书') })
  })
  t.after(() => finish.resolve())
  const updating = app.send(fixtureId, 'update-node', '更新原来订书节点')
  await started.promise
  const oldNote = app.send(fixtureId, 'queued-note', '给订书写一句说明，旧批次到货要求')
  assert.equal((await app.get(fixtureId)).turns.at(-1).status, 'queued')
  finish.resolve()
  await updating
  const { session } = await oldNote
  assert.equal(session.revision, 3)
  assert.equal(session.nodeDetails.purchase, undefined)
  assert.equal(session.turns.at(-1).questions.length, 1)
  assert.equal(app.prompts.length, 1)
})

test('process crash after routing replays the interrupted child using the original parent request', { timeout: 10_000 }, async t => {
  const app = await host(t)
  const entrypoint = new URL('../agent-plugin/index.mjs', import.meta.url)
  const text = '细化订书，先选书，再报价'
  const script = `
    import { apply } from ${JSON.stringify(entrypoint.href)}
    let route
    apply({
      llm: {
        async prepareCall(config) {
          return { config, async *stream() {
            process.stdout.write('MODEL_PENDING')
            await new Promise(() => setInterval(() => {}, 1000))
          } }
        },
      },
      connection: { fetch: { register(handler) { route = handler } } },
      get() {},
      effect() {},
    }, { dataDir: ${JSON.stringify(app.dataDir)} })
    await route.fetch(new Request('http://localhost' + route.path, {
      method: 'POST',
      body: JSON.stringify({ action: 'send', sessionId: ${JSON.stringify(fixtureId)}, requestId: 'crash-once', text: ${JSON.stringify(text)} }),
    }))
  `
  const processHandle = spawn(process.execPath, ['--input-type=module', '--eval', script], { stdio: ['ignore', 'pipe', 'inherit'] })
  const closing = once(processHandle, 'exit')
  let childId
  try {
    const [progress] = await once(processHandle.stdout, 'data', { signal: AbortSignal.timeout(5000) })
    assert.match(progress.toString(), /MODEL_PENDING/)
    const root = await app.get(fixtureId)
    childId = root.nodeDetails.purchase.childId
    assert.deepEqual(root.turns, [])
    assert.equal((await app.get(childId)).turns[0].status, 'running')
  } finally {
    processHandle.kill('SIGKILL')
    await closing
  }
  const restored = await app.send(fixtureId, 'crash-once', text)
  assert.equal(restored.navigateTo, childId)
  assert.equal(restored.session.turns[0].text, text)
  assert.equal(restored.session.turns[0].model.errorCode, 'INTERRUPTED')
  assert.deepEqual(restored.session.graph, emptyGraph)
  assert.equal(app.prompts.length, 0)
})
