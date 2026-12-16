import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { FlowAgentService } from '../agent-plugin/server/service.mjs'
import { sendFields } from '../agent-plugin/client/api.mjs'

test('a retry sends the immutable topic chosen for the original voice draft', () => {
  const targetTopic = { id: 'doc-review', revision: 2 }
  assert.deepEqual(sendFields('map', { text: '加签字', requestId: 'voice', targetTopic }),
    { sessionId: 'map', text: '加签字', requestId: 'voice', targetTopic })
})

const deps = process.env.FLOW_UI_BROWSER_DEPS
const runner = process.env.FLOW_UI_PLAYWRIGHT
const browserPath = process.env.FLOW_UI_BROWSER
const browserOnly = {
  skip: !(deps && runner && browserPath) && 'requires local React, Playwright and Chromium',
}

async function openMindMap(t, { empty = false } = {}) {
  const require = createRequire(join(deps, 'package.json'))
  const { build } = require('esbuild')
  const { chromium } = require(runner)
  const { outputFiles: [react] } = await build({ stdin: { resolveDir: deps, contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    window.__ModuleLoader__={load(b){const sheet=document.createElement('style')
        sheet.textContent=b.meta().stylesheets['client/style.css'].text()
        document.head.appendChild(sheet)
        b.factory(()=>React).apply({slots:{inject(n,f){if(n==='main')f()},
      register(o,C){createRoot(document.querySelector('main')).render(React.createElement(C))}}})}};` },
    define: { 'process.env.NODE_ENV': '"production"' }, bundle: true, write: false })
  const bundle = await readFile(new URL('../agent-plugin/client.js', import.meta.url))
  const dir = await mkdtemp(join(tmpdir(), 'focused-mind-ui-'))
  const topic = (id, label, children = []) => ({ id, label, children })
  const root = topic('root', '交底', [topic('p', '人员', [topic('engineer', '工艺员')]),
    topic('docs', '资料', [topic('d', '复核')]), topic('site', '现场', [topic('s', '复核')])])
  const calls = []
  const requests = []
  const model = {
    catalog: async () => ({ available: true, providers: [{id:'test', models:[{id:'test'}]}] }),
    info: async () => ({ efforts: [] }),
    async invoke(_config, prompt) {
      const input = JSON.parse(prompt.split('本轮输入 JSON：\n').at(-1))
      calls.push(input)
      const op = input.tree ? { op:'addBranch', parentId:'@selected', branch:topic('sign','签字') } : { op:'createMap',root }
      return { text: JSON.stringify({ action:'edit', reply:'已更新。', operations:[op] }) }
    },
  }
  let audioSize = 0
  const service = new FlowAgentService({ dataDir:dir, model, getSpeech:()=>({
    resolve: x=>x, async transcribe({ audio }) { audioSize = audio.length; return { text:'在这里加签字' } },
  }), pluginVersion:'test' })
  const call = (action, fields={}) => service.request({ action, ...fields }, new AbortController().signal)
  await call('bootstrap')
  const id = (await call('newSession', { diagramType:'mindmap' })).session.id
  const initial = !empty && (await call('send', {sessionId:id,requestId:'initial',text:'建立脑图'})).session
  const server = createServer(async (req,res) => {
    if (req.url==='/') return res.end('<!doctype html><meta charset=utf-8><style>html,body,main{margin:0;height:100%}</style><main></main><script src=/react.js></script><script src=/plugin.js></script>')
    if (req.url==='/react.js') return res.end(react.text)
    if (req.url==='/plugin.js') return res.end(bundle)
    if (req.url!=='/api/scene-flow-agent/request') { res.statusCode=404; return res.end() }
    let raw=''; for await (const chunk of req) raw+=chunk
    const body=JSON.parse(raw)
    requests.push(body)
    try { res.end(JSON.stringify(await call(body.action,body))) }
    catch (e) { res.statusCode=e.status??500; res.end(JSON.stringify({error:e.message,code:e.code})) }
  })
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  const browser = await chromium.launch({ executablePath:browserPath, headless:true,
    args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'] })
  t.after(async()=>{ await browser.close(); await new Promise(done=>server.close(done)); await service.close(); await rm(dir,{recursive:true,force:true}) })
  const context = await browser.newContext({ viewport:{width:1350,height:850},permissions:['microphone'] })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  t.after(() => assert.deepEqual(errors, []))
  const btn = name=>page.getByRole('button',{name,exact:true})
  await page.goto(`http://127.0.0.1:${server.address().port}`)
  if (empty) await btn('输入中心主题').waitFor()
  else await page.locator('[data-mind-map] svg[role=img]').waitFor()
  assert.equal(await btn('编辑脑图').count(), 0)
  assert.equal(await btn('调整布局').count(), 0)
  assert.equal(await page.locator('[data-diagram-editor],dialog[open]').count(), 0)
  const getSession = async () => (await call('getSession',{sessionId:id})).session
  return { page, btn, requests, calls, initial, getSession, getAudioSize: () => audioSize }
}

test('seven theme choices migrate the old preference, retain projection and stay local to this plugin', browserOnly, async t => {
  const { page, btn, calls, requests } = await openMindMap(t)
  const key = 'dsh.scene-flow-agent.appearance.v1'
  const root = page.locator('.sfa-root')
  const theme = page.getByRole('combobox', { name: '外观主题' })
  const entries = [
    ['cinnabar', '朱砂印'], ['apricot', '杏陶'], ['beeswax', '蜜蜡'], ['moss', '苔笺'],
    ['tide', '潮汐'], ['glacier', '冰川'], ['amethyst', '紫晶'],
  ]
  assert.deepEqual(await theme.locator('option').evaluateAll(list => list.map(o => [o.value, o.textContent])), entries)
  assert.equal(await theme.inputValue(), 'glacier')
  assert.equal(await root.getAttribute('data-dsh-mode'), 'daily')
  const before = calls.length
  for (const value of ['paper','glass','porcelain','blueprint','unknown']) {
    await page.evaluate(([k, theme]) => {
      localStorage.setItem(k, JSON.stringify({ theme, mode: 'project' }))
      localStorage.setItem('dsh.other.appearance.v1', 'untouched')
    }, [key, value])
    await page.reload()
    await page.locator('[data-mind-topic]').first().waitFor()
    assert.equal(await theme.inputValue(), 'glacier')
    assert.equal(await btn('投屏模式').getAttribute('aria-pressed'), 'true')
  }
  const draft = page.locator('[data-flow-composer]')
  await draft.fill('保留草稿')
  await btn('全屏').click()
  await btn('退出全屏').waitFor()
  await theme.selectOption('amethyst')
  await btn('日常模式').click()
  await btn('退出全屏').click()
  assert.equal(await draft.inputValue(), '保留草稿')
  await page.reload()
  await page.locator('[data-mind-topic]').first().waitFor()
  assert.equal(await theme.inputValue(), 'amethyst')
  assert.equal(await root.getAttribute('data-dsh-mode'), 'daily')
  assert.equal(await page.evaluate(() => localStorage.getItem('dsh.other.appearance.v1')), 'untouched')
  assert.equal(calls.length, before)
  assert.equal(requests.filter(r => ['send', 'editDiagram', 'setModel', 'updateLayout'].includes(r.action)).length, 0)
})

test('the blank canvas frees its illustration space below 390px and during inline editing', browserOnly, async t => {
  const { page, btn } = await openMindMap(t, { empty: true })
  const stage = page.locator('.sfa-stage')
  const empty = stage.locator('[data-dsh-part=empty]')
  const hasPeaks = () => empty.evaluate(el => getComputedStyle(el).backgroundImage.includes('data:image/webp;base64,'))
  for (const width of [389, 390, 520]) {
    await stage.evaluate((el, width) => { el.style.width = width + 'px' }, width)
    assert.equal(await hasPeaks(), width >= 390)
    await btn('投屏模式').click()
    assert.equal(await hasPeaks(), width >= 390)
    assert.ok(await stage.evaluate(el => el.scrollWidth <= el.clientWidth))
    await btn('日常模式').click()
  }
  await btn('输入中心主题').click()
  assert.equal(await hasPeaks(), false)
  const field = empty.locator('textarea')
  await field.fill('现场准备')
  await page.getByRole('combobox', { name: '外观主题' }).selectOption('tide')
  await btn('投屏模式').click()
  assert.equal(await field.inputValue(), '现场准备')
  await field.press('Enter')
  await page.locator('[data-mind-topic]').first().waitFor()
  assert.equal(await empty.count(), 0)
  assert.ok(await stage.evaluate(el => !getComputedStyle(el).backgroundImage.includes('image/webp')))
})

test('the flowchart code block does not replace the mind map or log exports', browserOnly, async t => {
  const { page, btn } = await openMindMap(t)
  await btn('导出').click()
  await page.getByRole('heading', { name: '完整脑图' }).waitFor()
  assert.equal(await btn('draw.io（可编辑）').count(), 0)
  assert.equal(await btn('MD（流程代码块）').count(), 0)
  for (const label of ['PNG（透明背景）', 'JPG（白色背景）', 'PDF', '导出会话 Markdown', '导出诊断 JSON']) {
    assert.ok(await btn(label).isEnabled())
  }
})

test('selects a leaf by keyboard, records a scoped draft, folds separately and undoes from the revision reply', browserOnly, async t => {
  const { page, btn, calls, initial, getSession, getAudioSize } = await openMindMap(t)
  const target = page.locator('[data-mind-select="d"]')
  assert.equal(await target.count(),1,'each leaf needs its own selection control')
  await target.focus()
  await page.keyboard.press('Enter')
  assert.equal(await target.getAttribute('aria-pressed'),'true')
  await page.locator('[data-mind-target-path]').getByText('交底 › 资料 › 复核',{exact:true}).waitFor()
  await btn('收起「现场」分支').click()
  assert.equal(await target.getAttribute('aria-pressed'),'true')
  await btn('全屏').click()
  await btn('退出全屏').waitFor()
  assert.deepEqual(await page.locator('[data-mind-map]').boundingBox(),{x:0,y:0,...page.viewportSize()})
  assert.equal(await page.locator('[data-flow-chat]').isVisible(),false)
  await btn('退出全屏').click()
  await btn('全屏').waitFor()
  assert.equal(await target.getAttribute('aria-pressed'),'true')
  assert.equal(await page.locator('[data-mind-select=s]').count(),0)
  const text = page.locator('[data-mind-topic="d"] text').first()
  const originalSize = await text.boundingBox()
  const zoom = await page.locator('.sfa-zoom-value').innerText()
  await btn('投屏模式').click()
  assert.equal(await page.locator('.sfa-zoom-value').innerText(),zoom)
  assert.equal(await text.evaluate(el=>getComputedStyle(el).fontSize),'22px')
  assert.ok((await text.boundingBox()).height>originalSize.height)
  await page.getByRole('combobox',{name:'外观主题'}).selectOption('amethyst')
  assert.equal(await target.getAttribute('aria-pressed'),'true')
  assert.equal(await page.locator('[data-mind-select=s]').count(),0)
  await btn('日常模式').click()
  await page.getByRole('combobox',{name:'外观主题'}).selectOption('glacier')
  assert.ok(await btn('展开「现场」分支').isVisible())
  await btn('开始录音').click()
  await btn('停止并识别').waitFor()
  await page.waitForTimeout(400)
  await btn('停止并识别').click()
  const input=page.getByRole('textbox',{name:'输入脑图描述'})
  await page.waitForFunction(()=>document.querySelector('textarea').value==='在这里加签字')
  assert.ok(getAudioSize()>44)
  await page.reload()
  await input.waitFor()
  assert.equal(await input.inputValue(),'在这里加签字')
  assert.equal(await target.getAttribute('aria-pressed'),'true')
  await btn('发送').click()
  await page.locator('[data-revision="2"] [data-mind-select="sign"]').waitFor()
  assert.deepEqual(calls.at(-1).selectedTopic,{id:'d',path:['交底','资料','复核']})
  assert.equal(await page.locator('[data-mind-map] path[data-from="d"][data-to="sign"]').count(),1)
  await btn('撤销本轮').click()
  await page.locator('[data-revision="3"] [data-mind-select="d"]').waitFor()
  assert.deepEqual((await getSession()).graph,initial.graph)
  assert.equal(await page.locator('[data-mind-select="sign"]').count(),0)
  await btn('清除所选主题').click()
  assert.equal(await target.getAttribute('aria-pressed'),'false')

  // An edited leaf, even one that used to have the same name as another leaf, stays addressable.
  const map = page.locator('[data-mind-map]')
  const field = map.locator('[data-inline-edit] textarea')
  await target.click()
  await input.fill('在这里加签字')
  await target.dblclick()
  await field.waitFor()
  assert.equal(await page.locator('dialog[open]').count(),0)
  assert.equal(await field.inputValue(),'复核')
  await field.fill('图纸复核')
  await field.press('Enter')
  await field.waitFor({state:'hidden'})
  await page.locator('[data-mind-target-path]').getByText('交底 › 资料 › 图纸复核',{exact:true}).waitFor()
  assert.equal(await input.inputValue(),'在这里加签字')
  assert.equal(calls.length,2,'manual edits must not call the model')
  const point = await target.boundingBox()
  const x = point.x + point.width/2, y = point.y + point.height/2
  const move = page.waitForResponse(r=>r.url().endsWith('/api/scene-flow-agent/request')
    && r.request().postDataJSON()?.action==='updateLayout')
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x + 15,y + 47,{steps:6})
  await page.mouse.up()
  const moved = (await (await move).json()).session
  assert.ok(moved.layout.positions.d)
  assert.equal(await target.getAttribute('aria-pressed'),'true')
  await btn('发送').click()
  await page.locator('[data-revision="5"] [data-mind-select="sign"]').waitFor()
  const changed = await getSession()
  assert.equal(calls.length,3)
  assert.deepEqual(calls.at(-1).selectedTopic,{id:'d',path:['交底','资料','图纸复核']})
  assert.equal(calls.at(-1).recentManualNode,undefined)
  assert.deepEqual(changed.layout.positions,moved.layout.positions)
  assert.equal(changed.graph.nodes.find(n=>n.id==='s').label,'复核')
  assert.equal(changed.graph.edges.find(e=>e.to==='sign').from,'d')
  await btn('撤销本轮').click()
  await page.locator('[data-revision="6"] [data-mind-select="d"]').waitFor()
  const restored = await getSession()
  assert.deepEqual(restored.graph,moved.graph)
  assert.deepEqual(restored.layout.positions,moved.layout.positions)
})

async function center(locator) {
  const box = await locator.boundingBox()
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

async function drag(page, topic, dx, dy) {
  const start = await center(topic)
  const end = { x: start.x + dx, y: start.y + dy }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 6 })
  return end
}

async function near(locator, expected) {
  const point = await center(locator)
  assert.ok(Math.hypot(point.x - expected.x, point.y - expected.y) < 2,
    JSON.stringify({ expected, actual: point }))
}

async function saveField(field, text) {
  await field.fill(text)
  await field.press('Enter')
  await field.waitFor({ state: 'hidden' })
}

test('direct edits and drags leave a draft on its original same-name branch', browserOnly, async t => {
  const { page, btn, calls, requests, getSession } = await openMindMap(t)
  const field = page.locator('[data-inline-edit] textarea')
  const input = page.getByRole('textbox', { name: '输入脑图描述' })
  const docs = btn('选择「交底 › 资料 › 复核」')
  const site = btn('选择「交底 › 现场 › 复核」')
  await drag(page, docs, 3, 0)
  await page.mouse.up()
  assert.equal(await docs.getAttribute('aria-pressed'), 'true')
  await input.fill('只加在资料下面')
  await site.dblclick()
  assert.equal(await field.inputValue(), '复核')
  assert.equal(await docs.getAttribute('aria-pressed'), 'true')
  await field.press('Escape')
  await page.waitForFunction(() => document.activeElement?.dataset.mindSelect === 's')
  await page.keyboard.press('F2')
  await saveField(field, '现场签认')
  const changed = page.locator('[data-mind-select=s]')
  assert.equal(await docs.getAttribute('aria-pressed'), 'true')
  assert.equal(await changed.getAttribute('aria-pressed'), 'false')
  assert.equal((await getSession()).graph.nodes.find(n => n.id === 'd').label, '复核')
  await btn('投屏模式').click()
  await btn('全屏').click()
  await btn('退出全屏').waitFor()
  await btn('放大').click()
  const before = await center(changed)
  await drag(page, changed, -45, 38)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await near(changed, before)
  assert.ok(await btn('退出全屏').isVisible())
  const end = await drag(page, changed, 1220 - before.x, 132)
  await page.locator('[data-mind-select=s][data-layout-drag=moving]').waitFor()
  await near(changed, end)
  await page.mouse.up()
  await page.locator('[data-mind-map] [data-layout-revision="1"]').waitFor()
  await near(changed, end)
  await near(page.locator('[data-mind-topic=s] rect'), end)
  assert.equal(await docs.getAttribute('aria-pressed'), 'true')
  await changed.press('F2')
  await field.press('Escape')
  await btn('退出全屏').click()
  await page.waitForFunction(() => {
    const stage = document.querySelector('[data-mind-map] .sfa-stage').getBoundingClientRect()
    const topic = document.querySelector('[data-mind-select=s]').getBoundingClientRect()
    return stage.left > 0 && topic.left >= stage.left && topic.right <= stage.right
  })
  assert.equal(await input.inputValue(), '只加在资料下面')
  assert.deepEqual(requests.filter(x => x.action === 'updateLayout').map(x => x.nodeId), ['s'])
  assert.equal(calls.length, 1)
})

test('a new center stays at its drop point and accepts arrow keys without a separate layout mode', browserOnly, async t => {
  const { page, btn, requests, calls, getSession } = await openMindMap(t, { empty: true })
  await btn('输入中心主题').click()
  const field = page.locator('[data-inline-edit] textarea')
  await saveField(field, '中心')
  const topic = page.locator('[data-mind-select]')
  const stage = page.locator('[data-mind-map] .sfa-stage')
  const end = await drag(page, topic, 110, 75)
  await page.mouse.up()
  await page.locator('[data-layout-revision="1"]').waitFor()
  await near(topic, end)
  const first = await getSession()
  const id = first.graph.nodes[0].id
  assert.equal(await topic.getAttribute('aria-pressed'), 'false')
  assert.equal(await btn('添加同级主题').count(), 0)
  await topic.focus()
  await topic.press('Control+ArrowLeft')
  await topic.press('Shift+ArrowRight')
  await page.locator('[data-layout-revision="2"]').waitFor()
  const second = await getSession()
  assert.equal(second.layout.positions[id].x, first.layout.positions[id].x + 32)
  await btn('撤销').click()
  await page.locator('[data-layout-revision="3"]').waitFor()
  assert.deepEqual((await getSession()).layout.positions, first.layout.positions)
  await btn('恢复自动排版').click()
  await page.locator('[data-layout-revision="4"]').waitFor()
  assert.deepEqual((await getSession()).layout.positions, {})
  await btn('适应宽度').click()
  assert.equal(await stage.getAttribute('data-layout-frame'), 'false')
  await near(topic, await center(stage))
  await btn('添加子主题').click()
  await saveField(field, '一级主题')
  assert.equal((await getSession()).graph.edges[0].from, id)
  assert.deepEqual(requests.filter(x => x.action === 'updateLayout').map(x => x.operation), ['move','move','undo','reset'])
  assert.equal(calls.length, 0)
})

test('adding a child or sibling reveals the correct folded parent and preserves unrelated folds', browserOnly, async t => {
  const { page, btn, calls, getSession } = await openMindMap(t)
  const field = page.locator('[data-inline-edit] textarea')
  const selected = page.locator('[data-mind-select=d]')
  await selected.click()
  await btn('收起「现场」分支').click()
  await btn('收起「资料」分支').click()
  assert.equal(await selected.count(), 0)
  await page.getByRole('textbox', { name: '输入脑图描述' }).press('F2')
  await page.locator('[data-inline-edit="node:d"]').waitFor()
  assert.equal(await field.inputValue(), '复核')
  await field.press('Escape')
  assert.equal(await selected.count(), 0)
  await btn('添加子主题').click()
  await field.press('Escape')
  assert.equal(await selected.count(), 0)
  await btn('添加子主题').click()
  assert.equal(await selected.count(), 1)
  assert.ok((await center(field)).x > (await center(selected)).x)
  await saveField(field, '签字')
  await btn('选择「交底 › 资料 › 复核 › 签字」').waitFor()
  await btn('收起「资料」分支').click()
  await btn('添加同级主题').click()
  assert.equal(await selected.count(), 1)
  await saveField(field, '复印')
  await btn('选择「交底 › 资料 › 复印」').waitFor()
  assert.equal(await selected.getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('[data-mind-select=s]').count(), 0)
  const { graph } = await getSession()
  const parent = label => graph.edges.find(e => e.to === graph.nodes.find(n => n.label === label).id).from
  assert.equal(parent('签字'), 'd')
  assert.equal(parent('复印'), 'docs')
  await btn('收起「资料」分支').click()
  await page.getByRole('textbox', { name: '输入脑图描述' }).press('F2')
  await saveField(field, '图纸复核')
  await btn('选择「交底 › 资料 › 图纸复核」').waitFor()
  assert.equal(await page.locator('[data-mind-select=s]').count(), 0)
  await btn('更改父主题').click()
  assert.equal(await page.locator('dialog[open]').count(), 0)
  const parentPicker = page.getByRole('combobox', { name: '父主题' })
  assert.equal(await parentPicker.inputValue(), 'docs')
  assert.equal(await parentPicker.getByRole('option', { name: /签字/ }).count(), 0)
  await parentPicker.selectOption('site')
  await btn('确认移动').click()
  await btn('选择「交底 › 现场 › 图纸复核 › 签字」').waitFor()
  assert.equal(await selected.getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('[data-mind-sibling]').getAttribute('data-mind-sibling'), 'site')
  const beforeDelete = await getSession()
  await btn('删除分支').click()
  await btn('取消').click()
  assert.deepEqual((await getSession()).graph, beforeDelete.graph)
  await btn('删除分支').click()
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await btn('确认删除').click()
  await selected.waitFor({ state: 'detached' })
  const afterDelete = await getSession()
  assert.equal(afterDelete.revision, beforeDelete.revision + 1)
  assert.ok(!afterDelete.graph.nodes.some(n => n.id === 'd' || n.label === '签字'))
  assert.ok(afterDelete.graph.nodes.some(n => n.id === 's' && n.label === '复核'))
  assert.equal(calls.length, 1)
})

const topicButton = (page, id) => page.locator(`[data-mind-select="${id}"]`)
const portButton = (page, id, side) => page.locator(`button[data-node-port="${id}"][data-port="${side}"]`)
const changes = requests => requests.filter(x => x.action === 'editDiagram' || x.action === 'updateLayout')

async function midpoint(page, id, side) {
  const box = await topicButton(page, id).boundingBox()
  const [x, y] = { top: [.5,0], bottom: [.5,1], left: [0,.5], right: [1,.5] }[side]
  return { x: box.x + x * box.width, y: box.y + y * box.height }
}

test('dragging a sibling snaps to nearby axes, Alt bypasses guides, and neither changes its parent', browserOnly, async t => {
  const { page, requests, calls, initial, getSession } = await openMindMap(t)
  const moving = topicButton(page, 'docs')
  const sibling = topicButton(page, 'p')
  const original = await center(moving)
  const reference = await center(sibling)
  const pending = await drag(page, moving, reference.x - original.x + 6, 105)
  await page.locator('[data-snap-guide=vertical]').waitFor()
  await near(moving, { x: reference.x, y: pending.y })
  await page.mouse.move(reference.x + 10, pending.y)
  await page.locator('[data-snap-guide]').waitFor({ state: 'detached' })
  await near(moving, { x: reference.x + 10, y: pending.y })
  await page.mouse.move(pending.x, pending.y)
  await page.locator('[data-snap-guide=vertical]').waitFor()
  await page.mouse.up()
  await page.locator('[data-layout-revision="1"]').waitFor()
  const aligned = await getSession()
  assert.equal(await page.locator('[data-snap-guide]').count(), 0)
  await near(moving, { x: reference.x, y: pending.y })
  await page.keyboard.down('Alt')
  const free = await drag(page, moving, 6, 53)
  await page.locator('[data-mind-select=docs][data-layout-drag=moving]').waitFor()
  assert.equal(await page.locator('[data-snap-guide]').count(), 0)
  await near(moving, free)
  await page.mouse.up()
  await page.keyboard.up('Alt')
  await page.locator('[data-layout-revision="2"]').waitFor()
  await near(moving, free)
  assert.ok(Math.abs((await getSession()).layout.positions.docs.x - aligned.layout.positions.docs.x - 6) < 1)
  const stage = await page.locator('[data-mind-map] .sfa-stage').boundingBox()
  const from = await center(moving)
  const end = await drag(page, moving, stage.x + stage.width - 72 - from.x, reference.y + 5 - from.y)
  await page.locator('[data-snap-guide=horizontal]').waitFor()
  await near(moving, { x: end.x, y: reference.y })
  await page.mouse.up()
  await page.locator('[data-layout-revision="3"]').waitFor()
  await near(moving, { x: end.x, y: reference.y })
  assert.deepEqual(changes(requests).map(r => [r.operation, r.nodeId]), Array(3).fill(['move', 'docs']))
  assert.deepEqual((await getSession()).graph, initial.graph)
  assert.equal(calls.length, 1)
})

async function startWire(page, id, side) {
  await topicButton(page, id).hover()
  const handle = portButton(page, id, side)
  await handle.waitFor()
  await near(handle, await midpoint(page, id, side))
  await handle.hover()
  await page.mouse.down()
  const stage = await page.locator('[data-mind-map] .sfa-stage').boundingBox()
  await page.mouse.move(stage.x + 30, stage.y + 30, { steps: 3 })
  await page.locator('[data-wire-preview=free]').waitFor()
}

async function attach(page, from, fromSide, to, toSide) {
  await startWire(page, from, fromSide)
  const tip = await midpoint(page, to, toSide)
  // Release outside the box to exercise the endpoint magnet, not a button click.
  const [dx, dy] = { top: [0,-7], bottom: [0,7], left: [-7,0], right: [7,0] }[toSide]
  await page.mouse.move(tip.x + dx, tip.y + dy, { steps: 5 })
  await page.locator('[data-wire-preview=attached]').waitFor()
  assert.equal(await portButton(page, to, toSide).getAttribute('data-magnet'), 'target')
  const drawn = await page.locator('[data-wire-preview=attached]').evaluate(path => {
    const p = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM())
    return { x:p.x, y:p.y }
  })
  assert.ok(Math.hypot(tip.x - drawn.x, tip.y - drawn.y) < 1)
}

test('wiring same-name branches previews both paths and saves an explicit parent change only on confirmation', browserOnly, async t => {
  const { page, btn, requests, calls, getSession, initial } = await openMindMap(t)
  const input = page.getByRole('textbox', { name: '输入脑图描述' })
  await input.fill('暂不发送')
  assert.equal(await portButton(page, 'd', 'top').isVisible(), false)
  await topicButton(page, 'd').hover()
  for (const side of ['top','right','bottom','left']) {
    await near(portButton(page, 'd', side), await midpoint(page, 'd', side))
  }
  await topicButton(page, 'd').click()
  await page.mouse.move(0, 0)
  assert.equal(await portButton(page, 'd', 'top').isVisible(), true)
  assert.equal(await portButton(page, 's', 'top').isVisible(), false)
  await attach(page, 'd', 'left', 's', 'right')
  await page.mouse.up()
  await btn('确认移动').waitFor()
  assert.equal(await page.locator('dialog[open]').count(), 0)
  const prompt = await page.locator('[data-canvas-action=move]').innerText()
  assert.match(prompt, /交底\s*›\s*资料\s*›\s*复核/)
  assert.match(prompt, /交底\s*›\s*现场\s*›\s*复核/)
  await btn('取消').click()
  assert.deepEqual(changes(requests), [])
  assert.deepEqual((await getSession()).graph, initial.graph)

  await attach(page, 'd', 'top', 's', 'bottom')
  await page.mouse.up()
  await btn('确认移动').waitFor()
  assert.deepEqual(changes(requests), [])
  await btn('确认移动').click()
  const path = page.locator('[data-mind-map] path[data-from=d][data-to=s]')
  await path.waitFor()
  const connection = { from: 'd', to: 's', kind: 'normal', label: '', fromSide: 'top', toSide: 'bottom' }
  const [edit] = changes(requests)
  assert.equal(changes(requests).length, 1)
  assert.equal(edit.action, 'editDiagram')
  assert.equal(edit.expectedRevision, initial.revision)
  assert.equal(edit.expectedLayoutRevision, initial.layout.revision)
  assert.deepEqual(edit.operations, [{ op: 'moveBranch', id: 's', parentId: 'd' }])
  assert.deepEqual(edit.connection, connection)
  const saved = await getSession()
  assert.deepEqual(saved.layout.connections, [connection])
  assert.equal(saved.graph.edges.find(e => e.to === 's').from, 'd')
  assert.equal(await input.inputValue(), '暂不发送')
  await page.reload()
  await path.waitFor()
  assert.equal(await path.getAttribute('data-from-side'), 'top')
  assert.equal(await path.getAttribute('data-to-side'), 'bottom')
  assert.equal(await input.inputValue(), '暂不发送')
  // Rewiring the same parent/child pair changes only its saved port directions.
  await btn('投屏模式').click()
  await btn('全屏').click()
  await btn('退出全屏').waitFor()
  await attach(page, 'd', 'bottom', 's', 'top')
  await page.mouse.up()
  await page.locator(`[data-layout-revision="${saved.layout.revision + 1}"]`).waitFor()
  assert.equal(await btn('确认移动').count(), 0)
  const updated = changes(requests)
  assert.equal(updated.length, 2)
  assert.equal(updated[1].action, 'updateLayout')
  assert.equal(updated[1].operation, 'connect')
  assert.deepEqual(updated[1].connection, { ...connection, fromSide: 'bottom', toSide: 'top' })
  const rewired = await getSession()
  assert.deepEqual(rewired.graph, saved.graph)
  assert.equal(rewired.revision, saved.revision)
  assert.equal(await path.getAttribute('data-from-side'), 'bottom')
  assert.equal(await path.getAttribute('data-to-side'), 'top')
  await btn('撤销').click()
  await page.locator(`[data-layout-revision="${saved.layout.revision + 2}"]`).waitFor()
  assert.deepEqual((await getSession()).layout.connections, [connection])
  await btn('恢复自动排版').click()
  await page.locator(`[data-layout-revision="${saved.layout.revision + 3}"]`).waitFor()
  assert.deepEqual((await getSession()).layout.connections ?? [], [])
  assert.equal(await path.getAttribute('data-from-side'), 'right')
  assert.equal(await path.getAttribute('data-to-side'), 'left')
  await btn('退出全屏').click()
  assert.equal(calls.length, 1)
})

test('invalid, abandoned and cancelled connections leave the mind map and layout intact', browserOnly, async t => {
  const { page, btn, requests, initial, getSession, calls } = await openMindMap(t)
  const preview = page.locator('[data-wire-preview]')
  await startWire(page, 'd', 'right')
  await page.mouse.up()
  await preview.waitFor({ state: 'detached' })
  await startWire(page, 'd', 'bottom')
  const self = await midpoint(page, 'd', 'top')
  await page.mouse.move(self.x, self.y)
  await page.mouse.up()
  await preview.waitFor({ state: 'detached' })
  await attach(page, 'd', 'right', 's', 'left')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await preview.waitFor({ state: 'detached' })
  assert.equal(await btn('确认移动').count(), 0)
  assert.equal(await page.locator('[data-mind-map] [role=alert]').count(), 0)
  for (const [to, message] of [['root', '中心主题不能移到其他主题下。'], ['docs', '不能把主题移到自己的子主题下。']]) {
    await attach(page, 'd', 'bottom', to, 'top')
    await page.mouse.up()
    await page.getByRole('alert').filter({ hasText: message }).waitFor()
    assert.equal(await btn('确认移动').count(), 0)
    await btn('知道了').click()
  }
  assert.deepEqual(changes(requests), [])
  const current = await getSession()
  assert.deepEqual(current.graph, initial.graph)
  assert.deepEqual(current.layout, initial.layout)
  assert.equal(calls.length, 1)
})

test('double-clicking a first leaf in a compact pane survives the added sibling and parent controls', browserOnly, async t=>{
  const {page, requests} = await openMindMap(t)
  await page.setViewportSize({width:1000,height:760})
  const leaf=page.locator('[data-mind-select=d]')
  const field=page.locator('[data-inline-edit="node:d"] textarea')
  await leaf.dblclick({delay:70})
  await field.waitFor({timeout:2300})
  await field.press('Escape')
  assert.deepEqual(changes(requests),[])
})

test('fold chevrons stay inside both sides, resize with the view and remain separate from ports', browserOnly, async t => {
  const { page, btn, initial, getSession, requests } = await openMindMap(t)
  const toggle = id => page.locator('[data-mind-toggle="' + id + '"]')
  const box = id => page.locator('[data-mind-topic="' + id + '"] rect')
  const verify = async () => {
    const sides = new Set()
    for (const id of ['root', 'docs', 'site']) {
      const control = toggle(id)
      const side = await control.getAttribute('data-side')
      sides.add(side)
      const frame = await box(id).boundingBox()
      const hit = await control.boundingBox()
      const glyph = await control.locator('svg path').boundingBox()
      const text = await page.locator('[data-mind-topic="' + id + '"] text').boundingBox()
      assert.ok(hit.x > frame.x && hit.x+hit.width < frame.x+frame.width)
      assert.ok(hit.y > frame.y && hit.y+hit.height < frame.y+frame.height)
      assert.ok(hit.width > glyph.width && hit.height > glyph.height)
      assert.ok(side==='right' ? glyph.x > text.x+text.width : glyph.x+glyph.width < text.x)
    }
    assert.deepEqual(sides,new Set(['left','right']))
    return (await toggle('docs').locator('svg').boundingBox()).width
  }
  const daily = await verify()
  await btn('投屏模式').click()
  const expanded = await verify()
  assert.ok(expanded > daily && expanded < 22)
  await btn('日常模式').click()
  for (let i=0; i<3; ++i) await btn('缩小').click()
  assert.ok(await verify() < daily)
  for (const id of ['docs','site']) {
    await topicButton(page,id).click()
    const control=toggle(id)
    const port=portButton(page,id,await control.getAttribute('data-side'))
    await near(port,await midpoint(page,id,await control.getAttribute('data-side')))
    for (const target of [port,control]) {
      await target.scrollIntoViewIfNeeded()
      const check=await target.evaluate(el=>{
        const box=el.getBoundingClientRect()
        const top=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)
        return {ok:el.contains(top),expected:el.getAttribute('aria-label'),found:top.closest('button')?.getAttribute('aria-label'),box:box.toJSON(),occupied:top.getBoundingClientRect().toJSON()}
      })
      assert.ok(check.ok,JSON.stringify(check))
    }
    await control.click()
    assert.equal(await control.getAttribute('aria-expanded'),'false')
    await control.press('Enter')
    assert.equal(await control.getAttribute('aria-expanded'),'true')
    assert.equal(await topicButton(page,id).getAttribute('aria-pressed'),'true')
  }
  assert.equal(changes(requests).length,0)
  assert.deepEqual((await getSession()).graph,initial.graph)
})
