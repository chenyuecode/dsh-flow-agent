import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
// AppKit prints SVG paths and embedded font subsets into the PDF. All paths
// passed to this fixed script belong to this export's private temporary directory.
const quartzScript = `
ObjC.import('AppKit')
function run(args) {
  const image = $.NSImage.alloc.initWithContentsOfFile(args[0])
  if (!image || !image.isValid) throw Error('Invalid diagram image')
  const view = $.NSImageView.alloc.initWithFrame($.NSMakeRect(0, 0, Number(args[2]), Number(args[3])))
  view.image = image
  view.imageScaling = $.NSImageScaleAxesIndependently
  const pdf = view.dataWithPDFInsideRect(view.bounds)
  if (!pdf || !pdf.writeToFileAtomically(args[1], true)) throw Error('PDF write failed')
}`

export async function renderPdf({ svg, width, height, signal }) {
  const dir = await mkdtemp(join(tmpdir(), 'scene-flow-pdf-'))
  try {
    const source = join(dir, 'flow.svg')
    const target = join(dir, 'flow.pdf')
    await writeFile(source, svg, { mode: 0o600, signal })
    await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', quartzScript, source, target, String(width), String(height)],
      { timeout: 20000, signal, maxBuffer: 64 * 1024 })
    const bytes = await readFile(target)
    if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('Invalid PDF output')
    return bytes
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
