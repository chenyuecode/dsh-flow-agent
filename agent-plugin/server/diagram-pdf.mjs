import { flowMeasurer, renderExportSvg, renderFlow } from '../client/diagram/flow.mjs'
import { AgentError } from './model.mjs'
import { renderPdf } from './pdf-renderer.mjs'

export async function exportDiagramPdf(session, request, signal) {
  if (!session.graph.nodes.length) throw new AgentError('当前层还没有流程图。', 400, 'EMPTY_DIAGRAM')
  if (session.revision !== request.revision || session.layout.revision !== request.layoutRevision) {
    throw new AgentError('流程图或布局已更新，请读取最新图后再导出。', 409, 'STALE_DIAGRAM')
  }
  if (!request.widths || typeof request.widths !== 'object' || Array.isArray(request.widths)) {
    throw new AgentError('未收到流程图的文字尺寸，请重新打开导出窗口。', 400, 'INVALID_DIAGRAM_METRICS')
  }
  // Only render the stored diagram. The browser supplies font widths, never a
  // document, file path or markup to open on the host.
  const { geometry } = renderFlow(session.graph, flowMeasurer(request.widths), session.layout.positions)
  const box = geometry.viewBox
  const scale = Math.min(72 / 96, 14400 / Math.max(box.width, box.height))
  const width = box.width * scale
  const height = box.height * scale
  const svg = renderExportSvg(geometry, session.graph.title, { white: true, width, height, nativePdf: true })
  try {
    const bytes = await renderPdf({ svg, width, height, title: session.graph.title, signal })
    return { base64: bytes.toString('base64') }
  } catch {
    throw new AgentError('未能生成流程图 PDF，请重试。', 503, 'PDF_EXPORT_FAILED')
  }
}
