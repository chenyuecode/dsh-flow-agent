import { canPlaceNode } from './diagram/flow.mjs'
import { routeFixedEdges } from './diagram/router.mjs'
import { roundedPolylinePath } from './diagram/vendor/svg.mjs'

const sides = { top: [0,-1,'上'], right: [1,0,'右'], bottom: [0,1,'下'], left: [-1,0,'左'] }
const anchors = Object.keys(sides)
const arrowSides = { ArrowLeft:'left', ArrowUp:'top', ArrowRight:'right', ArrowDown:'bottom' }
export function connectionPoint(node, side) {
  const [x,y] = sides[side]
  return { x: node.cx + x * node.w / 2, y: node.cy + y * node.h / 2 }
}

// Read the actual terminal and its outward segment. Parallel routes may be
// offset from the centre, and older layouts have no explicit side metadata.
export function routeEndpoint(points, end) {
  const spot = end === 'from' ? points[0] : points.at(-1)
  const next = end === 'from' ? points[1] : points.at(-2)
  const dx = next.x - spot.x, dy = next.y - spot.y
  const side = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'top' : 'bottom')
  return { spot, side }
}

// Distances are measured in CSS pixels, including in presentation and fit modes.
export function snapPosition(nodes, edges, moving, position, scale, free = false) {
  const raw = { position, guides: [] }
  if (free || !canPlaceNode(nodes,moving.id,position)) return raw
  const neighbours = new Set()
  for (const { from, to } of edges) {
    if (from === moving.id) neighbours.add(to)
    if (to === moving.id) neighbours.add(from)
  }
  const candidates = []
  for (const axis of ['x', 'y']) {
    const other = axis === 'x' ? 'y' : 'x'
    let best = null
    for (const node of nodes) {
      if (node.id === moving.id) continue
      const delta = Math.abs(node['c'+axis] - position[axis]) * scale
      const span = Math.abs(node['c'+other] - position[other]) * scale
      if (delta > 8 || (span > 500 && !neighbours.has(node.id))) continue
      const cost = delta + Math.min(2,span/150) - (neighbours.has(node.id) ? 2 : 0)
      if (best && best.cost <= cost) continue
      best = { axis, node, cost }
    }
    if (best) candidates.push(best)
  }
  candidates.sort((a,b)=>a.cost-b.cost)
  for (const matches of [candidates,...candidates.map(c=>[c])]) {
    if (!matches.length) break
    const snapped = { ...position }
    for (const { axis, node } of matches) snapped[axis] = node['c'+axis]
    if (!canPlaceNode(nodes, moving.id, snapped)) continue
    const moved = { ...moving, cx:snapped.x, cy:snapped.y }
    const guides = matches.map(({ axis, node }) => {
      const [a,b] = axis === 'x'
        ? moved.cy > node.cy ? ['top','bottom'] : ['bottom','top']
        : moved.cx > node.cx ? ['left','right'] : ['right','left']
      return [connectionPoint(moved,a), connectionPoint(node,b)]
    })
    return { position:snapped, guides }
  }
  return raw
}

export function nearestPort(nodes, sourceId, point, scale) {
  // Returning to the source cancels. Neighbouring topics can be closer than
  // the screen-space snap radius when the chart is zoomed out.
  const source = nodes.find(n=>n.id===sourceId)
  if (source) {
    const dx = Math.abs(source.cx-point.x)*2/source.w
    const dy = Math.abs(source.cy-point.y)*2/source.h
    if ((source.shape==='diamond'? dx+dy : Math.max(dx,dy)) <= 1) return null
  }
  let best
  for (const node of nodes) {
    if (node.id === sourceId) continue
    const dx = Math.abs(node.cx-point.x) * 2 / node.w
    const dy = Math.abs(node.cy-point.y) * 2 / node.h
    const inside = node.shape === 'diamond' ? dx+dy <= 1 : Math.max(dx,dy) <= 1
    for (const side of anchors) {
      const spot = connectionPoint(node,side)
      const distance = Math.hypot(spot.x-point.x,spot.y-point.y) * scale
      if (!inside && distance > 18 || best && distance >= best.distance) continue
      best = { id:node.id, side, spot, distance }
    }
  }
  return best
}

export function createMagnets(React) {
  const { useState, useRef, useLayoutEffect, createElement:h } = React
  return function useMagnets({ nodes, stage, art, scale, bounds, revision, layoutRevision, blocked, connect, selected, mind }) {
    const active = useRef(null)
    const [wire,setWire] = useState(null)
    const [guides,setGuides] = useState([])
    function cancel() {
      const p = active.current
      if (!p) return
      active.current = null
      if (p.scrollFrame) cancelAnimationFrame(p.scrollFrame)
      if (p.button.hasPointerCapture(p.id)) p.button.releasePointerCapture(p.id)
      setWire(null)
    }
    useLayoutEffect(() => {
      function escape(e) {
        if (e.key !== 'Escape' || !active.current) return
        e.preventDefault()
        e.stopPropagation()
        cancel()
      }
      const scroll = () => { if (active.current) track(active.current.last) }
      const view = stage.current
      view.addEventListener('scroll', scroll)
      document.addEventListener('keydown',escape,true)
      window.addEventListener('blur', cancel)
      return () => {
        view.removeEventListener('scroll',scroll)
        document.removeEventListener('keydown',escape,true)
        window.removeEventListener('blur', cancel)
        cancel()
      }
    }, [revision,layoutRevision,scale,blocked,nodes,bounds])
    function begin(e,node,side,edit) {
      if (blocked || active.current || e.button !== 0 || !e.isPrimary) return
      e.preventDefault()
      e.stopPropagation()
      const button = e.currentTarget
      button.setPointerCapture(e.pointerId)
      const start = edit?.fixed.spot ?? connectionPoint(node,side)
      active.current = { id:e.pointerId, node, side, button, start, last:e, startX:e.clientX, startY:e.clientY, edit }
      setWire({ id:node.id, side, start, end:edit?.moving.spot ?? start, edit })
    }
    function track(e,drop = false) {
      const p = active.current
      if (!p || p.id !== e.pointerId) return
      p.last = e
      const rect = art.current.getBoundingClientRect()
      const view = stage.current.getBoundingClientRect()
      const point = { x:bounds.x+(e.clientX-rect.left)/scale, y:bounds.y+(e.clientY-rect.top)/scale }
      const inside = e.clientX>=view.left && e.clientX<view.right && e.clientY>=view.top && e.clientY<view.bottom
      const moved = Math.hypot(e.clientX-p.startX,e.clientY-p.startY)>=4
      const hit = inside && moved && nearestPort(nodes,p.node.id,point,scale)
      if (!drop) {
        // A long flow may extend past the visible canvas. Scroll only the
        // canvas, and stop as soon as a port catches the dragged endpoint.
        if (p.scrollFrame) cancelAnimationFrame(p.scrollFrame)
        if (p.edit && moved && inside && !hit) {
          const pan = (at,low,high) => Math.round((Math.max(0,at-high+28) - Math.max(0,low+28-at)) / 2)
          const dx = pan(e.clientX,view.left,view.right), dy = pan(e.clientY,view.top,view.bottom)
          if (dx || dy) p.scrollFrame = requestAnimationFrame(()=>{
            p.scrollFrame = null
            if (active.current === p) stage.current.scrollBy(dx,dy)
          })
        }
        setWire({ id:p.node.id, side:p.side, start:p.start, end:hit?.spot || point, hit, edit:p.edit })
        return
      }
      cancel()
      if (!hit || blocked) return
      if (p.edit) p.edit.move(hit.id, hit.side)
      else connect(p.node.id, hit.id, p.side, hit.side)
    }
    function pointerEvents(start) {
      return {
        onPointerDown:start, onPointerMove:e=>track(e), onPointerUp:e=>track(e,true),
        onPointerCancel:cancel, onLostPointerCapture:e=>{ if(active.current?.id===e.pointerId) cancel() },
      }
    }
    function endpoints(line, onMove, openForm) {
      if (blocked || !line || (wire && !wire.edit)) return null
      return ['from','to'].map(end => {
        const other = end === 'from' ? 'to' : 'from'
        const fixed = routeEndpoint(line.points,other)
        const moving = routeEndpoint(line.points,end)
        const node = nodes.find(item => item.id === line[other])
        const dragging = wire?.edit?.end === end
        const spot = dragging ? wire.end : moving.spot
        const label = end === 'from' ? '起点' : '终点'
        function move(id, side) {
          if (id === line[other] || (id === line[end] && side === moving.side)) return
          onMove(end, id, end === 'from' ? side : fixed.side, end === 'to' ? side : fixed.side)
        }
        const edit = { end, nodeId:line[end], fixed, moving, move }
        return h('button', {
          key:end, type:'button', 'data-flow-endpoint':end, 'data-side':dragging && wire.hit ? wire.hit.side : moving.side,
          'data-dragging':dragging || undefined,
          'aria-label':'调整连线'+label, title:'拖动'+label+'换连接点或改接节点，方向键可换边',
          style:{ left:(spot.x-bounds.x)*scale, top:(spot.y-bounds.y)*scale },
          ...pointerEvents(e=>begin(e,node,fixed.side,edit)),
          onClick:e=>{ if (!e.detail && !active.current) openForm() },
          onKeyDown:e=>{
            const side = arrowSides[e.key]
            if (!side || active.current || e.altKey || e.metaKey || e.ctrlKey) return
            e.preventDefault()
            move(line[end],side)
          },
        })
      })
    }
    function ports(node, box) {
      if (blocked) return null
      return h('div', { className:'sfa-ports','data-ports-for':node.id, style:box,
        'data-visible':selected === node.id || (wire?.edit?.nodeId ?? wire?.id) === node.id || wire?.hit?.id === node.id || undefined },
        anchors.map(side => {
          const [x,y,name] = sides[side]
          const target = wire?.hit?.id===node.id && wire.hit.side===side
          return h('button', { key:side, type:'button', 'data-port':side, 'data-node-port':node.id,
            'data-magnet':target ? 'target' : wire?.id===node.id && wire.side===side ? 'source' : undefined,
            'aria-label':'从「'+node.label+'」'+name+'侧连线', tabIndex:-1,
            title:mind?'拖到另一个主题，将它移到这里':'拖到另一节点的连接点',
            style:{left:((x+1)*50)+'%',top:((y+1)*50)+'%'},
            ...pointerEvents(e=>begin(e,node,side)),
          })
        }))
    }
    const reversed = wire?.edit?.end === 'from'
    const route = React.useMemo(()=>{
      if (!wire?.hit || mind) return null
      const link = reversed
        ? {from:wire.hit.id,to:wire.id,fromSide:wire.hit.side,toSide:wire.side,toSpot:wire.start}
        : {from:wire.id,to:wire.hit.id,fromSide:wire.side,toSide:wire.hit.side,fromSpot:wire.start}
      return routeFixedEdges(nodes,[link])[0]?.points
    },[nodes,mind,reversed,wire?.start,wire?.id,wire?.side,wire?.hit?.id,wire?.hit?.side])
    function overlay() {
      if (!wire && !guides.length) return null
      const x = p => (p.x-bounds.x)*scale, y = p => (p.y-bounds.y)*scale
      const dot = (p,key) => h('circle',{ key, cx:x(p),cy:y(p),r:4 })
      let path
      if (wire) {
        const start = reversed ? wire.end : wire.start
        const end = reversed ? wire.start : wire.end
        const target = wire.hit ? sides[wire.hit.side] : [0,0]
        const a = reversed ? target : sides[wire.side], b = reversed ? sides[wire.side] : target
        const bend=Math.max(16,Math.min(90,Math.hypot(x(start)-x(end),y(start)-y(end))*.45))
        if (route) path = roundedPolylinePath(route.map(p=>({x:x(p), y:y(p)})),8)
        else path='M '+x(start)+' '+y(start)+' C '+(x(start)+bend*a[0])+' '+(y(start)+bend*a[1])+' '+
          (x(end)+bend*b[0])+' '+(y(end)+bend*b[1])+' '+x(end)+' '+y(end)
      }
      return h('svg',{className:'sfa-wire-overlay',width:'100%',height:'100%','aria-hidden':true},
        guides.map(([a,b],i)=>h('g',{key:i,'data-snap-guide':a.x===b.x?'vertical':'horizontal'},
          h('line',{x1:x(a),y1:y(a),x2:x(b),y2:y(b)}),dot(a,'a'),dot(b,'b'))),
        wire && h('path',{d:path,fill:'none','data-wire-preview':wire.hit?'attached':'free'}),
        wire && !wire.edit && dot(wire.end,'tip'))
    }
    return { ports, endpoints, overlay, setGuides, drawing:!!wire, reconnecting:wire?.edit?.end }
  }
}
