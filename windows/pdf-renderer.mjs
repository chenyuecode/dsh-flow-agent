import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const font = new URL('./pdf-runtime/NotoSansCJKsc-Regular.otf', import.meta.url)

export async function renderPdf({ svg, width, height, title, signal }) {
  signal?.throwIfAborted()
  // Load the PDF engine only when a diagram is exported.
  const PDFDocument = require('./pdf-runtime/pdfkit.cjs')
  const drawSvg = require('./pdf-runtime/svg-to-pdfkit.cjs')
  const typeface = await readFile(font, { signal })
  const doc = new PDFDocument({
    size: [width, height], margin: 0,
    info: { Title: title, Creator: '流程梳理智能体' },
  })
  doc.registerFont('Flow Sans', typeface)
  return new Promise((resolve, reject) => {
    const chunks = []
    doc.on('data', chunk => chunks.push(chunk))
    doc.once('error', reject)
    doc.once('end', () => resolve(Buffer.concat(chunks)))
    drawSvg(doc, svg, 0, 0, {
      width, height, assumePt: true,
      fontCallback(_family, bold, _italic, options) {
        options.fauxBold = bold
        return 'Flow Sans'
      },
    })
    doc.end()
  })
}
