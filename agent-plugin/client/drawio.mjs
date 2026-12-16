// Uncompressed mxGraph XML. Only visible diagram data crosses the export boundary.
function check(valid) {
  if (!valid) throw new Error('流程图的节点、连线或布局数据不完整，请重新打开当前层后再导出。')
}

function xml(text) {
  check(typeof text === 'string' && !/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(text))
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&apos;').replaceAll('\n', '&#10;')
    .replaceAll('\r', '&#13;').replaceAll('\t', '&#9;')
}

function number(value) {
  check(Number.isFinite(value))
  return +value.toFixed(6)
}

function anchor(prefix, node, point) {
  const x = number((point.x - node.x) / node.w)
  const y = number((point.y - node.y) / node.h)
  check(x >= 0 && x <= 1 && y >= 0 && y <= 1)
  return `${prefix}X=${x};${prefix}Y=${y};${prefix}Perimeter=0;`
}

export function flowDrawio(graph, geometry) {
  const { nodes, edges, viewBox } = geometry
  check(nodes.length && nodes.length === graph.nodes.length && edges.length === graph.edges.length)
  check(viewBox && number(viewBox.width) > 0 && number(viewBox.height) > 0)
  const left = number(viewBox.x), top = number(viewBox.y)
  const position = p => `x="${number(number(p.x) - left)}" y="${number(number(p.y) - top)}"`
  const boxes = new Map(nodes.map(node => [node.id, node]))
  const ids = new Map()
  const cells = ['<?xml version="1.0" encoding="UTF-8"?>', '<mxfile><diagram id="flow" name="流程图">',
    '<mxGraphModel page="0"><root>', '<mxCell id="0"/><mxCell id="1" parent="0"/>']
  for (const { id, kind, label } of graph.nodes) {
    const box = boxes.get(id)
    check(typeof id === 'string' && id.trim() && !ids.has(id) && box && number(box.w) > 0 && number(box.h) > 0)
    const key = 'v' + ids.size
    ids.set(id, key)
    const shape = kind === 'decision' ? 'rhombus;fillColor=#DAE8FC;strokeColor=#4176A6;fontStyle=1;'
      : 'rounded=1;fillColor=#F0F6FC;strokeColor=#6387A9;'
    cells.push(`<mxCell id="${key}" parent="1" vertex="1" value="${xml(label)}" style="${shape}html=0;whiteSpace=wrap;fontSize=16;fontColor=#163751;">`,
      `<mxGeometry ${position(box)} width="${box.w}" height="${box.h}" as="geometry"/></mxCell>`)
  }
  // renderFlow restores graph order after routing. Parallel edges must stay distinct.
  for (const [index, { from, to, label, kind }] of graph.edges.entries()) {
    const route = edges[index]
    check(ids.has(from) && ids.has(to) && route?.from === from && route.to === to && route.semanticKind === kind)
    const { points } = route
    check(Array.isArray(points) && points.length >= 2 && points.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y)))
    const pins = anchor('exit', boxes.get(from), points[0]) + anchor('entry', boxes.get(to), points.at(-1))
    const line = kind === 'return' ? 'dashed=1;strokeColor=#B24332;' :
      kind === 'exception' ? 'strokeWidth=2;strokeColor=#B24332;' : 'strokeColor=#38658F;'
    const style = pins + line + 'html=0;endArrow=block;endFill=1;fontSize=14;labelBackgroundColor=#FFFFFF;'
    cells.push(`<mxCell id="e${index}" parent="1" edge="1" source="${ids.get(from)}" target="${ids.get(to)}" value="${xml(label)}" style="${style}">`,
      '<mxGeometry relative="1" as="geometry">')
    if (points.length > 2) {
      cells.push('<Array as="points">', ...points.slice(1, -1).map(p => `<mxPoint ${position(p)}/>`), '</Array>')
    }
    cells.push('</mxGeometry></mxCell>')
  }
  return [...cells, '</root></mxGraphModel></diagram></mxfile>', ''].join('\n')
}
