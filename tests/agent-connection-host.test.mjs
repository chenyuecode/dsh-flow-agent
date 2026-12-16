import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { FlowAgentService } from '../agent-plugin/server/service.mjs'

const edge = (from, to, label = '', kind = 'normal') => ({ from, to, label, kind })
const pin = (link, fromSide = 'right', toSide = 'top') => ({ ...link, fromSide, toSide })
const add = link => ({ op: 'addEdge', edge: link })
const step = id => ({ op: 'addNode', node: { id, label: id, kind: 'step' } })
const ab = edge('a', 'b')
const bc = edge('b', 'c')
const initial = [step('a'), step('b'), step('c')]
const versions = s => ({ sessionId: s.id, expectedRevision: s.revision, expectedLayoutRevision: s.layout.revision })

async function workspace(t, { legacy, respond } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'scene-flow-connections-'))
  if (legacy) await writeFile(join(dir, 'state.json'), legacy)
  const prompts = []
  const model = {
    async invoke(_config, prompt) {
      prompts.push(prompt)
      const input = JSON.parse(prompt.split('本轮输入 JSON：\n').at(-1))
      const operations = await respond(input)
      return { text: JSON.stringify({ action: 'edit', reply: '已调整。', operations }) }
    },
  }
  const services = []
  t.after(async () => {
    await Promise.all(services.map(s => s.close()))
    await rm(dir, { recursive: true, force: true })
  })
  function host() {
    const service = new FlowAgentService({ dataDir: dir, getSpeech: () => null, model })
    services.push(service)
    const call = (action, fields) => service.request({ action, ...fields }, new AbortController().signal)
    const session = (action, fields) => call(action, fields).then(r => r.session)
    return {
      call, close: () => service.close(),
      create: (diagramType = 'flow') => session('newSession', { diagramType }),
      get: sessionId => session('getSession', { sessionId }),
      edit: (s, requestId, operations, connection) => session('editDiagram',
        { ...versions(s), requestId, operations, ...(connection !== undefined && { connection }) }),
      layout: (s, requestId, operation, fields) => session('updateLayout', { ...versions(s), requestId, operation, ...fields }),
      connect: (s, requestId, connection) => session('updateLayout', { ...versions(s), requestId, operation: 'connect', connection }),
      undoTurn: (s, requestId, turnId) => session('undoMindTurn', { sessionId: s.id, expectedRevision: s.revision, requestId, turnId }),
      send: (s, requestId, text) => session('send', { sessionId: s.id, requestId, text }),
    }
  }
  function stored() {
    const db = new DatabaseSync(join(dir, 'state.sqlite'), { readOnly: true })
    try { return db.prepare('SELECT body FROM agent_state WHERE id = 1').get().body }
    finally { db.close() }
  }
  return { host, prompts, stored }
}

test('addEdge and its two sides commit once, survive restart and reject a conflicting graph or layout revision', async t => {
  const { host, prompts, stored } = await workspace(t)
  const app = host()
  const old = await app.edit(await app.create(), 'nodes', initial)
  const moved = await app.layout(old, 'drag', 'move', { nodeId: 'b', position: { x: 170, y: 240 } })
  const before = stored()
  await assert.rejects(app.edit(old, 'overlap', [add(ab)], pin(ab)), { code: 'LAYOUT_REVISION_CHANGED' })
  await assert.rejects(app.call('editDiagram', { sessionId: old.id, expectedRevision: old.revision,
    requestId: 'missing', operations: [add(ab)], connection: pin(ab) }), { code: 'INVALID_LAYOUT_REVISION' })
  assert.equal(stored(), before)
  const saved = await app.edit(moved, 'new-link', [add(ab)], pin(ab))
  assert.deepEqual(saved.graph.edges, [ab])
  assert.deepEqual(saved.layout, { positions: moved.layout.positions, revision: 2, canUndo: true, connections: [pin(ab)] })
  assert.equal(saved.revision, 2)
  assert.equal(saved.turns.length, 2)
  assert.doesNotMatch(JSON.stringify(saved.turns), /fromSide|toSide|connections|manualSignature/)
  assert.equal(prompts.length, 0)
  await app.close()
  const other = host()
  assert.deepEqual(await other.edit(moved, 'new-link', [add(ab)], pin(ab)), saved)
  const current = stored()
  await assert.rejects(other.edit(moved, 'new-link', [add(ab)], pin(ab, 'bottom')), { code: 'REQUEST_ID_CONFLICT' })
  await assert.rejects(other.edit(moved, 'new-link', [add(ab)]), { code: 'REQUEST_ID_CONFLICT' })
  await assert.rejects(other.edit(moved, 'stale', [add(bc)], pin(bc)), { code: 'GRAPH_REVISION_CHANGED' })
  assert.equal(stored(), current)
  const undone = await other.layout(saved, 'undo-side', 'undo')
  assert.deepEqual(undone.graph, saved.graph)
  assert.deepEqual(undone.layout, { positions: moved.layout.positions, revision: 3, canUndo: true })
})

test('moving either endpoint replaces just that edge, persisting its ports with the edit, once', async t => {
  const { host, prompts, stored } = await workspace(t)
  const app = host()
  const back = edge('a','b','待补','return')
  const old = await app.edit(await app.create(), 'setup', [...initial, step('d'), add(ab), add(back)])
  const pinned = await app.connect(await app.connect(old, 'parallel', pin(ab)), 'before', pin(back,'left','bottom'))
  const first = { ...back, from:'c' }
  const last = { ...first, to:'d' }
  const change = (edge, replacement) => [{ op:'updateEdge', edge, replacement }]
  const moved = await app.edit(pinned,'move-start',change(back,first),pin(first,'top','bottom'))
  assert.deepEqual(moved.graph.edges, [ab, first])
  assert.deepEqual(moved.layout.connections, [pin(ab), pin(first,'top','bottom')])
  assert.equal(moved.layout.revision, pinned.layout.revision+1)
  assert.equal(moved.revision, pinned.revision+1)
  assert.equal(moved.turns.length, pinned.turns.length+1)
  const edits = change(first,last)
  const ports = pin(last,'top','right')
  const saved = await app.edit(moved,'move-end',edits,ports)
  assert.deepEqual(saved.graph.edges, [ab,last])
  assert.deepEqual(saved.layout.connections, [pin(ab),ports])
  assert.equal(saved.revision, moved.revision+1)
  assert.equal(saved.layout.revision, moved.layout.revision+1)
  assert.equal(saved.turns.length, moved.turns.length+1)
  assert.equal(prompts.length,0)
  await app.close()
  const again = host()
  assert.deepEqual(await again.get(saved.id),saved)
  assert.deepEqual(await again.edit(moved,'move-end',edits,ports),saved)
  const before = stored()
  await assert.rejects(again.edit(moved,'late',edits,ports), { code:'GRAPH_REVISION_CHANGED' })
  await assert.rejects(again.edit({...saved,layout:moved.layout},'late-layout',change(last,first),pin(first)), { code:'LAYOUT_REVISION_CHANGED' })
  assert.equal(stored(),before)
  const undone = await again.layout(saved,'undo','undo')
  assert.deepEqual(undone.graph,saved.graph)
  assert.deepEqual(undone.layout.connections,[pin(ab)])
  assert.equal((await again.layout(undone,'undo-again','undo')).layout.connections,undefined)
})

test('invalid endpoint changes never write a partial graph, port pair or turn', async t => {
  const { host,stored } = await workspace(t)
  const app = host()
  const ac = edge('a','c')
  const old = await app.edit(await app.create(),'setup',[...initial, add(ab), add(bc)])
  const before = stored()
  for (const [replacement,connection] of [
    [ac, pin(bc)], [bc, pin(bc)], [edge('c','a'),pin(edge('c','a'))],
    [edge('a','c','改条件'),pin(edge('a','c','改条件'))],
    [edge('a','c','','return'),pin(edge('a','c','','return'))],
    [edge('a','b','改条件'),pin(edge('a','b','改条件'))],
  ]) {
    await assert.rejects(app.edit(old,'invalid',[{op:'updateEdge',edge:ab,replacement}],connection),{code:'INVALID_GRAPH_EDIT'})
    assert.equal(stored(),before)
  }
})

test('a malformed, mismatched, unrelated or ambiguous connection never partially changes the diagram', async t => {
  const { host, stored } = await workspace(t)
  const app = host()
  const s = await app.edit(await app.create(), 'nodes', [...initial, add(ab)])
  const before = stored()
  for (const bad of [null, {}, pin(bc, 'start'), pin(bc, 'left', 'auto'), { ...pin(bc), x: 5 },
    pin(edge('b', 'b')), { ...pin(bc), label: undefined }]) {
    await assert.rejects(app.edit(s, 'bad', [add(bc)], bad), { code: 'INVALID_LAYOUT_CONNECTION' })
    await assert.rejects(app.connect(s, 'bad-layout', bad), { code: 'INVALID_LAYOUT_CONNECTION' })
  }
  for (const mismatch of [pin(ab), pin(edge('b', 'c', '通过')), pin(edge('b', 'c', '', 'exception'))]) {
    await assert.rejects(app.edit(s, 'wrong', [add(bc)], mismatch), { code: 'INVALID_GRAPH_EDIT' })
  }
  await assert.rejects(app.edit(s, 'two', [add(bc), step('d')], pin(bc)), { code: 'INVALID_GRAPH_EDIT' })
  await assert.rejects(app.edit(s, 'rename', [{ op: 'updateNode', id: 'a', label: '新名称' }], pin(ab)), { code: 'INVALID_GRAPH_EDIT' })
  await assert.rejects(app.connect(s, 'unknown', pin(edge('a', 'b', '条件'))), { code: 'EDGE_NOT_FOUND' })
  assert.equal(stored(), before)
})

test('connect affects only the selected parallel edge and shares the bounded move, reset and undo history', async t => {
  const { host, prompts } = await workspace(t)
  const app = host()
  const parallel = edge('a', 'b', '退回', 'return')
  const old = await app.edit(await app.create(), 'nodes', [...initial, add(ab), add(parallel)])
  const first = await app.connect(old, 'first', pin(parallel))
  assert.deepEqual(first.layout.connections, [pin(parallel)])
  assert.deepEqual(await app.connect(old, 'first', pin(parallel)), first)
  await assert.rejects(app.connect(old, 'first', pin(ab)), { code: 'REQUEST_ID_CONFLICT' })
  await assert.rejects(app.connect(old, 'other', pin(ab)), { code: 'LAYOUT_REVISION_CHANGED' })
  const both = await app.connect(first, 'second', pin(ab, 'left', 'bottom'))
  assert.equal(both.layout.connections.length, 2)
  assert.deepEqual((await app.connect(both, 'same', pin(ab, 'left', 'bottom'))).layout, both.layout)
  const position = { x: 125, y: 100 }
  const moved = await app.layout(both, 'move', 'move', { nodeId: 'a', position })
  const changed = await app.connect(moved, 'rotate', pin(parallel, 'bottom', 'top'))
  const reset = await app.layout(changed, 'auto', 'reset')
  assert.deepEqual(reset.layout, { positions: {}, revision: 5, canUndo: true })
  const back = await app.layout(reset, 'undo-reset', 'undo')
  assert.deepEqual(back.layout, { ...changed.layout, revision: 6 })
  const unrotated = await app.layout(back, 'undo-rotate', 'undo')
  assert.deepEqual(unrotated.layout, { ...moved.layout, revision: 7 })
  const unmoved = await app.layout(unrotated, 'undo-move', 'undo')
  assert.deepEqual(unmoved.layout, { ...both.layout, revision: 8 })
  await assert.rejects(app.call('exportDiagramPdf', { sessionId: old.id, revision: old.revision,
    layoutRevision: old.layout.revision, widths: {} }), { code: 'STALE_DIAGRAM' })
  assert.deepEqual(unmoved.turns, old.turns)
  assert.deepEqual(unmoved.graph, old.graph)
  assert.equal(unmoved.revision, old.revision)
  assert.equal(prompts.length, 0)
})

test('manual condition edits and an in-flight AI revision preserve the latest sides without exposing layout', async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  const changed = edge('a', 'b', '通过')
  const next = edge('a', 'b', '重审', 'return')
  const { host, prompts } = await workspace(t, { respond: async () => {
    started.resolve()
    await release.promise
    return [{ op: 'removeEdge', edge: changed }, add(next)]
  } })
  const app = host()
  const first = await app.edit(await app.create(), 'create', [...initial, add(ab), add(bc)])
  const pinned = await app.connect(first, 'pin', pin(ab))
  const renamed = await app.edit(pinned, 'rename', [{ op: 'updateNode', id: 'a', label: '技术复核' }])
  assert.deepEqual(renamed.layout, pinned.layout)
  const updated = await app.edit(renamed, 'update', [{ op: 'updateEdge', edge: ab, replacement: changed }])
  assert.deepEqual(updated.layout.connections, [pin(changed)])
  const pending = app.send(updated, 'model', '修改通过条件')
  try {
    await started.promise
    await host().connect(updated, 'other-host', pin(changed, 'top', 'left'))
  } finally { release.resolve() }
  const result = await pending
  assert.deepEqual(result.layout.connections, [pin(next, 'top', 'left')])
  const undo = await app.layout(result, 'undo-rotation', 'undo')
  assert.deepEqual(undo.layout.connections, [pin(next)])
  assert.equal(prompts.length, 1)
  assert.doesNotMatch(prompts[0], /fromSide|toSide|connections|positions/)
  for (const kind of ['conversation', 'diagnostics']) {
    const log = await app.call('exportLog', { sessionId: first.id, kind })
    assert.doesNotMatch(log.content, /fromSide|toSide|connections|positions/)
  }
})

test('removing an edge or rebuilding a same-ID node prunes retired directions from live and reset history', async t => {
  const { host } = await workspace(t)
  const app = host()
  let s = await app.edit(await app.create(), 'create', [...initial, add(ab), add(bc)])
  s = await app.connect(s, 'pin-a', pin(ab))
  s = await app.connect(s, 'pin-b', pin(bc))
  s = await app.layout(s, 'reset', 'reset')
  s = await app.edit(s, 'delete', [{ op: 'removeEdge', edge: ab }])
  s = await app.edit(s, 'recreate', [add(ab)])
  s = await app.layout(s, 'undo', 'undo')
  assert.deepEqual(s.layout.connections, [pin(bc)])
  s = await app.edit(s, 'new-b', [{ op: 'removeNode', id: 'b' }, step('b'), add(ab), add(bc)])
  assert.equal(s.layout.connections, undefined)
  assert.equal(s.layout.canUndo, false)
})

test('a mind reparent moves the whole branch atomically and turn undo restores only the disconnected sides', async t => {
  const { host } = await workspace(t)
  const app = host()
  const root = { id: 'root', label: '交底', children: [
    { id: 'a', label: '资料', children: [{ id: 'b', label: '复核', children: [{ id: 'c', label: '签字' }] }] },
    { id: 'other', label: '现场' },
  ] }
  let mind = await app.edit(await app.create('mindmap'), 'initial', [{ op: 'createMap', root }])
  mind = await app.connect(mind, 'pin-parent', pin(ab))
  mind = await app.connect(mind, 'pin-child', pin(bc))
  const parent = edge('other', 'b')
  const op = [{ op: 'moveBranch', id: 'b', parentId: 'other' }]
  await assert.rejects(app.edit(mind, 'wrong', op, pin(bc)), { code: 'INVALID_GRAPH_EDIT' })
  await assert.rejects(app.edit(mind, 'cycle', [{ op: 'moveBranch', id: 'b', parentId: 'c' }], pin(edge('c', 'b'))),
    { code: 'INVALID_GRAPH_EDIT' })
  const moved = await app.edit(mind, 'move', op, pin(parent, 'bottom', 'left'))
  assert.equal(moved.layout.revision, mind.layout.revision + 1)
  assert.ok(moved.graph.edges.some(e => e.from === 'b' && e.to === 'c'))
  assert.deepEqual(moved.layout.connections.find(c => c.to === 'b'), pin(parent, 'bottom', 'left'))
  const changed = await app.connect(moved, 'child-top', pin(bc, 'top', 'right'))
  await app.close()
  const other = host()
  const restored = await other.undoTurn(changed, 'undo', 'move')
  assert.deepEqual(restored.graph, mind.graph)
  assert.deepEqual(restored.layout.connections.find(c => c.to === 'b'), pin(ab))
  assert.deepEqual(restored.layout.connections.find(c => c.to === 'c'), pin(bc, 'top', 'right'))
  assert.equal(restored.layout.connections.length, 2)
  const deleted = await other.edit(restored, 'delete', [{ op: 'removeBranch', id: 'b' }])
  assert.equal(deleted.layout.connections, undefined)
  const recovered = await other.undoTurn(deleted, 'undo-delete', 'delete')
  assert.deepEqual(recovered.layout.connections, restored.layout.connections)
})

test('legacy position undo with node IDs named positions and connections survives a new connection and reset', async t => {
  const old = {
    id: 'old', title: '旧存档', turns: [], revision: 1, updatedAt: 100,
    graph: { title: '旧存档', nodes: ['positions', 'connections'].map(id => step(id).node), edges: [edge('positions', 'connections')] },
    layout: { positions: { positions: { x: 7, y: 8 }, connections: { x: 9, y: 10 } },
      revision: 2, undo: [{ positions: null }, { connections: null }], receipts: [] },
  }
  const legacy = JSON.stringify({ format: 1, currentId: old.id, sessions: { old } }, null, 2)
  const { host, stored } = await workspace(t, { legacy })
  const app = host()
  const s = await app.get('old')
  assert.equal(stored(), legacy)
  assert.equal(s.layout.connections, undefined)
  let current = await app.connect(s, 'pin', pin(old.graph.edges[0]))
  current = await app.layout(current, 'reset', 'reset')
  for (const id of ['undo-auto', 'undo-connect']) current = await app.layout(current, id, 'undo')
  assert.deepEqual(current.layout, { ...s.layout, revision: 6 })
  for (const id of ['undo-second', 'undo-first']) current = await app.layout(current, id, 'undo')
  assert.deepEqual(current.layout, { revision: 8, positions: {}, canUndo: false })
})
