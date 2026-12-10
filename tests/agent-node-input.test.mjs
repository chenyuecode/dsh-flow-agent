import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveNodeInput } from '../agent-plugin/server/node-input.mjs'

const graphNodes = [
  { id: 'layout', label: '编号', kind: 'step' },
  { id: 'buy', label: '报名', kind: 'step' },
  { id: 'layout-again', label: '重新编号', kind: 'step' },
  { id: 'finish', label: '发放读者卡片', kind: 'step' },
]

test('单轮点名写说明，保留听写中的原始正文与标点', () => {
  for (const [text, nodeId, note] of [
    ['给编号补一句说明，按书单核对书目', 'layout', '按书单核对书目'],
    ['嗯， 请为「重 新 编 号」补上一句说明：核对 BK42  书目，保留“原稿”。', 'layout-again', '核对 BK42  书目，保留“原稿”。'],
    ['发放读者卡片这个节点，写说明。仅在读书交流会上发放。', 'finish', '仅在读书交流会上发放。'],
    ['给报名补一句说明 按批次核查报名', 'buy', '按批次核查报名'],
    ['把报名的说明改为：书目是否齐全？逐项核对。', 'buy', '书目是否齐全？逐项核对。'],
    ['对编号补一句说明，按书单核对书目。', 'layout', '按书单核对书目。'],
    ['给报名补一句说明：是否需要借阅证？', 'buy', '是否需要借阅证？'],
    ['编号这个节点，说明：原稿跟名册。', 'layout', '原稿跟名册。'],
    ['给编号节点补一句话，按目录配书。', 'layout', '按目录配书。'],
    ['给报名补依据说明，确认后转入重新编号。', 'buy', '确认后转入重新编号。'],
    ['给报名加一条备注，索要签好的报名表。', 'buy', '索要签好的报名表。'],
  ]) {
    assert.deepEqual(resolveNodeInput(text, graphNodes), { kind: 'note', nodeId, note }, text)
  }
})

test('单轮点名按明确意图进入子流程并保留步骤原文', () => {
  for (const [text, nodeId, content] of [
    ['细化编号，先核对书目，再编编号单', 'layout', '先核对书目，再编编号单'],
    ['编号这个节点，先核对书目；再编编号单。', 'layout', '先核对书目；再编编号单。'],
    [' 细化 《重新编号》 ：先核对 BK42 ，然后出单。 ', 'layout-again', '先核对 BK42 ，然后出单。'],
    ['细化  编号  先核对书单 再编号', 'layout', '先核对书单 再编号'],
    ['给“报名”建一个子流程。', 'buy', ''],
    ['进入报名的子流程', 'buy', ''],
    ['编号这个节点，先核对书单，然后：发编号单。', 'layout', '先核对书单，然后：发编号单。'],
    ['进入编号', 'layout', ''],
    ['把编号这个节点再细化一下，先看书单，然后编编号单。', 'layout', '先看书单，然后编编号单。'],
  ]) {
    assert.deepEqual(resolveNodeInput(text, graphNodes), { kind: 'subflow', nodeId, content }, text)
  }
})

test('只报节点名先澄清，用可持久化的候选处理下一句话', () => {
  const addressed = resolveNodeInput('嗯，“编号”。', graphNodes)
  assert.equal(addressed?.kind, 'clarify')
  assert.match(addressed.reply, /说明.*子流程/)
  const pending = JSON.parse(JSON.stringify(addressed.pending))
  assert.deepEqual(resolveNodeInput('写一句说明…… 只用最新的书单。', graphNodes, pending), {
    kind: 'note', nodeId: 'layout', note: '只用最新的书单。',
  })
  assert.deepEqual(resolveNodeInput('先核对  书目，再编编号单！', graphNodes, pending), {
    kind: 'subflow', nodeId: 'layout', content: '先核对  书目，再编编号单！',
  })
  assert.deepEqual(resolveNodeInput('进入子流程', graphNodes, pending), {
    kind: 'subflow', nodeId: 'layout', content: '',
  })
  const missingNote = resolveNodeInput('写说明。', graphNodes, pending)
  assert.equal(missingNote?.kind, 'clarify')
  assert.match(missingNote.reply, /说明/)
  assert.deepEqual(resolveNodeInput('按收货清单复核。', graphNodes, missingNote.pending), {
    kind: 'note', nodeId: 'layout', note: '按收货清单复核。',
  })
})

test('重名时由用户选择，保留前一轮已说的说明和步骤', () => {
  const duplicates = [...graphNodes, { id: 'layout-duplicate', label: '编号', kind: 'step' }]
  const edges = [
    { from: 'layout', to: 'finish', label: '', kind: 'normal' },
    { from: 'buy', to: 'layout-duplicate', label: '已到货', kind: 'normal' },
  ]
  const addressed = resolveNodeInput('给编号补说明：按书单核对书目。', duplicates, undefined, edges)
  assert.equal(addressed?.kind, 'clarify')
  assert.match(addressed.reply, /第\s*1\s*个.*发放读者卡片[\s\S]*第\s*2\s*个.*报名/)
  const invalid = resolveNodeInput('第三个。', duplicates, addressed.pending, edges)
  assert.equal(invalid?.kind, 'clarify')
  assert.deepEqual(resolveNodeInput('请用第二个。', duplicates, invalid.pending, edges), {
    kind: 'note', nodeId: 'layout-duplicate', note: '按书单核对书目。',
  })
  const stepAddressed = resolveNodeInput('细化编号，先看纸图，再现场编号。', duplicates)
  assert.deepEqual(resolveNodeInput('第一个', duplicates, stepAddressed.pending), {
    kind: 'subflow', nodeId: 'layout', content: '先看纸图，再现场编号。',
  })
  const bareAddressed = resolveNodeInput('编号', duplicates)
  assert.deepEqual(resolveNodeInput('第２个，写说明：原稿随名册。', duplicates, bareAddressed.pending), {
    kind: 'note', nodeId: 'layout-duplicate', note: '原稿随名册。',
  })
  const answeredIntent = resolveNodeInput('先看纸图，再现场编号。', duplicates, bareAddressed.pending)
  assert.equal(answeredIntent?.kind, 'clarify')
  assert.deepEqual(resolveNodeInput('第二个', duplicates, answeredIntent.pending), {
    kind: 'subflow', nodeId: 'layout-duplicate', content: '先看纸图，再现场编号。',
  })
})

test('裸点名后的自然补充先问用途，选择后复用原话', () => {
  const inOne = resolveNodeInput('编号，按 BK42  书单编号登记。', graphNodes)
  assert.equal(inOne?.kind, 'clarify')
  assert.match(inOne.reply, /这句话.*说明.*子流程/u)
  assert.deepEqual(resolveNodeInput('写说明', graphNodes, inOne.pending), {
    kind: 'note', nodeId: 'layout', note: '按 BK42  书单编号登记。',
  })
  assert.deepEqual(resolveNodeInput('做子流程', graphNodes, inOne.pending), {
    kind: 'subflow', nodeId: 'layout', content: '按 BK42  书单编号登记。',
  })
  const addressed = resolveNodeInput('编号', graphNodes)
  const inTwo = resolveNodeInput('由志愿者核对书目规格。', graphNodes, addressed.pending)
  assert.equal(inTwo?.kind, 'clarify')
  assert.deepEqual(resolveNodeInput('写说明', graphNodes, JSON.parse(JSON.stringify(inTwo.pending))), {
    kind: 'note', nodeId: 'layout', note: '由志愿者核对书目规格。',
  })
  const duplicates = [...graphNodes, { id: 'layout-duplicate', label: '编号', kind: 'step' }]
  const duplicate = resolveNodeInput('编号，名册上写清楚图名。', duplicates)
  const selected = resolveNodeInput('第二个', duplicates, duplicate.pending)
  assert.equal(selected?.kind, 'clarify')
  assert.deepEqual(resolveNodeInput('做子流程', duplicates, selected.pending), {
    kind: 'subflow', nodeId: 'layout-duplicate', content: '名册上写清楚图名。',
  })
})

test('候选节点不在当前图时不会回退到同名的其他节点', () => {
  const pending = resolveNodeInput('编号', graphNodes).pending
  const replacement = [...graphNodes.slice(1), { id: 'layout-new', label: '编号', kind: 'step' }]
  assert.equal(resolveNodeInput('写说明：核对书目。', replacement, pending)?.kind, 'clarify')
  assert.equal(resolveNodeInput('写说明：核对书目。', replacement, pending)?.pending, null)
  const duplicates = [...graphNodes, { id: 'layout-duplicate', label: '编号', kind: 'step' }]
  const duplicatePending = resolveNodeInput('细化编号', duplicates).pending
  assert.equal(resolveNodeInput('第一个', duplicates.slice(1), duplicatePending)?.pending, null)
})

test('明确请求未知节点时给出反馈，普通提及未知名称继续对话', () => {
  for (const text of [
    '给「入库」补一句说明，核对数量',
    '细化入库，先验收，再上架',
    '打开入库的子流程',
    '入库这个节点，先验收再上架',
  ]) {
    const result = resolveNodeInput(text, graphNodes)
    assert.equal(result?.kind, 'clarify', text)
    assert.match(result.reply, /入库/, text)
    assert.equal(result.pending, null, text)
  }
  const knownSuffixOnly = resolveNodeInput('给重新编号补说明：先收集变更单。', [graphNodes[0]])
  assert.equal(knownSuffixOnly?.kind, 'clarify')
  assert.match(knownSuffixOnly.reply, /重新编号/)
  assert.equal(resolveNodeInput('入库', graphNodes), null)
})

test('常规改图、否定、问句、第三人称、内嵌动词和无上下文编号让旧流程处理', () => {
  const pending = resolveNodeInput('编号', graphNodes).pending
  for (const text of [
    '在编号和报名之间增加书目检查',
    '将编号改名为编号计划',
    '编号后是报名',
    '编号，后面是报名',
    '编号，报名之前增加检查',
    '编号和报名中间加检查',
    '编号这个节点，改名为编号计划',
    '给编号节点增加一条到报名的连线',
    '细化这张图，添加领料节点',
    '细化整个流程，从编号开始',
    '细化编号和报名，增加核书目的节点',
    '细化编号还是报名',
    '不要细化编号',
    '给编号不要写说明，按书单核对书目',
    '给编号写哪句说明，按书单核对书目',
    '编号这个节点，先不细化',
    '不给编号加说明',
    '细化编号吗？',
    '给编号写一句说明吗',
    '给编号写一句说明，可以吗？',
    '给编号写一句说明是个好想法',
    '给编号写说明有必要吗',
    '细化编号用的是哪个软件',
    '细化编号太麻烦了',
    '编号这个节点，先核对书目再编编号单，对吗？',
    '请问怎么细化编号',
    '他想给编号补一句说明',
    '有人建议细化编号',
    '编号需要写说明',
    '我刚才说了“细化编号”',
    '1',
    '第一个',
    '第一步，先编号再报名',
    'layout',
  ]) assert.equal(resolveNodeInput(text, graphNodes), null, text)
  for (const text of [
    '在编号和报名之间增加检查',
    '先不要细化，再说',
    '先改名为版面计划，再增加跨部门节点',
    '写说明是他提出的',
    '写说明可以吗？',
    '写说明  能否作为会议纪要',
    '不要写说明，按书单核对书目',
    '报名前面加一个检查',
    '他建议志愿者核对书目规格',
    '第一步，先加节点，再改路线',
  ]) assert.equal(resolveNodeInput(text, graphNodes, pending), null, text)
})

test('说明动词出现在节点名称中时，仍按完整名称寻址', () => {
  const nodes = [...graphNodes, { id: 'note-template', label: '编号补说明模板', kind: 'step' }]
  for (const text of ['给「编号补说明模板」写说明：版本跟随书单。', '给编号补说明模板写说明：版本跟随书单。']) {
    assert.deepEqual(resolveNodeInput(text, nodes), {
      kind: 'note', nodeId: 'note-template', note: '版本跟随书单。',
    }, text)
  }
})
