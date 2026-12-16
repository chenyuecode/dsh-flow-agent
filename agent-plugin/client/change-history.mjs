// Only group the display rows. The ordered journal used for export and undo stays intact.
export function chatRows(turns) {
  const rows = []
  for (const turn of turns) {
    if (turn.status === 'completed' && (turn.manual || turn.undoOf)) {
      const last = rows.at(-1)
      if (last?.changes) last.changes.push(turn)
      else rows.push({ changes: [turn] })
    } else rows.push({ turn })
  }
  return rows
}

const quote = label => '「' + label + '」'
const names = nodes => nodes.map(node => quote(node.label)).join('、')
const path = edge => edge.fromLabel + ' → ' + edge.toLabel
const condition = label => label ? quote(label) : '无条件'
const style = kind => ({normal:'普通', return:'退回', exception:'例外'})[kind] || kind

// Derive labels from that revision, even when the same node was renamed or removed later.
export function describeChange(turn, mind) {
  if (turn.undoOf) return turn.reply || '已撤销上一次修改'
  const c = turn.edits?.at(-1)?.changes
  if (!c) return turn.reply || '已保存'
  const {nodesAdded = [], nodesRemoved = [], nodesUpdated = [], edgesAdded = [], edgesRemoved = []} = c
  const added = edgesAdded[0], removed = edgesRemoved[0]
  const parts = []
  if (nodesAdded.length === 1 && edgesAdded.length === 1 && added.to === nodesAdded[0].id) {
    parts.push(quote(added.fromLabel) + (mind ? ' 下新增 ' : ' 后追加 ') + names(nodesAdded))
  } else if (nodesAdded.length) {
    parts.push((mind && c.title && !c.title.before ? '建立中心主题 ' : '新增 ') + names(nodesAdded))
  }
  for (const { before, after } of nodesUpdated) {
    if (before.label !== after.label) parts.push(quote(before.label) + ' 改为 ' + quote(after.label))
    if (!mind && before.kind !== after.kind) parts.push(quote(after.label) + (after.kind === 'decision' ? ' 设为判断' : ' 设为步骤'))
  }
  if (nodesRemoved.length) parts.push('删除 ' + names(nodesRemoved))
  if (!nodesAdded.length && !nodesRemoved.length) {
    if (edgesAdded.length === 1 && edgesRemoved.length === 1) {
      if (mind) parts.push('把' + quote(added.toLabel) + '移到' + quote(added.fromLabel) + '下')
      else if (added.from !== removed.from || added.to !== removed.to) parts.push('连线改为 ' + path(added))
      else {
        if (added.label !== removed.label) parts.push(path(added) + '，条件改为' + condition(added.label))
        if (added.kind !== removed.kind) parts.push('连线类型改为' + style(added.kind))
      }
    } else {
      for (const edge of edgesAdded) parts.push('连接 ' + path(edge) + (edge.label ? '（' + edge.label + '）' : ''))
      for (const edge of edgesRemoved) parts.push('断开 ' + path(edge))
    }
  }
  if (c.title && !mind) parts.push('标题改为' + quote(c.title.after || '未命名'))
  return parts.join('，') || (mind ? '调整了主题顺序' : '更新了流程图')
}
