import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { HarnessModel } from '../agent-plugin/server/model.mjs'
import { FlowAgentService } from '../agent-plugin/server/service.mjs'

const node = (id, label) => ({ op: 'addNode', node: { id, label, kind: 'step' } })
const link = (from, to) => ({ op: 'addEdge', edge: { from, to, label: '', kind: 'normal' } })
const edit = (...operations) => ({ action: 'edit', reply: '已整理。', operations })
const receive = node('a', '收件'), review = node('b', '复核')
const branch = parentId => ({ op: 'addBranch', parentId, branch: { id: 'sign', label: '签字' } })
const map = { op: 'createMap', root: { id: 'root', label: '交底', children: [
  { id: 'docs', label: '资料', children: [{ id: 'docs-review', label: '复核' }] },
  { id: 'site', label: '现场', children: [{ id: 'site-review', label: '复核' }] },
] } }

// Only the provider stream is controlled. The real Harness adapter, turn queue,
// SQLite transaction, validation, undo and log exporters all run here.
async function fixture(t, respond) {
  const dataDir = await mkdtemp(join(tmpdir(), 'flow-dialog-quality-'))
  const requests = []
  const model = new HarnessModel({
    listProviders: async () => [{ id: 'local' }],
    listModels: async () => [{ id: 'controlled' }],
    resolveModelInfo: async () => ({}),
    async prepareCall(config) {
      return {
        config: { ...config, privateKey: 'hidden-token' },
        async *stream({ messages }) {
          const prompt = messages[0].content[0].text
          const input = JSON.parse(prompt.split('本轮输入 JSON：\n').at(-1))
          const n = requests.push({ prompt, input, config })
          const value = await respond(n, input)
          if (value.failure) {
            yield { type: 'finish', reason: { kind: 'error', failure: { code: value.failure } } }
            return
          }
          const text = typeof value === 'string' ? value : JSON.stringify(value.disconnected ?? value)
          yield { type: 'text-delta', index: 0, text }
          if (!value.disconnected) yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  })
  const open = () => new FlowAgentService({ dataDir, model, getSpeech: () => null })
  let service = open()
  const close = () => service.close()
  t.after(async () => {
    await close()
    await rm(dataDir, { recursive: true, force: true })
  })
  const call = (action, fields) => service.request({ action, ...fields }, new AbortController().signal)
  const session = (action, fields) => call(action, fields).then(r => r.session)
  const { currentId } = await call('bootstrap')
  const log = async (s, kind) => (await call('exportLog', { sessionId: s.id, kind })).content
  return {
    requests, close, dataDir, log, session,
    restart: async () => { await close(); service = open() },
    initial: await session('getSession', { sessionId: currentId }),
    manual: (s, requestId, operations) => session('editDiagram', { sessionId: s.id, requestId, expectedRevision: s.revision, operations }),
    send: (s, requestId, text, targetTopic) => session('send', { sessionId: s.id, requestId, text, targetTopic }),
    async checkReport(s, retryReason, errorCode = null) {
      const content = await log(s, 'diagnostics')
      assert.doesNotMatch(content, /hidden-token|hidden-response|privateKey|技术复核|收件|签字|归档|校验反馈/)
      const data = JSON.parse(content)
      assert.equal(data.turns.length, s.turns.length)
      assert.deepEqual(data.scopes[0].turns, data.turns)
      const entry = data.turns.at(-1).model
      assert.equal(entry.retryReason, retryReason)
      assert.equal(entry.attempts ?? 1, retryReason ? 2 : 1)
      assert.equal(entry.errorCode, errorCode)
    },
  }
}

test('a malformed reply gets one private correction from the latest manual graph; a replay cannot invoke or commit twice', async t => {
  const app = await fixture(t, (n, input) => n === 1 ? '{"reply":"hidden-response",oops'
    : edit(node('archive', '归档'), link(input.recentManualNode.id, 'archive')))
  const before = await app.manual(app.initial, 'first', [receive, review, link('a', 'b')])
  const manual = await app.manual(before, 'rename', [{ op: 'updateNode', id: 'b', label: '技术复核' }])
  const text = '在刚改的步骤后增加归档'
  const send = () => app.send(manual, 'fix', text)
  const [s, duplicate] = await Promise.all([send(), send()])
  assert.deepEqual(duplicate, s)
  assert.equal(s.revision, manual.revision + 1)
  assert.equal(s.turns.length, manual.turns.length + 1)
  assert.equal(s.turns.at(-1).edits.length, 1)
  assert.deepEqual(s.graph.nodes.map(n => n.label), ['收件', '技术复核', '归档'])
  assert.deepEqual(s.graph.edges.at(-1), link('b', 'archive').edge)
  const [first, retry] = app.requests
  assert.deepEqual(retry.input, first.input)
  assert.deepEqual(retry.input.graph, manual.graph)
  assert.deepEqual(retry.config, first.config)
  assert.match(retry.prompt, /校验反馈：.*JSON/u)
  assert.doesNotMatch(retry.prompt, /hidden-response|hidden-token/)
  await app.restart()
  assert.deepEqual(await send(), s)
  assert.equal(app.requests.length, 2)
  await app.checkReport(s, 'INVALID_MODEL_RESPONSE')
  assert.doesNotMatch(await app.log(s, 'conversation'), /hidden-response|hidden-token|校验反馈/)
})

test('a stream lost before finish retries the identical request and discards even a syntactically complete first answer', async t => {
  const app = await fixture(t, n => n === 1 ? { disconnected: edit(node('old', '过期回复')) } : edit(receive))
  const s = await app.send(app.initial, 'disconnect', '增加收件')
  assert.equal(app.requests.length, 2)
  assert.deepEqual(app.requests[1], app.requests[0])
  assert.deepEqual(s.graph.nodes, [receive.node])
  assert.equal(s.revision, 1)
  assert.equal(s.turns.length, 1)
  assert.doesNotMatch(JSON.stringify(s.turns), /过期回复/)
  await app.checkReport(s, 'TRANSPORT')
})

test('a second invalid batch stops the retry and preserves graph, revisions and the original utterance', async t => {
  const app = await fixture(t, () => edit(node('temp', 'hidden-response'), link('temp', 'missing')))
  const original = await app.manual(app.initial, 'seed', [receive])
  const text = '  在收件之后增加复核。\n'
  const s = await app.send(original, 'bad', text)
  assert.equal(app.requests.length, 2)
  assert.match(app.requests[1].prompt, /校验反馈：.*第 2 项/u)
  assert.doesNotMatch(app.requests[1].prompt, /hidden-response|missing/)
  assert.equal(s.revision, original.revision)
  assert.deepEqual(s.graph, original.graph)
  const last = s.turns.at(-1)
  assert.equal(last.text, text)
  assert.equal(last.status, 'error')
  assert.equal(last.errors.length, 1)
  assert.deepEqual(last.edits, [])
  assert.equal(last.beforeRevision, last.afterRevision)
  await app.checkReport(s, 'INVALID_GRAPH_EDIT', 'INVALID_GRAPH_EDIT')
})

test('a different second failure shares the same two-attempt limit and diagnostics retain both causes', async t => {
  const app = await fixture(t, n => n === 1 ? 'broken' : { disconnected: edit(receive) })
  const s = await app.send(app.initial, 'mixed', '新增收件')
  assert.equal(app.requests.length, 2)
  assert.deepEqual(s.graph, app.initial.graph)
  assert.equal(s.revision, 0)
  assert.equal(s.turns.length, 1)
  assert.deepEqual(s.turns[0].edits, [])
  await app.checkReport(s, 'INVALID_MODEL_RESPONSE', 'TRANSPORT')
})

test('a stated sequence must join isolated steps and disconnected pairs, while explicit standalone lists stay separate', async t => {
  const stamp = node('c', '盖章'), archive = node('d', '归档')
  const app = await fixture(t, (n, { text }) => {
    if (text.includes('独立')) return edit(receive, review)
    if (text.includes('盖章')) return edit(receive, review, stamp, archive, link('a', 'b'), link('c', 'd'),
      ...(n % 2 ? [] : [link('b', 'c')]))
    return edit(receive, review, ...(n % 2 ? [] : [link('a', 'b')]))
  })
  for (const [text, count] of [['先收件，再复核', 1], ['收件→复核→盖章→归档', 3]]) {
    const s = await app.send(await app.session('newSession'), 'sequence', text)
    assert.equal(s.graph.edges.length, count)
    assert.equal(s.revision, 1)
    assert.equal(s.turns[0].edits.length, 1)
    assert.match(app.requests.at(-1).prompt, /校验反馈：.*连线/u)
    await app.checkReport(s, 'UNLINKED_FLOW')
  }
  const list = await app.send(app.initial, 'list', '先列两个独立步骤，先收件再复核，暂时不连线。')
  assert.equal(list.graph.nodes.length, 2)
  assert.deepEqual(list.graph.edges, [])
  assert.equal(app.requests.length, 5)
  await app.checkReport(list, undefined)
})

test('a wrong same-name target is corrected by selected ID once; another wrong answer leaves the tree and undo stack intact', async t => {
  const app = await fixture(t, n => edit(branch(n === 2 ? '@selected' : 'site-review')))
  const original = await app.manual(await app.session('newSession', { diagramType: 'mindmap' }), 'initial', [map])
  const target = { id: 'docs-review', revision: original.revision }
  const fixed = await app.send(original, 'here', '在这里加签字', target)
  assert.equal(app.requests.length, 2)
  assert.deepEqual(app.requests[1].input.selectedTopic, { id: 'docs-review', path: ['交底', '资料', '复核'] })
  assert.deepEqual(app.requests[0].input, app.requests[1].input)
  assert.match(app.requests[1].prompt, /校验反馈：.*@selected/)
  assert.deepEqual(fixed.graph.edges.filter(e => e.to === 'sign').map(e => e.from), ['docs-review'])
  assert.equal(fixed.revision, original.revision + 1)
  assert.equal(fixed.undoableTurnId, 'here')
  await app.checkReport(fixed, 'WRONG_MIND_TARGET')
  const undone = await app.session('undoMindTurn', { sessionId: fixed.id, requestId: 'undo',
    expectedRevision: fixed.revision, turnId: 'here' })
  assert.deepEqual(undone.graph, original.graph)
  const rejected = await app.send(undone, 'still-wrong', '在这里加签字', target)
  assert.equal(app.requests.length, 4)
  assert.deepEqual(rejected.graph, original.graph)
  assert.equal(rejected.revision, undone.revision)
  assert.equal(rejected.undoableTurnId, 'initial')
  assert.deepEqual(rejected.turns.at(-1).edits, [])
  await app.checkReport(rejected, 'WRONG_MIND_TARGET', 'WRONG_MIND_TARGET')
})

test('a correction can ask for clarification without committing the invalid first draft', async t => {
  const app = await fixture(t, n => n === 1 ? edit(receive, review)
    : { action: 'clarify', reply: '由谁复核？', operations: [] })
  const result = await app.send(app.initial, 'clarify', '先收件，然后复核')
  assert.deepEqual(result.graph, app.initial.graph)
  assert.equal(result.revision, 0)
  assert.deepEqual(result.turns[0].questions, ['由谁复核？'])
  assert.deepEqual(result.turns[0].edits, [])
  await app.checkReport(result, 'UNLINKED_FLOW')
})

test('a proposed rebuild pauses for user confirmation and never triggers a repair attempt', async t => {
  const graph = { title: '新图', nodes: [review.node], edges: [] }
  const app = await fixture(t, () => edit({ op: 'replaceGraph', graph }))
  const original = await app.manual(app.initial, 'start', [receive])
  const paused = await app.send(original, 'propose', '只改名称，不要重画。')
  assert.equal(app.requests.length, 1)
  assert.equal(paused.turns.at(-1).questions.length, 1)
  assert.deepEqual(paused.graph, original.graph)
  await app.checkReport(paused, undefined, 'GRAPH_REPLACEMENT_REQUIRES_CONFIRMATION')
  const confirmed = await app.send(paused, 'confirmed', '确认。')
  assert.deepEqual(confirmed.graph, graph)
  assert.equal(app.requests.length, 2)
  await app.checkReport(confirmed, undefined)
})

test('authentication, quota, timeout and cancellation failures never call the provider again', async t => {
  const codes = ['AUTH', 'QUOTA', 'TIMEOUT', 'ABORTED']
  const app = await fixture(t, n => ({ failure: codes[n - 1] }))
  for (const [index, code] of codes.entries()) {
    const s = await app.send(app.initial, code, '新增收件')
    assert.equal(app.requests.length, index + 1)
    assert.equal(s.revision, 0)
    assert.equal(s.turns.at(-1).status, 'error')
    assert.deepEqual(s.turns.at(-1).edits, [])
    await app.checkReport(s, undefined, code)
  }
})

test('closing the host during network backoff cancels without starting another model call', async t => {
  const lost = Promise.withResolvers()
  const app = await fixture(t, () => { lost.resolve(); return { disconnected: edit(receive) } })
  const task = app.send(app.initial, 'close', '新增收件')
  await lost.promise
  await new Promise(resolve => setImmediate(resolve))
  const closing = app.close()
  const s = await task
  await closing
  assert.equal(app.requests.length, 1)
  assert.equal(s.turns[0].model.errorCode, 'ABORTED')
  assert.equal(s.revision, 0)
})

test('a late second answer cannot overwrite manual work committed after the original host lost its lease', async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers()
  const app = await fixture(t, async n => {
    if (n === 1) return 'invalid-json'
    started.resolve()
    await release.promise
    return edit({ op: 'updateNode', id: 'b', label: '过期回复' })
  })
  const old = await app.manual(app.initial, 'seed', [review])
  const task = app.send(old, 'pending', '更新名称')
  let manual
  try {
    await started.promise
    const db = new DatabaseSync(join(app.dataDir, 'state.sqlite'))
    try { db.exec('UPDATE host_leases SET expires_at = 0') } finally { db.close() }
    manual = await app.manual(old, 'manual', [{ op: 'updateNode', id: 'b', label: '技术复核' }])
  } finally { release.resolve() }
  const done = await task
  assert.deepEqual(done, manual)
  assert.equal(done.turns[1].model.errorCode, 'INTERRUPTED')
  assert.deepEqual(done.turns[1].edits, [])
  assert.equal(done.graph.nodes[0].label, '技术复核')
  assert.deepEqual(await app.send(old, 'pending', '更新名称'), manual)
  assert.equal(app.requests.length, 2)
})

test('a short spoken add stays on the chosen duplicate while an explicit path can override it', async t => {
  const app = await fixture(t, n => edit(n===2 ? branch('@selected') :
    n===3 ? {...branch('site-review'),branch:{id:'site-sign',label:'签字'}} : branch('site-review')))
  const initial = await app.manual(await app.session('newSession', {diagramType:'mindmap'}),'map',[map])
  const target = {id:'docs-review',revision:initial.revision}
  const first = await app.send(initial,'quick','加签字',target)
  assert.equal(first.graph.edges.find(e=>e.to==='sign').from,'docs-review')
  assert.equal(app.requests.length,2)
  const second = await app.send(first,'named','添加签字到现场的复核下',target)
  assert.equal(second.graph.edges.find(e=>e.to==='site-sign').from,'site-review')
  assert.equal(app.requests.length,3)
})

test('a legacy 60-topic map accepts a focused subtree, survives reopen and restores the exact tree on undo', async t => {
  const app = await fixture(t, () => edit({ op: 'addBranch', parentId: '@selected', branch: {
    id: 'writing', label: '写作', children: ['导入材料','提取风格','按风格写作'].map((label,i) => ({ id: 'child'+i, label })),
  } }))
  const root = { id:'root', label:'需求', children:Array.from({length:59}, (_,i)=>({ id:'n'+i, label:'分组'+i })) }
  const before = await app.manual(await app.session('newSession',{diagramType:'mindmap'}), 'build', [{op:'createMap',root}])
  const send = () => app.send(before, 'extend', '在这里补充写作需求', { id:'n4', revision:before.revision })
  const after = await send()
  assert.equal(after.graph.nodes.length,64)
  assert.equal(after.graph.edges.find(e=>e.to==='writing').from,'n4')
  assert.equal(after.revision,before.revision+1)
  assert.deepEqual(after.mindBranches, before.mindBranches)
  assert.match(app.requests[0].prompt,/已有 60 个主题，剩余 440/)
  assert.doesNotMatch(app.requests[0].prompt,/最多60个主题/)
  await app.restart()
  assert.deepEqual((await send()).graph,after.graph)
  assert.equal(app.requests.length,1)
  const restored = await app.session('undoMindTurn', {sessionId:after.id, requestId:'undo',turnId:'extend',expectedRevision:after.revision})
  assert.deepEqual(restored.graph,before.graph)
})

test('capacity is not retried, does not leak labels to diagnostics and leaves the whole turn unapplied', async t => {
  const ops = [{ op:'renameTopic', id:'n0', label:'不写入' }, branch('root')]
  const app = await fixture(t, () => edit(...ops))
  const root = {id:'root',label:'资料',children:Array.from({length:499},(_,i)=>({id:'n'+i,label:'业务内容'+i}))}
  const before = await app.manual(await app.session('newSession',{diagramType:'mindmap'}),'build',[{op:'createMap',root}])
  const after = await app.send(before,'overflow','新增签字')
  assert.deepEqual(after.graph,before.graph)
  assert.equal(after.revision,before.revision)
  assert.equal(after.undoableTurnId,before.undoableTurnId)
  assert.match(after.turns.at(-1).reply,/500 个主题/)
  await app.checkReport(after,undefined,'MIND_TOPIC_LIMIT')
  const content = await app.log(after,'diagnostics')
  assert.doesNotMatch(content,/业务内容|不写入/)
  const d = JSON.parse(content).session
  assert.deepEqual([d.diagramType,d.nodeCount,d.edgeCount,d.nodeLimit,d.edgeLimit],['mindmap',500,499,500,499])
  await assert.rejects(app.manual(after,'manual',ops),{code:'MIND_TOPIC_LIMIT'})
  assert.equal(app.requests.length,1)
  const revised = await app.manual(after,'rename',[ops[0]])
  assert.equal(revised.graph.nodes[1].label,'不写入')
})

test('flow limits stay independent and stop retries without truncating either nodes or edges', async t => {
  const app = await fixture(t, n => edit({op:'replaceGraph', graph:{
    title:'测试',nodes:Array.from({length:n===1?61:2},(_,i)=>node('n'+i,'测试').node),
    edges:n===1?[]:Array.from({length:121},(_,i)=>link('n0','n1',String(i)).edge),
  }}))
  for (const code of ['FLOW_NODE_LIMIT','FLOW_EDGE_LIMIT']) {
    const s=await app.send(app.initial,code,'开始')
    await app.checkReport(s,undefined,code)
    assert.equal(s.revision,0)
  }
  assert.equal(app.requests.length,2)
})

test('a mass edit that exceeds the per-turn budget reports the correct limit, without another call', async t=>{
  const app = await fixture(t,()=>edit(...Array.from({length:121},(_,i)=>({op:'renameTopic',id:'docs',label:'资料'+i}))))
  const s=await app.manual(await app.session('newSession',{diagramType:'mindmap'}),'initial',[map])
  const after=await app.send(s,'too-many','批量改名')
  assert.equal(after.revision,s.revision)
  assert.match(after.turns.at(-1).reply,/120 项脑图操作/)
  await app.checkReport(after,undefined,'MIND_OPERATION_LIMIT')
  assert.equal(app.requests.length,1)
})
