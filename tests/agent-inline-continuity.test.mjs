import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { FlowAgentService } from '../agent-plugin/server/service.mjs'

async function canvas(t, diagramType, respond) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-inline-continuity-'))
  const inputs = []
  const model = {
    async invoke(_config, prompt) {
      const input = JSON.parse(prompt.split('本轮输入 JSON：\n').at(-1))
      inputs.push(input)
      return { text: JSON.stringify({ action: 'edit', reply: '已按要求修改。', operations: respond(input) }) }
    },
  }
  const service = new FlowAgentService({ dataDir, model, getSpeech: () => null })
  t.after(async () => {
    await service.close()
    await rm(dataDir, { recursive: true, force: true })
  })
  const request = async (action, fields) =>
    (await service.request({ action, ...fields }, new AbortController().signal)).session
  const empty = await request('newSession', { diagramType })
  const call = (action, fields) => request(action, { sessionId: empty.id, ...fields })
  const edit = (session, requestId, operations) =>
    call('editDiagram', { requestId, operations, expectedRevision: session.revision })
  const move = (session, nodeId, position) =>
    call('updateLayout', {
      requestId: 'drag-' + nodeId, operation: 'move', nodeId, position,
      expectedRevision: session.revision, expectedLayoutRevision: session.layout.revision,
    })
  return { empty, call, edit, move, inputs }
}

test('model insertion keeps an inline-edited condition and both saved flow positions', async t => {
  const { empty, call, edit, move, inputs } = await canvas(t, 'flow', input => [{
    op: 'insertNode', edge: input.graph.edges.find(edge => edge.label === '复核通过'),
    node: { id: 'sign', kind: 'step', label: '签字' },
  }])
  const edge = { from: 'check', to: 'archive', kind: 'normal', label: '通过' }
  const initial = await edit(empty, 'initial', [
    { op: 'addNode', node: { id: 'check', kind: 'decision', label: '复核' } },
    { op: 'addNode', node: { id: 'archive', kind: 'step', label: '归档' } },
    { op: 'addEdge', edge },
  ])
  const renamed = await edit(initial, 'rename', [{ op: 'updateNode', id: 'check', label: '技术复核' }])
  const changed = await edit(renamed, 'condition', [
    { op: 'updateEdge', edge, replacement: { ...edge, label: '复核通过' } },
  ])
  const first = await move(changed, 'archive', { x: 450, y: 550 })
  const moved = await move(first, 'check', { x: 430, y: 115 })
  assert.equal(inputs.length, 0)
  const next = await call('send', { requestId: 'insert', text: '复核通过时，归档前增加签字' })
  assert.deepEqual(inputs[0].graph, changed.graph)
  assert.equal(inputs[0].graph.nodes[0].label, '技术复核')
  assert.equal(inputs[0].revision, moved.revision)
  assert.deepEqual(next.graph.edges.map(e => [e.from, e.to, e.label]), [
    ['check', 'sign', '复核通过'], ['sign', 'archive', ''],
  ])
  assert.deepEqual(next.layout, moved.layout)
  await assert.rejects(edit(moved, 'stale', [{ op: 'updateNode', id: 'check', label: '旧图文字' }]),
    { code: 'GRAPH_REVISION_CHANGED' })
  const undone = await call('updateLayout', {
    requestId: 'undo-drag', operation: 'undo', expectedRevision: next.revision,
    expectedLayoutRevision: next.layout.revision,
  })
  assert.deepEqual(undone.layout.positions, first.layout.positions)
  assert.deepEqual(undone.graph, next.graph)
  assert.deepEqual(undone.turns, next.turns)
})

test('mind-map selection survives inline rename and drag, model undo preserves both manual changes', async t => {
  const { empty, call, edit, move, inputs } = await canvas(t, 'mindmap', () => [{
    op: 'addBranch', parentId: '@selected', branch: { id: 'sign', label: '签字' },
  }])
  const initial = await edit(empty, 'initial', [{
    op: 'createMap', root: { id: 'root', label: '交底', children: [
      { id: 'a', label: '资料' }, { id: 'b', label: '技术资料' },
    ] },
  }])
  const targetTopic = { id: 'a', revision: initial.revision }
  const renamed = await edit(initial, 'rename', [{ op: 'renameTopic', id: 'a', label: '技术资料' }])
  const moved = await move(renamed, 'a', { x: 486, y: 271 })
  assert.equal(inputs.length, 0)
  const next = await call('send', { requestId: 'add', text: '在这里加签字', targetTopic })
  assert.deepEqual(inputs[0].selectedTopic, { id: 'a', path: ['交底', '技术资料'] })
  assert.equal(inputs[0].tree.children[0].label, '技术资料')
  assert.deepEqual(next.graph.edges.filter(e => e.to === 'sign').map(e => e.from), ['a'])
  assert.deepEqual(next.mindBranches, initial.mindBranches)
  assert.deepEqual(next.layout, moved.layout)
  const undo = { turnId: 'add', requestId: 'undo-model', expectedRevision: next.revision }
  const restored = await call('undoMindTurn', undo)
  assert.deepEqual(restored.graph, renamed.graph)
  assert.deepEqual(restored.layout, moved.layout)
  assert.deepEqual((await call('undoMindTurn', undo)).turns, restored.turns)
  assert.equal(inputs.length, 1)
})
