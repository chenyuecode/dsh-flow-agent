import { createGraphCanvas, drawGraph } from './graph-canvas.mjs'
import { createSessionHistory } from './session-history.mjs'
import { chatRows, describeChange } from './change-history.mjs'
import { createCanvasActions } from './diagram-editor.mjs'
import { createInlineEditor } from './inline-label.mjs'
import { createMindMapCanvas } from './mind-map-canvas.mjs'
import { currentMindTargetPath, mindEditImpact } from '../shared/mind-tree.mjs'
import { createApi, createRequestId, diagnosticReport, downloadBlob, downloadText, matchesSend, maxTextLength, name, recoverSend, saveJournal, sendFields, sendNavigationTarget, workspaceJournal } from './api.mjs'
import { flowDrawio } from './drawio.mjs'
import { diagramFilename, diagramImage, flowMarkdown } from './diagram-export.mjs'
import { audioBase64, audioError, Microphone, recordingLimitSeconds } from './audio.mjs'
import { useDshDisplay, useCanvasFullscreen } from './display.mjs'

const panelId = 'scene-flow-agent'
const emptyGraph = { title: '', nodes: [], edges: [] }
const emptySettings = { provider: '', model: '', reasoningEffort: '' }
const none = { providers: [] }
const transientSpeech = new Set(['preparing', 'checking', 'loading', 'waking', 'downloading'])
const labels = { none: '无', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高' }

function effortName(id, info) {
  return info?.efforts?.find((option) => option.id === id)?.name ?? labels[id] ?? id
}

function modelName(settings, catalog) {
  if (!settings?.model) return ''
  const provider = catalog?.providers.find(({ id }) => id === settings.provider)
  return provider?.models.find(({ id }) => id === settings.model)?.name ?? settings.model
}

function updateTime(time) {
  return new Date(time).getTime() || 0
}

function timeLabel(time) {
  const date = new Date(time)
  return Number.isFinite(date.getTime()) ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : ''
}

function turnPending(status) {
  return status === 'queued' || status === 'running'
}

function hasPendingTurn(session) {
  return !!session?.turns?.some(({ status }) => turnPending(status))
}

function newestConversation(previous, next) {
  if (!previous || next.revision > previous.revision) return next
  if (next.revision < previous.revision) return previous
  const elapsed = updateTime(next.updatedAt) - updateTime(previous.updatedAt)
  if (elapsed !== 0) return elapsed > 0 ? next : previous
  if (!hasPendingTurn(previous) && hasPendingTurn(next) && next.turns.length === previous.turns.length) return previous
  return next
}

export function keepNewest(previous, next) {
  const conversation = newestConversation(previous, next)
  const layout = (previous?.layout?.revision ?? 0) > (next.layout?.revision ?? 0) ? previous.layout : next.layout
  return !layout || layout === conversation.layout ? conversation : { ...conversation, layout }
}

export function mergeSessionSummary(sessions, { id, rootId, title, updatedAt, diagramType }) {
  if (rootId && rootId !== id) return sessions
  const existing = sessions.find((session) => session.id === id)
  if (existing && updateTime(existing.updatedAt) > updateTime(updatedAt)) return sessions
  return [{ id, title, updatedAt, ...(diagramType && { diagramType }) }, ...sessions.filter((session) => session.id !== id)]
    .sort((left, right) => updateTime(right.updatedAt) - updateTime(left.updatedAt))
}

function withoutKey(values, key) {
  const next = { ...values }
  delete next[key]
  return next
}

export function createUi(React) {
  const h = React.createElement
  function DshProgress({ label, completed, total }) {
    const measured = Number.isSafeInteger(total) && total > 0 &&
      Number.isSafeInteger(completed) && completed >= 0 && completed <= total
    const percent = measured ? Math.floor(completed / total * 100) : null
    const value = measured ? completed + ' / ' + total + ' · ' + percent + '%' : ''
    return h('div', { 'data-dsh-part': 'progress', 'data-measured': String(measured) },
      h('div', { 'data-dsh-part': 'meta' }, h('span', null, label), measured && h('span', null, value)),
      h('div', { role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100,
        ...(measured && { 'aria-valuenow': percent, 'aria-valuetext': value }) },
        h('span', { style: measured ? { width: percent + '%' } : undefined })))
  }

  const DisplayControls = React.createContext?.(null)
  const keyboardPlatform = globalThis.navigator?.userAgentData?.platform || globalThis.navigator?.platform || ''
  const sendShortcut = /mac|iphone|ipad/i.test(keyboardPlatform) ? '⌘ Enter 发送' : 'Ctrl + Enter 发送'
  const { useEffect, useLayoutEffect, useMemo, useRef, useState } = React
  const glyphs = {
    flow: 'M9 2.5h6v5H9z M12 7.5v4m-6.5 4v-4h13v4 M2.5 15.5h6v5h-6z M15.5 15.5h6v5h-6z',
    pencil: 'm4 16-1 5 5-1L20 8l-4-4z M13 7l4 4',
    chat: 'M4 5h16v12H9l-5 4z M8 10h8m-8 3h5',
    plus: 'M12 5v14M5 12h14',
    mind: 'M9 9h6v6H9z M15 11l3-5h4 M15 13l3 5h4 M9 12H6l-3-5H1 M6 12l-3 5H1',
    chevron: 'm9 5 7 7-7 7',
    tune: 'M4 7h6m4 0h6M4 17h10m4 0h2 M10 4v6m4 4v6',
    download: 'M12 3v11m-4-4 4 4 4-4M5 15v5h14v-5',
    mic: 'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0z M5 11a7 7 0 0 0 14 0M12 18v3m-3 0h6',
    stop: 'M7 7h10v10H7z',
    history: 'M12 2a10 10 0 1 0 .01 0M12 6v6l4 2',
    close: 'm6 6 12 12M18 6 6 18',
    minus: 'M5 12h14',
    fit: 'M9 5H5v4m10-4h4v4M5 15v4h4m10-4v4h-4 M9 12h6',
    expand: 'M9 3H3v6m0-6 7 7m5-7h6v6m0-6-7 7M3 15v6h6m-6 0 7-7m11 1v6h-6m6 0-7-7',
    shrink: 'M3 9h6V3M3 3l6 6m6-6v6h6m0-6-6 6M3 15h6v6m-6 0 6-6m6 6v-6h6m0 6-6-6',
    back: 'm10 5-7 7 7 7M3 12h18',
    info: 'M12 10.5v5m0-8v.1 M12 2.7a9.3 9.3 0 1 0 0 18.6 9.3 9.3 0 0 0 0-18.6Z',
    drill: 'M3 3h6v6H3z M15 15h6v6h-6z M6 9v9h9 M13 4h7v7m0-7-7 7',
    list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
    undo: 'M9 5 3 11l6 6M3 11h11c5 0 7 3 7 8',
    reset: 'M3 10a9 9 0 1 1 2 8M3 4v6h6M12 8v4l3 2',
    trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
    connect: 'M3 4h5v5H3z M16 15h5v5h-5z M5.5 9v3h13v3',
    parent: 'M4 19h7v-6h8M11 13V5m-4 4 4-4 4 4',
  }

  function Icon({ kind = 'flow', size = 17 } = {}) {
    return h('svg', {
      width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true',
      fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
    }, h('path', { d: glyphs[kind] }))
  }

  function Button({ label, icon, iconOnly = false, className = '', children, type = 'button', ...props }) {
    return h('button', {
      'data-dsh-role': className.includes('sfa-primary') ? 'primary' : 'secondary',
      'data-icon-only': iconOnly || undefined,
      ...props, type, className: `sfa-button ${className}`,
      ...(iconOnly ? { 'aria-label': label, title: label } : {}),
    }, icon ? h(Icon, { kind: icon }) : null, iconOnly ? null : label, children)
  }

  // Only the blank canvas owns the artwork. Editing, loading and failures keep the full column.
  function EmptyCanvas({ title, loading, error, editing, children }) {
    return h('div', { className: 'sfa-empty sfa-map-empty', 'data-dsh-part': 'empty',
      'data-dsh-art': error || loading || editing ? 'off' : undefined },
      h('h3', { role: error ? 'alert' : loading ? 'status' : undefined }, title),
      error ? h('p', null, error) : !loading && children)
  }

  function Dialog({ title, close, children, marker }) {
    const dialog = useRef(null)
    const display = React.useContext(DisplayControls)
    useLayoutEffect(() => {
      const node = dialog.current
      if (!node.open) node.showModal()
      return () => { if (node.open) node.close() }
    }, [])
    return h('dialog', {
      ref: dialog, className: 'sfa-dialog', 'aria-labelledby': 'sfa-dialog-title',
      onCancel(event) { event.preventDefault(); close() }, ...marker,
    }, h('header', { className: 'sfa-dialog-head' },
      h('h2', { id: 'sfa-dialog-title' }, title),
      display,
      h(Button, { label: '关闭', icon: 'close', iconOnly: true, onClick: close })),
    children)
  }

  function ModelSettings({ api, catalog, saved, save, refresh, close }) {
    const [draft, setDraft] = useState(saved)
    const [info, setInfo] = useState(null)
    const [status, setStatus] = useState(null)
    const [busy, setBusy] = useState('')
    const [reload, setReload] = useState(0)
    const provider = catalog.providers.find(({ id }) => id === draft.provider)
    const model = provider?.models.find(({ id }) => id === draft.model)
    const key = JSON.stringify([draft.provider, draft.model])
    const activeInfo = info?.key === key ? info.value : null
    const efforts = activeInfo?.efforts || []
    const dirty = ['provider', 'model', 'reasoningEffort'].some((field) => (draft[field] || '') !== (saved[field] || ''))
    const valid = !!activeInfo && (!efforts.length || efforts.some(({ id }) => id === draft.reasoningEffort))

    useEffect(() => {
      if (!provider || !model) return undefined
      const controller = new AbortController()
      api.request('modelInfo', { provider: provider.id, model: model.id }, controller.signal).then((value) => {
        if (controller.signal.aborted) return
        setInfo({ key, value })
        setDraft((before) => {
          if (before.provider !== provider.id || before.model !== model.id) return before
          const options = value.efforts ?? []
          if (options.some(({ id }) => id === before.reasoningEffort)) return before
          return { ...before, reasoningEffort: options.some(({ id }) => id === value.defaultEffort) ? value.defaultEffort : '' }
        })
      }).catch((error) => {
        if (!controller.signal.aborted) setStatus({ error: true, text: error.message })
      })
      return () => controller.abort()
    }, [api, key, provider, model, reload])

    async function submit(event) {
      event.preventDefault()
      if (!dirty || !valid || busy) return
      setBusy('save')
      setStatus(null)
      try {
        const result = await save({ ...draft, reasoningEffort: efforts.length ? draft.reasoningEffort : '' })
        setDraft(result)
        setStatus({ text: '已保存。下一轮对话将使用此设置。' })
      } catch (error) {
        setStatus({ error: true, text: error.message })
      } finally {
        setBusy('')
      }
    }

    async function reloadModels() {
      setStatus(null)
      setInfo(null)
      setBusy('refresh')
      try {
        await refresh()
        setReload((value) => value + 1)
      } catch (error) {
        setStatus({ error: true, text: error.message })
      } finally {
        setBusy('')
      }
    }

    function select(id, label, value, options, initial, disabled, change) {
      const available = options.some((option) => option.id === value)
      return h('div', { className: 'sfa-field' },
        h('label', { htmlFor: id }, label),
        h('select', { id, value: value || '', disabled, onChange: (event) => { setStatus(null); change(event.target.value) } },
          h('option', { value: '' }, initial),
          value && !available ? h('option', { value, disabled: true }, `${value}（待核对）`) : null,
          options.map(({ id: option, name: caption }) => h('option', { key: option, value: option }, caption || option))))
    }

    return h(Dialog, { title: '模型与思考深度', close, marker: { 'data-flow-model-settings': '' } },
      h('form', { className: 'sfa-dialog-body', onSubmit: submit },
        h('div', { className: 'sfa-model-current' },
          h('span', null, '当前使用'),
          h('strong', null, modelName(saved, catalog) || '尚未设置模型'),
          saved.model ? h('span', null, saved.reasoningEffort ? `思考深度 · ${effortName(saved.reasoningEffort, activeInfo)}` : '思考深度 · 模型默认') : null),
        h('div', { className: 'sfa-model-fields' },
          select('sfa-provider', '提供方', draft.provider, catalog.providers, '选择提供方', !!busy,
            (value) => { setInfo(null); setDraft({ provider: value, model: '', reasoningEffort: '' }) }),
          select('sfa-model', '模型', draft.model, provider?.models || [], '选择模型', !!busy || !provider,
            (value) => { setInfo(null); setDraft({ ...draft, model: value, reasoningEffort: '' }) }),
          select('sfa-effort', '思考深度', draft.reasoningEffort, efforts,
            activeInfo ? (efforts.length ? '选择思考深度' : '此模型未提供思考深度') : '选择模型后读取',
            !!busy || !efforts.length, (value) => setDraft({ ...draft, reasoningEffort: value }))),
        !catalog.providers.length ? h('p', { className: 'sfa-muted' }, '宿主暂时没有可用的模型。请在 DSH 配置提供方，再重新读取模型。') : null,
        provider?.error ? h('p', { className: 'sfa-error', role: 'alert' }, provider.error) : null,
        busy ? h(DshProgress, { label: busy === 'save' ? '正在保存模型设置…' : '正在读取模型目录…' })
          : model && !activeInfo && !status ? h(DshProgress, { label: '正在读取模型能力…' }) : null,
        status ? h('p', { className: status.error ? 'sfa-error' : 'sfa-success', 'data-dsh-state': status.error ? 'error' : 'success', role: status.error ? 'alert' : 'status' }, status.text) : null,
        h('div', { className: 'sfa-dialog-actions' },
          h(Button, { label: busy === 'refresh' ? '正在读取…' : '重新读取模型', onClick: reloadModels, disabled: !!busy }),
          h(Button, { label: busy === 'save' ? '正在保存…' : '保存模型设置', className: 'sfa-primary', disabled: !!busy || !dirty || !valid, type: 'submit' }))))
  }

  const SessionHistory = createSessionHistory(React, { Button, Dialog })
  const useCanvasActions = createCanvasActions(React, { Button })
  const useInlineEditor = createInlineEditor(React, { Button })
  const GraphCanvas = createGraphCanvas(React, { Button, Icon, EmptyCanvas })
  const MindMapCanvas = createMindMapCanvas(React, { Button, Icon, EmptyCanvas })

  function ManualChanges({ turns, mind, undoable, onUndo, disabled }) {
    const [expanded, setExpanded] = useState(false)
    const latest = turns.at(-1)
    const multiple = turns.length > 1
    const undo = mind && undoable && turns.find(turn => turn.id === undoable)
    const caption = multiple ? `手动编辑 ${turns.length} 次` : '手动编辑'
    return h('section', { className: 'sfa-turn sfa-edits', 'data-manual-edits': turns.length },
      h('header', null,
        multiple ? h('button', { type: 'button', className: 'sfa-change-toggle', 'aria-expanded': expanded,
          onClick: () => setExpanded(!expanded), title: expanded ? '收起修改记录' : '展开修改记录' },
          h(Icon, {kind:'pencil'}), caption, h(Icon, { kind: 'chevron', size: 14 }))
          : h('span', { className: 'sfa-change-caption' }, h(Icon, {kind:'pencil'}), caption),
        h('span', null, `第 ${latest.afterRevision} 版`),
        undo ? h(Button, { label: '撤销本轮', disabled, title: `撤销第 ${undo.afterRevision} 版的改动`,
          onClick: () => onUndo(undo.id) }) : null),
      expanded ? h('ol', null, turns.map(turn => h('li', {
        key: turn.id, 'data-flow-turn-id': turn.id, 'data-flow-turn-status': turn.status,
      }, h('small', null, `第 ${turn.afterRevision} 版`, turn.time ? ' · ' + timeLabel(turn.time) : '', turn.undoneAtRevision ? ' · 已撤销' : ''),
      h('span', null, describeChange(turn, mind)))))
        : h('p', { 'data-flow-turn-id': latest.id, 'data-flow-turn-status': latest.status }, describeChange(latest, mind)))
  }

  function ChatLog({ session, queued, loading, onReuse, onUndo, undoDisabled, layer, depth, project }) {
    const list = useRef(null)
    const restored = useRef(false)
    const turns = session?.turns ?? []
    const mind = session?.diagramType === 'mindmap'
    const queuedTurn = queued && !turns.some((turn) =>
      turn.id === queued.requestId && (turn.sourceId ?? session?.id) === session?.id)
      ? { id: queued.requestId, text: queued.text, status: queued.unconfirmed ? 'unconfirmed' : 'running' } : null
    useLayoutEffect(() => {
      if (!session && !queued) return
      const element = list.current
      if (layer.chatFollow !== false) element.scrollTop = element.scrollHeight
      else if (!restored.current) element.scrollTop = layer.chatY || 0
      restored.current = true
    }, [session, queued?.requestId, layer, project])
    return h('div', {
      className: 'sfa-messages', ref: list, role: 'log', 'aria-label': '会话记录',
      onScroll() {
        const { scrollHeight, scrollTop, clientHeight } = list.current
        layer.chatY = scrollTop
        layer.chatFollow = scrollHeight - scrollTop - clientHeight < 70
      },
    },
    !turns.length && !queuedTurn ? h('div', { className: 'sfa-empty sfa-chat-empty' },
      h('span', { className: 'sfa-empty-icon' }, h(Icon, { kind: 'chat', size: 24 })),
      loading ? h(DshProgress, { label: '正在读取会话…' }) : h('h3', null, mind ? '这张脑图想梳理什么？' : depth ? '描述这个节点的内部步骤' : '描述你要梳理的流程'),
      depth ? null : h('p', null, mind ? '例如“以项目交底为中心，分成人员、资料和现场准备”。' : '可以从谁发起、谁处理开始，再补充通过、退回或其他分支。')) : null,
    chatRows(queuedTurn ? [...turns, queuedTurn] : turns).map(({ turn, changes }) => changes
      ? h(ManualChanges, { key: 'manual-' + changes[0].id, turns: changes, mind, onUndo, disabled: undoDisabled, undoable: session.undoableTurnId })
      : h('div', { className: 'sfa-turn', key: JSON.stringify([turn.sourceId ?? session?.id, turn.id]), 'data-flow-turn-id': turn.id, 'data-flow-turn-status': turn.status },
      h('article', { className: 'sfa-message sfa-user' },
        h('header', null, h('span', null, '你'), turn.time ? h('time', { dateTime: turn.time }, timeLabel(turn.time)) : null),
        turn.targetTopic?.path ? h('div', { className: 'sfa-turn-target' }, turn.targetTopic.path.join(' › ')) : null,
        h('div', { className: 'sfa-message-text' }, turn.text)),
      h('article', { className: 'sfa-message sfa-assistant' },
        h('header', null, h('span', null, '流程梳理智能体'),
          turn.afterRevision > turn.beforeRevision ? h('span', { className: 'sfa-message-revision' }, `${mind ? '脑图' : '流程图'}更新到第 ${turn.afterRevision} 版`) : null),
        turn.status === 'running' ? h(DshProgress, { label: mind ? '正在梳理脑图…' : '正在梳理流程图…' }) : null,
        turn.status === 'queued' ? h(DshProgress, { label: '已经收到，等待处理。' }) : null,
        turn.status === 'unconfirmed' ? h('p', { className: 'sfa-attention', 'data-dsh-state': 'attention' }, '发送结果待核对。') : null,
        turn.reply ? h('div', { className: 'sfa-message-text',
          'data-dsh-state': turn.status === 'error' ? 'error' : turn.questions?.length ? 'attention' : undefined,
        }, turn.reply) : null,
        mind && turn.edits?.length && !turn.undoOf ? h('div', { className: 'sfa-mind-impact' },
          h('span', null, mindEditImpact(turn.edits.at(-1)).text),
          turn.undoneAtRevision ? h('span', null, '已撤销') : session.undoableTurnId === turn.id
            ? h(Button, { label: '撤销本轮', disabled: undoDisabled, onClick: () => onUndo(turn.id) }) : null) : null,
        !turn.reply && turn.questions?.length ? h('ul', { className: 'sfa-attention' }, turn.questions.map((value, index) => h('li', { key: index }, value))) : null,
        turn.model?.retryReason && turn.status === 'completed' ? h('p',{className:'sfa-muted'},turn.model.retryReason==='TRANSPORT'?'连接恢复后已完成。':'已重新校验生成结果。') : null,
        turn.status === 'error' ? h('div', { className: 'sfa-turn-error', 'data-dsh-state': 'error' },
          turn.errors?.length && turn.errors.join(' · ')!==turn.reply ? h('p', null, turn.errors.join(' · ')) : null,
          h(Button, { label: '复制到输入框', onClick: () => onReuse(turn.text) })) : null))))
  }

  function ExportDialog({ api, session, sessionId, drawing, layoutOperation, settings, reload, close }) {
    const [busy, setBusy] = useState('')
    const [status, setStatus] = useState(null)
    const task = useRef(null)
    useEffect(() => () => task.current?.abort(), [])
    const trail = session?.trail ?? []
    const mind = session?.diagramType === 'mindmap'
    const figureName = mind ? '脑图' : '流程图'
    const formats = [['png', 'PNG（透明背景）'], ['jpg', 'JPG（白色背景）'], ['pdf', 'PDF']]
    if (!mind) formats.push(['md', 'MD（流程代码块）'], ['drawio', 'draw.io（可编辑）'])
    const graphTitle = session?.graph?.title || session?.title || figureName
    const scope = trail.slice(1).map(item => item.label).join(' › ')
    const fileTitle = scope && scope !== graphTitle ? `${scope}-${graphTitle}` : graphTitle
    const layoutMessage = layoutOperation?.pending ? '正在保存当前布局…' :
      layoutOperation?.transaction || layoutOperation?.reload ? '请先在画布中确认布局，再导出流程图。' : ''

    async function exportGraph(format) {
      if (!drawing.chart || layoutMessage || task.current) return
      const controller = new AbortController()
      task.current = controller
      setBusy(format)
      setStatus(null)
      try {
        let blob
        if (format === 'drawio') {
          blob = new Blob([flowDrawio(session.graph, drawing.chart.geometry)], { type: 'application/xml;charset=utf-8' })
        } else if (format === 'md') {
          blob = new Blob([flowMarkdown(session.graph)], { type: 'text/markdown;charset=utf-8' })
        } else if (format === 'pdf') {
          const value = await api.request('exportDiagramPdf', {
            sessionId: session.id, revision: session.revision, layoutRevision: session.layout?.revision ?? 0, widths: drawing.widths,
          }, AbortSignal.any([controller.signal, AbortSignal.timeout(25000)]))
          if (typeof value.base64 !== 'string' || !value.base64.startsWith('JVBERi0')) throw new Error('PDF 数据不完整。')
          blob = new Blob([Uint8Array.from(atob(value.base64), c => c.charCodeAt(0))], { type: 'application/pdf' })
        } else {
          blob = await diagramImage(drawing.chart.geometry, graphTitle, format)
        }
        if (controller.signal.aborted) return
        const filename = diagramFilename(fileTitle, session.revision, format)
        downloadBlob(filename, blob)
        setStatus({ text: `已发起下载「${filename}」。` })
      } catch (error) {
        if (controller.signal.aborted) return
        if (format === 'drawio') {
          setStatus({ error: true, text: '无法导出 draw.io 文件，请检查节点、连线和布局后重试。' })
        } else if (error.code === 'STALE_DIAGRAM') {
          reload()
          setStatus({ error: true, text: `${figureName}或布局已更新，请核对当前图后再次导出。` })
        } else {
          setStatus({ error: true, text: `未能导出 ${format.toUpperCase()}，请重试。` })
        }
      } finally {
        task.current = null
        if (!controller.signal.aborted) setBusy('')
      }
    }

    async function exportLog(kind) {
      if (task.current) return
      const controller = new AbortController()
      task.current = controller
      setBusy(kind)
      setStatus(null)
      try {
        const value = await api.request('exportLog', { sessionId, kind }, AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]))
        if (controller.signal.aborted) return
        if (typeof value.content !== 'string' || typeof value.filename !== 'string') throw new Error('导出内容不完整。')
        const content = kind === 'diagnostics'
          ? JSON.stringify(diagnosticReport(api, session, settings, undefined, value.content), null, 2) + '\n'
          : value.content
        downloadText(value.filename, `${value.mime?.split(';')[0] || 'text/plain'};charset=utf-8`, content)
        setStatus({ text: kind === 'conversation' ? '已发起会话 Markdown 下载。' : '已发起诊断 JSON 下载，包含服务记录。' })
      } catch (error) {
        if (controller.signal.aborted) return
        if (kind === 'conversation') {
          setStatus({ error: true, text: '暂时无法导出会话 Markdown，请恢复服务后重试。' })
        } else {
          try {
            const report = diagnosticReport(api, session, settings, error)
            const id = report.generatedAt.replace(/[:.]/g, '-')
            downloadText(`流程梳理诊断-${id}.json`, 'application/json;charset=utf-8', JSON.stringify(report, null, 2))
            setStatus({ partial: true, text: '已发起本机界面诊断下载。服务记录暂不可用。' })
          } catch {
            setStatus({ error: true, text: '未能发起诊断下载，请重试。' })
          }
        }
      } finally {
        task.current = null
        if (!controller.signal.aborted) setBusy('')
      }
    }
    const diagramDisabled = !!busy || !drawing.chart || !!layoutMessage
    return h(Dialog, { title: '导出', close, marker: { 'data-flow-export': '' } },
      h('div', { className: 'sfa-dialog-body' },
        h('section', { className: 'sfa-export-group', 'aria-labelledby': 'sfa-export-graph' },
          h('h3', { id: 'sfa-export-graph' }, mind ? '完整脑图' : '当前层流程图'),
          h('p', { className: 'sfa-muted' }, layoutMessage || (drawing.chart
            ? `${scope ? scope + ' · ' : ''}${graphTitle} · 第 ${session.revision} 版`
            : drawing.failed ? `当前${figureName}暂时无法绘制。` : `当前层还没有${figureName}。`)),
          h('div', { className: 'sfa-export-options' },
            ...formats.map(([format, label]) =>
              h(Button, { key: format, label, disabled: diagramDisabled, onClick: () => exportGraph(format) }))),
          !mind && h('p', { className: 'sfa-muted' }, '导出的是独立副本，在 draw.io 中的修改不会同步到 DSH。')),
        h('section', { className: 'sfa-export-group', 'aria-labelledby': 'sfa-export-logs' },
          h('h3', { id: 'sfa-export-logs' }, '会话日志'),
          h('div', { className: 'sfa-export-options' },
            h(Button, { label: '导出会话 Markdown', icon: 'download', onClick: () => exportLog('conversation'), disabled: !!busy || !sessionId }),
            h(Button, { label: '导出诊断 JSON', icon: 'download', onClick: () => exportLog('diagnostics'), disabled: !!busy }))),
        status ? h('p', { className: status.error ? 'sfa-error' : status.partial ? 'sfa-attention' : 'sfa-success',
          'data-dsh-state': status.error ? 'error' : status.partial ? 'attention' : 'success',
          role: status.error ? 'alert' : 'status' }, status.text)
          : busy ? h(DshProgress, { label: '正在生成文件…' }) : null))
  }

  function Root() {
    const display = useDshDisplay(React, panelId)
    const project = display.rootProps['data-dsh-mode'] === 'project'
    const api = useMemo(() => ({ ...createApi(), reactVersion: React.version }), [])
    const [initial] = useState(workspaceJournal)
    const journal = useRef(initial)
    const mounted = useRef(false)
    const bootSequence = useRef(0)
    const creating = useRef(false)
    const sending = useRef(new Set())
    const openings = useRef(new Set())
    const layingOut = useRef(new Set())
    const reading = useRef(new Map())
    const visit = useRef(0)
    const navigationFocus = useRef(null)
    const workspace = useRef(null)
    const fullscreen = useCanvasFullscreen(React, workspace)
    const fullscreenButton = h(React.Fragment, null, fullscreen.mode && display.controls, h(Button, {
      label: fullscreen.mode ? '退出全屏' : '全屏',
      icon: fullscreen.mode ? 'shrink' : 'expand',
      title: fullscreen.mode ? '退出全屏（Esc）' : '全屏显示画布',
      'data-canvas-expand': '', 'aria-pressed': !!fullscreen.mode, onClick: fullscreen.toggle,
    }))
    const microphone = useRef(null)
    const composing = useRef(null)
    const deferredVoice = useRef([])
    const composer = useRef(null)
    const [selected, setSelected] = useState(initial.currentId)
    const [view, setView] = useState(initial)
    const [sessions, setSessions] = useState([])
    const [details, setDetails] = useState({})
    const [issues, setIssues] = useState({})
    const [nodeOperations, setNodeOperations] = useState({})
    const [layoutOperations, setLayoutOperations] = useState({})
    const [service, setService] = useState('loading')
    const [catalog, setCatalog] = useState(none)
    const [settings, setSettings] = useState(emptySettings)
    const [speech, setSpeech] = useState(undefined)
    const [making, setMaking] = useState(false)
    const [modal, setModal] = useState('')
    const hiddenRoots = useRef(new Set())
    const modalRef = useRef('')
    modalRef.current = modal
    const [voicePhase, setVoicePhase] = useState('')
    const [voiceFeedback, setVoiceFeedback] = useState({})
    const undoRequest = useRef(null)
    const [undoing, setUndoing] = useState('')

    const session = details[selected]
    const graph = session?.graph || emptyGraph
    const positions = session?.layout?.positions
    const connections = session?.layout?.connections
    const diagramType = session?.diagramType ?? 'flow'
    const mind = diagramType === 'mindmap'
    const branches = session?.mindBranches
    const drawing = useMemo(() => drawGraph(graph, positions, diagramType, undefined, branches, false, connections), [graph, positions, diagramType, branches, connections])
    // Projection uses measured display glyphs. Exports always retain the canonical layout.
    const screen = useMemo(() => project ? drawGraph(graph, positions, diagramType, undefined, branches, true, connections) : drawing,
      [project, graph, positions, diagramType, branches, drawing, connections])
    const queued = view.pending[selected]
    const draft = view.drafts[selected] || ''
    const issue = issues[selected]
    const voiceMessage = voiceFeedback[selected]
    const voiceOwner = microphone.current?.id
    const ownVoiceBusy = !!voicePhase && voiceOwner === selected
    const recording = voicePhase === 'recording'
    const speechPreparing = transientSpeech.has(speech?.state)
    const voiceAvailable = speech?.available !== false || speech?.state === 'standby' || speech?.state === 'ready'
    const durationLimit = Number.isFinite(speech?.maxDurationSeconds) && speech.maxDurationSeconds > 0
      ? Math.min(speech.maxDurationSeconds, recordingLimitSeconds) : recordingLimitSeconds
    const hostBusy = hasPendingTurn(session)
    const busy = !!queued || hostBusy || (!!undoing && undoing === selected)
    const loading = service === 'loading' || !!(selected && !session && !issue)
    const rootId = session?.rootId || view.currentRootId || selected
    const trail = session?.trail?.length ? session.trail : selected ? [{ id: rootId, label: '主流程' }] : []
    const depth = Math.max(0, trail.length - 1)
    const layerLabel = trail.at(-1)?.label || '主流程'
    const sessionTitle = sessions.find(({ id }) => id === rootId)?.title || (!depth ? session?.title : '') || '新会话'
    const nodeOperation = nodeOperations[selected]
    if (!reading.current.has(selected)) reading.current.set(selected, {})
    const layer = reading.current.get(selected)
    const selectedModel = modelName(settings, catalog)
    const picked = mind ? view.mindTargets?.[selected] : undefined
    const pickedPath = useMemo(() => currentMindTargetPath(session, picked), [session, picked])
    const invalidTarget = !!picked && !pickedPath
    const latestMindEdit = mind ? session.turns.findLast(turn => turn.edits?.length)?.edits.at(-1) : null
    const layoutOp = layoutOperations[selected]
    const layoutUnsettled = !!(layoutOp?.pending || layoutOp?.transaction || layoutOp?.reload)
    const canEdit = service === 'ready' && !!session && !busy && !ownVoiceBusy && !making && !modal
      && !nodeOperation?.opening && !layoutUnsettled
    const labelEdit = useInlineEditor({
      session, enabled: canEdit, save: saveManualEdit, reload: () => loadSession(selected, true),
    })
    const actions = useCanvasActions({session, save:saveManualEdit, reload:()=>loadSession(selected,true),
      updateLayout, enabled:canEdit && !labelEdit.active})
    const inline = actions.active ? { ...labelEdit, active:true, enabled:false } : labelEdit
    const graphUnsettled = inline.active || layoutUnsettled

    function updateJournal(change) {
      const next = change(journal.current)
      if (next === journal.current) return
      journal.current = next
      saveJournal(next)
      if (mounted.current) setView(next)
    }

    function selectTopic(id) {
      updateJournal(current => ({ ...current, mindTargets: id
        ? { ...current.mindTargets, [selected]: { id, revision: session.revision } }
        : withoutKey(current.mindTargets ?? {}, selected) }))
      composer.current?.focus({ preventScroll: true })
    }

    useEffect(() => {
      if (!invalidTarget || draft || busy || ownVoiceBusy) return
      updateJournal(current => current.mindTargets?.[selected] === picked
        ? { ...current, mindTargets: withoutKey(current.mindTargets, selected) } : current)
    }, [invalidTarget, draft, busy, ownVoiceBusy, picked, selected])

    async function undoMindTurn(turnId) {
      if (undoRequest.current || busy || !mind || session.undoableTurnId !== turnId) return
      const id = session.id
      const request = { sessionId: id, requestId: createRequestId(), turnId, expectedRevision: session.revision }
      undoRequest.current = request
      setUndoing(id)
      setIssue(id, '')
      try {
        const result = await api.request('undoMindTurn', request)
        cacheSession(result.session)
      } catch (error) {
        const latest = await loadSession(id, true)
        if (!latest?.turns.some(turn => turn.id === request.requestId && turn.undoOf === turnId)) {
          setIssue(id, error.message || '未能撤销，请重试。')
        }
      } finally {
        undoRequest.current = null
        if (mounted.current) setUndoing('')
      }
    }

    function setDraft(id, text) {
      updateJournal((current) => ({
        ...current, drafts: text ? { ...current.drafts, [id]: text } : withoutKey(current.drafts, id),
      }))
    }

    function appendDraft(id, text, feedback) {
      const current = journal.current.drafts[id] || ''
      const joined = current ? `${current}\n${text}` : text
      setDraft(id, joined)
      if (feedback) setVoiceFeedback((before) => ({ ...before,
        [id]: { attention: joined.length > maxTextLength, text: joined.length > maxTextLength ? '识别文字已加入草稿。请缩短内容后发送。' : feedback },
      }))
    }

    function flushVoice(id) {
      const items = deferredVoice.current.filter((item) => item.id === id)
      deferredVoice.current = deferredVoice.current.filter((item) => item.id !== id)
      if (items.length) setTimeout(() => {
        if (mounted.current) for (const item of items) appendDraft(item.id, item.text, item.feedback)
      }, 0)
    }

    function setIssue(id, message, recoverable = false) {
      if (!mounted.current) return
      setIssues((before) => message ? { ...before, [id]: { message, recoverable } } : withoutKey(before, id))
    }

    function cacheSession(next) {
      if (!mounted.current || !next || hiddenRoots.current.has(next.rootId || next.id)) return
      setDetails((before) => {
        const winner = keepNewest(before[next.id], next)
        return winner === before[next.id] ? before : { ...before, [next.id]: winner }
      })
      setSessions((before) => mergeSessionSummary(before, next))
    }

    function applyHistory(result) {
      ++bootSequence.current
      const available = result.sessions.filter(item => item.status === 'active')
      hiddenRoots.current = new Set(result.sessions.filter(item => item.status !== 'active').map(item=>item.id))
      setSessions(available)
      const root = journal.current.currentRootId || journal.current.currentId
      if (root && hiddenRoots.current.has(root)) selectSession(result.currentId || available[0]?.id || '')
      else if (!root && available.length) selectSession(result.currentId || available[0].id)
    }

    async function saveManualEdit(transaction) {
      const result = await api.request('editDiagram',transaction,AbortSignal.timeout(10000))
      if (!result.session || result.session.id !== transaction.sessionId) throw new Error('尚未确认这次保存。')
      cacheSession(result.session)
      return result.session
    }

    function cancelVoice() {
      const active = microphone.current
      microphone.current = null
      if (!active) return
      clearTimeout(active.timer)
      active.controller.abort()
      active.input.release()
    }

    function selectSession(id, targetRoot = id, focus = null) {
      const before = journal.current.currentId
      if (before === id) {
        if (journal.current.currentRootId !== targetRoot) updateJournal((current) => ({ ...current, currentRootId: targetRoot }))
        return
      }
      if (composing.current === before) {
        composing.current = null
        flushVoice(before)
      }
      visit.current += 1
      navigationFocus.current = focus ? { ...focus, id } : null
      updateJournal((current) => {
        const previous = current.pending[before]
        return { ...current, currentId: id, currentRootId: targetRoot,
          ...(previous ? { pending: { ...current.pending, [before]: { ...previous, followOnCompletion: false } } } : {}),
        }
      })
      setSelected(id)
    }

    function routeToAncestor(index) {
      selectSession(trail[index].id, rootId, { childId: trail[index + 1]?.id })
    }

    useLayoutEffect(() => {
      const focus = navigationFocus.current
      if (!focus || focus.id !== selected || !session) return
      navigationFocus.current = null
      if (focus.composer) {
        composer.current?.focus()
        return
      }
      const destination = Object.entries(session.nodeDetails || {}).find(([, value]) => value?.childId === focus.childId)?.[0]
      const trigger = Array.from(workspace.current.querySelectorAll('[data-flow-node-open]'))
        .find((action) => action.dataset.flowNodeOpen === destination)
      if (trigger) {
        const viewport = trigger.closest('.sfa-stage')?.getBoundingClientRect()
        const button = trigger.getBoundingClientRect()
        if (viewport && button.top >= viewport.top && button.bottom <= viewport.bottom
          && button.left >= viewport.left && button.right <= viewport.right) {
          trigger.focus({ preventScroll: true })
          return
        }
      }
      const heading = workspace.current.querySelector('.sfa-trail:not([hidden]) [aria-current="page"], .sfa-chat h2')
      heading?.focus({ preventScroll: true })
    }, [selected, session])

    async function bootstrap() {
      const sequence = ++bootSequence.current
      const startVisit = visit.current
      try {
        const data = await api.request('bootstrap', {}, AbortSignal.timeout(12000))
        if (!mounted.current || sequence !== bootSequence.current) return
        const available = (data.sessions || []).filter(({ id, rootId }) => !rootId || id === rootId)
        const remembered = journal.current.currentId
        let restored = null
        if (remembered && !available.some(({ id }) => id === remembered)) {
          try {
            const { session: saved } = await api.request('getSession', { sessionId: remembered }, AbortSignal.timeout(10000))
            if (!saved?.archived) restored = saved
          } catch (error) {
            if (![400, 404, 410].includes(error.status) && error.code !== 'SUBFLOW_ARCHIVED') throw error
          }
        }
        if (!mounted.current || sequence !== bootSequence.current) return
        setSettings(data.settings || emptySettings)
        setCatalog(data.catalog?.providers ? data.catalog : none)
        setSpeech(data.speech)
        for (const item of available) hiddenRoots.current.delete(item.id)
        setSessions(available)
        if (startVisit === visit.current) {
          if (restored) {
            cacheSession(restored)
            selectSession(restored.id, restored.rootId || restored.id)
          } else {
            const candidates = [remembered, journal.current.currentRootId, data.currentId]
            const fallback = candidates.find((id) => available.some((root) => root.id === id)) || available[0]?.id || ''
            selectSession(fallback)
          }
          if (service !== 'ready') setIssue(journal.current.currentId, '')
        }
        setService('ready')
      } catch (error) {
        if (mounted.current && sequence === bootSequence.current) {
          setService('unavailable')
          setIssue(journal.current.currentId, error.name === 'TimeoutError' ? '流程服务响应超时。' : error.message)
        }
        throw error
      }
    }

    async function openSubflow(node) {
      const id = selected
      if (!session || service !== 'ready' || openings.current.has(id) || inline.active) return
      const startVisit = visit.current
      openings.current.add(id)
      setNodeOperations((before) => ({ ...before, [id]: { opening: node.id } }))
      try {
        const result = await api.request('openSubflow', { sessionId: id, nodeId: node.id, expectedRevision: session.revision }, AbortSignal.timeout(10000))
        if (!mounted.current) return
        cacheSession(result.parent)
        cacheSession(result.session)
        if (journal.current.currentId === id && visit.current === startVisit && !result.session.archived) {
          selectSession(result.session.id, result.session.rootId || rootId, { composer: true })
        }
        setNodeOperations((before) => withoutKey(before, id))
      } catch (error) {
        if (!mounted.current) return
        setNodeOperations((before) => ({ ...before, [id]: { error: error.message } }))
        if (error.status === 409 || error.status === 404) void loadSession(id, true)
      } finally {
        openings.current.delete(id)
      }
    }

    async function saveNodeNote(nodeId, note, expectedNote, expectedRevision) {
      const result = await api.request('setNodeNote', { sessionId: selected, nodeId, note, expectedNote, expectedRevision }, AbortSignal.timeout(10000))
      cacheSession(result.session)
    }

    function setLayoutOperation(id, operation) {
      if (mounted.current) setLayoutOperations((before) => operation
        ? { ...before, [id]: operation } : withoutKey(before, id))
    }

    async function performLayout(id, transaction) {
      if (layingOut.current.has(id)) return
      layingOut.current.add(id)
      setLayoutOperation(id, { pending: true })
      try {
        const { session: result } = await api.request('updateLayout', transaction, AbortSignal.timeout(10000))
        if (result?.id !== id || !Number.isInteger(result.layout?.revision) || !result.layout.positions) {
          throw Object.assign(new Error(), { code: 'invalid-response' })
        }
        cacheSession(result)
        setLayoutOperation(id, null)
      } catch (error) {
        if (error.status === 409 || error.status === 410) {
          const latest = await loadSession(id, true)
          setLayoutOperation(id, latest ? { error: '图已更新，请在最新布局上重试。' }
            : { error: '暂时无法读取这层的最新布局。', reload: true })
        } else if (!error.status || error.code === 'invalid-response' || error.status >= 500 || [408, 429].includes(error.status)) {
          setLayoutOperation(id, { error: '暂时无法确认布局是否保存，重试将核对同一次操作。', transaction })
        } else {
          setLayoutOperation(id, { error: error.message })
        }
      } finally {
        layingOut.current.delete(id)
      }
    }

    function updateLayout(fields) {
      if (!session || service !== 'ready' || busy || labelEdit.active || (actions.active && fields.operation !== 'connect') || layingOut.current.has(selected)
        || layoutOperations[selected]?.transaction || layoutOperations[selected]?.reload) return false
      void performLayout(selected, { ...fields, sessionId: selected, requestId: createRequestId() })
      return true
    }

    async function retryLayout() {
      const id = selected
      const operation = layoutOperations[id]
      if (!operation || service !== 'ready' || layingOut.current.has(id)) return
      if (operation.transaction) {
        void performLayout(id, operation.transaction)
      } else if (operation.reload) {
        layingOut.current.add(id)
        setLayoutOperation(id, { pending: true })
        try {
          setLayoutOperation(id, await loadSession(id, true) ? null : operation)
        } finally {
          layingOut.current.delete(id)
        }
      }
    }

    async function loadSession(id, silent = false) {
      try {
        const value = await api.request('getSession', { sessionId: id }, AbortSignal.timeout(10000))
        const latest = value.session
        if (latest.archived && journal.current.currentId === id && latest.rootId !== id) selectSession(latest.rootId)
        cacheSession(latest)
        const transaction = journal.current.pending[id]
        if (transaction) {
          const found = latest.turns.find(turn => matchesSend(turn, id, transaction))
          if (found && !turnPending(found.status)) {
            acknowledge(id, transaction)
            setIssue(id, '')
          }
        }
        return value.session
      } catch (error) {
        const current = journal.current
        if (error.code === 'SUBFLOW_ARCHIVED' && current.currentId === id && current.currentRootId && current.currentRootId !== id) {
          selectSession(current.currentRootId, current.currentRootId, {})
        } else if (error.code === 'SESSION_INACTIVE' && current.currentId === id) {
          void bootstrap().catch(()=>{})
        } else if (!silent) {
          setIssue(id, error.name === 'TimeoutError' ? '读取会话超时，请重试。' : error.message)
        }
        return null
      }
    }

    function acknowledge(id, transaction) {
      updateJournal((current) => current.pending[id]?.requestId === transaction.requestId
        ? { ...current, pending: withoutKey(current.pending, id) } : current)
    }

    async function performSend(id, transaction, recover) {
      if (sending.current.has(transaction.requestId)) return
      sending.current.add(transaction.requestId)
      const startVisit = visit.current
      setIssue(id, '')
      try {
        const result = recover
          ? await recoverSend(api.request, id, transaction)
          : await api.request('send', sendFields(id, transaction))
        if (!mounted.current) return
        cacheSession(result.parent)
        cacheSession(result.session)
        const pending = journal.current.pending[id]
        const routed = result.session.id !== id
        const accepted = result.session.turns.some(turn => matchesSend(turn, id, transaction) && (routed || !turnPending(turn.status)))
        if (pending?.requestId !== transaction.requestId) return
        const target = sendNavigationTarget(result, pending, id, journal.current.currentId, startVisit, visit.current)
        if (accepted) acknowledge(id, transaction)
        if (target) selectSession(target, result.session.rootId || id, modalRef.current ? null : { composer: true })
      } catch (error) {
        if (!mounted.current || journal.current.pending[id]?.requestId !== transaction.requestId) return
        if (error.code === 'MIND_TARGET_CHANGED' || error.code === 'REQUEST_ID_CONFLICT'
          || error.status >= 400 && error.status < 500 && ![408, 409, 429].includes(error.status)) {
          acknowledge(id, transaction)
          appendDraft(id, transaction.text)
          setIssue(id, error.message)
          if (error.code === 'MIND_TARGET_CHANGED') void loadSession(id, true)
        } else {
          setIssue(id, '暂时无法确认发送结果。可按原请求重新核对。', true)
        }
      } finally {
        sending.current.delete(transaction.requestId)
      }
    }

    useEffect(() => {
      mounted.current = true
      void bootstrap().catch(() => {})
      return () => {
        mounted.current = false
        bootSequence.current += 1
        cancelVoice()
      }
    }, [])

    useEffect(() => {
      if (!selected || service !== 'ready') return undefined
      let current = true
      void loadSession(selected).then(() => {
        if (!current || !mounted.current) return
        const transaction = journal.current.pending[selected]
        if (transaction) void performSend(selected, transaction, true)
      })
      return () => { current = false }
    }, [selected, service])

    useEffect(() => {
      if (!selected || (!queued && !hostBusy) || issue?.recoverable) return undefined
      let current = true
      let timer
      async function poll() {
        const latest = await loadSession(selected, true)
        if (current && (journal.current.pending[selected] || !latest || hasPendingTurn(latest))) timer = setTimeout(poll, 1600)
      }
      timer = setTimeout(poll, 1200)
      return () => { current = false; clearTimeout(timer) }
    }, [selected, queued?.requestId, hostBusy, issue?.recoverable])

    useEffect(() => {
      if (!speechPreparing || service !== 'ready') return undefined
      const controller = new AbortController()
      let timer
      async function pollSpeech() {
        try {
          const result = await api.request('bootstrap', {}, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]))
          if (controller.signal.aborted) return
          setSpeech(result.speech)
          if (!transientSpeech.has(result.speech?.state)) return
        } catch {
          if (controller.signal.aborted) return
        }
        timer = setTimeout(pollSpeech, 4000)
      }
      timer = setTimeout(pollSpeech, 1400)
      return () => { controller.abort(); clearTimeout(timer) }
    }, [speechPreparing, service, api])

    async function createSession(transferringDraft = false, type = 'flow') {
      if (creating.current) return null
      const before = journal.current.currentId
      const startVisit = visit.current
      creating.current = true
      setMaking(true)
      setIssue(before, '')
      try {
        const value = await api.request('newSession', { diagramType: type })
        if (!mounted.current) return null
        cacheSession(value.session)
        if (transferringDraft) {
          const text = journal.current.drafts[before]
          if (text) {
            updateJournal((current) => ({
              ...current,
              drafts: { ...withoutKey(current.drafts, before), [value.session.id]: text },
            }))
          }
        }
        if (journal.current.currentId === before && visit.current === startVisit) selectSession(value.session.id)
        return value.session
      } catch (error) {
        setIssue(before, error.message)
        return null
      } finally {
        creating.current = false
        if (mounted.current) setMaking(false)
      }
    }

    async function send(event) {
      event?.preventDefault()
      if (graphUnsettled) return
      let id = journal.current.currentId
      if (composing.current === id || creating.current || microphone.current?.id === id || service !== 'ready'
        || undoRequest.current?.sessionId === id || (id && !details[id])) return
      const text = journal.current.drafts[id] || ''
      if (!text.trim() || text.length > maxTextLength || journal.current.pending[id] || hasPendingTurn(details[id])) return
      if (!id) {
        const created = await createSession(true)
        if (!created) return
        id = created.id
      }
      const targetTopic = details[id]?.diagramType === 'mindmap' ? journal.current.mindTargets?.[id] : undefined
      if (targetTopic && !currentMindTargetPath(details[id], targetTopic)) return
      const transaction = { requestId: createRequestId(), text, ...(targetTopic && { targetTopic }) }
      if (journal.current.currentId === id && journal.current.drafts[id] === text) {
        setVoiceFeedback((before) => before[id]?.error ? before : withoutKey(before, id))
      }
      updateJournal((current) => ({
        ...current,
        drafts: current.drafts[id] === text ? withoutKey(current.drafts, id) : current.drafts,
        pending: { ...current.pending, [id]: transaction },
      }))
      void performSend(id, transaction, false)
    }

    function failVoice(active, error) {
      if (microphone.current !== active) return
      cancelVoice()
      if (!mounted.current) return
      setVoicePhase('')
      setVoiceFeedback((before) => ({ ...before, [active.id]: { error: true, text: audioError(error) } }))
    }

    async function stopVoice() {
      const active = microphone.current
      if (!active || active.phase !== 'recording') return
      active.phase = 'recognising'
      setVoicePhase(active.phase)
      clearTimeout(active.timer)
      try {
        const wav = await active.input.finish(active.durationLimit)
        if (active.maxAudioBytes && wav.length > active.maxAudioBytes) throw new Error('录音超过大小上限，请分段录制。')
        if (microphone.current !== active || !mounted.current) return
        const result = await api.request('transcribe', { audioBase64: audioBase64(wav) }, active.controller.signal)
        if (microphone.current !== active || !mounted.current) return
        const text = result.text?.trim()
        if (!text) throw new Error('没有识别到文字，可以重新录音。')
        microphone.current = null
        setVoicePhase('')
        const feedback = '识别文字已加入草稿，可以编辑后发送。'
        if (composing.current === active.id) {
          deferredVoice.current.push({ id: active.id, text, feedback })
        } else {
          appendDraft(active.id, text, feedback)
        }
      } catch (error) {
        failVoice(active, error)
      }
    }

    async function startVoice() {
      if (microphone.current || !voiceAvailable || service !== 'ready') return
      const active = {
        input: new Microphone(), controller: new AbortController(), id: journal.current.currentId, phase: 'requesting',
        durationLimit, maxAudioBytes: speech?.maxAudioBytes,
      }
      microphone.current = active
      setVoicePhase(active.phase)
      setVoiceFeedback((before) => withoutKey(before, active.id))
      try {
        await active.input.start((error) => failVoice(active, error))
        if (microphone.current !== active || !mounted.current) return
        active.phase = 'recording'
        active.timer = setTimeout(() => { void stopVoice() }, active.durationLimit * 1000)
        setVoicePhase(active.phase)
      } catch (error) {
        failVoice(active, error)
      }
    }

    function reuseTurn(text) {
      appendDraft(selected, text)
      composer.current?.focus()
    }

    async function saveModel(config) {
      const value = await api.request('setModel', { config })
      if (mounted.current) setSettings(value.settings)
      return value.settings
    }

    const voiceLabel = recording ? '停止并识别'
      : voicePhase === 'requesting' ? '等待麦克风授权…'
        : voicePhase === 'recognising' ? '正在识别…' : '开始录音'
    const serviceLabel = service === 'ready' ? '工作区已连接' : service === 'loading' ? '正在连接' : '连接中断'
    const queuedForLog = queued && issue?.recoverable ? { ...queued, unconfirmed: true } : queued

    return h('div', {
      ...display.rootProps,
      className: 'sfa-root', 'data-scene-flow-agent': '', 'data-session-id': selected,
      'data-root-id': rootId, 'data-flow-depth': depth, 'data-diagram-type': diagramType,
      'data-revision': session?.revision ?? 0, 'data-service-state': service, 'data-speech-state': voicePhase || 'idle',
    },
    h('div', { className: 'sfa-workspace', ref: workspace, 'data-canvas-fullscreen': fullscreen.mode || undefined,
      'data-mac-window': globalThis.location?.protocol === 'dsh-app:' && /mac/i.test(keyboardPlatform) || undefined },
      h('header', { className: 'sfa-topbar' },
        h('div', { className: 'sfa-brand' },
          h('span', { className: 'sfa-wordmark brand', 'aria-hidden': true },
            h('svg', { viewBox:'0 0 68 30', fill:'currentColor' },
              h('path',{d:'M2 22Q10 9 22 10C41 -8 48 10 66 22C48 16 42 -1 26 10Q29 11 31 13C17 10 11 18 2 22ZM1 28C14 25 22 17 34 16C46 16 53 24 67 27L67 28C51 27 45 21 34 20C24 20 14 28 1 29Z'})),
            '丘山'),
          h('h1', null, name)),
        h('div', { className: 'sfa-tools' },
          !fullscreen.mode && display.controls,
          h(Button, { label:'历史对话', icon:'history', disabled:service !== 'ready' || making || !!voicePhase || inline.active, onClick:()=>setModal('history') }),
          h(Button, { label: '模型设置', title: '模型与思考深度', icon: 'tune', 'data-flow-model-open': '', onClick: () => setModal('model') }),
          h(Button, { label: '导出', title: '导出图表或日志', icon: 'download', 'aria-haspopup': 'dialog', 'data-flow-export-open': '', disabled: inline.active, onClick: () => setModal('export') }))),
      service === 'unavailable' ? h('aside', { className: 'sfa-offline', role: 'status' },
        h('span', null, '流程服务暂不可用，草稿仍可编辑。'),
        h(Button, { label: '重新连接', onClick() { setService('loading'); void bootstrap().catch(() => {}) } })) : null,
      trail.length ? h('nav', { className: 'sfa-trail', 'aria-label': mind ? '脑图会话' : '流程层级', 'data-flow-trail': '', hidden: !depth },
        h('ol', null, trail.map(({ id, label }, index) => h('li', { key: id },
          index === trail.length - 1 ? h('span', { 'aria-current': 'page', tabIndex: -1, title: label }, label)
            : h('button', { type: 'button', 'data-flow-ancestor': id, title: label, disabled: inline.active, onClick: () => routeToAncestor(index) }, label)))),
        depth ? h(Button, { label: '返回上一级', icon: 'back', 'data-flow-subflow-back': '',
          disabled: inline.active, onClick: () => routeToAncestor(trail.length - 2) }) : null) : null,
      h('div', { className: 'sfa-split' },
        h('section', { className: 'sfa-pane sfa-chat', 'data-flow-chat': '', 'aria-label': '专属对话' },
          h('header', { className: 'sfa-pane-head' },
            h('div', { className: 'sfa-pane-heading' },
              h('h2', { title: layerLabel, tabIndex: -1 }, selected ? `${layerLabel}对话` : '专属对话')),
            h('div', { className: 'sfa-session-actions', role: 'group', 'aria-label': '新建会话' },
              h(Button, { label: '新建流程图', icon: 'plus', disabled: inline.active || making || service !== 'ready', onClick: () => createSession() }),
              h(Button, { label: '新建脑图', icon: 'mind', disabled: inline.active || making || service !== 'ready', onClick: () => createSession(false, 'mindmap') }))),
          h('div', { className: 'sfa-session-select' },
            h('label', { htmlFor: 'sfa-history' }, '会话'),
            h('select', { id: 'sfa-history', 'aria-label': '切换历史会话', value: rootId, disabled: !sessions.length || making || inline.active, onChange: (event) => selectSession(event.target.value) },
              !rootId ? h('option', { value: '' }, '新会话') : null,
              rootId && !sessions.some(({ id }) => id === rootId) ? h('option', { value: rootId }, sessionTitle) : null,
              sessions.map((item) => h('option', { key: item.id, value: item.id }, (item.diagramType === 'mindmap' ? '脑图 · ' : '') + (item.title || '新会话'))))),
          h(ChatLog, { key: selected, session, queued: queuedForLog, loading, onReuse: reuseTurn, project,
            onUndo: undoMindTurn, undoDisabled: graphUnsettled || busy || !!undoing || ownVoiceBusy || service !== 'ready', layer, depth }),
          h('form', { className: 'sfa-composer', onSubmit: send },
            h('div', { className: 'sfa-status-line' },
              h('span', { 'data-flow-service': service, 'data-dsh-state': service === 'ready' ? 'success' : service === 'unavailable' ? 'error' : undefined },
                h('i', { 'data-dsh-part':'dot', 'aria-hidden': true }), serviceLabel),
              h('div', { className:'sfa-current', 'data-flow-current-model':'', title:[settings.provider,selectedModel,settings.reasoningEffort].filter(Boolean).join(' / ') },
                selectedModel || '尚未设置模型',
                selectedModel ? h('span', null, ' · ',settings.reasoningEffort ? effortName(settings.reasoningEffort) : '模型默认') : null)),
            issue && service !== 'unavailable' ? h('div', { className: 'sfa-inline-status sfa-error', 'data-dsh-state':'error', role: 'alert' },
              h('span', null, issue.message),
              issue.recoverable && queued ? h(Button, { label: '重新核对发送', onClick: () => performSend(selected, queued, true) })
                : selected && !session ? h(Button, { label: '重新读取会话', onClick() { setIssue(selected, ''); void loadSession(selected) } }) : null) : null,
            picked ? h('div', { id: 'sfa-mind-target-path', className: 'sfa-mind-target-path', 'data-mind-target-path': '', role: 'status' },
              h(Icon, { kind: 'mind', size: 15 }),
              h('span', { title: pickedPath?.join(' › ') }, pickedPath?.join(' › ') || '所选主题已移除，请重选或清除'),
              h(Button, { label: '清除所选主题', iconOnly: true, icon: 'close', disabled: ownVoiceBusy || inline.active,
                onClick: () => selectTopic(null) })) : null,
            h('label', { htmlFor: 'sfa-composer', className: 'sfa-sr' }, mind ? '输入脑图描述' : '输入流程描述'),
            h('textarea', {
              key: selected, id: 'sfa-composer', ref: composer, 'data-flow-composer': '', rows: 3, value: draft,
              'aria-describedby': picked ? 'sfa-mind-target-path' : undefined,
              placeholder: pickedPath ? `给「${pickedPath.at(-1)}」补充内容…` : mind ? '描述中心主题，或指定要补充、移动的分支…' : depth ? `继续补充「${layerLabel}」的步骤或条件…` : '描述流程步骤，或补充已有流程…',
              onChange: (event) => setDraft(selected, event.target.value),
              onCompositionStart: () => { composing.current = selected },
              onCompositionEnd: () => {
                if (composing.current === selected) composing.current = null
                flushVoice(selected)
              },
              onKeyDown: (event) => {
                if (event.key === 'F2' && inline.enabled && !event.nativeEvent.isComposing && composing.current !== selected) {
                  const id = mind ? pickedPath && picked.id : layer.node
                  const node = id && graph.nodes.find(n => n.id === id)
                  if (node) { event.preventDefault(); inline.node(node) }
                  return
                }
                if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)
                    || composing.current === selected || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
                event.preventDefault()
                void send()
              },
            }),
            h('div', { className: 'sfa-compose-actions' },
              h(Button, { label: voiceLabel, icon: recording ? 'stop' : 'mic', className: recording ? 'sfa-recording' : '',
                disabled: inline.active || service !== 'ready' || !voiceAvailable || making || (!!voicePhase && !recording),
                onClick: recording ? stopVoice : startVoice }),
              h('span', { className: 'sfa-key-hint' }, sendShortcut),
              h(Button, { label: '发送', className: 'sfa-primary', type: 'submit', 'aria-busy': (!!queued && !issue?.recoverable) || hostBusy,
                disabled: graphUnsettled || service !== 'ready' || loading || busy || making || ownVoiceBusy || invalidTarget || !draft.trim() || draft.length > maxTextLength })),
            draft.length > maxTextLength ? h('p', { className: 'sfa-inline-status sfa-error', role: 'status' }, '当前文字超过 30,000 字符，请缩短后发送。') : null,
            voicePhase && !ownVoiceBusy ? h('p', { className: 'sfa-inline-status sfa-muted', role: 'status' },
              `语音稿将保存在「${details[voiceOwner]?.trail?.at(-1)?.label || details[voiceOwner]?.title || '原会话'}」的草稿中。`) : null,
            voiceMessage ? h('p', { className: `sfa-inline-status ${voiceMessage.error ? 'sfa-error' : voiceMessage.attention ? 'sfa-attention' : 'sfa-success'}`, role: voiceMessage.error ? 'alert' : 'status' }, voiceMessage.text)
              : speechPreparing ? h('p', { className: 'sfa-inline-status sfa-muted', role: 'status' }, '正在等待 DSH 语音识别就绪，可以继续输入文字。')
                : !voiceAvailable ? h('p', { className: 'sfa-inline-status sfa-muted', role: 'status' }, '麦克风识别服务未启用，可以输入文字。')
                  : recording && ownVoiceBusy ? h('p', { className: 'sfa-inline-status sfa-recording-note', role: 'status' }, `录音中，最长 ${durationLimit} 秒。`) : null)),
        mind ? h(MindMapCanvas, { key: selected, graph, branches, drawing: screen, project, fullscreenButton, revision: session.revision, edit: latestMindEdit,
          selectedId: pickedPath ? picked.id : null, onSelect: selectTopic, selectionLocked: ownVoiceBusy, loading, layer,
          inline, actions, layout:session.layout,
          layoutOperation:layoutOperations[selected], onUpdateLayout:updateLayout, onRetryLayout:retryLayout })
        : h(GraphCanvas, { key: selected, graph, drawing: screen, project, fullscreenButton, revision: session?.revision ?? 0, loading,
          inline, actions, depth, label: layerLabel, layer, nodeDetails: session?.nodeDetails, subflowOpening: nodeOperation?.opening,
          nodeError: nodeOperation?.error, onOpenSubflow: openSubflow, onSaveNote: saveNodeNote,
          layout: session?.layout, layoutOperation: layoutOp, layoutAvailable: service === 'ready' && !!session && !busy && !inline.active,
          onUpdateLayout: updateLayout, onRetryLayout: retryLayout,
          onReload: () => loadSession(selected, true) })),
      modal && h(DisplayControls.Provider, { value: display.controls },
      modal === 'history' ? h(SessionHistory,{api,currentId:rootId,onChange:applyHistory,close:()=>setModal(''),
        onOpen:id=>{ hiddenRoots.current.delete(id); selectSession(id); setModal(''); void loadSession(id,true) }}) : null,
      modal === 'model' ? h(ModelSettings, { api, catalog, saved: settings, save: saveModel, refresh: bootstrap, close: () => setModal('') }) : null,
      modal === 'export' ? h(ExportDialog, { key: selected, api, session, sessionId: rootId, drawing,
        layoutOperation: layoutOperations[selected], settings, reload: () => loadSession(selected, true), close: () => setModal('') }) : null)))
  }

  return {
    inject: ['slots', 'layout'],
    apply(ctx) {
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: panelId }, Root))
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist', id: panelId, order: 12, label: () => name,
      }, Icon))
    },
  }
}
