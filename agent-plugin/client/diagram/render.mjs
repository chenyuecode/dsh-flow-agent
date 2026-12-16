import { renderExportSvg, renderFlow } from './flow.mjs'
import { mindMapSvg, renderMindMap } from './mind-map.mjs'

export function renderDiagram(graph, measurer, positions, diagramType, folded, mindBranches, connections) {
  return diagramType === 'mindmap' ? renderMindMap(graph, measurer, folded, mindBranches, positions, connections) : renderFlow(graph, measurer, positions, connections)
}

export function diagramSvg(geometry, title, options) {
  return geometry.diagramType === 'mindmap'
    ? mindMapSvg(geometry, title, { ...options, paper: true }) : renderExportSvg(geometry, title, options)
}
