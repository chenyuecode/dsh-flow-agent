import { createMagnets, snapPosition } from './magnetic.mjs'
import { canPlaceNode, flowMeasurer } from './diagram/flow.mjs'
import { renderDiagram } from './diagram/render.mjs'
import { renderSvg, roundedPolylinePath } from './diagram/vendor/svg.mjs'
import { mindMapSvg } from './diagram/mind-map.mjs'
import { maxTextLength } from './api.mjs'
import { flowObstacles, placeNodeControls, placeNoteCard } from './node-controls.mjs'

const minimumZoom = 0.16
const maximumZoom = 2.4
const noDetails = {}
const noLayout = { positions: {}, revision: 0, canUndo: false }
const dragThreshold = 4
const moveKeys = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

// Model coordinates and drag transactions are in the original 17px diagram units.
// Measure the displayed glyphs before routing, then convert *only* the SVG to display units.
const projectionFont = 22
export const projectionRatio = projectionFont / 17

function browserMeasurer(ratio) {
  const canvas = document.createElement('canvas').getContext('2d')
  if (!canvas) return undefined
  return (text, { fontSize, bold }) => {
    canvas.font = `${bold ? '600 ' : ''}${fontSize * ratio}px system-ui, -apple-system, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif`
    return canvas.measureText(text).width / ratio
  }
}

export function projectedSvg(geometry, title) {
  const ratio = projectionRatio
  function scaled(item) {
    const result = { ...item }
    for (const key of ['x','y','w','h','cx','cy','width','height','radius','fontSize']) {
      if (typeof item[key] === 'number') result[key] *= ratio
    }
    return result
  }
  function route(line) {
    return { ...line, points: line.points.map(scaled), gaps: line.gaps?.map(scaled),
      crossingMarks: line.crossingMarks?.map(scaled) }
  }
  const view = { ...geometry, nodes: geometry.nodes.map(scaled), viewBox: scaled(geometry.viewBox) }
  if (geometry.diagramType === 'mindmap') return mindMapSvg(view, title, { fontSize: projectionFont })
  view.edges = geometry.edges.map(edge => ({
    ...route(edge),
    label: edge.label && { ...scaled(edge.label), leader: edge.label.leader && route(edge.label.leader) },
  }))
  return renderSvg({ title, theme: 'dark' }, view, { background: false })
}

export function drawGraph(graph, positions, diagramType, folded, mindBranches, project = false, connections) {
  if (!graph.nodes.length) return { chart: null }
  try {
    const widths = Object.create(null)
    const measure = browserMeasurer(project ? projectionRatio : 1)
    const chart = renderDiagram(graph, flowMeasurer(widths, measure), positions, diagramType, folded, mindBranches, connections)
    if (project) chart.svg = projectedSvg(chart.geometry, graph.title)
    return { chart, widths }
  } catch {
    return { failed: true }
  }
}

// Keep the visible part of a long diagram when changing display mode.
export function useDiagramViewport(React, stage, ratio) {
  const previous = React.useRef()
  React.useLayoutEffect(() => {
    const node = stage.current
    const last = previous.current
    if (last && last.ratio !== ratio) {
      const center = (offset, size, nextSize) => offset === 0 ? 0 : (offset + size / 2) * ratio / last.ratio - nextSize / 2
      node.scrollLeft = center(last.x, last.w, node.clientWidth)
      node.scrollTop = center(last.y, last.h, node.clientHeight)
    }
    function record() {
      previous.current = { x: node.scrollLeft, y: node.scrollTop, w: node.clientWidth, h: node.clientHeight, ratio }
    }
    record()
    const observer = new ResizeObserver(record)
    observer.observe(node)
    node.addEventListener('scroll', record)
    return () => { observer.disconnect(); node.removeEventListener('scroll', record) }
  }, [ratio, stage])
}

function sameNote(details, id) {
  return Object.hasOwn(details, id) ? details[id] : undefined
}

function cssBox(box, bounds, scale) {
  return {
    left: (box.x - bounds.x) * scale,
    top: (box.y - bounds.y) * scale,
    width: box.w * scale,
    height: box.h * scale,
  }
}

// A keyboard edit has no click location. Anchor it on the longest leg of the route.
function routeCenter(points) {
  let start = points[0]
  let end = start
  let length = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const distance = Math.hypot(b.x - a.x, b.y - a.y)
    if (distance > length) { start = a; end = b; length = distance }
  }
  return { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2, w: 0, h: 0 }
}

function localRect(node, parent) {
  const rect = node.getBoundingClientRect()
  return { x: rect.left - parent.left, y: rect.top - parent.top, w: rect.width, h: rect.height }
}

export function unionFrame(left, right) {
  const x = Math.min(left.x, right.x)
  const y = Math.min(left.y, right.y)
  return { x, y, width: Math.max(left.x + left.width, right.x + right.width) - x,
    height: Math.max(left.y + left.height, right.y + right.height) - y }
}

function paintDrag(drag, position, allowed) {
  drag.button.dataset.layoutDrag = allowed ? 'moving' : 'blocked'
  // Position is geometry. Theme button transitions and reduced motion reset transform.
  drag.button.style.translate = `${(position.x - drag.shape.cx) * drag.scale}px ${(position.y - drag.shape.cy) * drag.scale}px`
}

function clearDrag(drag) {
  delete drag.button.dataset.layoutDrag
  drag.button.style.removeProperty('translate')
}

export function createGraphCanvas(React, { Button, Icon, EmptyCanvas }) {
  const h = React.createElement
  const { useLayoutEffect, useMemo, useRef, useState } = React

  const useMagnets = createMagnets(React)

  function NodeNote({ item, currentNote, pane, stage, art, geometry, scale, controls, close, save, reload }) {
    const card = useRef(null)
    const editor = useRef(null)
    const edit = useRef(null)
    const [editing, setEditing] = useState(!item.note)
    const [text, setText] = useState(item.note)
    const [baseline, setBaseline] = useState(item.note)
    const [revision, setRevision] = useState(item.revision)
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState(null)
    const [docked, setDocked] = useState(false)
    const [position, setPosition] = useState(null)

    useLayoutEffect(() => {
      if (editing) editor.current?.focus({ preventScroll: true })
      else edit.current?.focus({ preventScroll: true })
    }, [editing])

    useLayoutEffect(() => {
      function dismissOutside(event) {
        if (!card.current.contains(event.target) && !event.target.closest?.('[data-flow-node-info], [data-dsh-part="display"], [data-canvas-expand]')) close(false)
      }
      document.addEventListener('pointerdown', dismissOutside)
      return () => document.removeEventListener('pointerdown', dismissOutside)
    }, [close])

    useLayoutEffect(() => {
      if (docked) return undefined
      const element = card.current
      const surface = pane.current
      function positionCard() {
        if (!item.trigger.isConnected) return
        const paneRect = surface.getBoundingClientRect()
        const anchor = localRect(item.trigger, paneRect)
        const stageBox = localRect(stage.current, paneRect)
        const chart = art.current && localRect(art.current, paneRect)
        const area = stageBox
        if (item.trigger.closest('.sfa-outline') || area.w < 192) {
          setDocked(true)
          return
        }
        const obstacles = chart && geometry ? [...flowObstacles(geometry), ...controls]
          .map((box) => ({
            x: chart.x + (box.x - geometry.viewBox.x) * scale, y: chart.y + (box.y - geometry.viewBox.y) * scale,
            w: box.w * scale, h: box.h * scale,
          })).filter((box) => box.x < area.x + area.w && box.x + box.w > area.x
            && box.y < area.y + area.h && box.y + box.h > area.y) : []
        const widths = new Set([248, 218, 198, 176].map((width) => Math.min(width, Math.floor(area.w - 16))))
        for (const width of widths) {
          element.style.width = `${width}px`
          if (area.h < element.offsetHeight + 16) continue
          const place = placeNoteCard(anchor, { w: width, h: element.offsetHeight }, area, obstacles)
          if (!place.overlap) {
            setPosition((before) => before?.x === place.x && before?.y === place.y && before?.width === width
              ? before : { ...place, width })
            return
          }
        }
        element.style.removeProperty('width')
        setDocked(true)
      }
      positionCard()
      surface.addEventListener('scroll', positionCard, true)
      const observer = globalThis.ResizeObserver && new ResizeObserver(positionCard)
      observer?.observe(surface)
      observer?.observe(element)
      return () => {
        surface.removeEventListener('scroll', positionCard, true)
        observer?.disconnect()
      }
    }, [item, docked, error, editing, geometry, scale, controls])

    async function submit(event) {
      event.preventDefault()
      if (saving || text.length > maxTextLength) return
      setSaving(true)
      setError(null)
      try {
        await save(item.id, text, baseline, revision)
        close()
      } catch (failure) {
        setError({ text: failure.message, canReload: failure.status === 409 })
      } finally {
        setSaving(false)
      }
    }

    async function refreshBaseline() {
      setSaving(true)
      try {
        const latest = await reload()
        if (!latest) return
        const next = sameNote(latest.nodeDetails || noDetails, item.id)?.note || ''
        setBaseline(next)
        setRevision(latest.revision)
        setError({ text: next ? `当前已保存的说明：${next}` : '当前已保存的说明为空。可核对后再保存你的草稿。' })
      } finally {
        setSaving(false)
      }
    }

    return h('div', {
      ref: card, id: 'sfa-node-note-card', className: 'sfa-note-card', role: 'dialog',
      'aria-labelledby': 'sfa-node-note-title', 'data-flow-note-card': item.id,
      'data-docked': docked, style: !docked && position ? { left: position.x, top: position.y, width: position.width } : undefined,
      onKeyDown(event) {
        if (event.key === 'Escape') { event.stopPropagation(); close() }
      },
    },
    h('header', null,
      h('h3', { id: 'sfa-node-note-title' }, `${item.label} · 说明`),
      h(Button, { label: '关闭说明', icon: 'close', iconOnly: true, onClick: () => close() })),
    editing ? h('form', { onSubmit: submit },
      h('div', { className: 'sfa-note-content' },
        h('label', { className: 'sfa-sr', htmlFor: 'sfa-node-note' }, '节点说明'),
      h('textarea', { ref: editor, id: 'sfa-node-note', rows: 3, value: text, maxLength: maxTextLength,
        placeholder: '写一句说明…', 'data-flow-node-note': item.id, onChange: (event) => setText(event.target.value) }),
        error ? h('p', { className: 'sfa-error', role: 'alert' }, error.text) : null),
      h('div', { className: 'sfa-note-actions' },
        error?.canReload ? h(Button, { label: '读取最新说明', disabled: saving, onClick: refreshBaseline }) : null,
        h(Button, { label: '取消', onClick: () => close() }),
        h(Button, { label: saving ? '正在保存…' : '保存说明', className: 'sfa-primary', type: 'submit',
          'data-flow-note-save': item.id, disabled: saving })))
      : h(React.Fragment, null,
        h('p', { className: 'sfa-note-content', 'data-flow-note-text': item.id }, currentNote || '还没有说明。'),
        h('div', { className: 'sfa-note-actions' },
          h('button', { ref: edit, type: 'button', className: 'sfa-button', onClick() {
            setText(currentNote)
            setBaseline(currentNote)
            setEditing(true)
          } }, '编辑说明'))))
  }

  return function GraphCanvas({
    graph, drawing, project, fullscreenButton, revision, loading, depth, label, layer, nodeDetails = noDetails, subflowOpening,
    nodeError, onOpenSubflow, onSaveNote, onReload, actions, inline,
    layout = noLayout, layoutAvailable, layoutOperation, onUpdateLayout, onRetryLayout,
  }) {
    const pane = useRef(null)
    const stage = useRef(null)
    const art = useRef(null)
    const outline = useRef(null)
    const contextBar = useRef(null)
    const edgeEdit = useRef(null)
    const [{ width, height }, setSize] = useState({ width: 0, height: 0 })
    const [zoom, setZoom] = useState(layer.zoom || 'auto')
    const [list, setList] = useState(!!layer.list)
    const [selection, setSelection] = useState(layer.node)
    const [info, setInfo] = useState(null)
    const [chosenEdge, setChosenEdge] = useState(null)
    const [frame, setFrame] = useState(layer.layoutFrame)
    const [dragIssue, setDragIssue] = useState('')
    const [preview, setPreview] = useState(null)
    const openNote = useRef(null)
    const pointer = useRef(null)
    const suppressClick = useRef(false)
    const settling = useRef(null)
    const fullscreenDrop = useRef(null)
    const anchor = useRef(null)
    const previousFrame = useRef(null)
    const artSvg = useRef(null)
    useLayoutEffect(() => {
      const node = stage.current
      // Selecting a node adds the context bar. Keep a centered subflow under the
      // pointer so the second click of a double-click still hits that same node.
      function measure() {
        const width = node.clientWidth
        const height = depth ? node.clientHeight + (contextBar.current?.offsetHeight || 0) : 0
        setSize(last => last.width === width && last.height === height ? last : { width, height })
      }
      measure()
      if (!globalThis.ResizeObserver) {
        window.addEventListener('resize', measure)
        return () => window.removeEventListener('resize', measure)
      }
      const observer = new ResizeObserver(measure)
      observer.observe(node)
      return () => observer.disconnect()
    }, [depth])

    const geometry = drawing.chart?.geometry
    // Preview the real routes, including arrows and conditions, in the original
    // coordinate frame. Keep capture, hit targets and export on the saved graph.
    const shown = useMemo(() => preview && preview.revision === revision && preview.allowed
      ? drawGraph(graph,{...layout.positions,[preview.id]:preview.position},'flow',undefined,undefined,project,layout.connections).chart ?? drawing.chart
      : drawing.chart,[preview,revision,layout,graph,project,drawing.chart])
    const svgContent = useMemo(() => ({ __html: shown?.svg ?? '' }), [shown?.svg])
    const chartBounds = geometry?.viewBox
    const bounds = useMemo(() => chartBounds && frame ? unionFrame(chartBounds, frame) : chartBounds, [chartBounds, frame])
    const fit = chartBounds && width ? Math.max(minimumZoom, Math.min(1, (width - 34) / chartBounds.width)) : 1
    const ratio = project ? projectionRatio : 1
    const zoomValue = zoom === 'auto' ? Math.max(0.78, fit) : zoom === 'fit' ? fit : zoom
    const scale = zoomValue * ratio
    const svgBox = chartBounds && cssBox({ ...chartBounds, w: chartBounds.width, h: chartBounds.height }, bounds, scale)
    const shownBounds = shown?.geometry.viewBox
    const shownBox = shownBounds && cssBox({ ...shownBounds,w:shownBounds.width,h:shownBounds.height },bounds,scale)
    useLayoutEffect(()=>{
      if (!preview || shown !== drawing.chart) return
      const node=artSvg.current?.querySelector('.fc-node[data-node-id="'+CSS.escape(preview.id)+'"]')
      const shape=geometry.nodes.find(n=>n.id===preview.id)
      if (!node || !shape) return
      node.setAttribute('transform','translate('+(preview.position.x-shape.cx)*ratio+' '+(preview.position.y-shape.cy)*ratio+')')
      return ()=>node.removeAttribute('transform')
    },[preview,shown,drawing.chart,geometry,ratio])
    useDiagramViewport(React, stage, ratio)
    const placeOn = layoutOperation?.pending && shown ? shown.geometry : geometry
    const placements = useMemo(() => placeOn ? placeNodeControls(placeOn, nodeDetails, scale) : null, [placeOn, nodeDetails, scale])
    const byNode = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph.nodes])
    const controlsByNode = useMemo(() => {
      const result = new Map()
      for (const box of placements?.controls || []) {
        if (!result.has(box.nodeId)) result.set(box.nodeId, [])
        result.get(box.nodeId).push(box)
      }
      return result
    }, [placements])
    const canRestorePosition = !!geometry && width > 0
    useLayoutEffect(() => {
      if (!canRestorePosition) return
      const node = stage.current
      node.scrollLeft = layer.stageX || 0
      node.scrollTop = layer.stageY || 0
    }, [canRestorePosition, layer])
    useLayoutEffect(() => {
      if (outline.current) outline.current.scrollTop = layer.outlineY || 0
    }, [list, !!graph.nodes.length, layer])
    useLayoutEffect(() => {
      if (inline.active || !edgeEdit.current) return
      // Adding or clearing a condition replaces the route target with a label
      // button or vice versa. The old trigger can no longer receive focus.
      const { index, trigger } = edgeEdit.current
      edgeEdit.current = null
      if (!trigger.isConnected && document.activeElement === document.body) {
        art.current?.querySelector('[data-flow-edge="' + index + '"]')?.focus({ preventScroll: true })
      }
    }, [inline.active])
    useLayoutEffect(() => {
      const previous = previousFrame.current
      previousFrame.current = { frame, bounds, scale }
      if (!bounds || !art.current) return
      const pending = anchor.current
      anchor.current = null
      if (!pending) {
        if (frame && frame === previous?.frame && previous.bounds && previous.scale === scale) {
          stage.current.scrollLeft += (previous.bounds.x - bounds.x) * scale
          stage.current.scrollTop += (previous.bounds.y - bounds.y) * scale
        }
        return
      }
      restoreViewport(pending)
    }, [frame, bounds, scale])
    useLayoutEffect(() => {
      if (pointer.current && (pointer.current.revision !== revision || pointer.current.layoutRevision !== layout.revision)) {
        cancelDrag()
        setDragIssue('这层流程图已更新，请重新拖动。')
      }
      if (settling.current && !layoutOperation?.pending) {
        clearDrag(settling.current)
        setPreview(null)
        settling.current = null
      }
    }, [revision, layout.revision, layoutOperation?.pending])
    useLayoutEffect(() => {
      const change = layer.layoutViewChange
      if (!change || layoutOperation?.pending || layoutOperation?.transaction || !geometry || !width) return
      delete layer.layoutViewChange
      if (!layoutOperation?.error && change.revision !== layout.revision) revealLayoutChange(change)
    }, [layout.revision, layoutOperation, geometry, width, layer])
    useLayoutEffect(() => {
      // A node dropped on the right of a fullscreen canvas may be completely
      // outside the smaller pane. Move only this pane, never the surrounding host.
      const moved = fullscreenDrop.current
      if (!moved || stage.current.closest('[data-canvas-fullscreen]')) return
      fullscreenDrop.current = null
      if (!moved.isConnected || inline.active) return
      const viewport = stage.current.getBoundingClientRect()
      const box = moved.getBoundingClientRect()
      if (box.left < viewport.left || box.right > viewport.right) {
        stage.current.scrollLeft += (box.left + box.right - viewport.left - viewport.right) / 2
      }
      if (box.top < viewport.top || box.bottom > viewport.bottom) {
        stage.current.scrollTop += (box.top + box.bottom - viewport.top - viewport.bottom) / 2
      }
    }, [fullscreenButton])
    useLayoutEffect(() => {
      function escape(event) {
        if (event.key !== 'Escape' || !pointer.current) return
        event.preventDefault()
        event.stopPropagation()
        cancelDrag()
      }
      document.addEventListener('keydown', escape, true)
      return () => {
        document.removeEventListener('keydown', escape, true)
        cancelDrag()
      }
    }, [scale])
    const status = graph.nodes.length ? `第 ${revision} 版` : '等待梳理'
    const selectedNode = byNode.get(selection)
    const layoutBlocked = !layoutAvailable || !geometry || !!layoutOperation?.pending || !!layoutOperation?.transaction || !!layoutOperation?.reload
    const hasOverrides = Object.keys(layout.positions).length > 0 || !!layout.connections?.length
    const magnets = useMagnets({ nodes:geometry?.nodes, stage, art, scale, bounds, revision,
      layoutRevision:layout.revision, blocked:layoutBlocked || !!info || !inline.enabled, selected:selection,
      connect:actions.connect, mind:false })
    const activeEdge = chosenEdge?.revision === revision && graph.edges[chosenEdge.index]
    useLayoutEffect(() => {
      if (!magnets.reconnecting || !activeEdge) return
      const route = artSvg.current?.querySelectorAll('.fc-edge-item')[chosenEdge.index]
      route?.setAttribute('data-reconnecting','')
      return () => route?.removeAttribute('data-reconnecting')
    }, [magnets.reconnecting, activeEdge, chosenEdge, shown])
    // Keep editing the same line after a successful change. Never follow an
    // index into an unrelated revision (e.g. after recovering a lost reply).
    function followEdge(saved, index, expected) {
      if (saved?.revision !== revision + 1) return
      const next = saved.graph.edges[index]
      if (next && ['from','to','kind','label'].every(k => next[k] === expected[k])) {
        setChosenEdge({ index, revision:saved.revision })
      }
    }
    async function moveEndpoint(end, nodeId, fromSide, toSide) {
      const saved = await actions.reconnect(activeEdge, end, nodeId, fromSide, toSide)
      followEdge(saved, chosenEdge.index, { ...activeEdge, [end]:nodeId })
    }
    function selectEdge(index) {
      setChosenEdge({index,revision})
      setSelection(null)
      layer.node = null
    }

    function changeZoom(next) {
      cancelDrag()
      layer.zoom = next
      setZoom(next)
    }

    function rememberViewport(viewX, viewY, resetX = false) {
      const viewport = stage.current.getBoundingClientRect()
      const chart = art.current.getBoundingClientRect()
      anchor.current = { viewX, viewY, resetX, worldX: bounds.x + (viewport.left + viewX - chart.left) / scale,
        worldY: bounds.y + (viewport.top + viewY - chart.top) / scale }
    }

    function restoreViewport(point) {
      const chart = art.current.getBoundingClientRect()
      const viewport = stage.current.getBoundingClientRect()
      if (point.resetX) stage.current.scrollLeft = 0
      else stage.current.scrollLeft += chart.left - viewport.left + (point.worldX - bounds.x) * scale - point.viewX
      stage.current.scrollTop += chart.top - viewport.top + (point.worldY - bounds.y) * scale - point.viewY
    }

    function revealLayoutChange(change) {
      const viewport = stage.current.getBoundingClientRect()
      const chart = art.current.getBoundingClientRect()
      function visible({ cx, cy }) {
        const x = chart.left + (cx - bounds.x) * scale
        const y = chart.top + (cy - bounds.y) * scale
        return x >= viewport.left && x < viewport.right && y >= viewport.top && y < viewport.bottom
      }
      if (change.operation === 'reset') {
        if (geometry.nodes.some(visible)) rememberViewport(0, 0)
        else {
          const first = geometry.nodes[0]
          anchor.current = { worldX: first.cx, worldY: first.cy, viewX: viewport.width / 2, viewY: viewport.height / 4 }
        }
        if (frame) {
          layer.layoutFrame = undefined
          setFrame(undefined)
        } else {
          restoreViewport(anchor.current)
          anchor.current = null
        }
      } else {
        const changed = geometry.nodes.find(({ id }) => {
          const before = Object.hasOwn(change.positions, id) ? change.positions[id] : undefined
          const after = Object.hasOwn(layout.positions, id) ? layout.positions[id] : undefined
          return before?.x !== after?.x || before?.y !== after?.y
        })
        if (changed && !visible(changed)) restoreViewport({ worldX: changed.cx, worldY: changed.cy,
          viewX: viewport.width / 2, viewY: viewport.height / 2 })
      }
    }

    function zoomTo(next) {
      if (frame) rememberViewport(stage.current.clientWidth / 2, stage.current.clientHeight / 2)
      changeZoom(next)
    }

    function fitWidth() {
      if (frame) rememberViewport(0, 0, true)
      layer.layoutFrame = undefined
      setFrame(undefined)
      changeZoom(project ? fit / ratio : 'fit')
      if (!frame) stage.current.scrollLeft = 0
    }

    function reserveSpace() {
      const viewport = stage.current.getBoundingClientRect()
      rememberViewport(0, 0)
      const xMargin = Math.max(140, viewport.width / scale)
      const yMargin = Math.max(140, viewport.height / scale)
      const padded = { x: chartBounds.x - xMargin, y: chartBounds.y - yMargin,
        width: chartBounds.width + xMargin * 2, height: chartBounds.height + yMargin * 2 }
      const next = frame ? unionFrame(frame, padded) : padded
      layer.layoutFrame = next
      setFrame(next)
    }

    function cancelDrag() {
      const drag = pointer.current
      if (!drag) return
      suppressClick.current = true
      magnets.setGuides([])
      setPreview(null)
      pointer.current = null
      if (drag.button.hasPointerCapture(drag.id)) drag.button.releasePointerCapture(drag.id)
      clearDrag(drag)
    }

    function startDrag(event, shape) {
      if (!event.isPrimary || event.button !== 0 || pointer.current) return
      suppressClick.current = false
      if (layoutBlocked || info || magnets.drawing) return
      const button = event.currentTarget
      const chart = art.current.getBoundingClientRect()
      button.setPointerCapture(event.pointerId)
      button.focus({ preventScroll: true })
      setDragIssue('')
      pointer.current = {
        id: event.pointerId, button, shape, scale, ratio, revision, layoutRevision: layout.revision,
        startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
        grabX: shape.cx - bounds.x - (event.clientX - chart.left) / scale,
        grabY: shape.cy - bounds.y - (event.clientY - chart.top) / scale,
      }
    }

    function previewDrag(drag) {
      const chart = art.current.getBoundingClientRect()
      const raw = { x: bounds.x + (drag.x - chart.left) / drag.scale + drag.grabX,
        y: bounds.y + (drag.y - chart.top) / drag.scale + drag.grabY }
      const viewport = stage.current.getBoundingClientRect()
      const inside = drag.x >= viewport.left && drag.x < viewport.right && drag.y >= viewport.top && drag.y < viewport.bottom
      const { position, guides } = snapPosition(geometry.nodes,graph.edges,drag.shape,raw,drag.scale,drag.free || !inside)
      magnets.setGuides(guides)
      drag.position = position
      drag.allowed = inside && canPlaceNode(geometry.nodes, drag.shape.id, position)
      setPreview({id:drag.shape.id,position,allowed:drag.allowed,revision:drag.revision})
      paintDrag(drag, position, drag.allowed)
    }

    function moveDrag(event) {
      const drag = pointer.current
      if (!drag || drag.id !== event.pointerId) return
      if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < dragThreshold) return
      if (!drag.moved) {
        suppressClick.current = true
        if (!frame) reserveSpace()
        layer.zoom = zoomValue
        setZoom(zoomValue)
        drag.moved = true
      }
      drag.free = event.altKey
      drag.x = event.clientX
      drag.y = event.clientY
      previewDrag(drag)
    }

    function sendLayout(operation, nodeId, position) {
      if (operation !== 'move') changeZoom(zoomValue)
      setDragIssue('')
      const started = onUpdateLayout({ operation, expectedRevision: revision, expectedLayoutRevision: layout.revision,
        ...(operation === 'move' ? { nodeId, position } : {}) })
      if (started && operation !== 'move') layer.layoutViewChange = { operation, revision: layout.revision, positions: layout.positions }
      return started
    }

    function dropDrag(event) {
      const drag = pointer.current
      if (!drag || drag.id !== event.pointerId) return
      moveDrag(event)
      magnets.setGuides([])
      pointer.current = null
      if (drag.button.hasPointerCapture(drag.id)) drag.button.releasePointerCapture(drag.id)
      if (drag.moved && !drag.allowed) setDragIssue('该处无法放置，请把节点移到画布内有足够空隙的位置。')
      if (drag.moved && drag.allowed && !layoutBlocked
        && Math.hypot(drag.position.x - drag.shape.cx, drag.position.y - drag.shape.cy) > 0.01
        && sendLayout('move', drag.shape.id, drag.position)) {
        settling.current = drag
        if (drag.button.closest('[data-canvas-fullscreen]')) fullscreenDrop.current = drag.button
      } else {
        setPreview(null)
        clearDrag(drag)
      }
    }

    function keyMove(event, shape) {
      if (event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing || pointer.current) return
      if (event.key === 'F2' && inline.enabled && !info) {
        event.preventDefault()
        inline.node(byNode.get(shape.id))
        return
      }
      const direction = moveKeys[event.key]
      if (event.key === 'Delete' && inline.enabled && !info) {
        event.preventDefault()
        actions.removeNode(shape.id)
        return
      }
      if (!direction || info) return
      event.preventDefault()
      if (layoutBlocked) return
      const step = event.shiftKey ? 48 : 12
      const position = { x: shape.cx + direction[0] * step, y: shape.cy + direction[1] * step }
      if (!canPlaceNode(geometry.nodes, shape.id, position)) {
        setDragIssue('该处无法放置，请把节点移到画布内有足够空隙的位置。')
        return
      }
      if (!frame) reserveSpace()
      changeZoom(zoomValue)
      sendLayout('move', shape.id, position)
    }

    function choose(node) {
      setChosenEdge(null)
      layer.node = node.id
      setSelection(node.id)
    }

    function editCoveredNode(event) {
      // The selection bar can cover the bottom of the just-clicked node.
      // Handle the second press before a newly exposed action receives focus.
      const button = document.activeElement
      if (event.button !== 0 || event.detail !== 2 || button?.dataset.flowNodeSelect !== selection
        || !inline.enabled || info) return
      const box = button.getBoundingClientRect()
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) return
      event.preventDefault()
      inline.node(selectedNode)
    }

    const edgeDisabled = !inline.enabled || !!info
    function editEdge(event, index) {
      if (edgeDisabled || pointer.current || magnets.drawing) return
      const edge = graph.edges[index]
      event.preventDefault()
      edgeEdit.current = { index, trigger: event.currentTarget }
      if (!edge.label && event.type === 'dblclick') {
        const chart = art.current.getBoundingClientRect()
        edgeEdit.current.point = { x: bounds.x + (event.clientX - chart.left) / scale,
          y: bounds.y + (event.clientY - chart.top) / scale, w: 0, h: 0 }
      }
      inline.edge(edge, index, (saved,label)=>followEdge(saved,index,{...edge,label}))
    }
    function edgeActions(line, index) {
      const edge = graph.edges[index]
      return {
        className: 'sfa-edge-select', 'data-flow-edge': index,
        'aria-label': line.label ? '修改条件「' + edge.label + '」'
          : '为「' + byNode.get(edge.from).label + '」到「' + byNode.get(edge.to).label + '」添加条件',
        onClick(event) { if (!edgeDisabled && event.detail < 2) selectEdge(index) },
        onContextMenu(event) { if (!edgeDisabled) { event.preventDefault(); actions.edgeForm(index) } },
        onDoubleClick: event => editEdge(event,index),
        onKeyDown(event) {
          if (event.altKey || event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return
          if (event.key === 'Delete' && !edgeDisabled) {event.preventDefault(); actions.removeEdge(edge)}
          if (event.key === 'F2' || event.key === 'Enter' || event.key === ' ') editEdge(event,index)
        },
      }
    }

    function addBox() {
      const source = geometry.nodes.find(n => n.id === inline.parentId) ?? geometry.nodes.at(-1)
      const box = cssBox(source, bounds, scale)
      return { ...box, top: box.top + box.height + 16 }
    }

    function closeNote(restoreFocus = true) {
      if (openNote.current !== info) return
      openNote.current = null
      setInfo(null)
      if (restoreFocus && info?.trigger.isConnected) info.trigger.focus({ preventScroll: true })
    }

    function nodeAction(kind, node, box) {
      const note = sameNote(nodeDetails, node.id)?.note || ''
      const isInfo = kind === 'note'
      const title = isInfo ? '查看说明' : '进入子流程'
      return h('button', {
        key: kind, type: 'button', className: box ? 'sfa-node-meta' : 'sfa-button sfa-outline-action',
        'data-dsh-role': isInfo ? 'info' : 'subflow',
        style: box ? cssBox(box, bounds, scale) : undefined,
        title, disabled: inline.active, 'aria-label': isInfo ? `查看「${node.label}」说明${note ? '（已填写）' : ''}` : `进入「${node.label}」子流程`,
        ...(isInfo ? {
          'data-flow-node-info': node.id, 'data-has-note': !!note, 'aria-haspopup': 'dialog',
          'aria-expanded': info?.id === node.id && info?.fromGraph === !!box,
          onClick(event) {
            if (info?.id === node.id && info.trigger === event.currentTarget) {
              closeNote()
            } else {
              openNote.current = { id: node.id, label: node.label, note, revision, fromGraph: !!box, trigger: event.currentTarget }
              setInfo(openNote.current)
            }
          },
        } : {
          'data-flow-node-open': node.id, 'aria-disabled': !!subflowOpening,
          onClick: () => onOpenSubflow(node),
        }),
      }, h(Icon, { kind: isInfo ? 'info' : 'drill', size: box ? undefined : 17 }),
      box ? null : title)
    }

    return h('section', { ref: pane, className: 'sfa-pane sfa-map', 'data-flow-canvas': '', 'aria-label': '流程图',
      'data-layout-busy': layoutBlocked, 'data-connecting': magnets.drawing || undefined,
      'data-reconnect': magnets.reconnecting },
      h('header', { className: 'sfa-pane-head' },
        h('div', { className: 'sfa-pane-heading' },
          h(Icon, { kind: 'flow', size: 19 }),
          h('div', { className: 'sfa-heading-copy' },
            h('h2', null, depth ? `${label}子流程` : '流程图'),
            geometry ? h('button', { type:'button', className:'sfa-edit-title', title:'修改流程图标题',
              'aria-label':'修改流程图标题', onClick:actions.title, disabled:!inline.enabled || !!info }, graph.title || '填写流程图标题') : null)),
        h('div', { className: 'sfa-map-heading-actions' },
          geometry ? h(Button, { label: '新增节点', icon:'plus', 'data-flow-add':'',
            disabled:!inline.enabled || !!info, onClick:()=>inline.add(null) }) : null,
          fullscreenButton,
          h('span', { className: 'sfa-revision' }, status))),
      h('div', {
        className: 'sfa-stage', 'data-dsh-part': 'results', ref: stage, role: 'region', 'aria-label': '流程图画布',
        'data-layout-frame': !!frame, 'data-layout-revision': layout.revision,
        tabIndex: drawing.chart ? 0 : undefined,
        onPointerDown(event) {
          // A released capture after Escape can produce a click on the background.
          if (chosenEdge && event.button === 0 && !event.target.closest('button, [data-edge-route], .sfa-inline-edit')) setChosenEdge(null)
        },
        onScroll(event) {
          layer.stageX = event.currentTarget.scrollLeft
          layer.stageY = event.currentTarget.scrollTop
          if (pointer.current?.moved) previewDrag(pointer.current)
        },
      },
      drawing.chart ? h('div', { className: 'sfa-plot', 'data-subflow': !!depth,
        style: depth && height && (selectedNode || activeEdge) && !frame
          ? { alignItems: 'start', paddingTop: Math.max(16, (height - bounds.height * scale) / 2) } : undefined },
        h('div', {
          className: 'sfa-art', 'data-flow-art': '', style: { width: (bounds.width + placements.extraWidth) * scale, height: bounds.height * scale }, ref: art,
        },
        h('div', { className: 'sfa-art-svg', ref: artSvg, style: shownBox, dangerouslySetInnerHTML: svgContent }),
        // Only the transparent stroke accepts clicks. The route's bounding box
        // can span the whole graph, including other nodes, labels and controls.
        geometry.edges.length ? h('svg', {
          style: { ...svgBox, position: 'absolute', pointerEvents: 'none' },
          viewBox: [chartBounds.x, chartBounds.y, chartBounds.width, chartBounds.height].join(' '),
        }, geometry.edges.map((line, index) => {
          const center = routeCenter(line.points)
          return h('g', {
            key:index, ...edgeActions(line,index), 'data-empty-edge': !line.label || undefined,
            'data-flow-edge':line.label ? undefined : index, 'data-edge-route':index, 'data-current':activeEdge===graph.edges[index] || undefined,
            role:line.label ? undefined : 'button', 'aria-hidden':line.label ? true : undefined,
            tabIndex:edgeDisabled || line.label ? -1 : 0, 'aria-disabled':edgeDisabled,
            fill: 'none', stroke: 'transparent', pointerEvents: edgeDisabled ? 'none' : 'stroke',
          }, h('title', null, '单击调整起点或终点，双击修改条件'),
          h('path', { d: roundedPolylinePath(line.points, 8 / ratio, line.gaps),
            strokeWidth: Math.max(5, Math.min(12, 12 * scale)), vectorEffect: 'non-scaling-stroke' }),
          // Give straight vertical/horizontal routes a nonzero keyboard focus box.
          h('circle', { cx: center.x, cy: center.y, r: 4, stroke: 'none', pointerEvents: 'none' }))
        })) : null,
        geometry.edges.map((line, index) => {
          if (!line.label && inline.key !== 'edge:' + index) return null
          const box = cssBox(line.label || edgeEdit.current?.point || routeCenter(line.points), bounds, scale)
          return h(React.Fragment, { key: 'edge:' + index },
            line.label ? h('button', { ...edgeActions(line, index), type: 'button', style: box,
              title: '单击调整起点或终点，双击修改条件文字', disabled: edgeDisabled }) : null,
            inline.render('edge:' + index, box))
        }),
        geometry.nodes.map((shape) => {
          const node = byNode.get(shape.id)
          return h(React.Fragment, { key: node.id },
            h('button', {
              className: 'sfa-node-select', style: cssBox(shape, bounds, scale), type: 'button',
              'aria-label': '选择「'+node.label+'」', 'aria-pressed':selection===node.id,
              'data-flow-node-select': node.id, 'data-shape': shape.shape,
              title: '双击改字，按住拖动', disabled: inline.active,
              onClick: event => { if (!event.detail || !suppressClick.current) choose(node) },
              onDoubleClick: () => { if (!suppressClick.current && !info) inline.node(node) },
              onPointerDown: (event) => startDrag(event, shape), onPointerMove: moveDrag, onPointerUp: dropDrag,
              onPointerCancel: (event) => { if (pointer.current?.id === event.pointerId) cancelDrag() },
              onLostPointerCapture: (event) => { if (pointer.current?.id === event.pointerId) cancelDrag() },
              onKeyDown: (event) => keyMove(event, shape),
            }),
            magnets.ports(shape,cssBox(shape,bounds,scale)),
            inline.render('node:' + node.id, cssBox(shape, bounds, scale)),
            controlsByNode.get(node.id)?.map((box) => nodeAction(box.kind, node, box)))
        }), magnets.overlay(),
        activeEdge && magnets.endpoints(geometry.edges[chosenEdge.index], moveEndpoint, () => actions.edgeForm(chosenEdge.index)),
        inline.key === 'add' ? inline.render('add', addBox()) : null)) : h(EmptyCanvas, {
        loading, editing: inline.active, title: drawing.failed ? '流程图暂时无法显示' : loading ? '正在读取流程图…'
          : depth ? '从子流程的第一步开始' : '从第一步开始',
        error: drawing.failed && '可打开流程文字，查看节点和连线。',
      }, inline.render('add') ?? h(Button, { label:'添加第一个节点', icon:'plus',
        'data-flow-add':'', disabled:!inline.enabled, onClick:()=>inline.add(null) }))),
      info && byNode.has(info.id) ? h(NodeNote, {
        key: info.id, item: info, currentNote: sameNote(nodeDetails, info.id)?.note || '', pane, stage, art: artSvg,
        geometry, scale, controls: placements?.controls || [], close: closeNote, save: onSaveNote, reload: onReload,
      }) : null,
      list && graph.nodes.length ? h('div', { className: 'sfa-outline', 'aria-label': '流程文字', 'data-flow-outline': '', ref: outline,
        onScroll: (event) => { layer.outlineY = event.currentTarget.scrollTop } },
        h('h3', null, '节点'),
        h('ul', { className: 'sfa-outline-nodes' }, graph.nodes.map((node) => {
          const child = sameNote(nodeDetails, node.id)?.childId
          return h('li', { key: node.id },
            h('button', { className: 'sfa-node-text', type: 'button', 'aria-pressed': selection === node.id, onClick: () => choose(node) }, node.label),
            nodeAction('note', node),
            child ? nodeAction('child', node) : h(Button, { label: '建子流程', icon: 'plus',
              'data-flow-node-create': node.id, 'aria-disabled': !!subflowOpening, onClick: () => onOpenSubflow(node) }))
        })),
        graph.edges.length ? h('h3', null, '连线与条件') : null,
        graph.edges.length ? h('ul', null, graph.edges.map((edge, index) =>
          h('li', { key: edge.id || index }, `${byNode.get(edge.from)?.label ?? edge.from} → ${byNode.get(edge.to)?.label ?? edge.to}${edge.label ? ` · ${edge.label}` : ''}`))) : null) : null,
      nodeError ? h('p', { className: 'sfa-node-error sfa-error', role: 'alert' }, nodeError) : null,
      actions.bar,
      activeEdge && !actions.active ? h('div',{ref:contextBar,className:'sfa-node-context','data-edge-actions':''},
        h('span',null,byNode.get(activeEdge.from).label+' → '+byNode.get(activeEdge.to).label),
        h(Button,{label:activeEdge.label?'编辑文字':'添加文字',icon:'pencil',disabled:edgeDisabled,
          onClick:event=>editEdge(event,chosenEdge.index)}),
        h(Button,{label:'修改连线',icon:'connect',disabled:edgeDisabled,onClick:()=>actions.edgeForm(chosenEdge.index)}),
        h(Button,{label:'删除连线',icon:'trash',iconOnly:true,disabled:edgeDisabled,onClick:()=>actions.removeEdge(activeEdge)})) : null,
      selectedNode && !actions.active ? h('div', { ref: contextBar, className: 'sfa-node-context',
        'data-flow-node-context': selectedNode.id, onMouseDownCapture: editCoveredNode },
        h('span', null, h(Icon, { kind: 'info', size: 16 }), `已选中「${selectedNode.label}」`),
        h('select',{'aria-label':'节点类型',className:'sfa-kind',disabled:!inline.enabled || !!info,value:selectedNode.kind,
          onChange:e=>actions.kind(selectedNode.id,e.target.value)},
          h('option',{value:'step'},'步骤'),h('option',{value:'decision'},'判断')),
        h(Button, { label:'添加下一步', icon:'plus', 'data-flow-append':selectedNode.id, disabled:!inline.enabled || !!info,
          onClick:()=>inline.add(selectedNode.id) }),
        h(Button, {
          label: subflowOpening === selectedNode.id ? '正在打开…' : sameNote(nodeDetails, selectedNode.id)?.childId ? `进入「${selectedNode.label}」子流程` : '建子流程',
          icon: sameNote(nodeDetails, selectedNode.id)?.childId ? 'drill' : 'plus', 'data-flow-context-open': selectedNode.id,
          'data-has-child': !!sameNote(nodeDetails, selectedNode.id)?.childId, disabled:inline.active, 'aria-disabled': !!subflowOpening,
          onClick: () => onOpenSubflow(selectedNode),
        }),
        h(Button,{label:'新增连线',icon:'connect',iconOnly:true,disabled:edgeDisabled,onClick:()=>actions.edgeForm(-1,selectedNode.id)}),
        h(Button,{label:'删除节点',icon:'trash',iconOnly:true,disabled:edgeDisabled,onClick:()=>actions.removeNode(selectedNode.id)})) : null,
      dragIssue || layoutOperation?.error ? h('div', { className: 'sfa-layout-bar' },
        h('p', { id: 'sfa-layout-status', 'data-flow-layout-status': '',
          role: layoutOperation?.error || dragIssue ? 'alert' : 'status',
          className: layoutOperation?.error || dragIssue ? 'sfa-error' : 'sfa-muted' },
        layoutOperation?.error || dragIssue),
        h('div', { className: 'sfa-layout-actions' },
          layoutOperation?.transaction || layoutOperation?.reload ? h(Button, {
            label: layoutOperation.reload ? '读取最新布局' : '重试保存', 'data-flow-layout-retry': '',
            disabled: !layoutAvailable, onClick: onRetryLayout,
          }) : null,
          dragIssue ? h(Button,{label:'关闭提示',iconOnly:true,icon:'close',onClick:()=>setDragIssue('')}) : null)) : null,
      h('footer', { className: 'sfa-map-footer' },
        h('div', { className: 'sfa-legend', 'aria-label': '连线图例' },
          h('span', null, h('i', { 'aria-hidden': true }), '主流程'),
          h('span', null, h('i', { className: 'sfa-supplement', 'aria-hidden': true }), '补充处理'),
          h('span', null, h('i', { className: 'sfa-rejection', 'aria-hidden': true }), '驳回'),
          h('span', null, h('i', { className: 'sfa-exception', 'aria-hidden': true }), '退回')),
        h('div', { className: 'sfa-zoom', role: 'group', 'aria-label': '流程图操作' },
          h(Button, { label:'撤销', icon:'undo', iconOnly:true, 'data-flow-layout-undo':'',
            disabled:layoutBlocked || !layout.canUndo, onClick:()=>sendLayout('undo') }),
          h(Button, { label:'恢复自动排版', icon:'reset', iconOnly:true, 'data-flow-layout-reset':'',
            disabled:layoutBlocked || !hasOverrides, onClick:()=>sendLayout('reset') }),
          h(Button, { label: '流程文字', icon: 'list', iconOnly: true, 'aria-pressed': list, disabled: !graph.nodes.length,
            onClick() { layer.list = !list; setList(!list); if (list && info && !info.fromGraph) closeNote(false) } }),
          h(Button, { label: '缩小', icon: 'minus', iconOnly: true, disabled: !drawing.chart || zoomValue <= minimumZoom,
            onClick: () => zoomTo(Math.max(minimumZoom, zoomValue / 1.2)) }),
          h('span', { className: 'sfa-zoom-value', 'aria-label': '当前缩放' }, drawing.chart ? `${Math.round(zoomValue * 100)}%` : '—'),
          h(Button, { label: '放大', icon: 'plus', iconOnly: true, disabled: !drawing.chart || zoomValue >= maximumZoom,
            onClick: () => zoomTo(Math.min(maximumZoom, zoomValue * 1.2)) }),
          h(Button, { label: '适应宽度', icon: 'fit', disabled: !drawing.chart, onClick: fitWidth }))))
  }
}
