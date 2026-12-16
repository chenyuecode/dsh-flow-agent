import assert from 'node:assert/strict'
import test from 'node:test'
import { emptyGraph, GraphEditError } from '../agent-plugin/shared/graph.mjs'
import { mindTree } from '../agent-plugin/shared/mind-tree.mjs'
import { applyMindOperations } from '../agent-plugin/server/mind-map.mjs'
import { renderMindMap } from '../agent-plugin/client/diagram/mind-map.mjs'
import { diagramSvg } from '../agent-plugin/client/diagram/render.mjs'

const topic = (id, label, children = []) => ({ id, label, children })
const source = topic('meeting', '项目交底', [
  topic('people', '人员', [topic('reviewer', '复核人')]),
  topic('docs', '资料', [topic('plan', '施工图'), topic('record', '交底记录', [topic('signed', '签字版')])]),
  topic('site', '现场准备'),
])
const create = root => applyMindOperations(emptyGraph(), [{ op: 'createMap', root }])

test('mind-map branch edits preserve descendants, sibling order, names and the original tree', () => {
  const original = create(source)
  const next = applyMindOperations(original, [
    { op: 'addBranch', parentId: 'site', branch: topic('check', '清单') },
    { op: 'moveBranch', id: 'record', parentId: 'site', beforeId: 'check' },
    { op: 'renameTopic', id: 'docs', label: '技术资料' },
    { op: 'renameTopic', id: 'meeting', label: '工艺交底' },
    { op: 'removeBranch', id: 'people' },
  ])
  assert.equal(next.title, '工艺交底')
  assert.deepEqual(mindTree(next), topic('meeting', '工艺交底', [
    topic('docs', '技术资料', [topic('plan', '施工图')]),
    topic('site', '现场准备', [topic('record', '交底记录', [topic('signed', '签字版')]), topic('check', '清单')]),
  ]))
  assert.deepEqual(mindTree(original), source)
})

test('invalid targets, duplicates, cycles, root deletion and unsupported graph edits reject the whole batch', () => {
  const graph = create(source)
  const invalid = [
    { op: 'addBranch', parentId: 'site', branch: topic('docs', '重复编号') },
    { op: 'moveBranch', id: 'docs', parentId: 'record' },
    { op: 'moveBranch', id: 'docs', parentId: 'missing' },
    { op: 'moveBranch', id: 'docs', parentId: 'site', beforeId: 'reviewer' },
    { op: 'removeBranch', id: 'meeting' },
    { op: 'addEdge', edge: { from: 'docs', to: 'site' } },
    { op: 'createMap', root: topic('x', '重建') },
  ]
  for (const op of invalid) {
    assert.throws(() => applyMindOperations(graph, [{ op: 'renameTopic', id: 'site', label: '候选' }, op]), GraphEditError)
    assert.deepEqual(mindTree(graph), source)
  }
})

test('mind maps grow beyond both flow limits, including folded branches and deep additions', () => {
  const wide = count => topic('r', '主题', Array.from({ length: count }, (_, i) => topic('n'+i, '同名主题')))
  assert.equal(create(wide(59)).nodes.length, 60)
  assert.equal(create(wide(60)).nodes.length, 61)
  const full = create(wide(499))
  assert.equal(full.edges.length, 499)
  assert.equal(renderMindMap(full).geometry.nodes.length, 500)
  assert.throws(() => create(wide(500)), { code: 'MIND_TOPIC_LIMIT' })
  const batch = [
    { op: 'renameTopic', id: 'n0', label: '不应保存' },
    { op: 'addBranch', parentId: 'n1', branch: topic('new', '下级', [topic('deep', '更深')]) },
  ]
  const partial = create(wide(498))
  assert.throws(() => applyMindOperations(partial, batch), { code: 'MIND_TOPIC_LIMIT' })
  assert.deepEqual(partial, create(wide(498)))
  const revised = applyMindOperations(full, [
    { op: 'removeBranch', id: 'n2' },
    { op: 'addBranch', parentId: 'n1', branch: topic('new', '新增') },
  ])
  assert.equal(revised.nodes.length, 500)
  assert.equal(renderMindMap(revised, undefined, new Set(['n1'])).geometry.nodes.length, 499)
  assert.throws(() => applyMindOperations(revised, [{ op: 'addBranch', parentId: 'n1', branch: topic('extra', '新增') }]), {code:'MIND_TOPIC_LIMIT'})
})

test('two-sided layout, folding, wrapping and searchable SVG preserve the complete export', () => {
  const graph = create(source)
  const full = renderMindMap(graph)
  const collapsed = renderMindMap(graph, undefined, new Set(['docs']))
  assert.equal(full.geometry.nodes.length, 8)
  assert.equal(collapsed.geometry.nodes.length, 5)
  assert.ok(full.geometry.nodes.some(n => n.direction === 'left'))
  assert.ok(full.geometry.nodes.some(n => n.depth > 0 && n.direction === 'right'))
  const paper = diagramSvg(full.geometry, graph.title, { nativePdf: true, white: true })
  assert.match(paper, /签字版<\/text>/)
  assert.match(paper, /font-family="STHeiti"/)
  assert.doesNotMatch(paper, /foreignObject|<image\b/)
  const unsafeLabel = '图纸 <G> & "审核"'
  const wrapped = renderMindMap(create(topic('id', unsafeLabel, [topic('child', '一个需要自动换行的中文主题'.repeat(5))])))
  assert.ok(wrapped.geometry.nodes[1].lines.length > 1)
  assert.match(wrapped.svg, /&lt;G&gt; &amp;/)
  assert.doesNotMatch(wrapped.svg, /<G>/)
})
