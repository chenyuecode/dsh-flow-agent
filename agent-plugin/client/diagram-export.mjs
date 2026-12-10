import { renderExportSvg } from './diagram/flow.mjs'

export function rasterSize({ width, height }) {
  const scale = Math.min(2, 16384 / Math.max(width, height), Math.sqrt(24000000 / (width * height)))
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) }
}

export function diagramFilename(title, revision, format) {
  const clean = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[.\s]+/u, '').trim()
  const encoder = new TextEncoder()
  let name = ''
  let length = 0
  for (const character of clean) {
    length += encoder.encode(character).length
    if (length > 220) break
    name += character
  }
  return `${name || '流程图'}-第${revision}版.${format}`
}

export async function diagramImage(geometry, title, format) {
  const size = rasterSize(geometry.viewBox)
  const white = format === 'jpg'
  const mime = white ? 'image/jpeg' : 'image/png'
  const svg = renderExportSvg(geometry, title, { ...size, white })
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  const canvas = document.createElement('canvas')
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法创建图像画布。')
    if (white) {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, size.width, size.height)
    }
    ctx.drawImage(image, 0, 0, size.width, size.height)
    const encoded = await new Promise(resolve => canvas.toBlob(resolve, mime, 0.96))
    if (encoded?.type !== mime || !encoded.size) throw new Error('图像编码未完成。')
    return encoded
  } finally {
    URL.revokeObjectURL(url)
    canvas.width = canvas.height = 0
  }
}
