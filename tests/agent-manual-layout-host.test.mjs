import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { apply } from '../agent-plugin/index.mjs'

const fromOldVersion = 'legacy-root'
const step = (id, label) => ({ id, label, kind: 'step' })
const config = { provider: 'fixture', model: 'workflow' }
const graph = {
  title: '书目准备',
  nodes: [step('purchase', '订书'), step('layout', '编目'), step('constructor', '校对')],
  edges: [{ from: 'purchase', to: 'layout', label: '', kind: 'normal' }],
}
const edit = (...operations) => ({ reply: '已更新。', action: 'edit', operations })

function change(session, requestId, operation, nodeId, position) {
  return { sessionId: session.id, requestId, operation, nodeId, position,
    expectedRevision: session.revision, expectedLayoutRevision: session.layout?.revision ?? 0 }
}

async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-manual-layout-'))
  const previousBody = JSON.stringify({
    format: 1, currentId: fromOldVersion, settings: config,
    sessions: { [fromOldVersion]: { id: fromOldVersion, title: graph.title, revision: 2, graph, turns: [], updatedAt: 100 } },
  }, null, 2)
  await writeFile(join(dataDir, 'state.json'), previousBody)
  const closers = []
  t.after(async () => {
    await Promise.all(closers.map(close => close()))
    await rm(dataDir, { recursive: true, force: true })
  })
  function host(handle = () => ({ reply: '收到。', action: 'chat', operations: [] })) {
    const inputs = []
    let route, dispose, closing
    apply({
      llm: {
        async prepareCall(selection) {
          return { config: selection, async *stream(request) {
            const prompt = request.messages[0].content[0].text
            const input = JSON.parse(prompt.split('本轮输入 JSON：\n').at(-1))
            inputs.push(input)
            yield { type: 'text-delta', index: 0, text: JSON.stringify(await handle(input)) }
            yield { type: 'finish', reason: { kind: 'stop' } }
          } }
        },
      },
      get() {},
      connection: { fetch: { register(handler) { route = handler } } },
      effect(start) { dispose = start() },
    }, { dataDir })
    const close = () => closing ??= dispose()
    closers.push(close)
    async function raw(action, fields) {
      const response = await route.fetch(new Request('http://localhost' + route.path, {
        method: 'POST', body: JSON.stringify({ action, ...fields }),
      }))
      return { status: response.status, body: await response.json() }
    }
    async function call(action, fields) {
      const { status, body } = await raw(action, fields)
      assert.equal(status, 200, JSON.stringify(body))
      return body
    }
    return {
      raw, call, close, inputs,
      get: (sessionId = fromOldVersion) => call('getSession', { sessionId }).then(result => result.session),
      layout: fields => call('updateLayout', fields).then(result => result.session),
      send: (sessionId, requestId, text) => call('send', { sessionId, requestId, text }).then(result => result.session),
      open: (sessionId, nodeId) => call('openSubflow', { sessionId, nodeId }).then(result => result.session),
      log: (sessionId, kind) => call('exportLog', { sessionId, kind }).then(result => result.content),
    }
  }
  function body() {
    const db = new DatabaseSync(join(dataDir, 'state.sqlite'), { readOnly: true })
    try { return db.prepare('SELECT body FROM agent_state WHERE id = 1').get().body }
    finally { db.close() }
  }
  return { host, body, previousBody, dataDir }
}

test('opening previous SQLite and JSON sessions exposes automatic layout without rewriting their stored body', async t => {
  const { host, body, previousBody } = await fixture(t)
  const app = host()
  const root = await app.get()
  assert.deepEqual(root.layout, { positions: {}, revision: 0, canUndo: false })
  assert.deepEqual(root.graph, graph)
  assert.equal(body(), previousBody)
  await app.close()
  assert.deepEqual((await host().get()).layout, root.layout)
  assert.equal(body(), previousBody)
})

test('moves keep graph, turns, note, child and logs intact and preserve special IDs and fractional centers across host restarts', async t => {
  const { host } = await fixture(t)
  const app = host()
  const child = await app.open(fromOldVersion, 'constructor')
  const { session: before } = await app.call('setNodeNote', { sessionId: fromOldVersion, nodeId: 'constructor', note: '校对书单' })
  const conversation = await app.log(fromOldVersion, 'conversation')
  const position = { x: 6934.625, y: -1842.125 }
  const moved = await app.layout(change(before, 'move-constructor', 'move', 'constructor', position))
  assert.deepEqual(moved.layout, { positions: { constructor: position }, revision: 1, canUndo: true })
  for (const key of ['graph', 'turns', 'revision', 'nodeDetails', 'trail']) assert.deepEqual(moved[key], before[key])
  assert.equal(moved.nodeDetails.constructor.childId, child.id)
  assert.equal(app.inputs.length, 0)
  assert.equal(await app.log(fromOldVersion, 'conversation'), conversation)
  assert.doesNotMatch(await app.log(fromOldVersion, 'diagnostics'), /6934\.625|1842\.125|"layout"/u)
  await app.close()
  const reopened = host()
  assert.deepEqual((await reopened.get()).layout, moved.layout)
  assert.deepEqual((await reopened.open(fromOldVersion, 'constructor')).layout, child.layout)
  const undone = await reopened.layout(change(moved, 'undo-special-id', 'undo'))
  assert.deepEqual(undone.layout, { positions: {}, revision: 2, canUndo: false })
})

test('reset is undoable and a retried reset or undo cannot advance the stack twice across hosts', async t => {
  const { host } = await fixture(t)
  const first = host()
  let root = await first.get()
  const a = { x: 500, y: 120 }, b = { x: -500, y: 140 }, c = { x: 600, y: 240 }
  const move = change(root, 'move-a', 'move', 'purchase', a)
  root = await first.layout(move)
  assert.deepEqual((await first.layout(move)).layout, root.layout)
  root = await first.layout(change(root, 'move-b', 'move', 'layout', b))
  root = await first.layout(change(root, 'move-c', 'move', 'purchase', c))
  const reset = change(root, 'reset', 'reset')
  root = await first.layout(reset)
  assert.deepEqual(root.layout, { positions: {}, revision: 4, canUndo: true })
  const undoReset = change(root, 'undo-reset', 'undo')
  root = await first.layout(undoReset)
  assert.deepEqual(root.layout, { positions: { purchase: c, layout: b }, revision: 5, canUndo: true })
  await first.close()

  const second = host()
  const third = host()
  for (const request of [move, reset, undoReset]) assert.deepEqual((await second.layout(request)).layout, root.layout)
  const undoMove = change(root, 'undo-move', 'undo')
  const duplicates = await Promise.all([second.layout(undoMove), third.layout(undoMove)])
  for (const session of duplicates) assert.deepEqual(session.layout, { positions: { purchase: a, layout: b }, revision: 6, canUndo: true })
  root = await second.layout(change(duplicates[0], 'undo-layout', 'undo'))
  assert.deepEqual(root.layout, { positions: { purchase: a }, revision: 7, canUndo: true })
  root = await second.layout(change(root, 'undo-purchase', 'undo'))
  assert.deepEqual(root.layout, { positions: {}, revision: 8, canUndo: false })
  for (const operation of ['undo', 'reset']) {
    const noop = change(root, `${operation}-empty`, operation)
    const result = await second.layout(noop)
    assert.deepEqual(result.layout, root.layout)
    assert.deepEqual((await third.layout(noop)).layout, root.layout)
  }
})

test('two hosts serialize competing revisions and reject a modified retry, stale graph or invalid layout request', async t => {
  const { host } = await fixture(t)
  const first = host(() => edit({ op: 'updateNode', id: 'layout', label: '书目分组' }))
  const second = host()
  const root = await first.get()
  const a = change(root, 'compete-a', 'move', 'purchase', { x: 1000, y: 200 })
  const b = change(root, 'compete-b', 'move', 'layout', { x: 2000, y: 300 })
  const responses = await Promise.all([first.raw('updateLayout', a), second.raw('updateLayout', b)])
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 409])
  const winner = responses.findIndex(r => r.status === 200)
  const loser = responses[1 - winner]
  const accepted = [a, b][winner]
  assert.equal(loser.body.code, 'LAYOUT_REVISION_CHANGED')
  assert.deepEqual((await first.get()).layout.positions, { [accepted.nodeId]: accepted.position })
  const altered = await second.raw('updateLayout', { ...accepted, position: { x: 9000, y: 100 } })
  assert.equal(altered.status, 409)
  assert.equal(altered.body.code, 'REQUEST_ID_CONFLICT')

  const latest = await first.send(fromOldVersion, 'rename-layout', '将阶段更新为书目分组。')
  assert.equal(latest.revision, 3)
  assert.equal(latest.layout.revision, 1)
  const retry = await second.layout(accepted)
  assert.equal(retry.revision, latest.revision)
  const stale = await second.raw('updateLayout', { ...change(latest, 'stale-graph', 'reset'), expectedRevision: 2 })
  assert.equal(stale.status, 409)
  assert.equal(stale.body.code, 'GRAPH_REVISION_CHANGED')
  const valid = change(latest, 'valid', 'move', 'purchase', { x: -100000, y: 100000 })
  for (const [fields, status, code] of [
    [{ expectedRevision: undefined }, 400, 'INVALID_LAYOUT_REVISION'],
    [{ expectedLayoutRevision: '1' }, 400, 'INVALID_LAYOUT_REVISION'],
    [{ operation: 'redraw' }, 400, 'INVALID_LAYOUT_OPERATION'],
    [{ requestId: 'invalid token' }, 400, 'INVALID_REQUEST_ID'],
    [{ nodeId: 'not-a-node' }, 404, 'NODE_NOT_FOUND'],
    [{ position: ['42', 99] }, 400, 'INVALID_LAYOUT_POSITION'],
    [{ position: { x: 0, y: -100000.25 } }, 400, 'INVALID_LAYOUT_POSITION'],
    [{ position: { x: 100001, y: 0 } }, 400, 'INVALID_LAYOUT_POSITION'],
    [{ position: { x: '0', y: 99 } }, 400, 'INVALID_LAYOUT_POSITION'],
    [{ position: { x: Infinity, y: 99 } }, 400, 'INVALID_LAYOUT_POSITION'],
  ]) {
    const result = await second.raw('updateLayout', { ...valid, ...fields })
    assert.deepEqual([result.status, result.body.code], [status, code])
  }
  const moved = await second.layout(valid)
  assert.deepEqual(moved.layout.positions.purchase, valid.position)
  const samePosition = await first.layout(change(moved, 'same-position', 'move', 'purchase', valid.position))
  assert.deepEqual(samePosition.layout, moved.layout)
})

test('independent OS processes sharing SQLite can commit only one layout update at the same revision', { timeout: 8000 }, async t => {
  const { host, dataDir } = await fixture(t)
  const app = host()
  const root = await app.get()
  const entrypoint = new URL('../agent-plugin/index.mjs', import.meta.url)
  const script = `
    import { apply } from ${JSON.stringify(entrypoint.href)}
    let route, close
    apply({
      get() {},
      connection: { fetch: { register(handler) { route = handler } } },
      effect(start) { close = start() },
    }, { dataDir: ${JSON.stringify(dataDir)} })
    async function call(action, fields) {
      const response = await route.fetch(new Request('http://localhost' + route.path, {
        method: 'POST', body: JSON.stringify({ action, ...fields }),
      }))
      return { status: response.status, body: await response.json() }
    }
    const initial = await call('getSession', { sessionId: ${JSON.stringify(fromOldVersion)} })
    process.once('message', async request => {
      const result = await call('updateLayout', request)
      await close()
      process.send(result, () => process.disconnect())
    })
    process.send(initial)
  `
  const child = spawn(process.execPath, ['--input-type=module', '--eval', script], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
  const exit = once(child, 'exit')
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await exit
  })
  const signal = AbortSignal.timeout(5000)
  const [ready] = await once(child, 'message', { signal })
  assert.equal(ready.status, 200)
  assert.deepEqual(ready.body.session.layout, root.layout)
  const workerRequest = change(root, 'external-host', 'move', 'purchase', { x: 700, y: 400 })
  const localRequest = change(root, 'local-host', 'move', 'layout', { x: 500, y: 300 })
  const completion = once(child, 'message', { signal })
  child.send(workerRequest)
  const [local, [remote]] = await Promise.all([app.raw('updateLayout', localRequest), completion])
  assert.deepEqual([local.status, remote.status].sort(), [200, 409])
  const [accepted, rejected] = local.status === 200 ? [local, remote] : [remote, local]
  assert.equal(rejected.body.code, 'LAYOUT_REVISION_CHANGED')
  assert.deepEqual((await app.get()).layout, accepted.body.session.layout)
  assert.deepEqual(await exit, [0, null])
})

test('an in-flight model edit preserves layout committed by a second host and sees only business graph and conversation', { timeout: 5000 }, async t => {
  const entered = Promise.withResolvers()
  const finish = Promise.withResolvers()
  t.after(() => finish.resolve())
  const { host } = await fixture(t)
  const first = host(async () => {
    entered.resolve()
    await finish.promise
    return edit({ op: 'insertNode', edge: graph.edges[0], node: step('check', '核对书号') })
  })
  const second = host()
  let root = await first.get()
  const prior = { x: 7219.625, y: -10.125 }
  const later = { x: 6020.25, y: -53 }
  root = await first.layout(change(root, 'before-model', 'move', 'purchase', prior))
  const sending = first.send(root.id, 'add-check', '请在订书之后、编目之前增加核对书号。')
  await entered.promise
  try {
    root = await second.layout(change(root, 'during-model', 'move', 'layout', later))
    assert.equal(root.revision, 2)
    assert.equal(root.turns[0].status, 'running')
  } finally {
    finish.resolve()
  }
  const completed = await sending
  assert.equal(completed.revision, 3)
  assert.deepEqual(completed.layout, { positions: { purchase: prior, layout: later }, revision: 2, canUndo: true })
  assert.deepEqual(completed.graph.nodes.map(node => node.id), ['purchase', 'check', 'layout', 'constructor'])
  assert.deepEqual(first.inputs, [{ revision: 2, graph, history: [], text: '请在订书之后、编目之前增加核对书号。' }])
  assert.doesNotMatch(await first.log(root.id, 'conversation'), /7219\.625|6020\.25/u)
})

test('a deleted or same-ID rebuilt node is removed from current positions and every effective undo entry', async t => {
  const { host } = await fixture(t)
  const first = host(({ text }) => text === '移除编目阶段。'
    ? edit({ op: 'removeNode', id: 'layout' })
    : edit({ op: 'removeNode', id: 'purchase' }, { op: 'addNode', node: step('purchase', '订书') }, { op: 'addEdge', edge: graph.edges[0] }))
  let root = await first.get()
  const a = { x: 500, y: 250 }, b = { x: -550, y: 260 }, c = { x: 650, y: 260 }
  root = await first.layout(change(root, 'old-purchase-1', 'move', 'purchase', a))
  root = await first.layout(change(root, 'old-layout', 'move', 'layout', b))
  root = await first.layout(change(root, 'old-purchase-2', 'move', 'purchase', c))
  root = await first.layout(change(root, 'preserve-special', 'move', 'constructor', b))
  root = await first.layout(change(root, 'reset-before-removal', 'reset'))
  root = await first.layout(change(root, 'move-after-reset', 'move', 'purchase', c))
  root = await first.send(fromOldVersion, 'replace-purchase', '删除订书并重新创建同名步骤。')
  assert.deepEqual(root.layout, { positions: {}, revision: 7, canUndo: true })
  root = await first.send(fromOldVersion, 'remove-layout', '移除编目阶段。')
  assert.deepEqual(root.layout, { positions: {}, revision: 8, canUndo: true })
  root = await first.layout(change(root, 'undo-surviving-reset', 'undo'))
  assert.deepEqual(root.layout, { positions: { constructor: b }, revision: 9, canUndo: true })
  root = await first.layout(change(root, 'undo-surviving-special-id', 'undo'))
  assert.deepEqual(root.layout, { positions: {}, revision: 10, canUndo: false })
})

test('equal node IDs, labels and request IDs across scopes are independent and an archived ancestor blocks descendant mutations', async t => {
  const { host } = await fixture(t)
  const app = host(({ text }) => text === '删除父流程订书。'
    ? edit({ op: 'removeNode', id: 'purchase' }) : edit({ op: 'addNode', node: graph.nodes[0] }))
  let root = await app.get()
  let child = await app.open(root.id, 'purchase')
  child = await app.send(child.id, 'draw-child', '内部也有一个订书步骤。')
  let grandchild = await app.open(child.id, 'purchase')
  grandchild = await app.send(grandchild.id, 'draw-grandchild', '两层内部均存在订书。')
  const parentPosition = { x: 800, y: 200 }
  const childPosition = { x: 810, y: 210 }
  const grandchildPosition = { x: 820, y: 220 }
  root = await app.layout(change(root, 'same-id-in-all-layers', 'move', 'purchase', parentPosition))
  child = await app.layout(change(child, 'same-id-in-all-layers', 'move', 'purchase', childPosition))
  const grandchildMove = change(grandchild, 'same-id-in-all-layers', 'move', 'purchase', grandchildPosition)
  grandchild = await app.layout(grandchildMove)
  child = await app.layout(change(child, 'reset-child-only', 'reset'))
  assert.deepEqual((await app.get(root.id)).layout.positions, { purchase: parentPosition })
  assert.deepEqual((await app.get(child.id)).layout.positions, {})
  assert.deepEqual((await app.get(grandchild.id)).layout.positions, { purchase: grandchildPosition })
  root = await app.send(root.id, 'archive-descendants', '删除父流程订书。')
  assert.deepEqual(root.layout.positions, {})
  for (const request of [change(child, 'undo-archived', 'undo'), grandchildMove, change(grandchild, 'reset-archived', 'reset')]) {
    const result = await app.raw('updateLayout', request)
    assert.deepEqual([result.status, result.body.code], [410, 'SUBFLOW_ARCHIVED'])
  }
})

test('storage keeps a bounded undo stack and an evicted request still cannot be reapplied using its old revisions', async t => {
  const { host, body } = await fixture(t)
  const app = host()
  let root = await app.get()
  const early = change(root, 'evict-this', 'move', 'purchase', { x: 100, y: 200 })
  root = await app.layout(early)
  for (let index = 1; index <= 280; index++) {
    root = await app.layout(change(root, `move-${index}`, 'move', 'purchase', { x: 100 + index, y: 200 }))
  }
  assert.doesNotMatch(body(), /evict-this/u)
  const replay = await app.raw('updateLayout', early)
  assert.deepEqual([replay.status, replay.body.code], [409, 'LAYOUT_REVISION_CHANGED'])
  for (let index = 0; index < 50; index++) {
    assert.equal(root.layout.canUndo, true)
    root = await app.layout(change(root, `undo-${index}`, 'undo'))
  }
  assert.deepEqual(root.layout, { positions: { purchase: { x: 330, y: 200 } }, revision: 331, canUndo: false })
})
