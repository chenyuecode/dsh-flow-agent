import { canPlaceNode, flowMeasurer, renderFlow } from './diagram/flow.mjs'
import { maxTextLength } from './api.mjs'
import { flowObstacles, placeNodeControls, placeNoteCard } from './node-controls.mjs'

const minimumZoom = 0.16
const maximumZoom = 2.4
const noDetails = {}
const noLayout = { positions: {}, revision: 0, canUndo: false }
const dragThreshold = 4
const moveKeys = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

function browserMeasurer() {
  const canvas = document.createElement('canvas').getContext('2d')
  if (!canvas) return undefined
  return (text, { fontSize, bold }) => {
    canvas.font = `${bold ? '600 ' : ''}${fontSize}px system-ui, -apple-system, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif`
    return canvas.measureText(text).width
  }
}

export function drawGraph(graph, positions) {
  if (!graph.nodes.length) return { chart: null }
  try {
    const widths = Object.create(null)
    const chart = renderFlow(graph, flowMeasurer(widths, browserMeasurer()), positions)
    return { chart, widths }
  } catch {
    return { failed: true }
  }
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

function localRect(node, parent) {
  const rect = node.getBoundingClientRect()
  return { x: rect.left - parent.left, y: rect.top - parent.top, w: rect.width, h: rect.height }
}

function unionFrame(left, right) {
  const x = Math.min(left.x, right.x)
  const y = Math.min(left.y, right.y)
  return { x, y, width: Math.max(left.x + left.width, right.x + right.width) - x,
    height: Math.max(left.y + left.height, right.y + right.height) - y }
}

function paintDrag(drag, position, allowed) {
  drag.button.dataset.layoutDrag = allowed ? 'moving' : 'blocked'
  drag.button.style.transform = `translate(${(position.x - drag.shape.cx) * drag.scale}px, ${(position.y - drag.shape.cy) * drag.scale}px)`
  drag.svgNode?.setAttribute('transform', `translate(${position.x - drag.shape.cx}, ${position.y - drag.shape.cy})`)
}

function clearDrag(drag) {
  delete drag.button.dataset.layoutDrag
  drag.button.style.removeProperty('transform')
  drag.svgNode?.removeAttribute('transform')
}

export function createGraphCanvas(React, { Button, Icon }) {
  const h = React.createElement
  const { useLayoutEffect, useMemo, useRef, useState } = React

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
        if (!card.current.contains(event.target) && !event.target.closest?.('[data-flow-node-info]')) close(false)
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
    graph, drawing, revision, loading, depth, label, layer, nodeDetails = noDetails, subflowOpening,
    nodeError, onOpenSubflow, onSaveNote, onReload,
    layout = noLayout, layoutAvailable, layoutOperation, onUpdateLayout, onRetryLayout,
  }) {
    const pane = useRef(null)
    const stage = useRef(null)
    const art = useRef(null)
    const outline = useRef(null)
    const [width, setWidth] = useState(0)
    const [zoom, setZoom] = useState(layer.zoom || 'auto')
    const [list, setList] = useState(!!layer.list)
    const [selection, setSelection] = useState(layer.node)
    const [info, setInfo] = useState(null)
    const [editingLayout, setEditingLayout] = useState(false)
    const [frame, setFrame] = useState(layer.layoutFrame)
    const [dragIssue, setDragIssue] = useState('')
    const openNote = useRef(null)
    const pointer = useRef(null)
    const settling = useRef(null)
    const anchor = useRef(null)
    const previousFrame = useRef(null)
    const artSvg = useRef(null)
    useLayoutEffect(() => {
      const node = stage.current
      const measure = () => setWidth(node.clientWidth)
      measure()
      if (!globalThis.ResizeObserver) {
        window.addEventListener('resize', measure)
        return () => window.removeEventListener('resize', measure)
      }
      const observer = new ResizeObserver(measure)
      observer.observe(node)
      return () => observer.disconnect()
    }, [])

    const geometry = drawing.chart?.geometry
    const chartBounds = geometry?.viewBox
    const bounds = useMemo(() => chartBounds && frame ? unionFrame(chartBounds, frame) : chartBounds, [chartBounds, frame])
    const fit = chartBounds && width ? Math.max(minimumZoom, Math.min(1, (width - 34) / chartBounds.width)) : 1
    const scale = zoom === 'auto' ? Math.max(0.78, fit) : zoom === 'fit' ? fit : zoom
    const placements = useMemo(() => geometry ? placeNodeControls(geometry, nodeDetails, scale) : null, [geometry, nodeDetails, scale])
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
    }, [frame, bounds, scale, editingLayout])
    useLayoutEffect(() => {
      if (pointer.current && (pointer.current.revision !== revision || pointer.current.layoutRevision !== layout.revision)) {
        cancelDrag()
        setDragIssue('这层流程图已更新，请重新拖动。')
      }
      if (settling.current && !layoutOperation?.pending) {
        clearDrag(settling.current)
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
      if (!editingLayout) return undefined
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
    }, [editingLayout])
    const status = graph.nodes.length ? `第 ${revision} 版` : '等待梳理'
    const selectedNode = byNode.get(selection)
    const layoutBlocked = !layoutAvailable || !geometry || !!layoutOperation?.pending || !!layoutOperation?.transaction || !!layoutOperation?.reload
    const hasOverrides = Object.keys(layout.positions).length > 0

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
      changeZoom('fit')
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

    function toggleLayout() {
      setDragIssue('')
      if (!editingLayout) {
        closeNote(false)
        reserveSpace()
      }
      setEditingLayout(!editingLayout)
    }

    function cancelDrag() {
      const drag = pointer.current
      if (!drag) return
      pointer.current = null
      if (drag.button.hasPointerCapture(drag.id)) drag.button.releasePointerCapture(drag.id)
      clearDrag(drag)
    }

    function startDrag(event, shape) {
      if (!editingLayout || layoutBlocked || pointer.current || !event.isPrimary || event.button !== 0) return
      const button = event.currentTarget
      const chart = art.current.getBoundingClientRect()
      button.setPointerCapture(event.pointerId)
      button.focus({ preventScroll: true })
      if (!frame) reserveSpace()
      changeZoom(scale)
      setDragIssue('')
      pointer.current = {
        id: event.pointerId, button, shape, scale, revision, layoutRevision: layout.revision,
        startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
        grabX: shape.cx - bounds.x - (event.clientX - chart.left) / scale,
        grabY: shape.cy - bounds.y - (event.clientY - chart.top) / scale,
        svgNode: artSvg.current.querySelector(`.fc-node[data-node-id="${CSS.escape(shape.id)}"]`),
      }
    }

    function previewDrag(drag) {
      const chart = art.current.getBoundingClientRect()
      const position = { x: bounds.x + (drag.x - chart.left) / drag.scale + drag.grabX,
        y: bounds.y + (drag.y - chart.top) / drag.scale + drag.grabY }
      const viewport = stage.current.getBoundingClientRect()
      const inside = drag.x >= viewport.left && drag.x < viewport.right && drag.y >= viewport.top && drag.y < viewport.bottom
      drag.position = position
      drag.allowed = inside && canPlaceNode(geometry.nodes, drag.shape.id, position)
      paintDrag(drag, position, drag.allowed)
    }

    function moveDrag(event) {
      const drag = pointer.current
      if (!drag || drag.id !== event.pointerId) return
      if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < dragThreshold) return
      drag.moved = true
      drag.x = event.clientX
      drag.y = event.clientY
      previewDrag(drag)
    }

    function sendLayout(operation, nodeId, position) {
      if (operation !== 'move') changeZoom(scale)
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
      pointer.current = null
      if (drag.button.hasPointerCapture(drag.id)) drag.button.releasePointerCapture(drag.id)
      if (drag.moved && !drag.allowed) setDragIssue('该处无法放置，请把节点移到画布内有足够空隙的位置。')
      if (drag.moved && drag.allowed && !layoutBlocked
        && Math.hypot(drag.position.x - drag.shape.cx, drag.position.y - drag.shape.cy) > 0.01
        && sendLayout('move', drag.shape.id, drag.position)) {
        settling.current = drag
      } else {
        clearDrag(drag)
      }
    }

    function keyMove(event, shape) {
      const direction = moveKeys[event.key]
      if (!editingLayout || !direction || event.altKey || event.metaKey || event.ctrlKey) return
      event.preventDefault()
      if (layoutBlocked || pointer.current) return
      const step = event.shiftKey ? 48 : 12
      const position = { x: shape.cx + direction[0] * step, y: shape.cy + direction[1] * step }
      if (!canPlaceNode(geometry.nodes, shape.id, position)) {
        setDragIssue('该处无法放置，请把节点移到画布内有足够空隙的位置。')
        return
      }
      if (!frame) reserveSpace()
      changeZoom(scale)
      sendLayout('move', shape.id, position)
    }

    function choose(node) {
      layer.node = node.id
      setSelection(node.id)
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
        style: box ? cssBox(box, bounds, scale) : undefined,
        title, 'aria-label': isInfo ? `查看「${node.label}」说明${note ? '（已填写）' : ''}` : `进入「${node.label}」子流程`,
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
      'data-layout-editing': editingLayout, 'data-layout-busy': layoutBlocked },
      h('header', { className: 'sfa-pane-head' },
        h('div', { className: 'sfa-pane-heading' },
          h(Icon, { kind: 'flow', size: 19 }),
          h('div', { className: 'sfa-heading-copy' },
            h('h2', null, depth ? `${label}子流程` : '流程图'),
            graph.title ? h('p', { title: graph.title }, graph.title) : null)),
        h('div', { className: 'sfa-map-heading-actions' },
          h(Button, { label: '调整布局', icon: 'move', 'data-flow-layout-toggle': '', 'aria-pressed': editingLayout,
            disabled: !editingLayout && (!geometry || !layoutAvailable), onClick: toggleLayout }),
          h('span', { className: 'sfa-revision' }, status))),
      h('div', {
        className: 'sfa-stage', ref: stage, role: 'region', 'aria-label': '流程图画布',
        'data-layout-frame': !!frame,
        tabIndex: drawing.chart ? 0 : undefined,
        onScroll(event) {
          layer.stageX = event.currentTarget.scrollLeft
          layer.stageY = event.currentTarget.scrollTop
          if (pointer.current?.moved) previewDrag(pointer.current)
        },
      },
      drawing.chart ? h('div', { className: 'sfa-plot', 'data-subflow': !!depth },
        h('div', {
          className: 'sfa-art', 'data-flow-art': '', style: { width: (bounds.width + placements.extraWidth) * scale, height: bounds.height * scale }, ref: art,
        },
        h('div', { className: 'sfa-art-svg', ref: artSvg, style: cssBox({ x: chartBounds.x, y: chartBounds.y,
          w: chartBounds.width, h: chartBounds.height }, bounds, scale),
          dangerouslySetInnerHTML: { __html: drawing.chart.svg } }),
        geometry.nodes.map((shape) => {
          const node = byNode.get(shape.id)
          return h(React.Fragment, { key: node.id },
            h('button', {
              className: 'sfa-node-select', style: cssBox(shape, bounds, scale), type: 'button',
              'aria-label': `${editingLayout ? '移动' : '选择'}「${node.label}」`,
              'aria-pressed': editingLayout ? undefined : selection === node.id,
              'aria-disabled': editingLayout && layoutBlocked ? true : undefined,
              'aria-describedby': editingLayout ? 'sfa-layout-status' : undefined,
              'data-flow-node-select': node.id, 'data-shape': shape.shape,
              onClick: () => { if (!editingLayout) choose(node) },
              onPointerDown: (event) => startDrag(event, shape), onPointerMove: moveDrag, onPointerUp: dropDrag,
              onPointerCancel: (event) => { if (pointer.current?.id === event.pointerId) cancelDrag() },
              onLostPointerCapture: (event) => { if (pointer.current?.id === event.pointerId) cancelDrag() },
              onKeyDown: (event) => keyMove(event, shape),
            }),
            editingLayout ? null : controlsByNode.get(node.id)?.map((box) => nodeAction(box.kind, node, box)))
        }))) : h('div', { className: 'sfa-empty sfa-map-empty' },
        h('span', { className: 'sfa-empty-icon' }, h(Icon, { size: 29 })),
        h('h3', null, drawing.failed ? '流程图暂时无法显示'
          : loading ? '正在读取流程图…' : depth ? '子流程图暂为空白' : '流程图将在这里生成'),
        h('p', null, drawing.failed ? '可打开流程文字，查看节点和连线。'
          : depth ? '在这一层补充步骤和条件。' : '从左侧发送流程步骤和分支，后续补充会更新这张图。'))),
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
      selectedNode && !editingLayout ? h('div', { className: 'sfa-node-context', 'data-flow-node-context': selectedNode.id },
        h('span', null, h(Icon, { kind: 'info', size: 16 }), `已选中「${selectedNode.label}」`),
        h(Button, {
          label: subflowOpening === selectedNode.id ? '正在打开…' : sameNote(nodeDetails, selectedNode.id)?.childId ? `进入「${selectedNode.label}」子流程` : '建子流程',
          icon: sameNote(nodeDetails, selectedNode.id)?.childId ? 'drill' : 'plus', 'data-flow-context-open': selectedNode.id,
          'data-has-child': !!sameNote(nodeDetails, selectedNode.id)?.childId, 'aria-disabled': !!subflowOpening,
          onClick: () => onOpenSubflow(selectedNode),
        })) : null,
      editingLayout || layoutOperation?.pending || layoutOperation?.error ? h('div', { className: 'sfa-layout-bar' },
        h('p', { id: 'sfa-layout-status', 'data-flow-layout-status': '',
          role: layoutOperation?.error || dragIssue ? 'alert' : 'status',
          className: layoutOperation?.error || dragIssue ? 'sfa-error' : 'sfa-muted' },
        layoutOperation?.pending ? '正在保存布局…' : layoutOperation?.error || dragIssue || '拖动节点调整位置，也可使用方向键。'),
        h('div', { className: 'sfa-layout-actions' },
          layoutOperation?.transaction || layoutOperation?.reload ? h(Button, {
            label: layoutOperation.reload ? '读取最新布局' : '重试保存', 'data-flow-layout-retry': '',
            disabled: !layoutAvailable, onClick: onRetryLayout,
          }) : null,
          editingLayout ? h(React.Fragment, null,
            h(Button, { label: '撤销', 'data-flow-layout-undo': '', disabled: layoutBlocked || !layout.canUndo,
              onClick: () => sendLayout('undo') }),
            h(Button, { label: '恢复自动排版', 'data-flow-layout-reset': '', disabled: layoutBlocked || !hasOverrides,
              onClick: () => sendLayout('reset') })) : null)) : null,
      h('footer', { className: 'sfa-map-footer' },
        h('div', { className: 'sfa-legend', 'aria-label': '连线图例' },
          h('span', null, h('i', { 'aria-hidden': true }), '主流程'),
          h('span', null, h('i', { className: 'sfa-supplement', 'aria-hidden': true }), '补充处理'),
          h('span', null, h('i', { className: 'sfa-exception', 'aria-hidden': true }), '退回')),
        h('div', { className: 'sfa-zoom', role: 'group', 'aria-label': '流程图操作' },
          h(Button, { label: '流程文字', icon: 'list', iconOnly: true, 'aria-pressed': list, disabled: !graph.nodes.length,
            onClick() { layer.list = !list; setList(!list); if (list && info && !info.fromGraph) closeNote(false) } }),
          h(Button, { label: '缩小', icon: 'minus', iconOnly: true, disabled: !drawing.chart || scale <= minimumZoom,
            onClick: () => zoomTo(Math.max(minimumZoom, scale / 1.2)) }),
          h('span', { className: 'sfa-zoom-value', 'aria-label': '当前缩放' }, drawing.chart ? `${Math.round(scale * 100)}%` : '—'),
          h(Button, { label: '放大', icon: 'plus', iconOnly: true, disabled: !drawing.chart || scale >= maximumZoom,
            onClick: () => zoomTo(Math.min(maximumZoom, scale * 1.2)) }),
          h(Button, { label: '适应宽度', icon: 'fit', disabled: !drawing.chart, onClick: fitWidth }))))
  }
}
