import { GRAPH_LIMITS, MIND_TOPIC_LIMIT } from './diagram-limits.mjs'

export { GRAPH_LIMITS }
export const nodeKinds = ['step', 'decision']
export const nodeTones = ['normal', 'exception']
export const edgeKinds = ['normal', 'exception', 'return']

export class GraphEditError extends Error {}

// Only these fixed messages can be shown for a rejected model proposal.
export class GraphCapacityError extends GraphEditError {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

export function checkMindSize(count) {
  if (count > MIND_TOPIC_LIMIT) {
    throw new GraphCapacityError('MIND_TOPIC_LIMIT',
      `一张脑图最多容纳 ${MIND_TOPIC_LIMIT} 个主题（含中心和折叠项）。本次新增会超出上限，未保存任何改动。请减少新增内容或另建脑图。`)
  }
}

export function emptyGraph() {
  return { title: '', nodes: [], edges: [] }
}

function fail(message) {
  throw new GraphEditError(message)
}

function objectFields(value, fields, name) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${name}必须是对象。`)
  }
  const extra = Object.keys(value).find(key => !fields.includes(key))
  if (extra !== undefined) fail(`${name}不支持字段 ${extra}。`)
}

function text(value, name, max, allowEmpty = false) {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim()) || value.length > max) {
    fail(`${name}必须是${allowEmpty ? '' : '非空'}文本，最多 ${max} 个字符。`)
  }
  return value.trim()
}

function nodeId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value)) {
    fail('节点编号须为 1 至 64 位英文字母、数字、连字符或下划线，并以字母或数字开头。')
  }
  return value
}

function choice(value, choices, field) {
  if (!choices.includes(value)) fail(`${field}只能使用 ${choices.join('、')}。`)
  return value
}

function node(value) {
  objectFields(value, ['id', 'label', 'kind', 'tone'], '节点')
  return {
    id: nodeId(value.id),
    label: text(value.label, '节点名称', 240),
    kind: choice(value.kind, nodeKinds, '节点 kind'),
    ...(value.tone === undefined || value.tone === 'normal'
      ? {} : { tone: choice(value.tone, nodeTones, '节点 tone') }),
  }
}

function edge(value) {
  objectFields(value, ['from', 'to', 'label', 'kind'], '连线')
  return {
    from: nodeId(value.from),
    to: nodeId(value.to),
    label: text(value.label, '连线名称', 120, true),
    kind: choice(value.kind, edgeKinds, '连线 kind'),
  }
}

function edgeKey({ from, to, label, kind }) {
  return JSON.stringify([from, to, label, kind])
}

function nodeIndex(nodes, id) {
  const index = nodes.findIndex(candidate => candidate.id === nodeId(id))
  if (index < 0) fail(`找不到节点 ${id}。`)
  return index
}

function edgeIndex(edges, target) {
  const index = edges.findIndex(candidate => edgeKey(candidate) === edgeKey(target))
  if (index < 0) fail(`找不到连线 ${target.from} → ${target.to}（${target.label || '无标签'} / ${target.kind}）。`)
  return index
}

function uniqueNode(nodes, candidate) {
  if (nodes.some(current => current.id === candidate.id)) fail(`节点编号 ${candidate.id} 已存在。`)
  return candidate
}

function uniqueEdge(graph, candidate) {
  nodeIndex(graph.nodes, candidate.from)
  nodeIndex(graph.nodes, candidate.to)
  if (graph.edges.some(current => edgeKey(current) === edgeKey(candidate))) {
    fail(`连线 ${candidate.from} → ${candidate.to}（${candidate.label || '无标签'} / ${candidate.kind}）已存在。`)
  }
  return candidate
}

function sizes(graph) {
  if (graph.nodes.length > GRAPH_LIMITS.nodes) throw new GraphCapacityError('FLOW_NODE_LIMIT',
    `一张流程图最多包含 ${GRAPH_LIMITS.nodes} 个节点。本轮未提交，请拆分到子流程。`)
  if (graph.edges.length > GRAPH_LIMITS.edges) throw new GraphCapacityError('FLOW_EDGE_LIMIT',
    `一张流程图最多包含 ${GRAPH_LIMITS.edges} 条连线。本轮未提交，请拆分到子流程。`)
}

export function validatedGraph(value, diagramType = 'flow') {
  objectFields(value, ['title', 'nodes', 'edges'], '流程图')
  if (!Array.isArray(value.nodes) || !Array.isArray(value.edges)) fail('流程图需要 nodes 和 edges 两个数组。')
  if (diagramType === 'mindmap') {
    checkMindSize(value.nodes.length)
    if (value.edges.length !== value.nodes.length - 1) fail('脑图需要一个中心，每个分支应有一个父主题。')
  } else sizes(value)
  // Each operation validates its whole draft. Index once, including on large trees.
  const graph = { title: text(value.title, '流程名', 120, true), nodes: [], edges: [] }
  const ids = new Set(), links = new Set()
  for (const candidate of value.nodes) {
    const item = node(candidate)
    if (ids.has(item.id)) fail(`节点编号 ${item.id} 已存在。`)
    ids.add(item.id)
    graph.nodes.push(item)
  }
  for (const candidate of value.edges) {
    const item = edge(candidate)
    for (const id of [item.from, item.to]) if (!ids.has(id)) fail(`找不到节点 ${id}。`)
    const key = edgeKey(item)
    if (links.has(key)) fail(`连线 ${item.from} → ${item.to}（${item.label || '无标签'} / ${item.kind}）已存在。`)
    links.add(key)
    graph.edges.push(item)
  }
  return graph
}

function applyOne(graph, operation) {
  const { nodes, edges } = graph
  switch (operation?.op) {
    case 'setTitle':
      objectFields(operation, ['op', 'title'], 'setTitle')
      graph.title = text(operation.title, '流程名', 120, true)
      break
    case 'addNode':
      objectFields(operation, ['op', 'node'], 'addNode')
      nodes.push(uniqueNode(nodes, node(operation.node)))
      break
    case 'updateNode': {
      objectFields(operation, ['op', 'id', 'label', 'kind', 'tone'], 'updateNode')
      const { op, ...updates } = operation
      const index = nodeIndex(nodes, updates.id)
      nodes[index] = node({ ...nodes[index], ...updates })
      break
    }
    case 'insertNode': {
      objectFields(operation, ['op', 'edge', 'node'], 'insertNode')
      const target = edge(operation.edge)
      const index = edgeIndex(edges, target)
      const inserted = uniqueNode(nodes, node(operation.node))
      const position = nodeIndex(nodes, target.kind === 'return' ? target.from : target.to)
      nodes.splice(position + Number(target.kind === 'return'), 0, inserted)
      const incoming = { ...target, to: inserted.id, kind: target.kind === 'return' ? 'exception' : target.kind }
      const outgoing = { from: inserted.id, to: target.to, label: '', kind: target.kind === 'return' ? 'return' : 'normal' }
      edges.splice(index, 1, incoming, outgoing)
      break
    }
    case 'moveNode': {
      objectFields(operation, ['op', 'id', 'beforeId'], 'moveNode')
      const index = nodeIndex(nodes, operation.id)
      if (operation.id === operation.beforeId) break
      if (operation.beforeId !== null) nodeIndex(nodes, operation.beforeId)
      const [moved] = nodes.splice(index, 1)
      const destination = operation.beforeId === null ? nodes.length : nodeIndex(nodes, operation.beforeId)
      nodes.splice(destination, 0, moved)
      break
    }
    case 'removeNode':
      objectFields(operation, ['op', 'id'], 'removeNode')
      nodes.splice(nodeIndex(nodes, operation.id), 1)
      graph.edges = edges.filter(({ from, to }) => from !== operation.id && to !== operation.id)
      break
    case 'addEdge':
      objectFields(operation, ['op', 'edge'], 'addEdge')
      edges.push(uniqueEdge(graph, edge(operation.edge)))
      break
    case 'updateEdge': {
      objectFields(operation, ['op', 'edge', 'replacement'], 'updateEdge')
      const index = edgeIndex(edges, edge(operation.edge))
      edges.splice(index, 1)
      edges.splice(index, 0, uniqueEdge(graph, edge(operation.replacement)))
      break
    }
    case 'removeEdge':
      objectFields(operation, ['op', 'edge'], 'removeEdge')
      edges.splice(edgeIndex(edges, edge(operation.edge)), 1)
      break
    case 'replaceGraph':
      fail('replaceGraph 须独立提交。')
      break
    default:
      fail(`无法识别图操作 ${typeof operation?.op === 'string' ? operation.op : 'op'}。`)
  }
}

export function applyOperations(current, operations) {
  if (!Array.isArray(operations) || operations.length === 0 || operations.length > GRAPH_LIMITS.operations) {
    fail(`operations 必须包含 1 至 ${GRAPH_LIMITS.operations} 项操作。`)
  }
  if (operations.length === 1 && operations[0]?.op === 'replaceGraph') {
    objectFields(operations[0], ['op', 'graph'], 'replaceGraph')
    return validatedGraph(operations[0].graph)
  }
  const draft = { title: current.title, nodes: [...current.nodes], edges: [...current.edges] }
  operations.forEach((operation, index) => {
    try {
      applyOne(draft, operation)
    } catch (error) {
      if (!(error instanceof GraphEditError)) throw error
      fail(`第 ${index + 1} 项操作：${error.message}`)
    }
  })
  sizes(draft)
  return draft
}

export function sameGraph(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

function indexBy(items, key) {
  return new Map(items.map(item => [key(item), item]))
}

function mappedEdges(graph) {
  const nodes = indexBy(graph.nodes, node => node.id)
  return indexBy(graph.edges.map(link => ({
    ...link,
    fromLabel: nodes.get(link.from)?.label ?? link.from,
    toLabel: nodes.get(link.to)?.label ?? link.to,
  })), edgeKey)
}

function orderChange(before, after, key, describe) {
  const left = indexBy(before, key)
  const right = indexBy(after, key)
  const retainedBefore = before.filter(item => right.has(key(item)))
  const retainedAfter = after.filter(item => left.has(key(item)))
  if (retainedBefore.every((item, index) => key(item) === key(retainedAfter[index]))) return null
  return { before: retainedBefore.map(describe), after: retainedAfter.map(describe) }
}

export function diffGraph(before, after, removedIds) {
  const nodesBefore = indexBy(before.nodes, node => node.id)
  const nodesAfter = indexBy(after.nodes, node => node.id)
  const edgesBefore = mappedEdges(before)
  const edgesAfter = mappedEdges(after)
  const replacements = removedIds?.size ? after.nodes.filter(node => removedIds.has(node.id) && nodesBefore.has(node.id)) : []
  return {
    title: before.title === after.title ? null : { before: before.title, after: after.title },
    nodesAdded: [...after.nodes.filter(node => !nodesBefore.has(node.id)), ...replacements],
    nodesRemoved: [...before.nodes.filter(node => !nodesAfter.has(node.id)), ...replacements.map(node => nodesBefore.get(node.id))],
    nodesUpdated: after.nodes.flatMap(node => {
      const previous = nodesBefore.get(node.id)
      return previous && !removedIds?.has(node.id) && JSON.stringify(previous) !== JSON.stringify(node) ? [{ before: previous, after: node }] : []
    }),
    edgesAdded: [...edgesAfter].filter(([key]) => !edgesBefore.has(key)).map(([, edge]) => edge),
    edgesRemoved: [...edgesBefore].filter(([key]) => !edgesAfter.has(key)).map(([, edge]) => edge),
    nodeOrder: orderChange(before.nodes, after.nodes, node => node.id, ({ id, label }) => ({ id, label })),
    edgeOrder: orderChange([...edgesBefore.values()], [...edgesAfter.values()], edgeKey, edge => edge),
  }
}
