import { GRAPH_LIMITS, GraphCapacityError, GraphEditError, checkMindSize, validatedGraph } from '../shared/graph.mjs'
import { mindTree } from '../shared/mind-tree.mjs'

function fail(message) { throw new GraphEditError(message) }

function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !allowed.includes(key))) fail('脑图数据包含无法识别的字段。')
}

function readTopic(value, budget) {
  checkMindSize(++budget.count)
  fields(value, ['id', 'label', 'children'])
  if (value.children !== undefined && !Array.isArray(value.children)) fail('子主题须按顺序提供。')
  return { id: value.id, label: value.label, children: (value.children ?? []).map(child => readTopic(child, budget)) }
}

function toGraph(root) {
  const nodes = [], edges = []
  const collect = (topic, parent) => {
    nodes.push({ id: topic.id, label: topic.label, kind: 'step' })
    if (parent) edges.push({ from: parent.id, to: topic.id, label: '', kind: 'normal' })
    for (const child of topic.children) collect(child, topic)
  }
  collect(root, null)
  return validatedGraph({ title: root.label, nodes, edges }, 'mindmap')
}

function locate(root, id, parent = null) {
  if (root.id === id) return { topic: root, parent }
  for (const child of root.children) {
    const hit = locate(child, id, root)
    if (hit) return hit
  }
}

function existing(root, id) {
  return locate(root, id) ?? fail('找不到指定的脑图主题。')
}

function insert(parent, topic, beforeId) {
  const index = beforeId == null ? parent.children.length : parent.children.findIndex(child => child.id === beforeId)
  if (index < 0) fail('指定的相邻主题不在这个分支下。')
  parent.children.splice(index, 0, topic)
}

export function applyMindOperations(graph, operations, selectedId, removedIds) {
  if (!Array.isArray(operations) || !operations.length) fail('脑图操作数量无效。')
  if (operations.length > GRAPH_LIMITS.operations) throw new GraphCapacityError('MIND_OPERATION_LIMIT',
    `一轮最多处理 ${GRAPH_LIMITS.operations} 项脑图操作。本轮未提交，请分批修改。`)
  let root = mindTree(graph)
  let next
  for (const operation of operations) {
    const op = { ...operation }
    if (selectedId) {
      for (const key of ['id', 'parentId', 'beforeId']) if (op[key] === '@selected') op[key] = selectedId
    }
    const budget = { count: op.op === 'createMap' ? 0 : (next ?? graph).nodes.length }
    if (op?.op === 'createMap') {
      fields(op, ['op', 'root'])
      if (operations.length !== 1) fail('整体建图须单独提交。')
      root = readTopic(op.root, budget)
    } else {
      if (!root) fail('请先建立中心主题。')
      switch (op?.op) {
        case 'addBranch': {
          fields(op, ['op', 'parentId', 'branch', 'beforeId'])
          insert(existing(root, op.parentId).topic, readTopic(op.branch, budget), op.beforeId)
          break
        }
        case 'renameTopic':
          fields(op, ['op', 'id', 'label'])
          existing(root, op.id).topic.label = op.label
          break
        case 'moveBranch': {
          fields(op, ['op', 'id', 'parentId', 'beforeId'])
          const { topic, parent } = existing(root, op.id)
          const destination = existing(root, op.parentId).topic
          if (!parent || locate(topic, destination.id)) fail('不能把中心主题或分支移入自身的子树。')
          if (parent === destination && op.beforeId === topic.id) break
          parent.children.splice(parent.children.indexOf(topic), 1)
          insert(destination, topic, op.beforeId)
          break
        }
        case 'removeBranch': {
          fields(op, ['op', 'id'])
          const { topic, parent } = existing(root, op.id)
          if (!parent) fail('不能删除中心主题。')
          if (removedIds) {
            const removing = [topic]
            for (const child of removing) { removedIds.add(child.id); removing.push(...child.children) }
          }
          parent.children.splice(parent.children.indexOf(topic), 1)
          break
        }
        default: fail('无法识别这项脑图操作。')
      }
    }
    next = toGraph(root)
  }
  return next
}
