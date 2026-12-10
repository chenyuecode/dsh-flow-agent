const divider = /^[,、:;。.!…]+/u
const closingMarks = /[,、:;。.!…]+$/u
const nodeEnding = /(?:这个节点|这个环节|该节点|该环节|节点|环节)$/u
const quotedName = /^(?:“([^”]+)”|「([^」]+)」|『([^』]+)』|《([^》]+)》|‘([^’]+)’|"([^"]+)"|'([^']+)')$/u
const filler = /^(?:(?:嗯+|呃+|哦+)[,、:;。]+)?(?:请(?:帮我)?|帮我|麻烦(?:帮我|你)?|我想要?)?[,、:;。]*/u
const noteVerb = /(?:补充|补上?|写上?|添加|加上?|填写|填|记录|记下?|更新|设置|修改|改)(?:(?:一句|一条|一段|一个|个)?(?:节点)?(?:说明|备注|描述)|一句话)/gu
const dictatedNoteVerb = /(?:补充|补上?|写上?|添加|加上?|填写|填)(?:(?![没不别无勿非哪吗么嘛呢]|是否|如何|怎么)\p{Script=Han}){1,3}?(?:说明|备注|描述)/gu
const noteRequest = new RegExp('^(?:' + noteVerb.source + '|' + dictatedNoteVerb.source + '|(?:说明|备注|描述)(?=$|[,、:;。.!…]))', 'u')
const subflowVerb = /^(?:细化|拆解|拆分|展开|进入)/u
const subflowRequest = /^(?:细化|拆解|拆分|展开|(?:(?:进入|打开|查看|新建|创建|建|做|画)(?:一个|个)?)?子流程)(?:一下)?/u
const addressedCommands = [
  [/^(?:给|为|对)/u, noteVerb, 'note'],
  [/^(?:把|将)?/u, /(?:的)?说明(?:改成|改为|写成|写为|更新为|设置为)/gu, 'note'],
  [/^(?:进入|打开|查看)/u, /(?:的)?子流程/gu, 'subflow'],
  [/^(?:给|为)/u, /(?:新建|创建|添加|建立|建|开)(?:一个|一张|个|张)?子流程/gu, 'subflow'],
  [/^(?:把|将)/u, /(?:再)?(?:细化|拆解|拆分|展开)(?:一下)?/gu, 'subflow'],
  [/^(?:给|为|对)/u, dictatedNoteVerb, 'note', true],
]
// A graph label may contain up to 240 characters, plus quotes and a spoken node marker.
const maxAddressLength = 246
const ordinal = /^(?:选用|选择|选|用|是|就)?第([0-9]+|[零〇一二两三四五六七八九十]{1,3})个(?:节点)?/u
const question = /^(?:请问|可以吗|行吗|好吗|好不好|能不能|能否|可不可以|可否|对吗|行不行|要不要|是不是|怎么|如何|为何|为什么|是否(?:可以|需要|应该)|应该怎么|[吗么嘛呢](?:[?。.!…]*$))/u
const questionEnding = /(?:[,、:;。.!…]|^)(?:可以吗|行吗|好吗|对吗|可以不可以|好不好)[?。.!…]*$/u
const ordinaryCommand = /^(?:不要|别|暂不|先?不(?:要|用|需要|写说明|补说明|细化|展开|进子流程)|先等等|先不说|取消|算了|(?:请|先)?(?:改名|重命名|添加节点|增加节点|删除节点|移动节点|新增节点|重画|连线)|(?:在|从)(?:.+?)(?:之间|中间|连到)|(?:把|将).+?(?:改名|重命名|删掉|移到|加在))/u
const graphChange = /^(?:(?:前|后)(?:面|边|是|接)|(?:将|把).*(?:删除|调整|替换|移除|改成)|(?:新增|增加|删除|移除|去掉|插入|更改|修改|调整|改名|连到|连向|连接)|.+?(?:之间|中间|前面|后面|之前|之后|前|后)(?:(?:先|再)?(?:是|接着是|连到|新增|加|增|插|移|去掉|删除)))/u
const numbered = /^(?:\d+[.)、:：]|\d+$|第[0-9零〇一二两三四五六七八九十]+(?:个|步|项))/u
const discussion = /^(?:我|他|她|同事|领导|负责人|对方|有人|大家|我们|他们|她们)(?:想|打算|说|在说|提到|提议|刚|建议|要求|认为|问|希望|需要|觉得)/u
const commentOnCommand = /^(?:是(?:他|她|同事|领导|负责人|别人|对方).*(?:说|建议|提出|要求)|是(?:(?:一)?个)?(?:好|不错的|不好的)(?:主意|想法|建议)|这件事|这句话|太(?:麻烦|困难|复杂))/u
const wholeGraph = /^(?:整个|当前的?|这张|这份|这个|主|子|总体|全部|现有的?)?(?:图|流程图|流程|流程结构|工作流|各节点|所有节点)$/u
const unquotedAddressClause = /(?:还是|或者|然后|接着|并且|以及|之间|中间|附近|先后|不要|不需要|不必|会不会|能不能|能否|是否|应该|建议|想要|需要|改名|重命名|哪个|哪些|什么|怎么|如何|为什么|太(?:麻烦|困难|复杂)|(?:后|前)(?:是|加|插|面|先|再)|[,、:;。.!?…“”「」『』《》"'和与或])/u

function foldWidth(text) {
  return text.replace(/[！-～]/gu, full => String.fromCharCode(full.charCodeAt(0) - 0xfee0))
}

// Whitespace and full-width punctuation help hear the command. Offsets keep
// the text sent to the note or child flow exactly as it was typed or dictated.
function commandView(source) {
  const characters = []
  const offsets = []
  for (const match of source.matchAll(/\S/gu)) {
    const character = foldWidth(match[0])
    for (let position = 0; position < character.length; position++) offsets.push(match.index + position)
    characters.push(character)
  }
  offsets.push(source.length)
  const text = characters.join('')
  return {
    text,
    from(index) { return source.slice(offsets[index]).trim() },
    between(start, end) { return source.slice(offsets[start], offsets[end]).trim() },
  }
}

function unquote(name) {
  return quotedName.exec(name)?.slice(1).find(value => value !== undefined)
}

function labelIndex(nodes) {
  const labels = new Map()
  for (const node of nodes) {
    const label = foldWidth(node.label).replace(/\s+/gu, '')
    if (!labels.has(label)) labels.set(label, [])
    labels.get(label).push(node)
  }
  return labels
}

function addressOf(name, labels) {
  if (name.length > maxAddressLength) return {}
  const base = name.replace(closingMarks, '')
  const core = base.replace(nodeEnding, '')
  for (const variant of new Set([name, base, core])) {
    const target = unquote(variant) ?? variant
    const candidates = labels.get(target)
    if (candidates) return { candidates }
  }
  const quoted = unquote(core) ?? unquote(base)
  if (quoted) return { unknown: quoted }
  if (core && !wholeGraph.test(base) && !unquotedAddressClause.test(core) &&
      !/^(?:请问|怎么|怎样|如何|为什么|是否|[0-9]+$|第[0-9零一二两三四五六七八九十]+(?:个|步|项))/u.test(core) &&
      !/[吗么嘛呢]$/u.test(core)) return { unknown: core }
  return {}
}

function contentAfter(view, index, kind) {
  const separator = divider.exec(view.text.slice(index))?.[0] ?? ''
  const start = index + separator.length
  const content = view.text.slice(start)
  if (content.startsWith('?') || questionEnding.test(content) ||
      (!separator.includes(':') && (question.test(content) || /(?:吗|么|嘛|呢)[?。.!…]*$/u.test(content))) ||
      (!separator && commentOnCommand.test(content))) return null
  return { kind, content: view.from(start) }
}

function startsSteps(text) {
  return /^先(?!不要|别|不(?:用|需要)|改名|重命名|(?:把|将).+?(?:改名|重命名))[^?]+?(?:然后|再|接着|随后|最后)[,、:;。.!…]*[^,、:;。.!?…]/u.test(text)
}

function pendingAction(view, index) {
  const text = view.text.slice(index)
  if (startsSteps(text)) return contentAfter(view, index, 'subflow')
  const note = noteRequest.exec(text)
  if (note) return contentAfter(view, index + note[0].length, 'note')
  const subflow = subflowRequest.exec(text)
  if (subflow && (!text.slice(subflow[0].length) || divider.test(text.slice(subflow[0].length)))) {
    return contentAfter(view, index + subflow[0].length, 'subflow')
  }
  return null
}

function supplementaryText(view, index) {
  const text = view.text.slice(index)
  if (!text || /^[?]/u.test(text) || /[?吗么嘛呢][。.!…]*$/u.test(text)) return ''
  if ([ordinaryCommand, graphChange, question, questionEnding, discussion, numbered,
    noteRequest, subflowRequest].some(pattern => pattern.test(text))) return ''
  return view.from(index)
}

function prefixes(text) {
  const boundaries = Array.from(text.slice(0, maxAddressLength + 1).matchAll(/[,、:;。.!…]+|(?=先)/gu), match => match.index)
  return [text.length, ...boundaries].filter(index => index > 0 && index <= maxAddressLength).map(index => ({
    name: text.slice(0, index),
    after: index + (divider.exec(text.slice(index))?.[0].length ?? 0),
  }))
}

function matchAddressedCommand(view, start, labels) {
  const text = view.text.slice(start)
  let unknown
  for (const [leading, command, kind, knownOnly] of addressedCommands) {
    const head = leading.exec(text)
    if (!head) continue
    const nameStart = start + head[0].length
    let known
    for (const match of view.text.slice(nameStart, nameStart + maxAddressLength + 16).matchAll(command)) {
      if (match.index === 0 || match.index > maxAddressLength) continue
      const address = addressOf(view.text.slice(nameStart, nameStart + match.index), labels)
      if (!address.candidates && !address.unknown) continue
      const end = nameStart + match.index + match[0].length
      const action = contentAfter(view, end, kind)
      if (address.candidates) {
        if (divider.test(view.text.slice(end))) return { address, action }
        known = { address, action }
      } else if (!knownOnly && !unknown && action) {
        unknown = { address, action }
      }
    }
    if (known) return known
  }
  return unknown ?? null
}

function namedInstruction(view, start, labels) {
  const text = view.text.slice(start)
  const addressed = matchAddressedCommand(view, start, labels)
  if (addressed) return addressed.action ? addressed : null
  const verb = subflowVerb.exec(text)
  const nameStart = verb?.[0].length ?? 0
  let unknown
  for (const { name, after } of prefixes(text.slice(nameStart))) {
    const address = addressOf(name, labels)
    if (!address.candidates && !address.unknown) continue
    const end = start + nameStart + after
    const action = verb
      ? contentAfter(view, start + nameStart + name.length, 'subflow')
      : pendingAction(view, end)
    if (verb && !action) continue
    const draft = !verb && !action && after > name.length ? supplementaryText(view, end) : ''
    if (!verb && !action && !draft && end !== view.text.length) continue
    if (address.candidates) return { address, action, draft }
    if (verb || (action && nodeEnding.test(name))) {
      const replyAddress = { unknown: view.between(start + nameStart, start + nameStart + name.length) }
      // A name followed by a speaking pause is stronger than one inferred
      // from the entire utterance when the node does not exist.
      if (!unknown || after > name.length) unknown = { address: replyAddress, action }
    }
  }
  return unknown ?? null
}

function clarification(reply, pending = null) {
  return { kind: 'clarify', reply, pending }
}

function applyTo(candidates, action, nodes, edges, {
  selection = candidates.length === 1 ? 0 : null, draft = '',
} = {}) {
  const pending = { candidateIds: candidates.map(node => node.id), action, ...(draft ? { draft } : {}) }
  const candidate = candidates[selection]
  if (candidate) {
    if (action?.kind === 'subflow') return { kind: 'subflow', nodeId: candidate.id, content: action.content }
    if (action?.content) return { kind: 'note', nodeId: candidate.id, note: action.content }
    const prompt = action ? '请告诉我「' + candidate.label + '」的说明正文。'
      : draft ? '已选定「' + candidate.label + '」。要把这句话写入说明，还是用来细化子流程？'
        : '已选定「' + candidate.label + '」。要写一句说明，还是细化子流程？'
    return clarification(prompt, { ...pending, candidateIds: [candidate.id] })
  }
  const labels = new Map(nodes.map(node => [node.id, node.label]))
  const choices = candidates.map((node, index) => {
    const previous = [...new Set(edges.filter(edge => edge.to === node.id).map(edge => labels.get(edge.from)).filter(Boolean))]
    const next = [...new Set(edges.filter(edge => edge.from === node.id).map(edge => labels.get(edge.to)).filter(Boolean))]
    return '第 ' + (index + 1) + ' 个（编号 ' + node.id +
      (previous.length ? '，上一步 ' + previous.join('、') : '') +
      (next.length ? '，下一步 ' + next.join('、') : '') + '）'
  })
  return clarification('当前层有多个「' + candidates[0].label + '」，请选择一个。\n' + choices.join('\n'), pending)
}

function ordinalIndex(value) {
  if (/^[0-9]+$/u.test(value)) return Number(value) - 1
  const digit = number => '零一二三四五六七八九'.indexOf(number.replace('两', '二').replace('〇', '零'))
  if (!value.includes('十')) return value.length === 1 ? digit(value) - 1 : -1
  const [tens, units, extra] = value.split('十')
  return extra === undefined ? 10 * (tens ? digit(tens) : 1) + (units ? digit(units) : 0) - 1 : -1
}

function continueAddress(view, start, pending, nodes, edges) {
  if (!pending?.candidateIds?.length) return null
  const text = view.text.slice(start)
  const selection = pending.candidateIds.length > 1 ? ordinal.exec(text) : null
  const afterSelection = selection ? text.slice(selection[0].length) : ''
  if (afterSelection && !divider.test(afterSelection)) return null
  const index = start + (selection?.[0].length ?? 0) + (divider.exec(afterSelection)?.[0].length ?? 0)
  const intent = pendingAction(view, index)
  const supplement = intent ? '' : supplementaryText(view, index)
  if (selection && !intent && !supplement && index !== view.text.length) return null
  if (!selection && !intent && !supplement) return null
  let draft = [pending.draft, supplement].filter(Boolean).join('\n')
  let action = intent ?? pending.action
  if (action && (action.content || draft)) {
    action = { ...action, content: action.content || draft }
    draft = ''
  }
  const candidates = pending.candidateIds.map(id => nodes.find(node => node.id === id))
  if (candidates.some(node => !node)) return clarification('刚才选的节点已变化。请在当前层重新说出节点名称。')
  return applyTo(candidates, action, nodes, edges, { draft, selection: selection ? ordinalIndex(selection[1]) : undefined })
}

export function resolveNodeInput(text, nodes, pending, edges = []) {
  if (typeof text !== 'string' || !Array.isArray(nodes)) return null
  const view = commandView(text)
  const labels = labelIndex(nodes)
  const exact = view.text.endsWith('?') ? {} : addressOf(view.text, labels)
  if (exact.candidates) return applyTo(exact.candidates, null, nodes, edges)
  const start = filler.exec(view.text)[0].length
  const rest = view.text.slice(start)
  if (!rest || ordinaryCommand.test(rest) || question.test(rest) || view.text.startsWith('请问') || discussion.test(rest)) return null
  const instruction = namedInstruction(view, start, labels)
  if (instruction?.address.candidates) {
    return applyTo(instruction.address.candidates, instruction.action, nodes, edges, { draft: instruction.draft })
  }
  if (instruction?.address.unknown) return clarification('当前流程里没有找到节点「' + instruction.address.unknown + '」。请核对节点名称。')
  return continueAddress(view, start, pending, nodes, edges)
}
