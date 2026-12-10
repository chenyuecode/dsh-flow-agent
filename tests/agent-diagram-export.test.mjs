import test from 'node:test'
import assert from 'node:assert/strict'
import { renderFlow } from '../agent-plugin/client/diagram/flow.mjs'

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
