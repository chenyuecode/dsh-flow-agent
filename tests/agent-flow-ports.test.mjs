import assert from 'node:assert/strict'
import test from 'node:test'
import { renderFlow } from '../agent-plugin/client/diagram/flow.mjs'
import { routeFixedEdges } from '../agent-plugin/client/diagram/router.mjs'
import { routeEndpoint } from '../agent-plugin/client/magnetic.mjs'
import { auditEndpoints, auditGeometry } from './fixtures/geometry-audit.mjs'
import { step, connection, parallelWorkflow } from './fixtures/graph-cases.mjs'

const sides = { right: [1, 0], left: [-1, 0], top: [0, -1], bottom: [0, 1] }
const pair = {
  title: '复核',
  nodes: [step('a', '收到资料'), step('b', '是否齐全', 'decision')],
  edges: [connection('a', 'b')],
}

function assertPort(node, terminal, outside, side) {
  const [x, y] = sides[side]
  assert.deepEqual(terminal, { x: node.cx + x * node.w / 2, y: node.cy + y * node.h / 2 }, node.id + ' ' + side)
  if (x) assert.equal(outside.y, terminal.y)
  else assert.equal(outside.x, terminal.x)
  assert.ok((outside.x - terminal.x) * x + (outside.y - terminal.y) * y > 0)
}

function assertPorts(geometry, index, fromSide, toSide) {
  const { from, to, points } = geometry.edges[index]
  assert.deepEqual(routeEndpoint(points,'from'), { spot:points[0], side:fromSide })
  assert.deepEqual(routeEndpoint(points,'to'), { spot:points.at(-1), side:toSide })
  assertPort(geometry.nodes.find(node => node.id === from), points[0], points[1], fromSide)
  assertPort(geometry.nodes.find(node => node.id === to), points.at(-1), points.at(-2), toSide)
}

function assertClear(geometry) {
  assert.deepEqual(auditEndpoints(geometry), [])
  const { crossing, ...contacts } = auditGeometry(geometry)
  assert.deepEqual(contacts, { node: [], label: [], overlap: [], touch: [] })
  for (const { indices, point } of crossing) {
    const marks = indices.flatMap(index => geometry.edges[index].gaps)
    assert.equal(marks.filter(gap => Math.hypot(gap.x - point.x, gap.y - point.y) < .01).length, 1)
  }
}

test('automatic and moved nodes use the facing midpoints, including the four diamond tips', () => {
  assertPorts(renderFlow(pair).geometry, 0, 'bottom', 'top')
  for (const [fromSide, toSide] of [['right', 'left'], ['left', 'right'], ['top', 'bottom'], ['bottom', 'top']]) {
    for (const nodes of [pair.nodes, pair.nodes.map(n => ({ ...n, kind: n.kind === 'step' ? 'decision' : 'step' }))]) {
      const [x, y] = sides[fromSide]
      const a = { x: -22.25, y: 83.5 }
      const baseline = renderFlow({ ...pair, nodes }).geometry.nodes
      const span = 26 + baseline.reduce((n, node) => n + (x ? node.w : node.h) / 2, 0)
      const b = { x: a.x + span * x, y: a.y + span * y }
      const { geometry } = renderFlow({ ...pair, nodes }, undefined, { a, b })
      assertPorts(geometry, 0, fromSide, toSide)
      assert.equal(geometry.edges[0].points.length, 2)
      assertClear(geometry)
    }
  }
})

test('all 16 explicit port pairs stay on their sides when moved, including outward detours', () => {
  const original = structuredClone(pair)
  for (const fromSide of Object.keys(sides)) {
    for (const toSide of Object.keys(sides)) {
      const pins = [{ ...pair.edges[0], fromSide, toSide }]
      for (const positions of [{}, { a: { x: 400, y: 127.5 }, b: { x: -32.5, y: -90 } }]) {
        const { geometry } = renderFlow(pair, undefined, positions, pins)
        assertPorts(geometry, 0, fromSide, toSide)
        assertClear(geometry)
      }
    }
  }
  assert.deepEqual(pair, original)
})

test('a legacy split and displaced destination still use the available side centers', () => {
  const graph = { ...pair, nodes: [...pair.nodes, step('c', '通过'), step('d', '补资料')],
    edges: [pair.edges[0], connection('b', 'c', '是'), connection('b', 'd', '否', 'exception')] }
  const original = renderFlow(graph).geometry
  assertPorts(original, 1, 'bottom', 'top')
  assertPorts(original, 2, 'right', 'top')
  assertClear(original)
  const moved = renderFlow(graph, undefined, { d: { x: -200, y: 235 } }).geometry
  assertPorts(moved, 2, 'left', 'right')
  assertClear(moved)
})

test('a pinned connection wins its midpoint, bypasses a blocker and leaves other arrows distinct', () => {
  const graph = { ...pair, nodes: [...pair.nodes, step('obstacle', '阻挡'), step('c', '补资料')],
    edges: [pair.edges[0], connection('a', 'c', '不足', 'exception'), connection('a', 'b', '补齐')] }
  const positions = { a: { x: 0, y: 0 }, obstacle: { x: 210, y: 0 }, b: { x: 440, y: 0 }, c: { x: 320, y: -180 } }
  const pins = [graph.edges[2], graph.edges[1]].map(edge => ({ ...edge, fromSide: 'right', toSide: 'left' }))
  const before = structuredClone(pins)
  const { geometry } = renderFlow(graph, undefined, positions, pins)
  assertPorts(geometry, 2, 'right', 'left')
  assert.ok(geometry.edges[2].points.length > 2)
  assert.equal(new Set(geometry.edges.map(edge => JSON.stringify(edge.points[0]))).size, 3)
  assertClear(geometry)
  assert.deepEqual(pins, before)
})

test('stale side records never change an unrelated condition, endpoint or kind', () => {
  const pins = ['from', 'to', 'label', 'kind'].map(field =>
    ({ ...pair.edges[0], [field]: field === 'kind' ? 'return' : 'other', fromSide: 'left', toSide: 'right' }))
  pins.push({ ...pair.edges[0], fromSide: 'constructor', toSide: 'top' })
  assert.equal(renderFlow(pair, undefined, {}, pins).svg, renderFlow(pair).svg)
})

test('specified return and self-loop directions survive reordering of the graph', () => {
  const back = connection('b', 'a', '补齐', 'return')
  const loop = connection('b', 'b', '复查', 'return')
  const pins = [{ ...back, fromSide: 'right', toSide: 'right' }, { ...loop, fromSide: 'bottom', toSide: 'left' }]
  for (const edges of [[pair.edges[0], back, loop], [loop, back, pair.edges[0]]]) {
    const { geometry } = renderFlow({ ...pair, edges }, undefined, {}, pins)
    assertPorts(geometry, edges.indexOf(back), 'right', 'right')
    assertPorts(geometry, edges.indexOf(loop), 'bottom', 'left')
    assertClear(geometry)
  }
})

test('a full bundle of competing edge requests does not merge paths or cut through labels', () => {
  const graph = parallelWorkflow(120)
  const pins = graph.edges.map(edge => ({ ...edge, fromSide: 'right', toSide: 'left' }))
  const { geometry } = renderFlow(graph, undefined, { target: { x: 515, y: -850 } }, pins)
  assertPorts(geometry, 0, 'right', 'left')
  assert.equal(new Set(geometry.edges.map(e => JSON.stringify(e.points[0]))).size, 120)
  assertClear(geometry)
})

test('shared anchors allow two branches to start at one midpoint while bypassing a close sibling', () => {
  const nodes = [['a', 0, 0], ['b', 128, 0], ['c', 256, 0]].map(([id, cx, cy]) =>
    ({ id, cx, cy, w: 100, h: 60, x: cx - 50, y: cy - 30 }))
  const edges = ['b', 'c'].map(to => ({ from: 'a', to, fromSide: 'right', toSide: 'left' }))
  const routes = routeFixedEdges(nodes, edges)
  const geometry = { nodes, edges: edges.map((edge, i) => ({ ...edge, points: routes[i].points })) }
  assertPorts(geometry, 0, 'right', 'left')
  assertPorts(geometry, 1, 'right', 'left')
  assert.deepEqual(auditGeometry(geometry).node, [])
})
