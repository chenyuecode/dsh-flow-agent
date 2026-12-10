import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { auditEndpoints, auditGeometry } from './fixtures/geometry-audit.mjs'
import { bookmarkGiveaway, branches, denseWorkflow, nonPlanar, parallel, parallelWorkflow, selfLoop } from './fixtures/graph-cases.mjs'
import { validatedGraph } from '../agent-plugin/shared/graph.mjs'

const flowFile = process.env.SCENE_FLOW_AUDIT_FLOW
  ? pathToFileURL(process.env.SCENE_FLOW_AUDIT_FLOW)
  : new URL('../agent-plugin/client/diagram/flow.mjs', import.meta.url)
const { renderFlow } = await import(flowFile)

function assertTopology(geometry, graph) {
  const flatten = (lines) => lines?.join('').replace(/\s/g, '') ?? ''
  const normalize = (label) => label.replace(/\s/g, '')
  assert.deepEqual(geometry.nodes.map(({ id, lines }) => [id, flatten(lines)]).sort(),
    graph.nodes.map(({ id, label }) => [id, normalize(label)]).sort())
  assert.deepEqual(geometry.edges.map(({ from, to, semanticKind, label }) => [from, to, semanticKind, flatten(label?.lines)]).sort(),
    graph.edges.map(({ from, to, kind, label }) => [from, to, kind, normalize(label)]).sort())
  assert.deepEqual(auditEndpoints(geometry), [])
  for (const { points, arrow, endAngle } of geometry.edges) {
    assert.ok(points.length >= 2)
    assert.ok(points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)))
    assert.equal(arrow, 'end')
    const last = points.at(-1)
    const prior = points.at(-2)
    assert.equal(endAngle, Math.atan2(last.y - prior.y, last.x - prior.x))
  }
}

function assertClean(geometry) {
  const contacts = auditGeometry(geometry)
  assert.deepEqual(contacts, { crossing: [], overlap: [], touch: [], node: [], label: [] })
  assert.equal(geometry.edges.flatMap(({ gaps }) => gaps ?? []).length, 0)
}

function sameDrawing(graph, geometry, original) {
  const ids = new Map(graph.nodes.map(({ id }, index) => [id, original.nodes[index].id]))
  return {
    nodes: geometry.nodes.map(({ id, x, y, w, h }) => [ids.get(id), x, y, w, h]).sort(),
    edges: geometry.edges.map(({ from, to, semanticKind, points, gaps, crossingMarks, label }) => [
      ids.get(from), ids.get(to), semanticKind, label?.lines, points, gaps ?? [], crossingMarks ?? [], label?.x, label?.y, label?.leader,
    ]).sort(),
  }
}

test('独立几何检查区分交叉、折点误汇、重合、真实共用端口和菱形实际轮廓', () => {
  const path = (from, to, pairs, label) => ({ from, to, points: pairs.map(([x, y]) => ({ x, y })), label })
  const auditPair = (a, b) => auditGeometry({ nodes: [], edges: [a, b] })
  const a = path('a', 'shared', [[0, 0], [30, 0]])
  const cross = path('b', 'elsewhere', [[10, -10], [10, 10]])
  const touch = path('b', 'shared', [[10, -10], [10, 0], [20, 5]])
  const overlap = path('b', 'shared', [[40, 0], [20, 0]])
  const legal = path('b', 'shared', [[30, 15], [30, 0]])
  const erroneous = path('b', 'different', [[30, 15], [30, 0]])
  assert.equal(auditPair(a, cross).crossing.length, 1)
  assert.equal(auditPair(a, touch).touch.length, 1)
  assert.equal(auditPair(a, overlap).overlap.length, 1)
  assert.equal(auditPair(a, legal).touch.length, 0)
  assert.equal(auditPair(a, erroneous).touch.length, 1)
  const nodes = [{ id: 'decision', shape: 'diamond', x: 0, y: 0, w: 20, h: 20 }]
  const clear = path('a', 'b', [[-3, 1], [3, 1]])
  const through = path('a', 'b', [[-3, 10], [23, 10]])
  assert.equal(auditGeometry({ nodes, edges: [clear] }).node.length, 0)
  assert.equal(auditGeometry({ nodes, edges: [through] }).node.length, 1)
  const labelled = path('c', 'd', [[-3, -3], [2, -3]], { x: 5, y: 8, w: 7, h: 6, lines: ['遮挡'] })
  assert.equal(auditPair(through, labelled).label.length, 1)
})

test('书签赠发示例保留 12 个节点和 13 条有向边，所有路径和标签干净', () => {
  const { geometry } = renderFlow(validatedGraph(bookmarkGiveaway))
  assertTopology(geometry, bookmarkGiveaway)
  assertClean(geometry)
})

function redrawReversed(graph) {
  const ids = new Map(graph.nodes.map(({ id }, index) => [id, `replacement-${graph.nodes.length * 2 - index}`]))
  const equivalent = {
    ...graph,
    nodes: graph.nodes.map((node) => ({ ...node, id: ids.get(node.id) })),
    edges: graph.edges.map((edge) => ({ ...edge, from: ids.get(edge.from), to: ids.get(edge.to) })).reverse(),
  }
  const chart = renderFlow(validatedGraph(equivalent))
  assertTopology(chart.geometry, equivalent)
  return { equivalent, chart }
}

test('示例流程换节点编号和反转边的输入顺序，图形与条件显示不漂移', () => {
  const reference = sameDrawing(bookmarkGiveaway, renderFlow(bookmarkGiveaway).geometry, bookmarkGiveaway)
  const { equivalent, chart } = redrawReversed(bookmarkGiveaway)
  assertClean(chart.geometry)
  assert.deepEqual(sameDrawing(equivalent, chart.geometry, bookmarkGiveaway), reference)
})

test('同起点和终点的多条独立条件边不共线重合、不误汇', () => {
  const { geometry } = renderFlow(validatedGraph(parallel))
  assertTopology(geometry, parallel)
  assertClean(geometry)
})

test('三个不等长分支可独立扇出与扇入，保留异常分支与回退', () => {
  const { geometry } = renderFlow(validatedGraph(branches))
  assertTopology(geometry, branches)
  assertClean(geometry)
})

test('保留返回同一判断节点的自循环和有向箭头', () => {
  const { geometry } = renderFlow(validatedGraph(selfLoop))
  assertTopology(geometry, selfLoop)
  assertClean(geometry)
  const loop = geometry.edges.find(({ semanticKind }) => semanticKind === 'return')
  assert.ok(loop.points.length >= 4)
  assert.notDeepEqual(loop.points[0], loop.points.at(-1))
})

function assertCrossingsMarked({ geometry, svg }) {
  const { crossing, overlap, touch, node, label } = auditGeometry(geometry)
  assert.deepEqual({ overlap, touch, node, label }, { overlap: [], touch: [], node: [], label: [] })
  for (const { point, indices } of crossing) {
    const matches = indices.map((index) => geometry.edges[index].gaps?.filter(({ x, y, radius }) => {
      return Math.abs(point.x - x) < 0.01 && Math.abs(point.y - y) < 0.01 && radius > 0
    }) ?? [])
    assert.equal(matches.flat().length, 1, `交点未只断开一路 ${JSON.stringify({ point, indices, matches })}`)
  }
  const linkedPaths = [...svg.matchAll(/class="fc-edge" d="([^"]+)"/g)]
  assert.equal(linkedPaths.length, geometry.edges.length)
  for (const [index, [, d]] of linkedPaths.entries()) {
    if (geometry.edges[index].gaps?.length) assert.ok(d.match(/\bM /g).length > 1)
  }
  return crossing
}

test('非平面图的剩余交叉显式断开一路且保留另一路', () => {
  const chart = renderFlow(validatedGraph(nonPlanar))
  assertTopology(chart.geometry, nonPlanar)
  assert.ok(assertCrossingsMarked(chart).length > 0)
})

test('复杂流程换节点编号和反转边的输入顺序，端口、标签和断点稳定', () => {
  for (const graph of [parallel, branches, nonPlanar]) {
    const reference = sameDrawing(graph, renderFlow(graph).geometry, graph)
    const { equivalent, chart } = redrawReversed(graph)
    assertCrossingsMarked(chart)
    assert.deepEqual(sameDrawing(equivalent, chart.geometry, graph), reference, graph.title)
  }
})

test('60 节点与 120 边的容量上限完整且重复出图稳定', (context) => {
  const graph = validatedGraph(denseWorkflow())
  const started = performance.now()
  const first = renderFlow(graph)
  const firstElapsed = performance.now() - started
  const repeated = renderFlow(graph)
  const repeatedElapsed = performance.now() - started - firstElapsed
  context.diagnostic(`60 节点 / 120 边，首次 ${firstElapsed.toFixed(1)} ms，复绘 ${repeatedElapsed.toFixed(1)} ms`)
  assert.equal(first.geometry.nodes.length, 60)
  assert.equal(first.geometry.edges.length, 120)
  assertTopology(first.geometry, graph)
  const crossing = assertCrossingsMarked(first)
  context.diagnostic(`容量上限的密集用例存在 ${crossing.length} 个几何交点，每处都有可区分的断点`)
  assert.equal(repeated.svg, first.svg)
  assert.ok(firstElapsed < 5000 && repeatedElapsed < 5000, '容量上限下的单次出图应在 5 秒内完成')
})

test('两节点间同向 60 条和 120 条不同条件的旧数据仍可完整出图', (context) => {
  for (const size of [60, 120]) {
    const graph = validatedGraph(parallelWorkflow(size))
    const started = performance.now()
    const chart = renderFlow(graph)
    const elapsed = performance.now() - started
    assertTopology(chart.geometry, graph)
    const crossing = assertCrossingsMarked(chart)
    context.diagnostic(`两节点 / ${size} 条不同条件，出图 ${elapsed.toFixed(1)} ms，${crossing.length} 个标记断点的几何交点`)
    assert.ok(elapsed < 5000)
  }
})
