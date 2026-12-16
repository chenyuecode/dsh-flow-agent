import test from 'node:test'
import assert from 'node:assert/strict'
import { renderFlow } from '../agent-plugin/client/diagram/flow.mjs'

test('MD is just one fenced Mermaid flowchart, preserving duplicate labels, forks, joins and returns', async () => {
  const { flowMarkdown } = await import('../agent-plugin/client/diagram-export.mjs')
  const graph = { title: '道具借用', nodes: [
    { id: 'end', kind: 'decision', label: '齐全？' },
    { id: '1-a', kind: 'step', label: '登记' },
    { id: 'copy', kind: 'step', label: '登记' },
    { id: 'isolated', kind: 'step', label: '待分配' },
  ], edges: [
    { from: 'end', to: '1-a', label: '齐全', kind: 'normal' },
    { from: 'end', to: 'copy', label: '缺件', kind: 'exception' },
    { from: 'end', to: 'copy', label: '损坏', kind: 'exception' },
    { from: 'copy', to: '1-a', label: '', kind: 'normal' },
    { from: '1-a', to: 'end', label: '重查', kind: 'return' },
  ] }
  const original = structuredClone(graph)
  assert.equal(flowMarkdown(graph), [
    '```mermaid', 'flowchart TD', '    accTitle: 道具借用',
    '    N1{"齐全？"}', '    N2["登记"]', '    N3["登记"]', '    N4["待分配"]',
    '    N1 -->|"齐全"| N2', '    N1 ==>|"缺件"| N3', '    N1 ==>|"损坏"| N3',
    '    N3 --> N2', '    N2 -.->|"重查"| N1', '```', '',
  ].join('\n'))
  assert.deepEqual(graph, original)
})

test('MD treats Markdown fences, Mermaid syntax, quotes and line breaks as label text', async () => {
  const { flowMarkdown, diagramFilename } = await import('../agent-plugin/client/diagram-export.mjs')
  assert.equal(diagramFilename('询价/比价', 7, 'md'), '询价_比价-第7版.md')
  const text = flowMarkdown({ title: '流程\n```', nodes: [
    { id: 'A', kind: 'step', label: '复核 "A|B"\r\n金额 < 20 & #1' },
    { id: 'B', kind: 'step', label: '完成\n```\n%%{init: {}}%%' },
  ], edges: [{ from: 'A', to: 'B', kind: 'normal', label: 'a|"b"\n> 5' }] })
  assert.equal(text.match(/```/g).length, 2)
  assert.ok(!text.includes('%%'))
  assert.ok(text.includes('accTitle: 流程 #96;#96;#96;'))
  assert.ok(text.includes('N1["复核 #34;A#124;B#34;<br/>金额 #60; 20 #38; #35;1"]'))
  assert.ok(text.includes('N1 -->|"a#124;#34;b#34;<br/>#62; 5"| N2'))
  assert.equal(flowMarkdown({ title: '', nodes: [{ id: 'only', kind: 'step', label: '独立步骤' }], edges: [] }),
    '```mermaid\nflowchart TD\n    N1["独立步骤"]\n```\n')
})

test('diagram images use the full viewBox at double resolution and constrain large canvases proportionally', async () => {
  const { rasterSize } = await import('../agent-plugin/client/diagram-export.mjs')
  assert.deepEqual(rasterSize({ x: -123, y: 91, width: 372, height: 1044 }), { width: 744, height: 2088 })
  for (const [width, height] of [[200300, 145], [14000, 14000], [100, 180000]]) {
    const size = rasterSize({ width, height })
    assert.ok(size.width * size.height <= 24000000)
    assert.ok(Math.max(size.width, size.height) <= 16384)
    assert.ok(Math.abs(size.width - width * size.height / height) <= 1 ||
      Math.abs(size.height - height * size.width / width) <= 1)
  }
})

test('diagram filenames preserve Chinese, the revision and extension within macOS byte limits', async () => {
  const { diagramFilename } = await import('../agent-plugin/client/diagram-export.mjs')
  assert.equal(diagramFilename('书签/申领', 2, 'jpg'), '书签_申领-第2版.jpg')
  const filename = diagramFilename('读书📋'.repeat(80), 15, 'pdf')
  assert.ok(Buffer.byteLength(filename) <= 255)
  assert.match(filename, /-第15版\.pdf$/u)
  assert.ok(!filename.includes('\uFFFD'))
})

test('PDF layout can replay the exact browser font measurements including mixed text and manual positions', async () => {
  const { flowMeasurer, renderExportSvg } = await import('../agent-plugin/client/diagram/flow.mjs')
  const graph = { title: '领取与登记', nodes: [
    { id: 'check', label: '书签库存够用吗 QA 18', kind: 'decision' },
    { id: 'buy', label: '采购', kind: 'step' },
  ], edges: [{ from: 'check', to: 'buy', kind: 'exception', label: '不足' }] }
  const positions = { buy: { x: -100, y: 250 } }
  const widths = Object.create(null)
  const measured = renderFlow(graph, flowMeasurer(widths, (text, style) => [...text].length * (style.bold ? 16.4 : 14.2)), positions)
  assert.ok(Object.keys(widths).length > 5)
  const replay = renderFlow(graph, flowMeasurer(JSON.parse(JSON.stringify(widths))), positions)
  assert.deepEqual(replay.geometry, measured.geometry)
  const transparent = renderExportSvg(replay.geometry, graph.title, { width: 800, height: 600 })
  assert.doesNotMatch(transparent, /class="fc-canvas"/)
  assert.match(transparent, /#FFBC68/)
  assert.match(transparent, /width="800" height="600"/)
  const paper = renderExportSvg(replay.geometry, graph.title, { white: true })
  assert.match(paper, /class="fc-canvas"[^>]+fill="#ffffff"/)
  assert.doesNotMatch(paper, /non-scaling-stroke/)
  assert.equal(renderFlow(graph, flowMeasurer(widths), positions).svg, measured.svg)
})

test('Mac PDF gives each wrapped line its own baseline and uses a searchable Chinese font', async () => {
  const { renderExportSvg } = await import('../agent-plugin/client/diagram/flow.mjs')
  const graph = { title: '测试', nodes: [{ id: 'n', kind: 'step', label: '核对报名\n登记流动车次' }], edges: [] }
  const { geometry } = renderFlow(graph)
  const pdfSource = renderExportSvg(geometry, graph.title, { white: true, nativePdf: true })
  assert.doesNotMatch(pdfSource, /<tspan/)
  assert.match(pdfSource, /font-family="STHeiti"/)
  const lines = [...pdfSource.matchAll(/<text [^>]* y="([^"]+)"[^>]*>([^<]+)<\/text>/g)]
  assert.deepEqual(lines.map(match => match[2]), ['核对报名', '登记流动车次'])
  assert.ok(Number(lines[1][1]) > Number(lines[0][1]))
})
