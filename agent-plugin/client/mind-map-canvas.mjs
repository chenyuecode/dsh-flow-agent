import { createMagnets, snapPosition } from './magnetic.mjs'
import { mindToggleInset } from './diagram/mind-map.mjs'
import { canPlaceNode } from './diagram/flow.mjs'
import { drawGraph, unionFrame, projectionRatio, useDiagramViewport } from './graph-canvas.mjs'
import { MIND_TOPIC_LIMIT } from '../shared/diagram-limits.mjs'
import { mindEditImpact } from '../shared/mind-tree.mjs'

function revealParents(graph, folded, ids) {
  if (!folded.size) return folded
  const parents = new Map(graph.edges.map(edge => [edge.to, edge.from]))
  const next = new Set(folded)
  for (const id of ids) {
    for (let parent = parents.get(id); parent !== undefined; parent = parents.get(parent)) next.delete(parent)
  }
  return next.size === folded.size ? folded : next
}

export function createMindMapCanvas(React, { Button, Icon, EmptyCanvas }) {
  const h = React.createElement
  const { useEffect, useLayoutEffect, useMemo, useRef, useState } = React
  const useMagnets = createMagnets(React)
  return function MindMapCanvas({ graph, branches, drawing, project, fullscreenButton, revision, edit, loading, layer, selectedId, onSelect, selectionLocked, inline, actions, layout, layoutOperation, onUpdateLayout, onRetryLayout }) {
    const stage = useRef(null)
    const [width, setWidth] = useState(0)
    const [zoom, setZoom] = useState(layer.zoom ?? 'fit')
    const [folded, setFolded] = useState(() => layer.folded ?? new Set())
    const full = graph.nodes.length >= MIND_TOPIC_LIMIT
    const lastRevision = useRef(revision)
    const [highlight, setHighlight] = useState(null)
    const art = useRef(null)
    const [frame, setFrame] = useState(null)
    const [preview, setPreview] = useState(null)
    const [issue, setIssue] = useState('')
    const pointer = useRef(null)
    const suppressClick = useRef(false)
    const firstClick = useRef(null)
    const previousView = useRef(null)
    const positions = layout?.positions
    const connections = layout?.connections
    // A selected topic may be inside a folded branch when F2 comes from the composer.
    // Only a successful edit should leave that path expanded.
    const collapsed = useMemo(() => {
      if (inline.parentId) return revealParents(graph, folded, [inline.parentId, selectedId])
      if (inline.key?.startsWith('node:')) return revealParents(graph, folded, [inline.key.slice(5)])
      return folded
    }, [graph, folded, inline.key, inline.parentId, selectedId])
    const shown = useMemo(() => collapsed.size ? drawGraph(graph, positions, 'mindmap', collapsed, branches, project, connections) : drawing,
      [graph, drawing, positions, collapsed, branches, project, connections])
    const chart = shown.chart
    const chartBox = chart?.geometry.viewBox
    const bounds = useMemo(() => chartBox && frame ? unionFrame(chartBox,frame) : chartBox, [chartBox, frame])
    const fit = chartBox && width ? Math.max(.03, Math.min(1, (width - 32) / chartBox.width)) : 1
    const ratio = project ? projectionRatio : 1
    const zoomValue = zoom === 'fit' ? fit : zoom
    const scale = zoomValue * ratio
    useDiagramViewport(React, stage, ratio)
    function showTopic(id) {
      const rect = stage.current.querySelector(`[data-mind-select="${CSS.escape(id)}"]`)?.getBoundingClientRect()
      if (!rect) return
      const view = stage.current.getBoundingClientRect()
      const delta = (start, end, min, max) => start < min + 8 ? start - min - 8 : Math.max(0, end - max + 8)
      stage.current.scrollBy(delta(rect.left, rect.right, view.left, view.right), delta(rect.top, rect.bottom, view.top, view.bottom))
    }
    useLayoutEffect(() => {
      const before = previousView.current
      previousView.current = { frame, bounds, scale, width }
      if (!bounds || !frame || frame !== before?.frame || !before.bounds) return
      // A topic dropped near the edge in fullscreen can be outside the smaller workspace.
      if ((before.width > width && width < frame.surfaceWidth) || before.scale < scale) showTopic(frame.nodeId)
      if (before.scale !== scale) return
      // Expanding the drawing past the left or top edge must not shift everything else.
      stage.current.scrollLeft += (before.bounds.x - bounds.x) * scale
      stage.current.scrollTop += (before.bounds.y - bounds.y) * scale
    }, [frame, bounds, scale, width])
    useLayoutEffect(() => {
      if (!layoutOperation?.pending && !pointer.current) setPreview(null)
    }, [layoutOperation?.pending, layout?.revision])
    const visible = useMemo(() => preview ? drawGraph(graph, { ...positions, [preview.id]:preview.position }, 'mindmap', collapsed, branches, project, connections).chart ?? chart : chart,
      [graph, positions, collapsed, branches, chart, preview, project, connections])
    const svgContent = useMemo(() => ({ __html: visible?.svg ?? '' }), [visible?.svg])
    const blocked = !chart || selectionLocked || !inline.enabled || layoutOperation?.pending || layoutOperation?.transaction || layoutOperation?.reload
    const magnets = useMagnets({nodes:chart?.geometry.nodes, stage, art, scale, bounds, revision,
      layoutRevision:layout?.revision, blocked, selected:selectedId, connect:actions.connect, mind:true})
    const centerId = graph.nodes[0]?.id
    const parentId = graph.edges.find(edge => edge.to === selectedId)?.from
    function cancel() {
      const d = pointer.current
      if (!d) return
      pointer.current = null
      magnets.setGuides([])
      if (d.button.hasPointerCapture(d.pointerId)) d.button.releasePointerCapture(d.pointerId)
      setPreview(null)
    }
    useLayoutEffect(() => {
      function escape(event) {
        if (event.key !== 'Escape' || !pointer.current) return
        event.preventDefault()
        event.stopPropagation()
        suppressClick.current = true
        cancel()
        setIssue('')
      }
      document.addEventListener('keydown',escape,true)
      return () => { document.removeEventListener('keydown',escape,true); cancel() }
    }, [revision, layout?.revision, blocked, scale])
    function sendLayout(operation, nodeId, position) {
      if (blocked || !onUpdateLayout({operation,nodeId,position,expectedRevision:revision,expectedLayoutRevision:layout?.revision ?? 0})) return
      if (operation === 'reset') setFrame(null)
      if (operation !== 'move') return
      // The plot normally centers its tight SVG. Keep the current paper and zoom on drop,
      // or moving a lone center would appear to snap it straight back to its starting point.
      const w = Math.max(bounds.width, (stage.current.clientWidth - 32) / scale)
      const h = Math.max(bounds.height, (stage.current.clientHeight - 32) / scale)
      setFrame({ x:bounds.x-(w-bounds.width)/2, y:bounds.y-(h-bounds.height)/2, width:w, height:h, nodeId, surfaceWidth:width })
      layer.zoom = zoomValue
      setZoom(zoomValue)
      setPreview({ id: nodeId, position })
    }
    function start(event, node) {
      if (pointer.current || !event.isPrimary || event.button !== 0) return
      suppressClick.current = false
      if (blocked || magnets.drawing) return
      const button = event.currentTarget
      pointer.current = { pointerId:event.pointerId, button, node, startX:event.clientX, startY:event.clientY,
        scrollX:stage.current.scrollLeft, scrollY:stage.current.scrollTop, scale }
      button.setPointerCapture(event.pointerId)
      button.focus({preventScroll:true})
      setIssue('')
    }
    function target(event, d) {
      const dx = event.clientX - d.startX + stage.current.scrollLeft - d.scrollX
      const dy = event.clientY - d.startY + stage.current.scrollTop - d.scrollY
      if (Math.hypot(dx,dy) < 4) return null
      return {x:Math.round(d.node.cx + dx/d.scale),y:Math.round(d.node.cy + dy/d.scale)}
    }
    function move(event, drop) {
      const d = pointer.current
      if (!d || d.pointerId !== event.pointerId) return
      const raw = target(event,d)
      const {position,guides} = raw ? snapPosition(chart.geometry.nodes,graph.edges,d.node,raw,d.scale,event.altKey) : {position:null,guides:[]}
      if (position) suppressClick.current = true
      const rect = stage.current.getBoundingClientRect()
      const valid = position && event.clientX >= rect.left && event.clientX < rect.right
        && event.clientY >= rect.top && event.clientY < rect.bottom
        && canPlaceNode(chart.geometry.nodes,d.node.id,position)
      if (drop) {
        cancel()
        if (valid && (position.x!==d.node.cx || position.y!==d.node.cy)) sendLayout('move',d.node.id,position)
        setIssue(position && !valid ? '这个位置与其他主题重叠或超出画布范围。' : '')
      } else {
        magnets.setGuides(valid?guides:[])
        setPreview(valid ? {id:d.node.id,position} : null)
      }
    }
    function keyMove(event,node) {
      if (event.ctrlKey || event.altKey || event.metaKey || event.nativeEvent.isComposing || pointer.current) return
      if (!blocked && event.key === 'F2') {
        event.preventDefault()
        inline.node(node)
        return
      }
      if (blocked) return
      if (event.key === 'Delete') {event.preventDefault(); actions.removeNode(node.id); return}
      if (event.key === 'Escape') { cancel(); setIssue(''); return }
      const vector = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key]
      if (!vector) return
      event.preventDefault()
      const distance = event.shiftKey ? 32 : 8
      const position = {x:node.cx+vector[0]*distance,y:node.cy+vector[1]*distance}
      if (canPlaceNode(chart.geometry.nodes,node.id,position)) { setIssue(''); sendLayout('move',node.id,position) }
      else setIssue('这个位置与其他主题重叠或超出画布范围。')
    }

    useLayoutEffect(() => {
      if (revision === lastRevision.current) return
      lastRevision.current = revision
      if (edit?.after !== revision) return
      const changed = new Set(mindEditImpact(edit).ids)
      setHighlight(changed)
      const next = revealParents(graph, folded, changed)
      if (next !== folded) { layer.folded = next; setFolded(next) }
    }, [revision, edit, graph, folded, layer])

    useEffect(() => {
      if (!highlight) return
      if (highlight.size === 1) showTopic(highlight.values().next().value)
      const timer = setTimeout(() => setHighlight(null), 2400)
      return () => clearTimeout(timer)
    }, [highlight])

    useLayoutEffect(() => {
      const surface = stage.current
      const measure = () => setWidth(surface.clientWidth)
      measure()
      const observer = new ResizeObserver(measure)
      observer.observe(surface)
      return () => observer.disconnect()
    }, [])

    function toggle(id) {
      const next = new Set(folded)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      layer.folded = next
      setFolded(next)
    }

    function resize(value) {
      cancel()
      if (value === 'fit') {
        setFrame(null)
        if (project) value = fit / ratio
      }
      layer.zoom = value
      setZoom(value)
    }

    function topicControls(node) {
      const left = (node.x - bounds.x) * scale
      const top = (node.y - bounds.y) * scale
      const width = node.w * scale, height = node.h * scale
      // Keep the entire hit area inside the node, away from its outgoing curve.
      const onLeft = node.direction === 'left'
      const toggleX = left + (onLeft ? mindToggleInset * scale : width - mindToggleInset * scale)
      const hitWidth = 14 * scale
      const hitHeight = Math.min(height - 4 * scale, Math.max(24, 26 * scale))
      const iconSize = Math.min(project ? 20 : 16, 13 * scale)
      return h(React.Fragment, { key: node.id },
        h('button', {
          type: 'button', className: 'sfa-mind-select', 'data-mind-select': node.id,
          'data-changed': highlight?.has(node.id) || undefined, 'aria-pressed': selectedId === node.id,
          'aria-label': `选择「${node.path.join(' › ')}」`, title: node.path.join(' › ') + ' · 双击改字，按住拖动',
          disabled: selectionLocked || inline.active, 'data-layout-drag': preview?.id === node.id ? 'moving' : undefined,
          style: { left, top, width, height },
          onClick(event) {
            if ((event.detail && suppressClick.current) || event.detail > 1) return
            firstClick.current = event.detail ? { id: node.id, previous: selectedId } : null
            onSelect(node.id)
          },
          onDoubleClick(event) {
            if (blocked || suppressClick.current) return
            // A double click includes a single click. Keep a pending draft on its prior branch.
            const first = firstClick.current
            firstClick.current = null
            if (first?.id === node.id && first.previous !== node.id) onSelect(first.previous)
            event.currentTarget.focus({ preventScroll: true })
            inline.node(node)
          },
          onPointerDown: e=>start(e,node), onPointerMove: e=>move(e,false), onPointerUp: e=>move(e,true),
          onPointerCancel: cancel, onLostPointerCapture: e=>{if(pointer.current?.pointerId === e.pointerId)cancel()},
          onKeyDown: e=>keyMove(e,node),
        }),
        magnets.ports(node,{left,top,width,height}),
        inline.render('node:' + node.id, { left,top,width,height }),
        node.children ? h('button', {
          type: 'button', className: 'sfa-mind-toggle', 'data-mind-toggle': node.id,
          disabled: inline.active,
          'aria-expanded': !node.closed, 'aria-label': `${node.closed ? '展开' : '收起'}「${node.label}」分支`,
          title: `${node.closed ? '展开' : '收起'} ${node.children} 个子主题`, onClick: () => toggle(node.id),
          'data-side': onLeft ? 'left' : 'right',
          style: { left: toggleX - hitWidth / 2, top: top + (height - hitHeight) / 2,
            width: hitWidth, height: hitHeight },
        }, h(Icon, { kind: 'chevron', size: iconSize })) : null)
    }

    function addBox() {
      const nodes = chart.geometry.nodes
      const source = nodes.find(node=>node.id===inline.parentId) ?? nodes[0]
      const width = 185
      const gap = 12
      const left = (source.x - bounds.x) * scale + (source.direction === 'left' ? -width-gap : source.w*scale+gap)
      return { left,top:(source.y-bounds.y)*scale,width,height:source.h*scale }
    }

    return h('section', { className: 'sfa-pane sfa-map', 'aria-label': '脑图', 'data-mind-map': '', 'data-connecting':magnets.drawing || undefined, 'data-layout-busy':blocked },
      h('header', { className: 'sfa-pane-head' },
        h('div', { className: 'sfa-pane-heading' }, h(Icon, { kind: 'mind', size: 19 }),
          h('div', { className: 'sfa-heading-copy' }, h('h2', null, '脑图'),
            graph.title ? h('p', { title: graph.title }, graph.title) : null)),
        h('div',{className:'sfa-map-heading-actions'},
          chart ? h('span', { className: 'sfa-revision', 'data-mind-count': graph.nodes.length,
            'data-dsh-state': full ? 'attention' : undefined, title: '主题总数包含中心主题和折叠项' },
            full ? `已达 ${MIND_TOPIC_LIMIT} 个主题上限` : `${graph.nodes.length} / ${MIND_TOPIC_LIMIT} 个主题`) : null,
          fullscreenButton,
          revision ? h('span', { className: 'sfa-revision' }, `第 ${revision} 版`) : null)),
      h('div', { ref: stage, className: 'sfa-stage', 'data-dsh-part': 'results', role: 'region', 'aria-label': '脑图画布', tabIndex: chart ? 0 : undefined,
        'data-layout-frame': !!frame, 'data-layout-revision': layout?.revision ?? 0 },
        chart ? h('div', { className: 'sfa-plot', 'data-subflow': 'true' },
          h('div', { className: 'sfa-art', ref:art, style: { width: bounds.width * scale, height: bounds.height * scale,
              '--sfa-mind-port-scale': Math.min(1, .9 * scale) } },
            h('div', { className: 'sfa-art-svg', style: { left:(visible.geometry.viewBox.x-bounds.x)*scale, top:(visible.geometry.viewBox.y-bounds.y)*scale,
                width:visible.geometry.viewBox.width*scale, height:visible.geometry.viewBox.height*scale },
              dangerouslySetInnerHTML: svgContent }),
            visible.geometry.nodes.map(topicControls), magnets.overlay(),
            inline.key === 'add' ? inline.render('add',addBox()) : null)) : h(EmptyCanvas, {
          loading, editing: inline.active, title: shown.failed ? '脑图暂时无法显示' : loading ? '正在读取脑图…' : '从中心主题开始',
          error: shown.failed && '请重新打开当前会话。',
        }, inline.render('add') ?? h(Button, { label:'输入中心主题', icon:'plus',
          'data-mind-add':'', disabled:!inline.enabled, onClick:()=>inline.add(null) }))),
      actions.bar,
      issue || layoutOperation?.error ? h('div',{className:'sfa-layout-bar'},
        h('p',{role:issue || layoutOperation?.error ? 'alert':'status',className:issue || layoutOperation?.error ? 'sfa-error':'sfa-muted'},
          layoutOperation?.error || issue),
        h('div',{className:'sfa-layout-actions'},
          layoutOperation?.reload || layoutOperation?.transaction ? h(Button,{label:layoutOperation.reload?'读取最新布局':'重试保存',onClick:onRetryLayout}) : null,
          issue ? h(Button,{label:'关闭提示',icon:'close',iconOnly:true,onClick:()=>setIssue('')}) : null)) : null,
      h('footer', { className: 'sfa-map-footer' },
        chart && !actions.active ? h('div',{className:'sfa-row-actions'},
          h(Button,{label:'添加子主题', icon:'plus','data-mind-add':selectedId || centerId, disabled:blocked || full,
            title:selectedId?'在所选主题下添加':'在中心主题下添加',onClick:()=>inline.add(selectedId || centerId)}),
          // Keep the row height stable on the first click of a double-click.
          h(Button,{label:'添加同级主题', icon:'plus','data-mind-sibling':parentId,
            style:parentId ? undefined : {visibility:'hidden'}, disabled:blocked || full || !parentId,onClick:()=>inline.add(parentId)}),
          h(Button,{label:'更改父主题',icon:'parent',iconOnly:true,style:parentId ? undefined : {visibility:'hidden'},
            disabled:blocked || !parentId,onClick:()=>actions.parent(selectedId)}),
          h(Button,{label:parentId?'删除分支':'删除中心主题',icon:'trash',iconOnly:true,style:selectedId ? undefined : {visibility:'hidden'},
            disabled:blocked || !selectedId,onClick:()=>actions.removeNode(selectedId)}))
          : h('span', { className: 'sfa-mind-hint' }, chart ? graph.nodes.length + ' 个主题' : ''),
        h('div', { className: 'sfa-zoom', role: 'group', 'aria-label': '脑图操作' },
          h(Button,{label:'撤销',icon:'undo',iconOnly:true,disabled:blocked || !layout?.canUndo,onClick:()=>sendLayout('undo')}),
          h(Button,{label:'恢复自动排版',icon:'reset',iconOnly:true,disabled:blocked || (!Object.keys(positions ?? {}).length && !connections?.length),onClick:()=>sendLayout('reset')}),
          h(Button, { label: '缩小', icon: 'minus', iconOnly: true, disabled: !chart || zoomValue <= .12,
            onClick: () => resize(Math.max(.12, zoomValue / 1.2)) }),
          h('span', { className: 'sfa-zoom-value', 'aria-label': '当前缩放' }, chart ? `${Math.round(zoomValue * 100)}%` : '—'),
          h(Button, { label: '放大', icon: 'plus', iconOnly: true, disabled: !chart || zoomValue >= 2.4,
            onClick: () => resize(Math.min(2.4, zoomValue * 1.2)) }),
          h(Button, { label: '适应宽度', icon: 'fit', iconOnly: width < (project ? 850 : 720), disabled: !chart, onClick: () => resize('fit') }))))
  }
}
