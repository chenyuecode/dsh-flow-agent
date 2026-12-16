import assert from 'node:assert/strict'
import test from 'node:test'
import { renderMindMap } from '../agent-plugin/client/diagram/mind-map.mjs'
import { diagramSvg, renderDiagram } from '../agent-plugin/client/diagram/render.mjs'
import { projectedSvg, projectionRatio } from '../agent-plugin/client/graph-canvas.mjs'

const link = (to, from = 'root') => ({ from, to, kind: 'normal', label: '' })
const tree = (...edges) => ({ title: '技术交底', edges,
  nodes: ['root', ...edges.map(e => e.to)].map(id => ({ id, label: id === 'root' ? '技术交底' : '复核', kind: 'step' })) })
const pair = tree(link('child'))
const render = (graph, positions, connections, folded) => renderMindMap(graph, undefined, folded, undefined, positions, connections)
const sides = ['top', 'bottom', 'left', 'right']
const ports = n => ({
  top: { x: n.cx, y: n.y }, bottom: { x: n.cx, y: n.y + n.h },
  left: { x: n.x, y: n.cy }, right: { x: n.x + n.w, y: n.cy },
})
const paths = svg => [...svg.matchAll(/<path [^>]* d="([^"]+)"/g)].map(match => match[1])

// Inspect the actual exported SVG commands, independently of the router.
function checkPath(path, { nodes, viewBox }) {
  const tokens = path.split(' ')
  const read = () => ({ x: Number(tokens.shift()), y: Number(tokens.shift()) })
  assert.equal(tokens.shift(), 'M')
  let a = read()
  while (tokens.length) {
    const command = tokens.shift()
    assert.ok(['L', 'Q', 'C'].includes(command))
    const b = read(), c = command === 'L' ? null : read(), d = command === 'C' ? read() : null
    for (let i = 0; i <= 100; i++) {
      const t = i / 100, s = 1 - t
      const value = key => d ? s**3 * a[key] + 3*s*s*t * b[key] + 3*s*t*t * c[key] + t**3 * d[key]
        : c ? s*s * a[key] + 2*s*t * b[key] + t*t * c[key] : s * a[key] + t * b[key]
      const x = value('x'), y = value('y')
      assert.ok(x > viewBox.x && x < viewBox.x + viewBox.width && y > viewBox.y && y < viewBox.y + viewBox.height, path)
      for (const node of nodes) {
        if (x > node.x + .01 && x < node.x + node.w - .01 && y > node.y + .01 && y < node.y + node.h - .01) {
          assert.fail(`${path} enters ${node.id} at ${x}, ${y}`)
        }
      }
    }
    a = d ?? c ?? b
  }
}

function checkChart({ geometry, svg }) {
  const lines = paths(svg)
  assert.equal(lines.length, geometry.nodes.length - 1)
  const byId = new Map(geometry.nodes.map(n => [n.id, n]))
  for (const [index, edge] of geometry.edges.entries()) {
    const { points, fromSide, toSide } = edge
    const start = ports(byId.get(edge.from))[fromSide], end = ports(byId.get(edge.to))[toSide]
    assert.deepEqual(points[0], start)
    assert.deepEqual(points.at(-1), end)
    for (const [side, tip, next] of [[fromSide, start, points[1]], [toSide, end, points.at(-2)]]) {
      const dx = Math.sign(next.x - tip.x), dy = Math.sign(next.y - tip.y)
      assert.deepEqual([dx, dy], { left: [-1,0], right: [1,0], top: [0,-1], bottom: [0,1] }[side])
    }
    checkPath(lines[index], geometry)
  }
}

test('automatic two-sided branches keep Markmap midpoint curves, including a large fan', () => {
  const graph = tree(...Array.from({ length: 59 }, (_, i) => link('topic' + i)))
  const chart = render(graph)
  const root = chart.geometry.nodes[0]
  assert.deepEqual(new Set(chart.geometry.edges.map(e => e.fromSide)), new Set(['left', 'right']))
  for (const [i, edge] of chart.geometry.edges.entries()) {
    const child = chart.geometry.nodes[i+1]
    const a = ports(root)[child.direction], b = ports(child)[child.direction === 'left' ? 'right' : 'left']
    const mid = (a.x + b.x) / 2
    assert.deepEqual(edge.points, [a, { x: mid, y: a.y }, { x: mid, y: b.y }, b])
  }
  checkChart(chart)
})

test('a legacy position override picks the nearest facing pair without changing unrelated branches', () => {
  const graph = tree(link('child'), link('fixed'))
  const before = render(graph)
  const root = before.geometry.nodes[0]
  for (const [x, y, fromSide, toSide] of [[0,210,'bottom','top'], [0,-210,'top','bottom'],
    [275,0,'right','left'], [-275,0,'left','right']]) {
    const chart = render(graph, { child: { x: root.cx+x, y: root.cy+y } })
    const [edge, fixed] = chart.geometry.edges
    assert.deepEqual([edge.fromSide, edge.toSide], [fromSide, toSide])
    assert.deepEqual(fixed, before.geometry.edges[1])
    checkChart(chart)
  }
})

test('all 16 manual combinations keep the exact requested midpoints and clear both boxes', () => {
  for (const fromSide of sides) for (const toSide of sides) {
    const pins = [{ ...pair.edges[0], fromSide, toSide }]
    for (const child of [{ x: 210, y: 0 }, { x: 0, y: -165 }, { x: -190, y: 107 }]) {
      const chart = render(pair, { root: { x: 0, y: 0 }, child }, pins)
      const [edge] = chart.geometry.edges
      assert.deepEqual([edge.fromSide, edge.toSide], [fromSide, toSide])
      checkChart(chart)
    }
  }
})

test('a shared port splits near its origin, avoids intermediate topics, and respects folding', () => {
  const graph = tree(link('far'), link('near'), link('nested', 'near'))
  const positions = { root: { x: 0, y: 0 }, near: { x: 150, y: 0 }, far: { x: 300, y: 0 }, nested: { x: 150, y: 130 } }
  const links = [{ ...graph.edges.at(-1), fromSide: 'left', toSide: 'left' }]
  const full = render(graph, positions, links)
  checkChart(full)
  const [far] = full.geometry.edges
  assert.ok(far.points[1].x - far.points[0].x <= 10)
  const folded = render(graph, positions, links, new Set(['near']))
  checkChart(folded)
  assert.deepEqual(folded.geometry.edges.map(e => e.to), ['far', 'near'])
  assert.equal(render(graph, positions, links, new Set(['root'])).geometry.edges.length, 0)
  assert.deepEqual(render(graph, positions, links), full)
})

test('paper, transparent and projected SVGs replay the same bends and include the outside arc', () => {
  const graph = tree(link('a'), link('b'))
  const connections = [
    { ...link('a'), fromSide: 'top', toSide: 'top' }, { ...link('b'), fromSide: 'right', toSide: 'left' },
  ]
  const chart = renderDiagram(graph, undefined, {}, 'mindmap', undefined, undefined, connections)
  checkChart(chart)
  assert.deepEqual(chart, render(graph, {}, connections))
  const { geometry } = chart
  const original = paths(chart.svg)
  assert.ok(original[0].includes(' C ') && original[1].includes(' Q '))
  assert.ok(geometry.viewBox.y < Math.min(...geometry.nodes.map(node => node.y)) - 24)
  for (const options of [{ white: true, nativePdf: true }, { white: true }, { white: false }]) {
    assert.deepEqual(paths(diagramSvg(geometry, '交底', options)), original)
  }
  const projection = paths(projectedSvg(geometry, '交底'))
  for (const [i, path] of original.entries()) {
    const scaled = projection[i].split(' ')
    const parts = path.split(' ')
    assert.equal(scaled.length, parts.length)
    for (const [j, token] of parts.entries()) {
      if (Number.isNaN(Number(token))) assert.equal(scaled[j], token)
      else assert.ok(Math.abs(Number(scaled[j]) - Number(token) * projectionRatio) <= .015)
    }
  }
})

test('long sibling runs use clear rounded elbows, and remain connected at the topic limit', t => {
  const graph = tree(link('branch'), ...Array.from({length:498}, (_,i)=>link('n'+i,'branch')))
  const start = performance.now()
  const chart = render(graph)
  t.diagnostic('500 topics, concentrated: '+(performance.now()-start).toFixed(1)+' ms')
  assert.equal(chart.geometry.edges.length,499)
  const lines = paths(chart.svg)
  const detours = chart.geometry.edges.flatMap((edge,i)=>edge.cubic?[]:[i])
  assert.ok(detours.length>0)
  for (const i of [detours[0],detours.at(-1)]) {
    const edge=chart.geometry.edges[i]
    const box=id=>chart.geometry.nodes.find(n=>n.id===id)
    assert.deepEqual(edge.points[0],ports(box(edge.from))[edge.fromSide])
    assert.deepEqual(edge.points.at(-1),ports(box(edge.to))[edge.toSide])
    checkPath(lines[i],chart.geometry)
  }
})

test('only the interactive map reserves a chevron inset; exported captions stay centered', () => {
  const chart = render(tree(link('a'),link('b'),link('c','a'),link('d','b')))
  const {geometry}=chart
  const xs = svg => [...svg.matchAll(/<text x="([^"]+)"/gu)].map(m=>Number(m[1]))
  const daily = xs(chart.svg)
  const projected = xs(projectedSvg(geometry,'交底'))
  for(const [i,n] of geometry.nodes.entries()){
    const offset=daily[i]-n.cx
    if(!n.children) assert.equal(offset,0)
    else assert.ok(n.direction==='left' ? offset>0 : offset<0)
    assert.ok(Math.abs(daily[i]*projectionRatio-projected[i])<.01)
  }
  for (const options of [{ white:true }, { white:false }, { nativePdf:true, white:true }]) {
    const paper=diagramSvg(geometry, '交底', options)
    assert.deepEqual(xs(paper),geometry.nodes.map(n=>n.cx))
    assert.deepEqual(paths(paper),paths(chart.svg))
  }
})
