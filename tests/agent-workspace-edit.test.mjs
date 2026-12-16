import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { HarnessModel } from '../agent-plugin/server/model.mjs'
import { FlowAgentService } from '../agent-plugin/server/service.mjs'
import { renderDiagram } from '../agent-plugin/client/diagram/render.mjs'

async function workspace(t, model = { catalog: async () => ({ available: false, providers: [] }) }) {
  const dir = await mkdtemp(join(tmpdir(), 'diagram-edit-'))
  const options = { dataDir: dir, model, getSpeech: () => null }
  let service = new FlowAgentService(options)
  t.after(async () => {
    await service.close()
    await rm(dir, { recursive: true, force: true })
  })
  const call = (action, fields) => service.request({ action, ...fields }, new AbortController().signal)
  const edit = (s, requestId, operations) =>
    call('editDiagram', { sessionId: s.id, expectedRevision: s.revision, requestId, operations }).then(
      (result) => result.session,
    )
  const manage = (s, operation, title) =>
    call('manageSession', { sessionId: s.id, expectedUpdatedAt: s.updatedAt, operation, title })
  const restart = async () => {
    await service.close()
    service = new FlowAgentService(options)
  }
  return { call, edit, manage, restart, dir }
}

function editingModel(respond) {
  const inputs = []
  return {
    inputs,
    async invoke(_config, prompt) {
      const input = JSON.parse(prompt.split('本轮输入 JSON：\n').at(-1))
      inputs.push(input)
      const operations = await respond(input)
      return { text: JSON.stringify({ action: operations.length ? 'edit' : 'chat', reply: '已核对。', operations }) }
    },
  }
}

test('a typed follow-up uses the last manual flow label after dragging and reopening, retaining positions and notes', async t => {
  const inputs = []
  const model = {
    catalog: async () => ({ available: true, providers: [{ id:'test', models:[{id:'test'}] }] }),
    info: async () => ({ efforts: [] }),
    async invoke(_config,prompt) {
      const input = JSON.parse(prompt.split('本轮输入 JSON：\n').at(-1))
      inputs.push(input)
      const operations = inputs.length === 1 ? [
        { op:'addNode', node:{ id:'archive',label:'归档',kind:'step' } },
        { op:'addEdge', edge:{ from:input.recentManualNode.id, to:'archive',kind:'normal',label:'' } },
      ] : []
      return { text:JSON.stringify({action:operations.length?'edit':'chat',reply:'已核对。',operations}) }
    },
  }
  const { call, edit, restart } = await workspace(t,model)
  await call('bootstrap')
  const empty = (await call('newSession',{diagramType:'flow'})).session
  const sessionId = empty.id
  const created = await edit(empty,'create',[
    {op:'addNode',node:{id:'a',label:'收件',kind:'step'}},
    {op:'addNode',node:{id:'b',label:'复核',kind:'step'}},
    {op:'addEdge',edge:{from:'a',to:'b',kind:'normal',label:''}},
  ])
  await call('setNodeNote',{sessionId,nodeId:'b',note:'只在本地保留',expectedNote:'',expectedRevision:created.revision})
  const first = await edit(created,'rename',[{op:'updateNode',id:'b',label:'技术复核'}])
  const position = { x:355,y:162 }
  await call('updateLayout',{sessionId,requestId:'move',operation:'move',nodeId:'b',position,
    expectedRevision:first.revision,expectedLayoutRevision:first.layout.revision})
  assert.equal(inputs.length,0)
  await restart()
  const {session} = await call('send',{sessionId,requestId:'followup',text:'在刚改的步骤之后增加归档'})
  assert.equal(inputs.length,1)
  assert.equal(inputs[0].revision,first.revision)
  assert.deepEqual(inputs[0].graph,first.graph)
  assert.deepEqual(inputs[0].recentManualNode,{id:'b',label:'技术复核'})
  assert.deepEqual(inputs[0].history,[])
  assert.doesNotMatch(JSON.stringify(inputs[0]), /只在本地保留|positions|manualSignature/)
  assert.deepEqual(session.graph.edges.map(e=>[e.from,e.to]),[['a','b'],['b','archive']])
  assert.equal(session.nodeDetails.b.note,'只在本地保留')
  assert.deepEqual(session.layout.positions.b,position)
  assert.equal(session.turns[1].manual,true)
  await call('send',{sessionId,requestId:'discuss',text:'说明最后一步'})
  assert.equal(inputs[1].recentManualNode,undefined)
})

test('a failed model call and a rejected stale rebuild leave the manually renamed step available for a retry', async (t) => {
  const oldGraph = { title: '收件', nodes: [{ id: 'review', label: '复核', kind: 'step' }], edges: [] }
  const model = editingModel(({ text, recentManualNode }) => {
    if (text === '复核后继续' || text === '第一步是复核') return [{ op: 'replaceGraph', graph: oldGraph }]
    if (text === '在刚改的步骤后加归档') throw new Error('offline')
    return [
      { op: 'addNode', node: { id: 'archive', label: '归档', kind: 'step' } },
      { op: 'addEdge', edge: { from: recentManualNode.id, to: 'archive', kind: 'normal', label: '' } },
    ]
  })
  const { call, edit, restart } = await workspace(t, model)
  const sessionId = (await call('newSession')).session.id
  const send = (requestId, text) => call('send', { sessionId, requestId, text }).then((r) => r.session)
  const original = await send('initial', '第一步是复核')
  const manual = await edit(original, 'rename', [{ op: 'updateNode', id: 'review', label: '技术复核' }])
  assert.equal(model.inputs.length, 1)
  const blocked = await send('stale', '复核后继续')
  assert.equal(blocked.turns.at(-1).model.errorCode, 'GRAPH_REPLACEMENT_REQUIRES_CONFIRMATION')
  assert.deepEqual(blocked.graph, manual.graph)
  const failed = await send('offline', '在刚改的步骤后加归档')
  assert.equal(failed.turns.at(-1).status, 'error')
  await restart()
  const updated = await send('retry', '在刚改的步骤之后增加归档')
  for (const input of model.inputs.slice(1)) {
    assert.equal(input.revision, manual.revision)
    assert.deepEqual(input.graph, manual.graph)
    assert.deepEqual(input.recentManualNode, { id: 'review', label: '技术复核' })
    assert.equal(input.history[0].text, '第一步是复核')
  }
  assert.deepEqual(updated.graph.nodes.map((n) => n.label), ['技术复核', '归档'])
  assert.equal(updated.graph.edges[0].from, 'review')
  assert.equal(updated.revision, manual.revision + 1)
  assert.deepEqual((await send('initial', '第一步是复核')).graph, updated.graph)
  assert.equal(model.inputs.length, 4)
  const log = await call('exportLog', { sessionId, kind: 'conversation' })
  assert.match(log.content, /手动编辑流程图[\s\S]*修改节点：.*复核.*技术复核[\s\S]*新增连线：.*技术复核.*归档/)
  assert.doesNotMatch(log.content, /manualSignature|offline/)
})

test('the last manually moved duplicate and an explicitly selected duplicate resolve to distinct current topics', async (t) => {
  const model = editingModel(({ selectedTopic }) => selectedTopic
    ? [{ op: 'addBranch', parentId: '@selected', branch: { id: 'sign', label: '签字' } }]
    : [])
  const { call, edit, restart } = await workspace(t, model)
  const empty = (await call('newSession', { diagramType: 'mindmap' })).session
  const sessionId = empty.id
  const root = { id: 'r', label: '交底', children: [
    { id: 'docs', label: '资料', children: [{ id: 'a', label: '复核' }] },
    { id: 'site', label: '现场', children: [{ id: 'b', label: '技术复核' }] },
    { id: 'staff', label: '人员' },
  ] }
  const initial = await edit(empty, 'initial', [{ op: 'createMap', root }])
  const targetTopic = { id: 'a', revision: initial.revision }
  const renamed = await edit(initial, 'rename', [{ op: 'renameTopic', id: 'a', label: '技术复核' }])
  const moved = await edit(renamed, 'move', [{ op: 'moveBranch', id: 'b', parentId: 'staff' }])
  await restart()
  assert.equal(model.inputs.length, 0)
  await call('send', { sessionId, requestId: 'locate', text: '刚移动的主题在哪个分支下？' })
  assert.deepEqual(model.inputs[0].recentManualNode, { id: 'b', label: '技术复核' })
  const { session } = await call('send', { sessionId, requestId: 'selected', text: '在这里加签字', targetTopic })
  const input = model.inputs[1]
  assert.equal(input.revision, moved.revision)
  assert.deepEqual(input.selectedTopic, { id: 'a', path: ['交底', '资料', '技术复核'] })
  assert.equal(input.recentManualNode, undefined)
  assert.equal(input.tree.children[2].children[0].id, 'b')
  assert.deepEqual(session.graph.edges.filter((e) => e.to === 'sign').map((e) => e.from), ['a'])
  assert.deepEqual(session.mindBranches, initial.mindBranches)
  const log = await call('exportLog', { sessionId, kind: 'conversation' })
  assert.match(log.content, /本轮选中主题：交底 › 资料 › 技术复核 \[a\]/)
})

test('an interrupted model cannot overwrite a later manual edit when its delayed answer arrives', async (t) => {
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const model = editingModel(async () => {
    started.resolve()
    await release.promise
    return [{ op: 'updateNode', id: 'a', label: '过期结果' }]
  })
  const { call, edit, dir } = await workspace(t, model)
  const empty = (await call('newSession')).session
  const first = await edit(empty, 'initial', [{ op: 'addNode', node: { id: 'a', label: '复核', kind: 'step' } }])
  const pending = call('send', { sessionId: first.id, requestId: 'slow', text: '改名' })
  const rename = [{ op: 'updateNode', id: 'a', label: '技术复核' }]
  let manual
  try {
    await started.promise
    await assert.rejects(edit(first, 'manual', rename), { code: 'SESSION_BUSY' })
    // Simulate the original host losing its lease without sleeping through the 90s timeout.
    const db = new DatabaseSync(join(dir, 'state.sqlite'))
    try { db.exec('UPDATE host_leases SET expires_at = 0') } finally { db.close() }
    manual = await edit(first, 'manual', rename)
    assert.equal(manual.turns[1].model.errorCode, 'INTERRUPTED')
  } finally {
    release.resolve()
  }
  const { session } = await pending
  assert.deepEqual(session.graph, manual.graph)
  assert.equal(session.revision, manual.revision)
  assert.equal(session.turns[1].edits.length, 0)
  assert.deepEqual((await call('getSession', { sessionId: first.id })).session, manual)
})

test('without a model, locally saved changes survive restart and both logs distinguish them from model calls', async (t) => {
  const model = new HarnessModel(null)
  const invoke = t.mock.method(model, 'invoke')
  const { call, edit, restart } = await workspace(t, model)
  assert.equal((await call('bootstrap')).catalog.available, false)
  const empty = (await call('newSession', { diagramType: 'mindmap' })).session
  const first = await edit(empty, 'create', [{ op: 'createMap', root: { id: 'r', label: '交底' } }])
  const next = await edit(first, 'rename', [{ op: 'renameTopic', id: 'r', label: '技术交底' }])
  await restart()
  const sessionId = next.id
  const { session } = await call('getSession', { sessionId })
  assert.equal(session.graph.title, '技术交底')
  assert.ok(session.turns.every((turn) => turn.manual && !turn.manualSignature))
  const log = await call('exportLog', { sessionId, kind: 'conversation' })
  assert.match(log.content, /手动编辑脑图[\s\S]*修改主题：.*交底.*技术交底/)
  const report = await call('exportLog', { sessionId, kind: 'diagnostics' })
  const data = JSON.parse(report.content)
  assert.equal(data.service.model, 'unavailable')
  assert.equal(data.turns.length, 2)
  assert.ok(data.turns.every((turn) => turn.manual && !turn.model.startedAt && !turn.model.actual))
  assert.deepEqual(data.scopes[0].turns, data.turns)
  assert.doesNotMatch(report.content, /技术交底|manualSignature/)
  assert.equal(invoke.mock.callCount(), 0)
})

test('history renames, archives and recycles whole conversations including subflows and restores after restart', async (t) => {
  const { call, edit, manage, restart } = await workspace(t)
  const initial = await call('bootstrap')
  const id = initial.currentId
  let flow = (await call('getSession', { sessionId: id })).session
  flow = await edit(flow, 'first', [
    { op: 'setTitle', title: '工艺流程' },
    { op: 'addNode', node: { id: 'cut', label: '下料', kind: 'step' } },
  ])
  const { session: child } = await call('openSubflow', { sessionId: id, nodeId: 'cut' })
  flow = (await call('getSession', { sessionId: id })).session
  await manage(flow, 'rename', '十二月试生产')
  const current = () => call('getSession', { sessionId: id }).then((r) => r.session)
  flow = await edit(await current(), 'rename-graph', [{ op: 'setTitle', title: '工艺流程二稿' }])
  assert.equal(flow.title, '十二月试生产')
  assert.equal(flow.graph.title, '工艺流程二稿')
  await manage(flow, 'archive')
  assert.deepEqual((await call('bootstrap')).sessions, [])
  await assert.rejects(call('getSession', { sessionId: child.id }), { status: 410 })
  await assert.rejects(edit(child, 'closed', [{ op: 'setTitle', title: '过期' }]), { status: 410 })
  let item = (await call('listHistory')).sessions[0]
  assert.equal(item.status, 'archived')
  await manage(item, 'delete')
  await restart()
  assert.equal((await call('bootstrap')).currentId, null)
  item = (await call('listHistory')).sessions[0]
  assert.equal(item.status, 'deleted')
  await manage(item, 'restore')
  assert.equal((await current()).title, '十二月试生产')
  assert.equal((await call('getSession', { sessionId: child.id })).session.rootId, id)
})

test('manual flow edits atomically replace edge endpoints and conditions, validate versions and replay safely', async (t) => {
  const { call, edit } = await workspace(t)
  const { session: empty } = await call('newSession')
  const edge = { from: 'a', to: 'b', label: '通过', kind: 'normal' }
  const unrelated = { from: 'c', to: 'a', label: '补充', kind: 'normal' }
  const ops = [
    ...['a', 'b', 'c'].map((id) => ({ op: 'addNode', node: { id, label: id, kind: 'step' } })),
    { op: 'addEdge', edge },
    { op: 'addEdge', edge: unrelated },
  ]
  const first = await edit(empty, 'first', ops)
  assert.deepEqual((await edit(empty, 'first', ops)).graph, first.graph)
  await assert.rejects(edit(empty, 'stale', ops), { status: 409 })
  const newEdge = { from: 'b', to: 'c', label: '退回', kind: 'return' }
  const second = await edit(first, 'change', [
    { op: 'updateNode', id: 'b', label: '审批', kind: 'decision' },
    { op: 'updateEdge', edge, replacement: newEdge },
  ])
  assert.deepEqual(second.graph.edges, [newEdge, unrelated])
  await assert.rejects(
    edit(second, 'bad', [
      { op: 'removeEdge', edge: newEdge },
      { op: 'addEdge', edge: { ...edge, to: 'missing' } },
    ]),
    { status: 422 },
  )
  assert.deepEqual((await call('getSession', { sessionId: empty.id })).session.graph, second.graph)
  assert.deepEqual((await edit(second, 'remove', [{ op: 'removeNode', id: 'b' }])).graph.edges, [unrelated])
})

test('mind map dragging persists in rendered geometry, reparenting is cycle safe, undo restores deleted topic positions', async (t) => {
  const { call, edit, restart } = await workspace(t)
  const { session: empty } = await call('newSession', { diagramType: 'mindmap' })
  const root = {
    id: 'root',
    label: '中心',
    children: [
      { id: 'a', label: '甲', children: [{ id: 'leaf', label: '细项' }] },
      { id: 'b', label: '乙' },
    ],
  }
  let map = await edit(empty, 'initial', [{ op: 'createMap', root }])
  await assert.rejects(edit(map, 'cycle', [{ op: 'moveBranch', id: 'a', parentId: 'leaf' }]), { status: 422 })
  const position = { x: 415, y: 302 }
  map = (
    await call('updateLayout', {
      sessionId: map.id,
      requestId: 'drag',
      operation: 'move',
      expectedRevision: 1,
      expectedLayoutRevision: 0,
      nodeId: 'leaf',
      position,
    })
  ).session
  const render = (graph) =>
    renderDiagram(graph.graph, undefined, graph.layout.positions, 'mindmap', undefined, graph.mindBranches)
      .geometry
  const moved = render(map).nodes.find((n) => n.id === 'leaf')
  assert.deepEqual([moved.cx, moved.cy], [415, 302])
  const previousBranches = map.mindBranches
  map = await edit(map, 'reparent', [
    { op: 'renameTopic', id: 'leaf', label: '详项' },
    { op: 'moveBranch', id: 'leaf', parentId: 'b' },
  ])
  assert.deepEqual(map.mindBranches, previousBranches)
  assert.ok(map.graph.edges.some((e) => e.from === 'b' && e.to === 'leaf'))
  map = await edit(map, 'remove', [{ op: 'removeBranch', id: 'b' }])
  assert.equal(map.layout.positions.leaf, undefined)
  map = (
    await call('undoMindTurn', {
      sessionId: map.id,
      requestId: 'revert',
      turnId: 'remove',
      expectedRevision: map.revision,
    })
  ).session
  await restart()
  map = (await call('getSession', { sessionId: map.id })).session
  assert.deepEqual(map.layout.positions.leaf, position)
  assert.equal(map.graph.nodes.find((n) => n.id === 'leaf').label, '详项')
})

test('a pending child protects the whole conversation and stale history cannot overwrite a newer rename', async (t) => {
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const model = {
    invoke: async () => {
      started.resolve()
      await release.promise
      return { text: JSON.stringify({ action: 'chat', reply: '已记录。' }) }
    },
  }
  const { call, edit, manage } = await workspace(t, model)
  const parent = (await call('newSession')).session
  const edited = await edit(parent, 'first', [{ op: 'addNode', node: { id: 'a', label: '甲', kind: 'step' } }])
  const child = (await call('openSubflow', { sessionId: edited.id, nodeId: 'a' })).session
  const pending = call('send', { sessionId: child.id, requestId: 'pending', text: '继续说明' })
  try {
    await started.promise
    const current = (await call('getSession', { sessionId: parent.id })).session
    await assert.rejects(manage(current, 'archive'), { code: 'SESSION_BUSY' })
    await assert.rejects(manage(current, 'delete'), { code: 'SESSION_BUSY' })
    await assert.rejects(edit(child, 'overlap', [{ op: 'setTitle', title: '新的图名' }]), { code: 'SESSION_BUSY' })
  } finally {
    release.resolve()
    await pending
  }
  const latest = (await call('getSession', { sessionId: parent.id })).session
  await manage(latest, 'rename', '项目对话')
  await assert.rejects(manage(latest, 'rename', '过期名称'), { code: 'HISTORY_CHANGED' })
  assert.equal((await call('listHistory')).sessions[0].title, '项目对话')
})

test('deleting the center clears the canvas and undo restores the whole tree and its custom conversation name', async (t) => {
  const { call, edit, manage } = await workspace(t)
  const empty = (await call('newSession', { diagramType: 'mindmap' })).session
  let map = await edit(empty, 'create', [
    { op: 'createMap', root: { id: 'c', label: '中心', children: [{ id: 'a', label: '子项' }] } },
  ])
  await manage(map, 'rename', '独立会话名')
  const cleared = await edit(map, 'clear', [{ op: 'clearMap', id: 'c' }])
  assert.deepEqual(cleared.graph, { nodes: [], edges: [], title: '' })
  const restored = (
    await call('undoMindTurn', {
      sessionId: map.id,
      requestId: 'undo',
      turnId: 'clear',
      expectedRevision: cleared.revision,
    })
  ).session
  assert.deepEqual(restored.graph, map.graph)
  assert.equal(restored.title, '独立会话名')
})
