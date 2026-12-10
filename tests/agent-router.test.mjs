import assert from 'node:assert/strict'
import test from 'node:test'
import { renderFlow } from '../agent-plugin/client/diagram/flow.mjs'

const step = (id, label = id) => ({ id, label, kind: 'step' })
const decision = (id) => ({ ...step(id, '选择办理方式'), kind: 'decision' })
const edge = (from, to, kind = 'normal', label = '') => ({ from, to, kind, label })

function segments(points) {
  return points.slice(1).map((end, index) => {
    const start = points[index]
    const horizontal = start.y === end.y
    return horizontal
      ? { horizontal, lane: start.y, low: Math.min(start.x, end.x), high: Math.max(start.x, end.x) }
      : { horizontal, lane: start.x, low: Math.min(start.y, end.y), high: Math.max(start.y, end.y) }
  })
}

function collisions(edges) {
  const results = []
  for (const [index, first] of edges.entries()) {
    for (const second of edges.slice(index + 1)) {
      for (const a of segments(first.points)) {
        for (const b of segments(second.points)) {
          const names = [first.from + '→' + first.to, second.from + '→' + second.to]
          if (a.horizontal === b.horizontal) {
            if (a.lane === b.lane && Math.min(a.high, b.high) > Math.max(a.low, b.low)) results.push({ names, overlap: true })
          } else {
            const [horizontal, vertical] = a.horizontal ? [a, b] : [b, a]
            if (vertical.lane > horizontal.low && vertical.lane < horizontal.high
              && horizontal.lane > vertical.low && horizontal.lane < vertical.high) {
              results.push({ names, x: vertical.lane, y: horizontal.lane })
            }
          }
        }
      }
    }
  }
  return results
}

test('an unobstructed main path stays in its column across the longer branch of a split', () => {
  const graph = {
    title: '社区讲座入场',
    nodes: [decision('entry'), step('pass', '扫描预约码'), step('desk', '登记姓名'),
      step('ticket', '领取座号'), step('welcome', '领取贴纸'), step('seated', '入座')],
    edges: [edge('entry', 'pass', 'normal', '已预约'), edge('entry', 'desk', 'exception', '现场报名'),
      edge('desk', 'ticket'), edge('pass', 'welcome', 'normal', '验证完成'),
      edge('ticket', 'welcome', 'normal', '登记完成'), edge('welcome', 'seated')],
  }
  const { geometry } = renderFlow(graph)
  const main = geometry.edges.find(({ from }) => from === 'pass')
  const collisionsFound = collisions(geometry.edges)
  assert.deepEqual(collisionsFound, [])
  assert.equal(main.points.length, 2)
  assert.equal(main.points[0].x, main.points[1].x)
})

test('parallel paths and arrows use separate ports', () => {
  const graph = {
    title: '并行',
    nodes: [step('x'), step('y')],
    edges: [
      edge('x', 'y', 'normal', '甲'), edge('x', 'y', 'normal', '乙'),
      edge('x', 'y', 'exception', '丙'), edge('x', 'y', 'exception', '丁'),
    ],
  }
  const { geometry } = renderFlow(graph)
  for (const endpoint of [0, -1]) {
    const ports = geometry.edges.map(({ points }) => points.at(endpoint))
    assert.equal(new Set(ports.map(({ x, y }) => `${x},${y}`)).size, ports.length)
  }
  assert.deepEqual(collisions(geometry.edges), [])
})

test('a same-node return leaves and enters separately without crossing the outgoing route', () => {
  const graph = {
    title: '重审',
    nodes: [decision('gate'), step('pass'), step('correction')],
    edges: [
      edge('gate', 'pass', 'normal', '通过'), edge('gate', 'correction', 'exception', '修改'),
      edge('gate', 'gate', 'return', '继续审核'), edge('correction', 'gate', 'return', '重审'),
    ],
  }
  const { geometry } = renderFlow(graph)
  const loop = geometry.edges[2]
  assert.notDeepEqual(loop.points[0], loop.points.at(-1))
  assert.ok(loop.points.length >= 4)
  assert.deepEqual(collisions(geometry.edges), [])
})

test('six decisions fan out to separate steps and merge without crossovers', () => {
  const nodes = [decision('options'), step('complete', '汇总')]
  const edges = []
  for (let index = 0; index < 6; index += 1) {
    const id = `task-${index}`
    nodes.push(step(id, `子流程${index + 1}`))
    edges.push(edge('options', id, index === 0 ? 'normal' : 'exception', `类别${index + 1}`))
    edges.push(edge(id, 'complete'))
  }
  const { geometry } = renderFlow({ title: '分流再汇总', nodes, edges })
  assert.deepEqual(collisions(geometry.edges), [])
})
