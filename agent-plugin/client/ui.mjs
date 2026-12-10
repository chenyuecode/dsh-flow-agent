import { createGraphCanvas, drawGraph } from './graph-canvas.mjs'
import { createApi, createRequestId, diagnosticReport, downloadBlob, downloadText, maxTextLength, name, recoverSend, saveJournal, sendFields, sendNavigationTarget, workspaceJournal } from './api.mjs'
import { diagramFilename, diagramImage } from './diagram-export.mjs'
import { audioBase64, audioError, Microphone, recordingLimitSeconds } from './audio.mjs'
import { styles } from './style.mjs'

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

export function mergeSessionSummary(sessions, { id, rootId, title, updatedAt }) {
  if (rootId && rootId !== id) return sessions
  const existing = sessions.find((session) => session.id === id)
  if (existing && updateTime(existing.updatedAt) > updateTime(updatedAt)) return sessions
  return [{ id, title, updatedAt }, ...sessions.filter((session) => session.id !== id)]
    .sort((left, right) => updateTime(right.updatedAt) - updateTime(left.updatedAt))
}

function withoutKey(values, key) {
  const next = { ...values }
  delete next[key]
  return next
}

export function createUi(React) {
  const h = React.createElement
  const keyboardPlatform = globalThis.navigator?.userAgentData?.platform || globalThis.navigator?.platform || ''
  const sendShortcut = /mac|iphone|ipad/i.test(keyboardPlatform) ? '⌘ Enter 发送' : 'Ctrl + Enter 发送'
  const { useEffect, useLayoutEffect, useMemo, useRef, useState } = React
  const glyphs = {
    flow: 'M9 2.5h6v5H9z M12 7.5v4m-6.5 4v-4h13v4 M2.5 15.5h6v5h-6z M15.5 15.5h6v5h-6z',
    chat: 'M4 5h16v12H9l-5 4z M8 10h8m-8 3h5',
    plus: 'M12 5v14M5 12h14',
    tune: 'M4 7h6m4 0h6M4 17h10m4 0h2 M10 4v6m4 4v6',
    download: 'M12 3v11m-4-4 4 4 4-4M5 15v5h14v-5',
    mic: 'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0z M5 11a7 7 0 0 0 14 0M12 18v3m-3 0h6',
    stop: 'M7 7h10v10H7z',
    send: 'M4 12 20 4l-5 16-4-7z M11 13l9-9',
    close: 'm6 6 12 12M18 6 6 18',
    minus: 'M5 12h14',
    fit: 'M9 5H5v4m10-4h4v4M5 15v4h4m10-4v4h-4 M9 12h6',
    back: 'm10 5-7 7 7 7M3 12h18',
    info: 'M12 10.5v5m0-8v.1 M12 2.7a9.3 9.3 0 1 0 0 18.6 9.3 9.3 0 0 0 0-18.6Z',
    drill: 'M3 3h6v6H3z M15 15h6v6h-6z M6 9v9h9 M13 4h7v7m0-7-7 7',
    list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
    move: 'M12 3v18M3 12h18m-15-3-3 3 3 3m12-6 3 3-3 3m-9-9 3-3 3 3m-6 12 3 3 3-3',
  }

  function Icon({ kind = 'flow', size = 17 } = {}) {
    return h('svg', {
      width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true',
      fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round',
    }, h('path', { d: glyphs[kind] }))
  }

  function Button({ label, icon, iconOnly = false, className = '', children, type = 'button', ...props }) {
    return h('button', {
      ...props, type, className: `sfa-button ${className}`,
      ...(iconOnly ? { 'aria-label': label, title: label } : {}),
    }, icon ? h(Icon, { kind: icon }) : null, iconOnly ? null : label, children)
  }

  function Dialog({ title, close, children, marker }) {
    const dialog = useRef(null)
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
        model && !activeInfo && !status ? h('p', { className: 'sfa-muted', role: 'status' }, '正在读取模型能力…') : null,
        status ? h('p', { className: status.error ? 'sfa-error' : 'sfa-success', role: status.error ? 'alert' : 'status' }, status.text) : null,
        h('div', { className: 'sfa-dialog-actions' },
          h(Button, { label: busy === 'refresh' ? '正在读取…' : '重新读取模型', onClick: reloadModels, disabled: !!busy }),
          h(Button, { label: busy === 'save' ? '正在保存…' : '保存模型设置', className: 'sfa-primary', disabled: !!busy || !dirty || !valid, type: 'submit' }))))
  }

  const GraphCanvas = createGraphCanvas(React, { Button, Icon })

  function ChatLog({ session, queued, loading, onReuse, layer, depth }) {
    const list = useRef(null)
    const restored = useRef(false)
    const turns = session?.turns ?? []
    const queuedTurn = queued && !turns.some((turn) =>
      turn.id === queued.requestId && (turn.sourceId ?? session?.id) === session?.id)
      ? { id: queued.requestId, text: queued.text, status: queued.unconfirmed ? 'unconfirmed' : 'running' } : null
    useLayoutEffect(() => {
      if (!session && !queued) return
      const element = list.current
      if (layer.chatFollow !== false) element.scrollTop = element.scrollHeight
      else if (!restored.current) element.scrollTop = layer.chatY || 0
      restored.current = true
    }, [session, queued?.requestId, layer])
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
      h('h3', null, loading ? '正在读取会话…' : depth ? '描述这个节点的内部步骤' : '描述你要梳理的流程'),
      depth ? null : h('p', null, '可以从谁发起、谁处理开始，再补充通过、退回或其他分支。')) : null,
    [...turns, ...(queuedTurn ? [queuedTurn] : [])].map((turn) => h('div', { className: 'sfa-turn', key: JSON.stringify([turn.sourceId ?? session?.id, turn.id]), 'data-flow-turn-id': turn.id, 'data-flow-turn-status': turn.status },
      h('article', { className: 'sfa-message sfa-user' },
        h('header', null, h('span', null, '你'), turn.time ? h('time', { dateTime: turn.time }, timeLabel(turn.time)) : null),
        h('div', { className: 'sfa-message-text' }, turn.text)),
      h('article', { className: 'sfa-message sfa-assistant' },
        h('header', null, h('span', null, '流程梳理智能体'),
          turn.afterRevision > turn.beforeRevision ? h('span', { className: 'sfa-message-revision' }, `流程图更新到第 ${turn.afterRevision} 版`) : null),
        turn.status === 'running' ? h('p', { className: 'sfa-muted' }, '正在梳理…') : null,
        turn.status === 'queued' ? h('p', { className: 'sfa-muted' }, '已经收到，等待处理。') : null,
        turn.status === 'unconfirmed' ? h('p', { className: 'sfa-attention' }, '发送结果待核对。') : null,
        turn.reply ? h('div', { className: turn.questions?.length ? 'sfa-message-text sfa-attention' : 'sfa-message-text' }, turn.reply) : null,
        !turn.reply && turn.questions?.length ? h('ul', { className: 'sfa-attention' }, turn.questions.map((value, index) => h('li', { key: index }, value))) : null,
        turn.status === 'error' ? h('div', { className: 'sfa-turn-error' },
          turn.errors?.length ? h('p', null, turn.errors.join(' · ')) : null,
          h(Button, { label: '复制到输入框', onClick: () => onReuse(turn.text) })) : null))))
  }

  function ExportDialog({ api, session, sessionId, drawing, layoutOperation, settings, reload, close }) {
    const [busy, setBusy] = useState('')
    const [status, setStatus] = useState(null)
    const task = useRef(null)
    useEffect(() => () => task.current?.abort(), [])
    const trail = session?.trail ?? []
    const graphTitle = session?.graph?.title || session?.title || '流程图'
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
        if (format === 'pdf') {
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
        if (error.code === 'STALE_DIAGRAM') {
          reload()
          setStatus({ error: true, text: '流程图或布局已更新，请核对当前图后再次导出。' })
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
          h('h3', { id: 'sfa-export-graph' }, '当前层流程图'),
          h('p', { className: 'sfa-muted' }, layoutMessage || (drawing.chart
            ? `${scope ? scope + ' · ' : ''}${graphTitle} · 第 ${session.revision} 版`
            : drawing.failed ? '当前流程图暂时无法绘制。' : '当前层还没有流程图。')),
          h('div', { className: 'sfa-export-options' },
            ...[['png', 'PNG（透明背景）'], ['jpg', 'JPG（白色背景）'], ['pdf', 'PDF']].map(([format, label]) =>
              h(Button, { key: format, label, disabled: diagramDisabled, onClick: () => exportGraph(format) })))),
        h('section', { className: 'sfa-export-group', 'aria-labelledby': 'sfa-export-logs' },
          h('h3', { id: 'sfa-export-logs' }, '会话日志'),
          h('div', { className: 'sfa-export-options' },
            h(Button, { label: '导出会话 Markdown', icon: 'download', onClick: () => exportLog('conversation'), disabled: !!busy || !sessionId }),
            h(Button, { label: '导出诊断 JSON', icon: 'download', onClick: () => exportLog('diagnostics'), disabled: !!busy }))),
        status ? h('p', { className: status.error ? 'sfa-error' : status.partial ? 'sfa-attention' : 'sfa-success',
          role: status.error ? 'alert' : 'status' }, status.text)
          : busy ? h('p', { className: 'sfa-muted', role: 'status' }, '正在生成文件…') : null))
  }

  function Root() {
    const api = useMemo(() => createApi(), [])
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
    const modalRef = useRef('')
    modalRef.current = modal
    const [voicePhase, setVoicePhase] = useState('')
    const [voiceFeedback, setVoiceFeedback] = useState({})

    const session = details[selected]
    const graph = session?.graph || emptyGraph
    const positions = session?.layout?.positions
    const drawing = useMemo(() => drawGraph(graph, positions), [graph, positions])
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
    const busy = !!queued || hostBusy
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

    function updateJournal(change) {
      const next = change(journal.current)
      if (next === journal.current) return
      journal.current = next
      saveJournal(next)
      if (mounted.current) setView(next)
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
      if (!mounted.current || !next) return
      setDetails((before) => {
        const winner = keepNewest(before[next.id], next)
        return winner === before[next.id] ? before : { ...before, [next.id]: winner }
      })
      setSessions((before) => mergeSessionSummary(before, next))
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
      workspace.current.querySelector('[aria-current="page"]')?.focus({ preventScroll: true })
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
      if (!session || service !== 'ready' || openings.current.has(id)) return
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
          setLayoutOperation(id, latest ? { error: '这层流程图已更新，请在最新布局上重试。' }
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
      if (!session || service !== 'ready' || layingOut.current.has(selected)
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
          const found = latest.turns.find((turn) => turn.id === transaction.requestId && (turn.sourceId ?? id) === id)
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
        const accepted = result.session.turns.some((turn) =>
          turn.id === transaction.requestId && (turn.sourceId ?? id) === id && (routed || !turnPending(turn.status)))
        if (pending?.requestId !== transaction.requestId) return
        const target = sendNavigationTarget(result, pending, id, journal.current.currentId, startVisit, visit.current)
        if (accepted) acknowledge(id, transaction)
        if (target) selectSession(target, result.session.rootId || id, modalRef.current ? null : { composer: true })
      } catch (error) {
        if (!mounted.current || journal.current.pending[id]?.requestId !== transaction.requestId) return
        if (error.status >= 400 && error.status < 500 && ![408, 409, 429].includes(error.status)) {
          acknowledge(id, transaction)
          appendDraft(id, transaction.text)
          setIssue(id, error.message)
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

    async function createSession(transferringDraft = false) {
      if (creating.current) return null
      const before = journal.current.currentId
      const startVisit = visit.current
      creating.current = true
      setMaking(true)
      setIssue(before, '')
      try {
        const value = await api.request('newSession')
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
      let id = journal.current.currentId
      if (composing.current === id || creating.current || microphone.current?.id === id || service !== 'ready'
        || (id && !details[id])) return
      const text = journal.current.drafts[id] || ''
      if (!text.trim() || text.length > maxTextLength || journal.current.pending[id] || hasPendingTurn(details[id])) return
      if (!id) {
        const created = await createSession(true)
        if (!created) return
        id = created.id
      }
      const transaction = { requestId: createRequestId(), text }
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
      className: 'sfa-root', 'data-scene-flow-agent': '', 'data-session-id': selected,
      'data-root-id': rootId, 'data-flow-depth': depth,
      'data-revision': session?.revision ?? 0, 'data-service-state': service, 'data-speech-state': voicePhase || 'idle',
    },
    h('style', { 'data-plugin': '@colinap/dsh-scene-flow-agent' }, styles),
    h('div', { className: 'sfa-workspace', ref: workspace },
      h('header', { className: 'sfa-topbar' },
        h('div', { className: 'sfa-brand' },
          h('span', { className: 'sfa-brand-icon' }, h(Icon, { size: 22 })),
          h('div', null, h('h1', null, name),
            h('p', { 'data-flow-service': service }, h('i', { 'aria-hidden': true }), serviceLabel))),
        h('div', { className: 'sfa-tools' },
          h('div', { className: 'sfa-model-tool' },
            h(Button, { label: '模型与思考深度', icon: 'tune', 'data-flow-model-open': '', onClick: () => setModal('model') }),
            h('div', { className: 'sfa-current', 'data-flow-current-model': '', title: [settings.provider, selectedModel, settings.reasoningEffort].filter(Boolean).join(' / ') },
              selectedModel || '尚未设置模型',
              selectedModel ? h('span', null, settings.reasoningEffort ? effortName(settings.reasoningEffort) : '模型默认') : null)),
          h(Button, { label: '导出', icon: 'download', 'aria-haspopup': 'dialog', 'data-flow-export-open': '', onClick: () => setModal('export') }))),
      service === 'unavailable' ? h('aside', { className: 'sfa-offline', role: 'status' },
        h('span', null, '流程服务暂不可用，草稿仍可编辑。'),
        h(Button, { label: '重新连接', onClick() { setService('loading'); void bootstrap().catch(() => {}) } })) : null,
      trail.length ? h('nav', { className: 'sfa-trail', 'aria-label': '流程层级', 'data-flow-trail': '' },
        h('ol', null, trail.map(({ id, label }, index) => h('li', { key: id },
          index === trail.length - 1 ? h('span', { 'aria-current': 'page', tabIndex: -1, title: label }, label)
            : h('button', { type: 'button', 'data-flow-ancestor': id, title: label, onClick: () => routeToAncestor(index) }, label)))),
        depth ? h(Button, { label: '返回上一级', icon: 'back', 'data-flow-subflow-back': '',
          onClick: () => routeToAncestor(trail.length - 2) }) : null) : null,
      h('div', { className: 'sfa-split' },
        h('section', { className: 'sfa-pane sfa-chat', 'data-flow-chat': '', 'aria-label': '专属对话' },
          h('header', { className: 'sfa-pane-head' },
            h('div', { className: 'sfa-pane-heading' }, h(Icon, { kind: 'chat', size: 18 }),
              h('h2', { title: layerLabel }, selected ? `${layerLabel}对话` : '专属对话')),
            h(Button, { label: making ? '正在新建…' : '新建会话', icon: 'plus', disabled: making || service !== 'ready', onClick: () => createSession() })),
          h('div', { className: 'sfa-session-select' },
            h('label', { htmlFor: 'sfa-history' }, '会话'),
            h('select', { id: 'sfa-history', 'aria-label': '切换历史会话', value: rootId, disabled: !sessions.length || making, onChange: (event) => selectSession(event.target.value) },
              !rootId ? h('option', { value: '' }, '新会话') : null,
              rootId && !sessions.some(({ id }) => id === rootId) ? h('option', { value: rootId }, sessionTitle) : null,
              sessions.map((item) => h('option', { key: item.id, value: item.id }, item.title || '新会话')))),
          h(ChatLog, { key: selected, session, queued: queuedForLog, loading, onReuse: reuseTurn, layer, depth }),
          h('form', { className: 'sfa-composer', onSubmit: send },
            issue && service !== 'unavailable' ? h('div', { className: 'sfa-inline-status sfa-error', role: 'alert' },
              h('span', null, issue.message),
              issue.recoverable && queued ? h(Button, { label: '重新核对发送', onClick: () => performSend(selected, queued, true) })
                : selected && !session ? h(Button, { label: '重新读取会话', onClick() { setIssue(selected, ''); void loadSession(selected) } }) : null) : null,
            h('label', { htmlFor: 'sfa-composer', className: 'sfa-sr' }, '输入流程描述'),
            h('textarea', {
              key: selected, id: 'sfa-composer', ref: composer, 'data-flow-composer': '', rows: 3, value: draft,
              placeholder: depth ? `继续补充「${layerLabel}」的步骤或条件…` : '描述流程步骤，或补充已有流程…',
              onChange: (event) => setDraft(selected, event.target.value),
              onCompositionStart: () => { composing.current = selected },
              onCompositionEnd: () => {
                if (composing.current === selected) composing.current = null
                flushVoice(selected)
              },
              onKeyDown: (event) => {
                if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)
                    || composing.current === selected || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
                event.preventDefault()
                void send()
              },
            }),
            h('div', { className: 'sfa-compose-actions' },
              h(Button, { label: voiceLabel, icon: recording ? 'stop' : 'mic', className: recording ? 'sfa-recording' : '',
                disabled: service !== 'ready' || !voiceAvailable || making || (!!voicePhase && !recording),
                onClick: recording ? stopVoice : startVoice }),
              h('span', { className: 'sfa-key-hint' }, sendShortcut),
              h(Button, { label: '发送', icon: 'send', className: 'sfa-primary', type: 'submit',
                disabled: service !== 'ready' || loading || busy || making || ownVoiceBusy || !draft.trim() || draft.length > maxTextLength })),
            draft.length > maxTextLength ? h('p', { className: 'sfa-inline-status sfa-error', role: 'status' }, '当前文字超过 30,000 字符，请缩短后发送。') : null,
            voicePhase && !ownVoiceBusy ? h('p', { className: 'sfa-inline-status sfa-muted', role: 'status' },
              `语音稿将保存在「${details[voiceOwner]?.trail?.at(-1)?.label || details[voiceOwner]?.title || '原会话'}」的草稿中。`) : null,
            voiceMessage ? h('p', { className: `sfa-inline-status ${voiceMessage.error ? 'sfa-error' : voiceMessage.attention ? 'sfa-attention' : 'sfa-success'}`, role: voiceMessage.error ? 'alert' : 'status' }, voiceMessage.text)
              : speechPreparing ? h('p', { className: 'sfa-inline-status sfa-muted', role: 'status' }, '正在等待 DSH 语音识别就绪，可以继续输入文字。')
                : !voiceAvailable ? h('p', { className: 'sfa-inline-status sfa-muted', role: 'status' }, '麦克风识别服务未启用，可以输入文字。')
                  : recording && ownVoiceBusy ? h('p', { className: 'sfa-inline-status sfa-recording-note', role: 'status' }, `录音中，最长 ${durationLimit} 秒。`) : null)),
        h(GraphCanvas, { key: selected, graph, drawing, revision: session?.revision ?? 0, loading,
          depth, label: layerLabel, layer, nodeDetails: session?.nodeDetails, subflowOpening: nodeOperation?.opening,
          nodeError: nodeOperation?.error, onOpenSubflow: openSubflow, onSaveNote: saveNodeNote,
          layout: session?.layout, layoutOperation: layoutOperations[selected], layoutAvailable: service === 'ready' && !!session,
          onUpdateLayout: updateLayout, onRetryLayout: retryLayout,
          onReload: () => loadSession(selected, true) })),
      modal === 'model' ? h(ModelSettings, { api, catalog, saved: settings, save: saveModel, refresh: bootstrap, close: () => setModal('') }) : null,
      modal === 'export' ? h(ExportDialog, { key: selected, api, session, sessionId: rootId, drawing,
        layoutOperation: layoutOperations[selected], settings, reload: () => loadSession(selected, true), close: () => setModal('') }) : null))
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
