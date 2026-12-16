import { createRequestId } from './api.mjs'

// Only the edited property is submitted. The host owns graph validation, history and revisions.
function operationsFor(target, label) {
  if (target.edge) {
    return [{ op: 'updateEdge', edge: target.edge, replacement: { ...target.edge, label } }]
  }
  if (target.nodeId) {
    return [{ op: target.mind ? 'renameTopic' : 'updateNode', id: target.nodeId, label }]
  }
  const node = { id: createRequestId(), label }
  if (target.mind) {
    return [target.parentId
      ? { op: 'addBranch', parentId: target.parentId, branch: node }
      : { op: 'createMap', root: node }]
  }
  const operations = [{ op: 'addNode', node: { ...node, kind: 'step' } }]
  if (target.parentId) {
    operations.push({ op: 'addEdge', edge: { from: target.parentId, to: node.id, label: '', kind: 'normal' } })
  }
  return operations
}

// A short link often has a node immediately below it. Keep the input at
// the click, and choose the least obstructed spot for its two buttons.
function actionPosition(form, above, canFlip) {
  const row = form.querySelector('.sfa-inline-actions')
  const { width, height } = row.getBoundingClientRect()
  const field = form.querySelector('textarea').getBoundingClientRect()
  const nodes = Array.from(form.offsetParent.querySelectorAll('[data-flow-node-select], [data-mind-select]'),
    node => node.getBoundingClientRect())
  let best = { overlap: Infinity }
  for (const top of canFlip ? [above, !above] : [above]) {
    const y = top ? field.top - 6 - height : field.bottom + 6
    for (const [align, x] of [['center', field.x + (field.width - width) / 2], ['start', field.left], ['end', field.right - width]]) {
      let overlap = 0
      for (const r of nodes) {
        const w = Math.min(x + width, r.right + 4) - Math.max(x, r.left - 4)
        const h = Math.min(y + height, r.bottom + 4) - Math.max(y, r.top - 4)
        if (w > 0 && h > 0) overlap += w * h
      }
      if (overlap < best.overlap) best = { above: top, align, overlap }
      if (!overlap) return best
    }
  }
  return best
}

// The editor belongs to the diagram's scroll surface. Its label stays legible even at fit-to-width zoom.
function placeEditor(form, box) {
  const stage = form.closest('.sfa-stage')
  if (!stage || !stage.clientWidth || !stage.clientHeight || !form.offsetParent) return
  const field = form.querySelector('textarea')
  const view = stage.getBoundingClientRect()
  const font = parseFloat(getComputedStyle(field).fontSize)
  // A short condition should fit between nearby nodes. Grow with the text
  // and keep the full width for validation and retry controls.
  const compact = form.dataset.inlineEdit.startsWith('edge:') && !form.querySelector('[role=alert]')
  const minEm = compact ? Math.min(11.5, Math.max(6.5, Array.from(field.value).length + 1.5)) : 11.5
  const width = Math.max(1, Math.min(stage.clientWidth - 24, Math.max(minEm * font, Math.min(box?.width ?? 240, 380))))
  form.style.width = width + 'px'
  field.style.height = 'auto'
  field.style.height = Math.min(field.scrollHeight + 2, Math.max(3 * font, stage.clientHeight - 4 * font)) + 'px'
  if (!box) {
    // The empty canvas can be taller than the viewport in presentation mode.
    form.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    return
  }
  const art = form.offsetParent.getBoundingClientRect()
  const minX = view.left + stage.clientLeft + 10
  const minY = view.top + stage.clientTop + 9
  const maxX = minX + stage.clientWidth - 20 - width
  const maxY = minY + stage.clientHeight - 18 - form.offsetHeight
  const fieldTop = art.top + box.top + (box.height - field.offsetHeight) / 2
  const actions = form.querySelector('.sfa-inline-actions').offsetHeight + 6
  const above = fieldTop > maxY && fieldTop - actions >= minY
  form.dataset.above = String(above)
  const x = art.left + box.left + (box.width - width) / 2
  const y = fieldTop - (above ? actions : 0)
  // Pan only the drawing surface when the target is out of view. Clamp at the
  // scroll limits, keeping both the text and the action buttons reachable.
  const clamp = (v, min, max) => Math.max(min, Math.min(v, max))
  stage.scrollLeft += x - clamp(x, minX, maxX)
  stage.scrollTop += y - clamp(y, minY, maxY)
  const origin = form.offsetParent.getBoundingClientRect()
  form.style.left = clamp(x - art.left, minX - origin.left, maxX - origin.left) + 'px'
  const top = clamp(y - art.top, minY - origin.top, maxY - origin.top)
  form.style.top = top + 'px'
  const alternate = top + (above ? actions : -actions)
  const position = actionPosition(form, above, alternate + origin.top >= minY && alternate + origin.top <= maxY)
  form.querySelector('.sfa-inline-actions').style.justifySelf = position.align
  if (above !== position.above) {
    form.dataset.above = String(position.above)
    form.style.top = alternate + 'px'
  }
}

export function createInlineEditor(React, { Button }) {
  const h = React.createElement
  const { useLayoutEffect, useRef, useState } = React

  function InlineField({ box, target, save, done, reload, revision }) {
    const [value, setValue] = useState(target.label)
    const [status, setStatus] = useState(null)
    const field = useRef(null)
    const pending = useRef(null)
    const inFlight = useRef(false)
    const composing = useRef(false)
    const busy = status?.busy
    const stale = status?.stale || revision !== target.revision
    const message = stale ? '图已更新，可复制文字后读取最新图。' : status?.message

    function close() { done(target.trigger) }

    async function refresh() {
      if (inFlight.current) return
      inFlight.current = true
      setStatus({ busy: true, stale: true })
      try {
        if (await reload()) close()
        else setStatus({ stale: true })
      } finally { inFlight.current = false }
    }

    async function submit(event) {
      event?.preventDefault()
      if (composing.current || inFlight.current || stale) return
      const label = value.trim()
      if (!target.edge && !label) {
        setStatus({ message: '请输入' + target.name + '。' })
        field.current?.focus()
        return
      }
      if (label === target.label) {
        close()
        return
      }
      // A lost acknowledgement must retry the same edit, including IDs generated for new nodes.
      pending.current ??= {
        sessionId: target.sessionId, expectedRevision: target.revision,
        requestId: createRequestId(), operations: operationsFor(target, label),
      }
      inFlight.current = true
      setStatus({ busy: true })
      try {
        const saved = await save(pending.current)
        target.onSaved?.(saved, label)
        close()
      } catch (error) {
        const uncertain = !error.status || error.status >= 500 || [408, 429].includes(error.status) || error.code === 'invalid-response'
        if (!uncertain) pending.current = null
        setStatus({
          stale: error.status === 409 && error.code !== 'SESSION_BUSY',
          message: uncertain ? '保存结果未确认，请重试。' : error.message,
        })
      } finally { inFlight.current = false }
    }

    function cancel() {
      if (inFlight.current) return
      if (pending.current || stale) void refresh()
      else close()
    }

    function keyDown(event) {
      if (event.key !== 'Enter' && event.key !== 'Escape') return
      event.stopPropagation()
      if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
      if (event.key === 'Escape') {
        event.preventDefault()
        cancel()
      } else if (event.target === field.current && !event.shiftKey) {
        event.preventDefault()
        void submit()
      }
    }

    useLayoutEffect(() => {
      field.current.focus({ preventScroll: true })
      field.current.select()
    }, [])
    useLayoutEffect(() => {
      const form = field.current.form
      const stage = form.closest('.sfa-stage')
      const position = () => { if (form.isConnected) placeEditor(form, box) }
      position()
      const observer = new ResizeObserver(position)
      observer.observe(stage)
      if (box && form.offsetParent) observer.observe(form.offsetParent)
      return () => observer.disconnect()
    }, [box?.left, box?.top, box?.width, box?.height, value, message, busy])
    useLayoutEffect(() => {
      if (!target.nodeId) return
      const attr = target.mind ? 'data-mind-topic' : 'data-node-id'
      const element = field.current.closest('.sfa-art')?.querySelector('[' + attr + '="' + CSS.escape(target.nodeId) + '"]')
      element?.setAttribute('data-editing-label','')
      return () => element?.removeAttribute('data-editing-label')
    })
    useLayoutEffect(() => {
      const form = field.current.form
      const stage = form.closest('.sfa-stage')
      if (!stage) return
      function outside(event) {
        if (event.button !== 0 || form.contains(event.target) || composing.current || pending.current || stale) return
        if (event.target.closest('button, input, textarea, select, a')) return
        if (!value.trim() && !target.label) close()
        else void submit()
      }
      function cancelFromToolbar(event) {
        if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || event.defaultPrevented
          || form.contains(event.target) || !event.target.closest('button') || event.target.closest('dialog')) return
        event.preventDefault()
        event.stopPropagation()
        cancel()
      }
      const canvas = stage.closest('.sfa-map')
      stage.addEventListener('pointerdown', outside)
      canvas?.addEventListener('keydown', cancelFromToolbar)
      return () => {
        canvas?.removeEventListener('keydown', cancelFromToolbar)
        stage.removeEventListener('pointerdown', outside)
      }
    })

    return h('form', {
      className: 'sfa-inline-edit', 'data-inline-edit': target.key, 'data-anchored': !!box,
      onSubmit: submit, onKeyDown: keyDown, 'aria-busy': !!busy,
    },
      h('textarea', {
        ref: field, rows: 1, value, 'aria-label': target.name, placeholder: target.edge ? target.name : '输入' + target.name,
        readOnly: !!busy || !!pending.current || stale, maxLength: target.limit,
        onCompositionStart: () => { composing.current = true },
        onCompositionEnd: () => { composing.current = false },
        onChange(event) { setValue(event.target.value); setStatus(null) },
      }),
      h('div', { className: 'sfa-inline-actions' },
        h(Button, { label: '取消', disabled: !!busy, onClick: cancel }),
        stale ? h(Button, { label: '读取最新图', disabled: !!busy, onClick: refresh })
          : h(Button, { label: busy ? '保存中…' : pending.current ? '重试保存' : '保存',
            type: 'submit', disabled: !!busy, 'data-dsh-icon': 'off', className: 'sfa-primary' })),
      message ? h('p', { role: 'alert', className: 'sfa-error' }, message) : null)
  }

  return function useInlineEditor({ session, enabled, save, reload }) {
    const [target, setTarget] = useState(null)
    const restoreFocus = useRef(null)
    const mind = session?.diagramType === 'mindmap'
    const active = !!target && target.sessionId === session?.id
    useLayoutEffect(() => { setTarget(null) }, [session?.id])
    useLayoutEffect(() => {
      // React re-enables the node button only after the field is removed.
      if (target || !restoreFocus.current) return
      const trigger = restoreFocus.current
      restoreFocus.current = null
      if (trigger.isConnected) trigger.focus({ preventScroll: true })
    }, [target])
    function begin(spec) {
      if (!enabled || active || !session) return
      setTarget({ ...spec, mind, sessionId: session.id, revision: session.revision, trigger: document.activeElement })
    }
    return {
      enabled: enabled && !active,
      active,
      key: active ? target.key : null,
      parentId: active ? target.parentId : null,
      node(node) {
        const center = mind && node.id === session.graph.nodes[0]?.id
        begin({ key: 'node:' + node.id, nodeId: node.id, label: node.label,
          name: mind ? (center ? '中心主题' : '主题文字') : '节点文字', limit: center ? 120 : 240 })
      },
      edge(edge, index, onSaved) {
        begin({ key: 'edge:' + index, edge, label: edge.label, name: '条件文字', limit: 120, onSaved })
      },
      add(parentId) {
        const center = mind && !session.graph.nodes.length
        if (mind && !center && !parentId) return
        begin({ key: 'add', parentId, label: '', name: mind ? (center ? '中心主题' : '新主题') : '新节点',
          limit: center ? 120 : 240 })
      },
      render(key, box) {
        if (!active || target.key !== key) return null
        return h(InlineField, { key: 'inline-' + key, box, target, save, reload, revision: session.revision,
          done(trigger) {
            restoreFocus.current = trigger
            setTarget(current => current === target ? null : current)
          } })
      },
    }
  }
}
