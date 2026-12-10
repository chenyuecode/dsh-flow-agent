import assert from 'node:assert/strict'
import test from 'node:test'
import { renderExportSvg, renderFlow } from '../agent-plugin/client/diagram/flow.mjs'

test('the Windows renderer writes a single vector PDF with embedded Chinese text at the requested size', async () => {
  const { renderPdf } = await import('../windows/pdf-renderer.mjs')
  const graph = { title: '街区活动', nodes: [
    { id: 'check', label: '书签库存够用吗', kind: 'decision' },
    { id: 'buy', label: '采购\n登记流动车次', kind: 'step' },
  ], edges: [{ from: 'check', to: 'buy', label: '不足', kind: 'exception' }] }
  const { geometry } = renderFlow(graph)
  const { width, height } = geometry.viewBox
  const svg = renderExportSvg(geometry, graph.title, { white: true, nativePdf: true, width: width * .75, height: height * .75 })
  const options = { svg, width: width * .75, height: height * .75, title: graph.title, signal: new AbortController().signal }
  const bytes = await renderPdf(options)
  const pdf = bytes.toString('latin1')
  assert.ok(pdf.startsWith('%PDF-'))
  assert.match(pdf, /\/Count 1\b/)
  assert.match(pdf, /\/ToUnicode\b/)
  assert.match(pdf, /\/FontFile[23]\b/)
  assert.doesNotMatch(pdf, /\/Subtype\s*\/Image\b/)
  assert.ok(pdf.includes('/MediaBox [0 0 ' + options.width + ' ' + options.height + ']'))
  await assert.rejects(renderPdf({ ...options, signal: AbortSignal.abort() }), { name: 'AbortError' })
})
