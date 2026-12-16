const kindNames = { step: '步骤', decision: '判断', normal: '主线', exception: '异常', return: '退回' }

function inline(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/[\\`*[\]<>]/g, '\\$&')
}

function nodeText(node, mind) {
  if (mind) return `「${inline(node.label)}」[${inline(node.id)}]`
  const kind = kindNames[node.kind] ?? node.kind
  return `「${inline(node.label)}」[${inline(node.id)}]（${kind}${node.tone === 'exception' ? '，异常' : ''}）`
}

function edgeText(edge, mind = false) {
  if (mind) return `「${inline(edge.fromLabel)}」›「${inline(edge.toLabel)}」`
  const label = edge.label ? `，${inline(edge.label)}` : ''
  return `「${inline(edge.fromLabel)}」[${inline(edge.from)}] → 「${inline(edge.toLabel)}」[${inline(edge.to)}]（${kindNames[edge.kind] ?? edge.kind}${label}）`
}

function writeChanges(lines, { before, after, changes }, mind) {
  lines.push(`- 已提交 v${before} → v${after}`)
  const subject = mind ? '主题' : '节点'
  const link = mind ? '分支关系' : '连线'
  if (changes.title) lines.push(`  - ${mind ? '中心主题' : '流程名称'}：「${inline(changes.title.before) || '未命名'}」→「${inline(changes.title.after) || '未命名'}」`)
  for (const node of changes.nodesAdded) lines.push(`  - 新增${subject}：${nodeText(node, mind)}`)
  for (const node of changes.nodesRemoved) lines.push(`  - 删除${subject}：${nodeText(node, mind)}`)
  for (const node of changes.nodesUpdated) lines.push(`  - 修改${subject}：${nodeText(node.before, mind)} → ${nodeText(node.after, mind)}`)
  for (const edge of changes.edgesAdded) lines.push(`  - 新增${link}：${edgeText(edge, mind)}`)
  for (const edge of changes.edgesRemoved) lines.push(`  - 删除${link}：${edgeText(edge, mind)}`)
  if (changes.nodeOrder) {
    const order = list => list.map(node => `「${inline(node.label)}」[${inline(node.id)}]`).join(' / ')
    lines.push(`  - 节点顺序：${order(changes.nodeOrder.before)} → ${order(changes.nodeOrder.after)}`)
  }
  if (changes.edgeOrder) {
    const order = list => list.map(edge => edgeText(edge, mind)).join(' / ')
    lines.push(`  - 连线顺序：${order(changes.edgeOrder.before)} → ${order(changes.edgeOrder.after)}`)
  }
}

function status(turn) {
  if (turn.edits?.length) return '已提交图变更'
  if (turn.errors?.length) return '出错'
  if (turn.questions?.length) return '待澄清'
  if (turn.status === 'queued') return '等待处理'
  if (turn.status === 'running') return '本轮处理中'
  if (turn.status === 'canceled') return '已取消'
  return '本轮未提交图变更'
}

function rawText(value) {
  if (!value) return ['（无文本内容）']
  let maxRun = 2
  for (const [run] of value.matchAll(/`+/g)) maxRun = Math.max(maxRun, run.length)
  const fence = '`'.repeat(maxRun + 1)
  return [fence + 'text', value, fence]
}

function timestamp(value) {
  const date = new Date(value)
  if (typeof value !== 'number' || !Number.isFinite(date.getTime())) return '时间未记录'
  const offset = -date.getTimezoneOffset()
  const localDate = new Date(value + offset * 60_000).toISOString().slice(0, 19).replace('T', ' ')
  const sign = offset < 0 ? '-' : '+'
  const digits = number => String(number).padStart(2, '0')
  const hours = digits(Math.floor(Math.abs(offset) / 60))
  const minutes = digits(Math.abs(offset) % 60)
  return `${localDate} UTC${sign}${hours}:${minutes}（${date.toISOString()}）`
}

function writeTurns(lines, turns, level, mind) {
  if (!turns.length) lines.push('', '尚无已发送的用户消息。')
  for (const [index, turn] of turns.entries()) {
    lines.push(
      '', `${level} ${index + 1}. ${timestamp(turn.time)}`, '',
      `- 版本：${turn.beforeRevision ?? 0} → ${turn.afterRevision ?? 0}`,
      `- 状态：${status(turn)}`, '',
      `${level}# 用户原话`, '',
      ...rawText(turn.text),
    )
    if (typeof turn.sentText === 'string' && turn.sentText !== turn.text) {
      lines.push('', `${level}# 首次发送文本`, '', ...rawText(turn.sentText))
    }
    if (turn.targetTopic) lines.push('', `- 本轮选中主题：${pathText(turn.targetTopic.path)} [${inline(turn.targetTopic.id)}]`)
    if (turn.undoneAtRevision) lines.push('', `- 本轮改动在第 ${turn.undoneAtRevision} 版已撤销。`)
    if (turn.edits?.length) {
      lines.push('', `${level}# 实际图变更`, '')
      for (const edit of turn.edits) writeChanges(lines, edit, mind)
    }
    if (turn.questions?.length) {
      lines.push('', `${level}# 待澄清`, '', ...turn.questions.map(question => `- ${inline(question)}`))
    }
    if (turn.errors?.length) {
      lines.push('', `${level}# 已记录的问题`, '', ...turn.errors.map(error => `- ${inline(error)}`))
    }
    if (turn.notes?.length) lines.push('', ...turn.notes.map(note => `- ${inline(note)}`))
  }
}

function pathText(path) {
  return path.map(inline).join(' › ')
}

function writeSection(lines, section) {
  const { trail, view, noteHistory = [], detachedNodes = [], archived } = section
  lines.push(
    '', `## ${pathText(trail.map(item => item.label))}${archived ? '（已归档）' : ''}`, '',
    `- 层级编号：${inline(view.id)}`,
    `- 当前流程：${inline(view.graph.title) || '未命名'}`,
    `- 当前版本：${view.revision}`,
  )
  for (const event of noteHistory) {
    lines.push('', `### 节点说明编辑 · ${timestamp(event.time)}`, '',
      `- 路径：${pathText(event.path)} [${inline(event.nodeId)}]`,
      `- 操作：${event.after ? '保存说明' : '清空说明'}`)
    if (event.before) lines.push('', '编辑前', '', ...rawText(event.before))
    if (event.after) lines.push('', '编辑后', '', ...rawText(event.after))
  }
  for (const event of detachedNodes) {
    lines.push('', `### 节点资料归档 · ${timestamp(event.time)}`, '',
      `- 路径：${pathText(event.path)} [${inline(event.nodeId)}]`)
    if (event.childId) lines.push(`- 子流程编号：${inline(event.childId)}`)
    if (event.note) lines.push('', '移除时的说明', '', ...rawText(event.note))
  }
  writeTurns(lines, view.turns, '###', view.diagramType === 'mindmap')
}

export function formatLog(view, sessionId, sections = []) {
  const lines = [
    '# 流程梳理会话日志',
    '',
    `- DSH 会话：${inline(sessionId) || '会话编号未提供'}`,
    `- ${view?.diagramType === 'mindmap' ? '当前脑图' : '当前流程'}：${inline(view?.graph?.title) || '未命名'}`,
    `- 当前版本：${view?.revision ?? 0}`,
  ]
  if (sections.length) {
    for (const section of sections) writeSection(lines, section)
  } else {
    writeTurns(lines, view?.turns ?? [], '##', view?.diagramType === 'mindmap')
  }
  return lines.join('\n') + '\n'
}
