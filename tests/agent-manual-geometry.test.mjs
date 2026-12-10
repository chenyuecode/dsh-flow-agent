import assert from 'node:assert/strict'
import test from 'node:test'
import * as flow from '../agent-plugin/client/diagram/flow.mjs'
import { auditEndpoints, auditGeometry } from './fixtures/geometry-audit.mjs'
import { bookmarkGiveaway, branches, denseWorkflow, parallelWorkflow, selfLoop } from './fixtures/graph-cases.mjs'

const center = (diagram, id) => {
  const { cx: x, cy: y } = diagram.geometry.nodes.find((node) => node.id === id)
  return { x, y }
}

test('赠发示例在自动与手调布局中均将不足支线和补购节点分别着色，并保留归档语义', () => {
  const original = structuredClone(bookmarkGiveaway)
  for (const positions of [{}, { replenish: { x: 427, y: 580 } }]) {
    const { geometry, svg } = flow.renderFlow(bookmarkGiveaway, undefined, positions)
    const route = (from, to) => geometry.edges.find(e => e.from === from && e.to === to)
    const supply = route('availability', 'replenish')
    assert.deepEqual([supply.semanticKind, supply.color, supply.label.color, supply.style],
      ['exception', '#FFBC68', '#FFBC68', 'solid'])
    const node = geometry.nodes.find(n => n.id === 'replenish')
    assert.deepEqual([node.fill, node.stroke], ['#0D3056', '#6288AB'])
    assert.equal(route('availability', 'reserve').color, '#65CBFF')
    const reject = route('verify', 'amend')
    assert.deepEqual([reject.color, reject.label.color, reject.style], ['#FF8A79', '#FF9989', 'solid'])
    assert.equal(route('amend','verify').style, 'dashed')
    assert.match(svg, /class="fc-edge-item" data-from="availability" data-to="replenish"[^>]*><path[^>]+stroke="#FFBC68"[^>]*\/><path[^>]+fill="#FFBC68"/)
    assert.match(svg, /fill="#FFBC68"><tspan[^>]*>不足<\/tspan>/)
  }
  assert.deepEqual(bookmarkGiveaway, original)
})

test('其他节点名的补充分支可着色，明确驳回、未定含义和混合入口保留例外样式', () => {
  const draw = (label, target = '补交证明', extra = []) => flow.renderFlow({
    title: '资料办理',
    nodes: [{ id:'check',label:'资料是否齐全',kind:'decision' },{ id:'proof',label:target,kind:'step',tone:'exception' }],
    edges: [{ from:'check',to:'proof',kind:'exception',label }, ...extra],
  }).geometry
  assert.equal(draw('否').edges[0].color, '#FFBC68')
  assert.equal(draw('资料缺失').edges[0].color, '#FFBC68')
  assert.equal(draw('审批不通过，需要补交证明').edges[0].color, '#FF8A79')
  assert.equal(draw('不足', '终止采购').nodes[1].fill, '#482E39')
  assert.equal(draw('其他情况').edges[0].color, '#FF8A79')
  const mixed = draw('不足', '补交证明', [{ from:'check',to:'proof',kind:'exception',label:'驳回' }])
  assert.equal(mixed.nodes[1].fill, '#482E39')
})

function assertDrawing({ geometry, svg }, graph) {
  assert.deepEqual(geometry.nodes.map(({ id }) => id), graph.nodes.map(({ id }) => id))
  assert.deepEqual(auditEndpoints(geometry), [])
  const { crossing, ...interference } = auditGeometry(geometry)
  assert.deepEqual(interference, { overlap: [], touch: [], node: [], label: [] })
  const leaders = geometry.edges.flatMap(({ label }, index) => label?.leader
    ? [{ from: `leader-${index}`, to: `leader-${index}`, points: label.leader.points }]
    : [])
  assert.deepEqual(auditGeometry({ ...geometry, edges: leaders }).node, [])
  for (const { point, indices } of crossing) {
    const gaps = indices.flatMap((index) => geometry.edges[index].gaps)
    assert.equal(gaps.filter(({ x, y, radius }) => Math.hypot(x - point.x, y - point.y) < 0.01 && radius > 0).length, 1)
  }
  const simplifyLabel = (value) => value.replace(/\s/g, '')
  assert.deepEqual(geometry.edges.map(({ from, to, semanticKind, label }) => [from, to, semanticKind, simplifyLabel(label?.lines.join('') ?? '')]),
    graph.edges.map(({ from, to, kind, label }) => [from, to, kind, simplifyLabel(label)]))
  const bound = geometry.viewBox
  const inBounds = ({ x, y }) => x >= bound.x && x <= bound.x + bound.width && y >= bound.y && y <= bound.y + bound.height
  const boxes = [...geometry.nodes, ...geometry.edges.map(({ label }) => label).filter(Boolean)]
  for (const { x, y, w, h } of boxes) {
    assert.ok(inBounds({ x, y }) && inBounds({ x: x + w, y: y + h }))
  }
  const paths = [...svg.matchAll(/class="fc-edge" d="([^"]+)"/g)]
  assert.equal(paths.length, graph.edges.length)
  for (const [index, { points, label, gaps, arrow, color, style, semanticKind, endAngle }] of geometry.edges.entries()) {
    assert.equal(arrow, 'end')
    if (semanticKind === 'exception') assert.ok(['#FFBC68', '#FF8A79'].includes(color))
    else assert.equal(color, semanticKind === 'normal' ? '#65CBFF' : '#FF8A79')
    assert.equal(style, semanticKind === 'return' ? 'dashed' : 'solid')
    assert.ok(points.every(inBounds) && (label?.leader?.points ?? []).every(inBounds))
    if (gaps.length) assert.match(paths[index][1], /M .*M /)
    const last = points.at(-1)
    const prior = points.at(-2)
    assert.equal(endAngle, Math.atan2(last.y - prior.y, last.x - prior.x))
  }
  return crossing.length
}

test('the giveaway is rerouted after dragging its replenishment or stocktake step', () => {
  const original = structuredClone(bookmarkGiveaway)
  const automatic = flow.renderFlow(bookmarkGiveaway)
  for (const [nodeId, position] of [
    ['replenish', { x: 460.25, y: 76.5 }],
    ['replenish', { x: -165, y: 414 }],
    ['stocktake', { x: 295, y: -105 }],
    ['stocktake', { x: -165.5, y: 234.25 }],
  ]) {
    const chart = flow.renderFlow(bookmarkGiveaway, undefined, { [nodeId]: position })
    assert.deepEqual(center(chart, nodeId), position)
    assertDrawing(chart, bookmarkGiveaway)
    assert.notDeepEqual(chart.geometry.viewBox, automatic.geometry.viewBox)
    for (const edge of chart.geometry.edges.filter(({ from, to }) => from === nodeId || to === nodeId)) {
      const prior = automatic.geometry.edges.find(({ from, to }) => from === edge.from && to === edge.to)
      assert.notDeepEqual(edge.points, prior.points)
    }
  }
  assert.deepEqual(bookmarkGiveaway, original)
})

test('edits, same-name nodes and graph reorder keep the saved ID anchored as an automatic node yields', () => {
  const graph = structuredClone(bookmarkGiveaway)
  graph.nodes.splice(1, 0, { id: 'new', kind: 'step', label: '采购' })
  graph.nodes.find(({ id }) => id === 'replenish').label = '采购'
  graph.edges[0].to = 'new'
  graph.edges.push({ from: 'new', to: 'intake', kind: 'normal', label: '交接' })
  graph.nodes.reverse()
  graph.edges.reverse()
  const before = structuredClone(graph)
  const automatic = flow.renderFlow(graph)
  const locked = center(automatic, 'new')
  const chart = flow.renderFlow(graph, undefined, { replenish: locked })
  assert.deepEqual(center(chart, 'replenish'), locked)
  assert.notDeepEqual(center(chart, 'new'), locked)
  const { nodes } = chart.geometry
  assert.equal(flow.canPlaceNode(nodes, 'new', center(chart, 'new')), true)
  assert.equal(flow.canPlaceNode(nodes, 'new', locked), false)
  assertDrawing(chart, graph)
  assert.deepEqual(graph, before)
})

test('two saved nodes made wider or taller by text stay separated and keep the nearest free location', () => {
  const graph = { title: '保存锚点', edges: [], nodes: [
    { id: 'a', label: '短文本', kind: 'step' }, { id: 'b', label: '短文本', kind: 'step' },
  ] }
  const positions = { a: { x: -173, y: 0 }, b: { x: -173, y: 90 } }
  const prior = flow.renderFlow(graph, undefined, positions)
  assert.deepEqual(center(prior, 'a'), positions.a)
  assert.deepEqual(center(prior, 'b'), positions.b)
  graph.nodes[0].label = '第一行是名称\n第二行是说明\n第三行是详细信息\n第四行是备注'
  const chart = flow.renderFlow(graph, undefined, positions)
  assert.deepEqual(center(chart, 'a'), positions.a)
  assert.equal(center(chart, 'b').x, positions.b.x)
  assert.ok(center(chart, 'b').y > positions.b.y && center(chart, 'b').y < positions.b.y + 75)
  assert.equal(flow.canPlaceNode(chart.geometry.nodes, 'b', center(chart, 'b')), true)
  graph.nodes.reverse()
  assert.deepEqual(center(flow.renderFlow(graph, undefined, positions), 'b'), center(chart, 'b'))
})

test('drop validation uses the same world coordinates as rendering and reserves space between nodes', () => {
  const chart = flow.renderFlow(bookmarkGiveaway)
  const { nodes } = chart.geometry
  const pack = nodes.find(({ id }) => id === 'pack')
  const replenish = nodes.find(({ id }) => id === 'replenish')
  const besidePack = pack.x + pack.w + replenish.w / 2
  assert.equal(typeof flow.canPlaceNode, 'function')
  assert.equal(flow.canPlaceNode(nodes, 'replenish', { x: besidePack + 1, y: pack.cy }), false)
  assert.equal(flow.canPlaceNode(nodes, 'replenish', { x: besidePack + 32, y: pack.cy }), true)
  assert.equal(flow.canPlaceNode(nodes, 'replenish', { x: -250.5, y: -350.25 }), true)
  for (const position of [{ x: NaN, y: 0 }, { x: 0, y: Infinity }, { x: Number.MAX_VALUE, y: 1 }, null]) {
    assert.equal(flow.canPlaceNode(nodes, 'replenish', position), false)
    assert.equal(flow.renderFlow(bookmarkGiveaway, undefined, { replenish: position }).svg, chart.svg)
  }
  assert.equal(flow.canPlaceNode(nodes, 'removed', { x: 0, y: 0 }), false)
  assert.equal(flow.renderFlow(bookmarkGiveaway, undefined, { removed: { x: 0, y: 0 } }).svg, chart.svg)
})

test('manual returns, self-loops and fan-in keep their direction and separate (or disambiguated) strokes', () => {
  const loop = flow.renderFlow(selfLoop, undefined, { review: { x: -170, y: 500.25 } })
  assert.deepEqual(center(loop, 'review'), { x: -170, y: 500.25 })
  assertDrawing(loop, selfLoop)
  const returnToSelf = loop.geometry.edges.find(({ from, to }) => from === to)
  assert.notDeepEqual(returnToSelf.points[0], returnToSelf.points.at(-1))

  const positions = { join: { x: -240, y: 80 }, reviewAgain: { x: 460, y: -110 } }
  const merge = flow.renderFlow(branches, undefined, positions)
  assert.deepEqual(center(merge, 'join'), positions.join)
  assert.deepEqual(center(merge, 'reviewAgain'), positions.reviewAgain)
  assertDrawing(merge, branches)
})

test('a moved node stays anchored at the 60-node, 120-edge limit', (context) => {
  const graph = denseWorkflow()
  const position = { x: 286, y: 2750.75 }
  const start = performance.now()
  const chart = flow.renderFlow(graph, undefined, { node30: position })
  const elapsed = performance.now() - start
  assert.deepEqual(center(chart, 'node30'), position)
  assertDrawing(chart, graph)
  assert.ok(elapsed < 5000)
  assert.equal(flow.renderFlow(graph, undefined, { node30: position }).svg, chart.svg)
  context.diagnostic(`Moved node with 60 nodes and 120 edges in ${elapsed.toFixed(1)} ms`)
})

test('moving either end of a dense group of independent arrows preserves all conditions', (context) => {
  for (const [size, position] of [[60, { x: -860.5, y: 25 }], [120, { x: 470, y: 850 }],
    [120, { x: 515, y: -850 }]]) {
    const graph = parallelWorkflow(size)
    const start = performance.now()
    const chart = flow.renderFlow(graph, undefined, { target: position })
    const elapsed = performance.now() - start
    assert.deepEqual(center(chart, 'target'), position)
    assertDrawing(chart, graph)
    assert.ok(elapsed < 5000)
    context.diagnostic(`Moved target with ${size} parallel arrows in ${elapsed.toFixed(1)} ms`)
  }
})

test('parallel connections stay independent at the minimum legal gap between two steps', () => {
  const graph = parallelWorkflow(120)
  graph.nodes[0].kind = 'step'
  const { geometry } = flow.renderFlow(graph)
  const source = geometry.nodes[0]
  const target = geometry.nodes[1]
  for (const position of [
    { x: source.cx, y: source.y + source.h + target.h / 2 + 26 },
    { x: source.x + source.w + target.w / 2 + 26, y: source.cy },
    { x: source.x + source.w + target.w / 2 + 26, y: source.cy - 225 },
  ]) {
    assert.equal(flow.canPlaceNode(geometry.nodes, 'target', position), true)
    const chart = flow.renderFlow(graph, undefined, { target: position })
    assert.deepEqual(center(chart, 'target'), position)
    assertDrawing(chart, graph)
  }
})
