import { bookmarkGiveaway } from './fixtures/graph-cases.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { keepNewest } from '../agent-plugin/client/ui.mjs'
import { applyOperations } from '../agent-plugin/shared/graph.mjs'
import { setConnection } from '../agent-plugin/server/connection-state.mjs'

test('a late read of the same business revision cannot erase a saved layout', () => {
  const previous = { id: 'root', revision: 2, updatedAt: 40, turns: [],
    layout: { revision: 2, positions: { replenish: { x: -41, y: 221 } }, canUndo: true } }
  const read = { id: 'root', revision: 2, updatedAt: 42, turns: [], nodeDetails: { replenish: { note: '已确认' } },
    layout: { revision: 1, positions: { replenish: { x: 13, y: 200 } }, canUndo: true } }
  const current = keepNewest(previous, read)
  assert.deepEqual(current.layout, previous.layout)
  assert.deepEqual(current.nodeDetails, read.nodeDetails)
})

const browserDeps = process.env.FLOW_UI_BROWSER_DEPS
const playwrightLocation = process.env.FLOW_UI_PLAYWRIGHT
const browser = process.env.FLOW_UI_BROWSER

async function openWorkspace(t, example) {
  const require = createRequire(join(browserDeps, 'package.json'))
  const { build } = require('esbuild')
  const { chromium } = require(playwrightLocation)
  const { outputFiles: [react] } = await build({
    stdin: {
      contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      window.__ModuleLoader__ = {load(bundle) {
        const sheet=document.createElement('style')
        sheet.textContent=bundle.meta().stylesheets['client/style.css'].text()
        document.head.appendChild(sheet)
        const ui = bundle.factory(() => React);
        ui.apply({slots: {inject(name, install) { if (name === 'main') install() },
          register(options, Component) { createRoot(document.querySelector('main')).render(React.createElement(Component)) } }});
      }};`,
      resolveDir: browserDeps,
    },
    define: { 'process.env.NODE_ENV': '"production"' },
    bundle: true, write: false,
  })
  const bundle = await readFile(new URL('../agent-plugin/client.js', import.meta.url))
  const graph = example?.graph ?? structuredClone(bookmarkGiveaway)
  const baseSession = { id: 'root', rootId: 'root', title: graph.title, revision: 2, updatedAt: 40,
    trail: [{ id: 'root', label: '主流程' }], graph, turns: [], nodeDetails: { replenish: { childId: 'child', note: '单独说明' } },
    layout: { positions: example?.positions ?? {}, revision: 0, canUndo: false } }
  const child = { ...baseSession, id: 'child', title: '采购', trail: [...baseSession.trail, { id: 'child', label: '采购' }],
    graph: { title: '询价与比价', nodes: [{ id: 'replenish', label: '询价', kind: 'step' },
      { id: 'quote', label: '比较报价', kind: 'step' }], edges: [{ from: 'replenish', to: 'quote', label: '', kind: 'normal' }] },
    nodeDetails: {} }
  const copies = new Map([['root', baseSession], ['child', child]])
  const requests = []
  const operations = []
  const history = new Map([['root', []], ['child', []]])
  const responseControls = {}
  const server = createServer(async (request, response) => {
    if (request.url === '/') {
      response.setHeader('content-type', 'text/html; charset=utf-8')
      return response.end('<!doctype html><meta charset=utf-8><style>html,body,main{width:100%;height:100%;margin:0}</style><main></main><script src=/react.js></script><script src=/plugin.js></script>')
    }
    if (request.url === '/react.js') return response.end(react.text)
    if (request.url === '/plugin.js') return response.end(bundle)
    if (!request.url.endsWith('/api/scene-flow-agent/request')) { response.statusCode = 404; return response.end() }
    const payload = JSON.parse(await new Promise((resolve) => {
      let body = ''
      request.on('data', (part) => { body += part })
      request.on('end', () => resolve(body))
    }))
    requests.push(payload)
    let reply
    const source = copies.get(payload.sessionId)
    if (payload.action === 'bootstrap') reply = { currentId: 'root', sessions: [{ id: 'root', title: graph.title }] }
    if (payload.action === 'getSession') reply = { session: source }
    if (payload.action === 'editDiagram' && responseControls.edit) {
      reply = await responseControls.edit(payload, source, response)
    }
    if (payload.action === 'openSubflow') reply = { parent: baseSession, session: copies.get('child') }
    if (payload.action === 'updateLayout') {
      operations.push(payload)
      if (responseControls.beforeLayout) await responseControls.beforeLayout(payload)
      if (responseControls.fail) {
        const { status, code } = responseControls.fail
        response.statusCode = status
        reply = { error: '请重试', code }
      } else {
        const undo = history.get(source.id)
        const next = payload.operation === 'undo' ? undo.pop()
          : payload.operation === 'reset' ? { positions: {} } : structuredClone(source.layout)
        if (payload.operation === 'move') next.positions[payload.nodeId] = payload.position
        if (payload.operation === 'connect') setConnection(next, payload.connection)
        if (payload.operation !== 'undo') undo.push(source.layout)
        source.layout = { ...next, revision: source.layout.revision + 1, canUndo: undo.length > 0 }
        reply = { session: source }
      }
    }
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(reply || {}))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const chromiumSession = await chromium.launch({ executablePath: browser, headless: true })
  t.after(() => chromiumSession.close())
  const page = await chromiumSession.newPage({ viewport: { width: 1350, height: 900 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  t.after(() => assert.deepEqual(errors, []))
  t.after(() => page.close())
  await page.goto(`http://127.0.0.1:${server.address().port}`)
  await page.locator('[data-session-id=root][data-service-state=ready] .fc-node').first().waitFor()
  return { page, copies, operations, requests, responseControls }
}

async function center(node) {
  const box = await node.boundingBox()
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test('direct flow editing handles IME, cancellation, lost replies and conflicts without sending a draft', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, requests, copies, operations, responseControls } = await openWorkspace(t)
  const edits = () => requests.filter(x => x.action === 'editDiagram')
  const node = page.locator('[data-flow-node-select=replenish]')
  const field = page.locator('[data-inline-edit] textarea')
  const composer = page.locator('[data-flow-composer]')
  const button = name => page.getByRole('button', { name, exact: true })
  const source = copies.get('root')
  const old = source.graph.nodes.find(x => x.id === 'replenish')
  await composer.fill('在采购后补上复核')
  await node.dblclick()
  await field.waitFor()
  assert.equal(await field.inputValue(), old.label)
  assert.equal(await page.locator('dialog[open]').count(), 0)
  assert.equal(await button('发送').isDisabled(), true)
  await field.fill('未保存')
  await field.evaluate(el => {
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', isComposing: true }))
    el.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
  })
  await field.press('Escape')
  await field.waitFor({ state: 'hidden' })
  assert.equal(edits().length, 0)
  await node.press('F2')
  await field.fill('  ')
  await field.press('Enter')
  await page.locator('[data-inline-edit] [role=alert]').waitFor()
  assert.equal(edits().length, 0)
  await field.fill('采购新书签')
  const before = await field.evaluate(el => parseFloat(getComputedStyle(el).fontSize))
  await button('投屏模式').click()
  assert.ok(await field.evaluate(el => parseFloat(getComputedStyle(el).fontSize)) > before)
  assert.equal(await field.inputValue(), '采购新书签')
  await button('日常模式').click()
  responseControls.edit = (payload, session, response) => {
    if (edits().length === 1) {
      old.label = payload.operations[0].label
      session.revision++
      response.statusCode = 503
      return { error: '确认中断' }
    }
    return { session }
  }
  await field.press('Enter')
  await button('重试保存').waitFor()
  assert.equal(await field.inputValue(), '采购新书签')
  assert.equal(await button('发送').isDisabled(), true)
  await button('重试保存').click()
  await field.waitFor({ state: 'hidden' })
  assert.deepEqual(edits()[0], edits()[1])
  assert.deepEqual(edits()[0].operations, [{ op: 'updateNode', id: 'replenish', label: '采购新书签' }])
  assert.equal(edits()[0].expectedRevision, 2)
  await node.dblclick()
  assert.equal(await field.inputValue(), '采购新书签')
  responseControls.edit = (payload, session, response) => {
    old.label = '其他窗口已修改'
    session.revision++
    response.statusCode = 409
    return { error: '冲突' }
  }
  await field.fill('保留原文以备复制')
  await field.press('Enter')
  await button('读取最新图').waitFor()
  assert.equal(await field.inputValue(), '保留原文以备复制')
  await button('读取最新图').click()
  await field.waitFor({ state: 'hidden' })
  await node.press('F2')
  assert.equal(await field.inputValue(), '其他窗口已修改')
  await field.press('Escape')
  assert.equal(await composer.inputValue(), '在采购后补上复核')
  assert.equal(edits().length, 3)
  assert.equal(operations.length, 0)
  assert.equal(requests.some(x => x.action === 'send'), false)
})

test('the inline field stays anchored after zoom, cancels before fullscreen and can retry a busy session', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, responseControls, requests } = await openWorkspace(t)
  const button = name => page.getByRole('button', { name, exact: true })
  const node = page.locator('[data-flow-node-select=replenish]')
  const field = page.locator('[data-inline-edit] textarea')
  const edits = () => requests.filter(r => r.action === 'editDiagram')
  await button('全屏').click()
  await button('退出全屏').waitFor()
  await node.dblclick()
  await field.fill('正在选字')
  await field.evaluate(el => {
    for (const key of ['Enter', 'Escape']) {
      el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key, keyCode: 229 }))
    }
  })
  await button('放大').click()
  await page.waitForFunction(() => {
    const box = selector => document.querySelector(selector)?.getBoundingClientRect()
    const f = box('[data-inline-edit] textarea'), n = box('[data-flow-node-select=replenish]')
    return f && n && Math.abs(f.x + f.width/2 - n.x - n.width/2) < 2 && Math.abs(f.y + f.height/2 - n.y - n.height/2) < 2
  })
  assert.equal(await field.inputValue(), '正在选字')
  await page.keyboard.press('Escape')
  await field.waitFor({ state: 'hidden' })
  assert.equal(await button('退出全屏').count(), 1)
  assert.equal(edits().length, 0)
  responseControls.edit = (payload, session, res) => {
    if (edits().length === 1) {
      res.statusCode = 409
      return { error: '等当前一轮完成', code: 'SESSION_BUSY' }
    }
    session.graph = applyOperations(session.graph, payload.operations)
    session.revision++
    return { session }
  }
  await node.press('F2')
  await field.fill('采购新书签')
  await field.press('Enter')
  await page.getByText('等当前一轮完成').waitFor()
  assert.equal(await field.isEditable(), true)
  assert.equal(await field.inputValue(), '采购新书签')
  await field.press('Enter')
  await field.waitFor({ state: 'hidden' })
  assert.equal(edits().length, 2)
  assert.equal(requests.some(r => r.action === 'send'), false)
})

test('a flow node can move without entering layout mode, with just one save and no click side effect', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, operations, requests } = await openWorkspace(t)
  const node = page.locator('[data-flow-node-select=replenish]')
  const edge = page.locator('[data-from=replenish][data-to=stocktake] .fc-edge')
  const oldPath = await edge.getAttribute('d')
  await node.scrollIntoViewIfNeeded()
  const from = await center(node)
  await drag(page, from, { x: from.x + 3, y: from.y })
  assert.equal(operations.length, 0)
  assert.equal(await node.getAttribute('aria-pressed'), 'true')
  await page.locator('[data-flow-node-select=reserve]').click()
  await node.scrollIntoViewIfNeeded()
  const p = await center(node)
  const result = await layoutRequest(page, () => drag(page, p, { x: p.x + 100, y: p.y - 20 }))
  assert.ok(result.ok())
  await page.locator('[data-flow-canvas][data-layout-busy=false]').waitFor()
  assert.notEqual(await edge.getAttribute('d'), oldPath)
  assert.equal(await node.getAttribute('aria-pressed'), 'false')
  assert.equal(await page.locator('[data-flow-node-context=reserve]').count(), 1)
  assert.equal(operations.length, 1)
  assert.equal(operations[0].nodeId, 'replenish')
  assert.equal(await page.locator('[data-flow-layout-toggle]').count(), 0)
  assert.equal(await page.locator('dialog[open],[data-inline-edit]').count(), 0)
  assert.equal(requests.some(x => x.action === 'editDiagram' || x.action === 'send'), false)
})

test('double-click and F2 edit a centered subflow node without moving it after the first click', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, requests } = await openWorkspace(t)
  await page.locator('.sfa-art [data-flow-node-open=replenish]').click()
  const node = page.locator('[data-session-id=child] [data-flow-node-select=replenish]')
  await node.waitFor()
  const field = page.locator('[data-inline-edit="node:replenish"] textarea')
  const before = await center(node)
  await node.dblclick()
  assert.ok(Math.abs((await center(node)).y - before.y) < 2)
  assert.equal(await field.inputValue(), '询价')
  await field.press('Escape')
  await page.waitForFunction(() => document.activeElement?.dataset.flowNodeSelect === 'replenish')
  await page.keyboard.press('F2')
  assert.equal(await field.inputValue(), '询价')
  await field.press('Escape')
  await page.locator('.sfa-art [data-flow-node-info=replenish]').click()
  await page.locator('[data-flow-node-note=replenish]').press('Escape')
  await page.locator('[data-flow-subflow-back]').click()
  await page.locator('[data-session-id=root] [data-flow-node-select=replenish]').waitFor()
  assert.equal(requests.filter(r => r.action === 'openSubflow').length, 1)
  assert.ok(!requests.some(r => ['send', 'updateLayout', 'editDiagram', 'setNodeNote'].includes(r.action)))
})

test('a double-click near the lower edge edits the node even when the selection bar appears there', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, requests } = await openWorkspace(t)
  const node = page.locator('[data-flow-node-select=amend]')
  await node.evaluate(el => {
    const stage = el.closest('.sfa-stage')
    stage.scrollTop += el.getBoundingClientRect().bottom - stage.getBoundingClientRect().bottom + 4
  })
  await node.dblclick()
  const field = page.locator('[data-inline-edit="node:amend"] textarea')
  assert.equal(await field.inputValue(), '更正领取信息')
  await field.press('Escape')
  assert.ok(!requests.some(r => ['openSubflow', 'send', 'updateLayout', 'editDiagram'].includes(r.action)))
})

test('a blank route accepts a condition, keeps its hit target after dragging, and can be cleared again', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, requests, responseControls, copies, operations } = await openWorkspace(t)
  const button = name => page.getByRole('button', { name, exact: true })
  const source = copies.get('root')
  responseControls.edit = (payload, session) => {
    session.graph = applyOperations(session.graph, payload.operations)
    session.revision++
    return { session }
  }
  const edge = source.graph.edges[0]
  const route = page.locator('[data-from=start][data-to=intake] .fc-edge')
  const control = page.locator('[data-flow-edge="0"]')
  const field = page.locator('[data-inline-edit] textarea')
  async function doubleClickRoute() {
    const hit = await route.evaluate(el => {
      const point = el.getPointAtLength(el.getTotalLength() / 2).matrixTransform(el.getScreenCTM())
      return { x: point.x, y: point.y, target: document.elementFromPoint(point.x, point.y)?.closest('[data-flow-edge]')?.dataset.flowEdge }
    })
    assert.equal(hit.target, '0')
    await page.mouse.dblclick(hit.x, hit.y)
    assert.equal(await field.inputValue(), '')
  }
  await control.dblclick()
  assert.equal(await field.inputValue(), '')
  await field.press('Escape')
  await control.press('F2')
  assert.equal(await field.inputValue(), '')
  await field.press('Escape')
  await button('投屏模式').click()
  await button('放大').click()
  const node = page.locator('[data-flow-node-select=start]')
  const before = await center(node)
  const oldPath = await route.getAttribute('d')
  await layoutRequest(page, () => drag(page, before, { x: before.x + 150, y: before.y }))
  await page.locator('[data-flow-canvas][data-layout-busy=false]').waitFor()
  assert.notEqual(await route.getAttribute('d'), oldPath)
  await doubleClickRoute()
  await field.fill('已交接')
  await field.press('Enter')
  await field.waitFor({ state: 'hidden' })
  const labelled = { ...edge, label: '已交接' }
  assert.deepEqual(source.graph.edges[0], labelled)
  await page.keyboard.press('F2')
  assert.equal(await field.inputValue(), '已交接')
  await field.press('Escape')
  await control.dblclick()
  assert.equal(await field.inputValue(), '已交接')
  await field.fill('')
  await field.press('Enter')
  await field.waitFor({ state: 'hidden' })
  assert.deepEqual(source.graph.edges[0], edge)
  await page.keyboard.press('F2')
  assert.equal(await field.inputValue(), '')
  await field.press('Escape')
  await doubleClickRoute()
  await field.press('Escape')
  assert.equal(await page.locator('[data-flow-edge]').count(), source.graph.edges.length)
  assert.deepEqual(requests.filter(r => r.action === 'editDiagram').map(r => r.operations), [
    [{ op: 'updateEdge', edge, replacement: labelled }],
    [{ op: 'updateEdge', edge: labelled, replacement: edge }],
  ])
  assert.equal(operations.length, 1)
  assert.equal(requests.some(r => r.action === 'send'), false)
})

test('exiting fullscreen after a direct move keeps the moved node in the narrower viewport', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, operations } = await openWorkspace(t)
  const button = name => page.getByRole('button', { name, exact: true })
  const stage = page.locator('[data-flow-canvas] .sfa-stage')
  const node = stage.locator('[data-flow-node-select=replenish]')
  for (const delta of [180, 85]) {
    await button('全屏').click()
    await button('退出全屏').waitFor()
    await node.scrollIntoViewIfNeeded()
    const p = await center(node)
    await layoutRequest(page, () => drag(page, p, { x: p.x + delta, y: p.y }))
    await page.locator('[data-flow-canvas][data-layout-busy=false]').waitFor()
    await button('退出全屏').click()
    await button('全屏').waitFor()
    const view = await stage.boundingBox()
    const item = await node.boundingBox()
    assert.ok(item.x >= view.x && item.x + item.width <= view.x + view.width)
    assert.ok(item.y >= view.y && item.y + item.height <= view.y + view.height)
  }
  assert.deepEqual(operations.map(r => r.expectedLayoutRevision), [0, 1])
})

test('the canvas alone goes fullscreen and returns to the same diagram, zoom, draft and node', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, requests } = await openWorkspace(t)
  const button = name => page.getByRole('button', { name, exact:true })
  const map = page.locator('[data-flow-canvas]')
  const input = page.locator('[data-flow-composer]')
  const replenish = map.locator('[data-flow-node-select=replenish]')
  assert.equal(await map.getByRole('button',{name:'全屏',exact:true}).count(), 1)
  await input.fill('这里的草稿不发送')
  await button('放大').click()
  await replenish.click()
  const stage = map.locator('.sfa-stage')
  const at = await stage.evaluate(el => el.scrollTop)
  const original = await map.boundingBox()
  const before = await map.locator('.sfa-art-svg svg').evaluate(el => el.outerHTML)
  await button('全屏').click()
  await button('退出全屏').waitFor()
  assert.ok(await page.evaluate(() => document.fullscreenElement?.contains(document.querySelector('[data-flow-canvas]'))))
  assert.equal(await input.isVisible(),false)
  assert.equal(await page.locator('.sfa-topbar').isVisible(),false)
  assert.deepEqual(await map.boundingBox(),{x:0,y:0,...page.viewportSize()})
  assert.equal(await map.locator('.sfa-zoom-value').innerText(),'120%')
  assert.equal(await button('编辑流程图').count(), 0)
  assert.equal(await button('调整布局').count(), 0)
  assert.ok(await button('修改流程图标题').isEnabled())
  await button('退出全屏').click()
  await input.waitFor()
  assert.deepEqual(await map.boundingBox(),original)
  assert.equal(await stage.evaluate(el=>el.scrollTop),at)
  assert.equal(await replenish.getAttribute('aria-pressed'),'true')
  assert.equal(await input.inputValue(),'这里的草稿不发送')
  assert.equal(await map.locator('.sfa-art-svg svg').evaluate(el=>el.outerHTML),before)
  await button('全屏').click()
  await button('退出全屏').waitFor()
  await page.evaluate(()=>document.exitFullscreen())
  await button('全屏').waitFor()
  assert.equal(await input.inputValue(),'这里的草稿不发送')
  assert.ok(!requests.some(r=>['send','updateLayout','editDiagram','setModel'].includes(r.action)))
})

test('a host declining native fullscreen still fills its window and Escape cancels the inline title first', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, operations, requests, copies } = await openWorkspace(t)
  await page.setViewportSize({width:680,height:810})
  await page.evaluate(() => {
    Element.prototype.requestFullscreen=async()=>{throw new DOMException('Not available','NotAllowedError')}
    document.querySelector('main').style='width:510px;transform:translateX(80px);overflow:hidden'
  })
  const button = name => page.getByRole('button',{name,exact:true})
  const map = page.locator('[data-flow-canvas]')
  assert.equal(await button('全屏').count(),1)
  await button('全屏').click()
  await button('退出全屏').waitFor()
  assert.deepEqual(await map.boundingBox(),{x:0,y:0,...page.viewportSize()})
  await button('修改流程图标题').click()
  const title = map.getByRole('textbox')
  assert.equal(await title.inputValue(), copies.get('root').graph.title)
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await title.fill('未提交的新标题')
  await page.keyboard.press('Escape')
  await title.waitFor({state:'hidden'})
  assert.ok(await button('退出全屏').isVisible())
  await page.keyboard.press('Escape')
  await button('全屏').waitFor()
  assert.ok(await page.locator('[data-flow-chat]').isVisible())
  assert.equal(await page.locator('[popover]').count(),0)
  assert.equal(operations.length,0)
  assert.ok(!requests.some(r => ['editDiagram', 'send'].includes(r.action)))
})

test('MD saves the active flow revision as a file, separately from conversation and child data', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, requests, copies, responseControls } = await openWorkspace(t)
  const button = name => page.getByRole('button', { name, exact: true })
  const downloadFlow = async () => {
    await button('导出').click()
    const dialog = page.getByRole('dialog', { name: '导出' })
    assert.ok(await dialog.getByRole('button', { name: '导出会话 Markdown' }).isEnabled())
    const [copy] = await Promise.all([page.waitForEvent('download'), button('draw.io（可编辑）').click()])
    const xml = await readFile(await copy.path(), 'utf8')
    assert.doesNotMatch(xml, /测试草稿|单独说明|会话日志/)
    assert.match(xml, /<mxGraphModel/)
    await dialog.getByRole('status').filter({ hasText: '已发起下载' }).waitFor()
    const [file] = await Promise.all([page.waitForEvent('download'), button('MD（流程代码块）').click()])
    const text = await readFile(await file.path(), 'utf8')
    assert.match(text, /^```mermaid\nflowchart TD\n[^`]+\n```\n$/u)
    await dialog.getByRole('status').filter({ hasText: file.suggestedFilename() }).waitFor()
    await button('关闭').click()
    assert.equal(copy.suggestedFilename(), file.suggestedFilename().replace(/\.md$/, '.drawio'))
    return { name: file.suggestedFilename(), text, xml }
  }
  await page.locator('[data-flow-composer]').fill('不会发出的测试草稿')
  const root = await downloadFlow()
  const { graph } = copies.get('root')
  assert.equal(root.name, graph.title + '-第2版.md')
  assert.equal(root.text.match(/^    N\d+[[{]/gmu).length, graph.nodes.length)
  assert.equal(root.text.match(/^    N\d+ /gmu).length, graph.edges.length)
  assert.doesNotMatch(root.xml, /询价|比较报价/)
  assert.doesNotMatch(root.text, /测试草稿|单独说明|询价|比较报价|会话日志/)
  assert.equal(await page.locator('[data-flow-composer]').inputValue(), '不会发出的测试草稿')
  await page.locator('.sfa-art [data-flow-node-open=replenish]').click()
  await page.locator('[data-session-id=child] .fc-node').first().waitFor()
  responseControls.edit = (payload, session) => {
    session.graph = applyOperations(session.graph, payload.operations)
    session.revision++
    return { session }
  }
  await page.locator('[data-flow-node-select=quote]').dblclick()
  const field = page.locator('[data-inline-edit] textarea')
  await field.fill('核对报价')
  await field.press('Enter')
  await field.waitFor({ state: 'hidden' })
  const child = await downloadFlow()
  assert.equal(child.name, '采购-询价与比价-第3版.md')
  assert.match(child.text, /N1\["询价"\]\n    N2\["核对报价"\]\n    N1 --> N2/)
  assert.match(child.xml, /核对报价/)
  assert.doesNotMatch(child.xml, /书签库存够用吗|比较报价/)
  assert.doesNotMatch(child.text, /单独说明|书签库存够用吗|比较报价/)
  assert.ok(!requests.some(({ action }) => ['send', 'exportLog', 'exportDiagramPdf', 'updateLayout'].includes(action)))
  assert.equal(requests.filter(({ action }) => action === 'editDiagram').length, 1)
})

test('the export menu downloads the full current diagram with real transparent PNG and white JPEG pixels', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async (t) => {
  const { page, requests } = await openWorkspace(t)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const view = await page.locator('.sfa-art-svg svg').evaluate(svg => ({
    width: svg.viewBox.baseVal.width, height: svg.viewBox.baseVal.height,
  }))
  await button('放大').click()
  await page.locator('[data-flow-canvas] .sfa-stage').evaluate(stage => { stage.scrollTop = stage.scrollHeight })
  await button('导出').click()
  const dialog = page.getByRole('dialog', { name: '导出' })
  assert.ok(await dialog.getByRole('button', { name: '导出会话 Markdown' }).isEnabled())
  async function file(name, extension) {
    const [download] = await Promise.all([
      page.waitForEvent('download'), dialog.getByRole('button', { name, exact: true }).click(),
    ])
    assert.ok(download.suggestedFilename().endsWith(extension))
    const bytes = await readFile(await download.path())
    const pixels = await page.evaluate(async ({ base64, mime }) => {
      const img = new Image()
      img.src = 'data:' + mime + ';base64,' + base64
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0)
      const pixel = (x, y) => [...ctx.getImageData(x, y, 1, 1).data]
      return { width: img.width, height: img.height, corners: [pixel(0, 0), pixel(img.width - 1, img.height - 1)] }
    }, { base64: bytes.toString('base64'), mime: extension === '.png' ? 'image/png' : 'image/jpeg' })
    return { bytes, pixels, name: download.suggestedFilename() }
  }
  const png = await file('PNG（透明背景）', '.png')
  const jpg = await file('JPG（白色背景）', '.jpg')
  assert.equal(png.bytes.subarray(1, 4).toString(), 'PNG')
  assert.equal(jpg.bytes.readUInt16BE(), 0xffd8)
  assert.deepEqual(png.pixels.corners, [[0, 0, 0, 0], [0, 0, 0, 0]])
  assert.deepEqual(jpg.pixels.corners, [[255, 255, 255, 255], [255, 255, 255, 255]])
  assert.deepEqual([png.pixels.width, png.pixels.height], [Math.floor(view.width * 2), Math.floor(view.height * 2)])
  assert.deepEqual([jpg.pixels.width, jpg.pixels.height], [png.pixels.width, png.pixels.height])
  await button('关闭').click()
  await page.locator('.sfa-art [data-flow-node-open=replenish]').click()
  await page.locator('[data-session-id=child] .fc-node').first().waitFor()
  await button('导出').click()
  const child = await file('PNG（透明背景）', '.png')
  assert.match(child.name, /采购/)
  assert.ok(child.pixels.height < png.pixels.height)
  assert.ok(!requests.some(({ action }) => ['send', 'updateLayout'].includes(action)))
})

async function drag(page, from, to, finish = true) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  if (finish) await page.mouse.up()
}

async function withoutSnapping(page, action) {
  await page.keyboard.down('Alt')
  try { return await action() }
  finally { await page.keyboard.up('Alt') }
}

async function layoutRequest(page, action) {
  const response = page.waitForResponse((candidate) => candidate.request().postDataJSON()?.action === 'updateLayout')
  await action()
  return response
}

test('arrow keys nudge only the focused node and the footer undoes that move', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, operations, requests } = await openWorkspace(t)
  const node = page.locator('[data-flow-node-select=replenish]')
  const composer = page.locator('[data-flow-composer]')
  await composer.fill('暂不发送')
  await composer.press('ArrowRight')
  assert.equal(operations.length, 0)
  const before = await center(node)
  await node.focus()
  await layoutRequest(page, () => page.keyboard.press('ArrowRight'))
  await page.locator('[data-flow-layout-undo]:enabled').waitFor()
  const moved = await center(node)
  assert.ok(moved.x > before.x && Math.abs(moved.y - before.y) < 1)
  assert.equal(operations[0].nodeId, 'replenish')
  await layoutRequest(page, () => page.getByRole('button', { name: '撤销', exact: true }).click())
  await page.locator('[data-flow-layout-undo]:disabled').waitFor()
  assert.ok(Math.abs((await center(node)).x - before.x) < 1)
  assert.deepEqual(operations.map(r => r.operation), ['move', 'undo'])
  assert.equal(await composer.inputValue(), '暂不发送')
  assert.ok(!requests.some(r => ['send', 'editDiagram'].includes(r.action)))
})

test('nearby rows and columns snap on drag and Alt preserves an intentional small offset', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, operations } = await openWorkspace(t)
  const node = page.locator('[data-flow-node-select=replenish]')
  const row = page.locator('[data-flow-node-select=consent]')
  const column = page.locator('[data-flow-node-select=stocktake]')
  const guide = page.locator('[data-snap-guide]')
  async function release() {
    await layoutRequest(page, () => page.mouse.up())
    await page.locator('[data-flow-canvas][data-layout-busy=false]').waitFor()
    assert.equal(await guide.count(), 0)
  }
  const start = await center(node)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const nearRow = { x: start.x + 80, y: (await center(row)).y + 5 }
  await drag(page, start, nearRow, false)
  await page.locator('[data-snap-guide=horizontal]').waitFor({ state: 'attached' })
  assert.equal(operations.length, 0)
  assert.ok(Math.abs((await center(node)).y - (await center(row)).y) < 1)
  await release()
  assert.ok(Math.abs((await center(node)).y - (await center(row)).y) < 1)
  await withoutSnapping(page, async () => {
    const from = await center(node)
    await drag(page, from, { x: from.x + 25, y: from.y + 5 }, false)
    assert.equal(await guide.count(), 0)
    assert.ok(Math.abs((await center(node)).y - from.y - 5) < 1)
    await release()
  })
  assert.ok(Math.abs(operations[1].position.y - operations[0].position.y - 5) < 1)
  const from = await center(node)
  await drag(page, from, { x: (await center(column)).x + 5, y: from.y - 28 }, false)
  await page.locator('[data-snap-guide=vertical]').waitFor({ state: 'attached' })
  assert.ok(Math.abs((await center(node)).x - (await center(column)).x) < 1)
  await release()
  assert.ok(Math.abs((await center(node)).x - (await center(column)).x) < 1)
  assert.deepEqual(operations.map(r => r.expectedLayoutRevision), [0, 1, 2])
})

function sideCenters(box) {
  return {
    top: { x: box.x + box.width / 2, y: box.y },
    right: { x: box.x + box.width, y: box.y + box.height / 2 },
    bottom: { x: box.x + box.width / 2, y: box.y + box.height },
    left: { x: box.x, y: box.y + box.height / 2 },
  }
}

function assertNear(actual, expected, message) {
  assert.ok(Math.hypot(actual.x - expected.x, actual.y - expected.y) < 1.5,
    JSON.stringify({ message, actual, expected }))
}

async function assertWireEndpoints(path, source, target, link) {
  const [start, end] = await path.evaluate(el => [0, el.getTotalLength()].map(distance => {
    const point = el.getPointAtLength(distance).matrixTransform(el.getScreenCTM())
    return { x: point.x, y: point.y }
  }))
  assertNear(start, sideCenters(await source.boundingBox())[link.fromSide], 'saved source')
  assertNear(end, sideCenters(await target.boundingBox())[link.toSide], 'saved target')
}

function endpointExample() {
  return {
    graph:{ title:'道具归还', nodes:[
      {id:'a',kind:'decision',label:'道具齐全？'}, {id:'b',kind:'step',label:'登记'},
      {id:'c',kind:'step',label:'复核'}, {id:'d',kind:'step',label:'登记'},
    ], edges:[{from:'a',to:'b',label:'缺件',kind:'exception'}] },
    positions:{a:{x:0,y:0},b:{x:0,y:195},c:{x:265,y:0},d:{x:265,y:195}},
  }
}

test('dragging either selected terminal preserves direction, conditions, draft and selection for the next drag', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const {page, requests, copies, operations, responseControls} = await openWorkspace(t, endpointExample())
  const data = copies.get('root')
  const edges = () => data.graph.edges
  const edits = () => requests.filter(r=>r.action==='editDiagram')
  const handle = end => page.locator('[data-flow-endpoint="'+end+'"]')
  const node = id => page.locator('[data-flow-node-select="'+id+'"]')
  const btn = name => page.getByRole('button',{name,exact:true})
  const composer = page.locator('[data-flow-composer]')
  responseControls.edit = (payload, session) => {
    session.graph = applyOperations(session.graph,payload.operations)
    session.layout = {...session.layout,connections:[payload.connection],revision:session.layout.revision+1}
    session.revision++
    return { session }
  }
  await composer.fill('未发送的草稿')
  await btn('放大').click()
  assert.equal(await handle('from').count(),0)
  await page.locator('[data-flow-edge="0"]').click()
  const terminal = async end => {
    const h = handle(end)
    await h.waitFor()
    return center(h)
  }
  const port = async (id,side) => sideCenters(await node(id).boundingBox())[side]
  const actual = page.locator('.fc-edge-item .fc-edge')
  async function move(end,id,side,action) {
    const before = edges()[0]
    const next = {...before,[end]:id}
    const start = await terminal(end)
    const dest = await port(id,side)
    const fixed = await terminal(end==='from'?'to':'from')
    await drag(page,start,dest,false)
    const line = page.locator('[data-wire-preview=attached]')
    await line.waitFor({state:'attached'})
    const points = await line.evaluate(el => [0,el.getTotalLength()].map(d=>{
      const p = el.getPointAtLength(d).matrixTransform(el.getScreenCTM())
      return {x:p.x,y:p.y}
    }))
    assertNear(points[0],end==='from'?dest:fixed,'preview source')
    assertNear(points[1],end==='to'?dest:fixed,'preview target')
    const [response] = await Promise.all([page.waitForResponse(r=>r.request().postDataJSON()?.action===action),page.mouse.up()])
    await page.locator('[data-layout-revision="'+data.layout.revision+'"]').waitFor()
    const sent = response.request().postDataJSON()
    if (action==='editDiagram') assert.deepEqual(sent.operations,[{op:'updateEdge',edge:before,replacement:next}])
    else assert.equal(sent.operation,'connect')
    assert.equal(sent.connection[end+'Side'],side)
    assert.deepEqual(edges(),[next])
    await assertWireEndpoints(actual,node(next.from),node(next.to),sent.connection)
    assertNear(await terminal(end),await port(id,side),'saved handle')
  }
  assertNear(await terminal('from'),await port('a','bottom'),'initial source')
  assertNear(await terminal('to'),await port('b','top'),'initial target')
  await move('from','a','left','updateLayout')
  await move('to','b','left','updateLayout')
  assert.equal(edits().length,0)
  assert.equal(data.revision,2)
  await move('to','d','top','editDiagram')
  await move('from','c','bottom','editDiagram')
  assert.equal(operations.length,2)
  assert.equal(edits().length,2)
  assert.deepEqual(edits().map(r=>[r.expectedRevision,r.expectedLayoutRevision]),[[2,2],[3,3]])
  assert.deepEqual(edges(),[{from:'c',to:'d',kind:'exception',label:'缺件'}])
  assert.equal(await composer.inputValue(),'未发送的草稿')
  assert.ok(!requests.some(r=>r.action==='send'))
  await page.reload()
  await page.locator('[data-layout-revision="4"]').waitFor()
  await assertWireEndpoints(actual,node('c'),node('d'),{fromSide:'bottom',toSide:'top'})
})

test('endpoint Escape, blank drops, fixed-end drops, no-ops and duplicates leave the original edges intact', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const example = endpointExample()
  const original = example.graph.edges[0]
  example.graph.edges.push({...original,to:'d'}, {...original,label:'破损'})
  const {page,requests,operations} = await openWorkspace(t,example)
  const h = page.locator('[data-flow-endpoint=to]')
  const port = async (id,side) => sideCenters(await page.locator('[data-flow-node-select="'+id+'"]').boundingBox())[side]
  await page.locator('[data-flow-edge="0"]').click()
  const from = await center(h)
  const empty = await center(page.locator('[data-flow-art]'))
  await drag(page,from,await port('c','right'),false)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await drag(page,from,empty)
  await drag(page,from,await port('a','top'))
  await drag(page,from,await port('b',await h.getAttribute('data-side')))
  await drag(page,from,await port('d','right'))
  await page.getByText(/已有相同方向/).waitFor()
  await page.getByRole('button',{name:'知道了'}).click()
  assert.equal(await page.locator('[data-wire-preview]').count(),0)
  assert.equal(operations.length,0)
  assert.equal(requests.filter(r=>['send','editDiagram'].includes(r.action)).length,0)
  await page.locator('[data-flow-edge="2"]').click()
  const side = await h.getAttribute('data-side')==='right'?'left':'right'
  await layoutRequest(page,()=>h.press(side==='right'?'ArrowRight':'ArrowLeft'))
  assert.equal(operations.length,1)
  assert.equal(operations[0].connection.label,'破损')
  assert.equal(operations[0].connection.toSide,side)
  assert.equal(await page.locator('[data-canvas-action=parallel]').count(),0)
})

test('an endpoint drag near the viewport edge scrolls just the canvas and stops on cancel', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const example = endpointExample()
  example.positions.d.y = 1300
  const {page, requests} = await openWorkspace(t,example)
  await page.locator('[data-flow-edge="0"]').click()
  const stage = page.locator('[data-flow-canvas] .sfa-stage')
  const box = await stage.boundingBox()
  const start = await center(page.locator('[data-flow-endpoint=to]'))
  await drag(page,start,{x:box.x+box.width/2,y:box.y+box.height-10},false)
  await page.waitForFunction(()=>document.querySelector('[data-flow-canvas] .sfa-stage').scrollTop>80)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  const [before,after,host] = await stage.evaluate(async view=>{
    const before = view.scrollTop
    for (let i=0;i<4;i++) await new Promise(requestAnimationFrame)
    return [before,view.scrollTop,window.scrollY]
  })
  assert.equal(host,0)
  assert.equal(before,after)
  assert.equal(await page.locator('[data-flow-endpoint]').count(),2)
  assert.ok(!requests.some(r=>['editDiagram','send','updateLayout'].includes(r.action)))
})

test('the selected edge exposes add, edit and clear text, keeping the actual edge selected during a rewire', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const example = endpointExample()
  example.graph.edges[0].label = ''
  const {page,requests,copies,responseControls} = await openWorkspace(t,example)
  const button = name => page.getByRole('button',{name,exact:true})
  const field = page.locator('[data-inline-edit="edge:0"] textarea')
  const target = page.locator('[data-flow-endpoint=to]')
  const edge = () => copies.get('root').graph.edges[0]
  responseControls.edit = (payload,session) => {
    session.graph = applyOperations(session.graph,payload.operations)
    if (payload.connection) session.layout = {...session.layout,connections:[payload.connection],revision:session.layout.revision+1}
    session.revision++
    return { session }
  }
  await button('投屏模式').click()
  await button('全屏').click()
  await page.locator('[data-flow-edge="0"]').click()
  await button('添加文字').click()
  assert.equal(await field.inputValue(),'')
  assert.equal(await target.count(),0)
  await field.fill('未通过')
  await button('保存').click()
  await button('编辑文字').waitFor()
  assert.equal(edge().label,'未通过')
  const to = sideCenters(await page.locator('[data-flow-node-select=d]').boundingBox()).top
  await drag(page,await center(target),to)
  await page.locator('[data-revision="4"]').waitFor()
  await button('编辑文字').click()
  assert.equal(await field.inputValue(),'未通过')
  await field.fill('取消这个改动')
  await field.press('Escape')
  await button('编辑文字').click()
  assert.equal(await field.inputValue(),'未通过')
  await field.fill('未通过，补正后复核')
  await field.press('Enter')
  await page.locator('[data-revision="5"]').waitFor()
  assert.deepEqual(edge(),{from:'a',to:'d',kind:'exception',label:'未通过，补正后复核'})
  await page.locator('[data-flow-edge="0"]').dblclick()
  await field.fill('')
  await field.press('Enter')
  await button('添加文字').waitFor()
  assert.deepEqual(edge(),{from:'a',to:'d',kind:'exception',label:''})
  assert.equal(requests.filter(r=>r.action==='editDiagram').length,4)
  assert.ok(!requests.some(r=>r.action==='send'))
})

test('every rectangle and diamond exposes four reachable ports at the drawn midpoints and tips', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, copies, requests } = await openWorkspace(t)
  const nodes = copies.get('root').graph.nodes
  assert.ok(nodes.some(n => n.kind === 'decision'))
  for (const { id } of nodes) {
    const node = page.locator('[data-flow-node-select="' + id + '"]')
    await node.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'center' }))
    await node.hover()
    const ports = page.locator('button[data-node-port="' + id + '"]')
    await ports.first().waitFor()
    // A diamond's painted miter extends past its tip. Measure the path itself.
    const outline = await page.locator('.fc-node[data-node-id="' + id + '"] > :first-child').evaluate(el => {
      const box = el.getBBox(), transform = el.getScreenCTM()
      const a = new DOMPoint(box.x, box.y).matrixTransform(transform)
      const b = new DOMPoint(box.x + box.width, box.y + box.height).matrixTransform(transform)
      return { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y }
    })
    const expected = sideCenters(outline)
    const actual = await ports.evaluateAll(buttons => buttons.map(button => {
      const box = button.getBoundingClientRect()
      const x = box.left + box.width / 2, y = box.top + box.height / 2
      return { side: button.dataset.port, x, y, reachable: document.elementFromPoint(x, y)?.closest('button') === button }
    }))
    assert.deepEqual(actual.map(b => b.side).sort(), Object.keys(expected).sort(), id)
    for (const port of actual) {
      assertNear(port, expected[port.side], id + ' ' + port.side)
      assert.ok(port.reachable, id + ' ' + port.side)
    }
  }
  assert.ok(!requests.some(r => ['send', 'editDiagram', 'updateLayout'].includes(r.action)))
})

test('a wire from a diamond snaps to a rectangle, cancels on Escape and commits both chosen sides once', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, requests, responseControls, copies, operations } = await openWorkspace(t)
  const edits = () => requests.filter(r => r.action === 'editDiagram')
  const composer = page.locator('[data-flow-composer]')
  await composer.fill('待核对流程')
  const edge = { from: 'availability', to: 'stocktake', kind: 'normal', label: '' }
  const link = { ...edge, fromSide: 'left', toSide: 'right' }
  responseControls.edit = (payload, session) => {
    session.graph = applyOperations(session.graph, payload.operations)
    session.revision++
    session.layout = { ...session.layout, connections: [payload.connection], revision: session.layout.revision + 1, canUndo: true }
    return { session }
  }
  await layoutRequest(page, () => page.locator('[data-flow-node-select=replenish]').press('ArrowRight'))
  await page.locator('[data-flow-layout-undo]:enabled').waitFor()
  const source = page.locator('[data-flow-node-select=availability]')
  const target = page.locator('[data-flow-node-select=stocktake]')
  const preview = page.locator('[data-wire-preview]')
  async function draw() {
    await source.hover()
    const from = await center(page.locator('button[data-node-port=availability][data-port=left]'))
    const to = sideCenters(await target.boundingBox()).right
    await drag(page, from, { x: from.x - 65, y: from.y + 60 }, false)
    await page.locator('[data-wire-preview=free]').waitFor({ state: 'attached' })
    await page.mouse.move(to.x + 7, to.y, { steps: 8 })
    await page.locator('[data-wire-preview=attached]').waitFor({ state: 'attached' })
    const end = await preview.evaluate(el => {
      const point = el.getPointAtLength(el.getTotalLength()).matrixTransform(el.getScreenCTM())
      return { x: point.x, y: point.y }
    })
    assertNear(end, to, 'preview')
    assert.equal(edits().length, 0)
  }
  await draw()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await preview.waitFor({ state: 'detached' })
  assert.equal(edits().length, 0)
  await draw()
  await page.mouse.up()
  const path = page.locator('[data-from=availability][data-to=stocktake] .fc-edge')
  await path.waitFor({ state: 'attached' })
  assert.equal(await preview.count(), 0)
  assert.equal(edits().length, 1)
  const [request] = edits()
  assert.deepEqual(request.operations, [{ op: 'addEdge', edge }])
  assert.deepEqual(request.connection, link)
  assert.equal(request.expectedLayoutRevision, 1)
  assert.equal(request.expectedRevision, 2)
  assert.equal(request.sessionId, 'root')
  assert.deepEqual(copies.get('root').graph.edges.at(-1), edge)
  await assertWireEndpoints(path, source, target, link)
  assert.equal(operations.length, 1)
  assert.equal(await page.locator('dialog[open],[data-inline-edit]').count(), 0)
  assert.equal(await composer.inputValue(), '待核对流程')
  assert.equal(requests.some(r => r.action === 'send'), false)
})

test('rewiring an existing condition changes only its layout and undo restores its route', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, requests, copies, operations } = await openWorkspace(t)
  const original = structuredClone(copies.get('root').graph)
  const source = page.locator('[data-flow-node-select=availability]')
  const target = page.locator('[data-flow-node-select=replenish]')
  const path = page.locator('[data-from=availability][data-to=replenish] .fc-edge')
  const before = await path.getAttribute('d')
  const link = { from: 'availability', to: 'replenish', label: '不足', kind: 'exception', fromSide: 'left', toSide: 'right' }
  await source.hover()
  const from = await center(page.locator('[data-node-port=availability][data-port=left]'))
  const to = sideCenters(await target.boundingBox()).right
  await layoutRequest(page, () => drag(page, from, to))
  const undo = page.locator('[data-flow-layout-undo]')
  await page.locator('[data-flow-layout-undo]:enabled').waitFor()
  assert.deepEqual(operations[0].connection, link)
  assert.equal(operations[0].expectedLayoutRevision, 0)
  assert.notEqual(await path.getAttribute('d'), before)
  await assertWireEndpoints(path, source, target, link)
  assert.ok(await page.locator('[data-flow-layout-reset]').isEnabled())
  await layoutRequest(page, () => undo.click())
  await page.locator('[data-flow-canvas][data-layout-busy=false]').waitFor()
  assert.equal(await path.getAttribute('d'), before)
  assert.deepEqual(operations.map(r => r.operation), ['connect', 'undo'])
  assert.deepEqual(copies.get('root').graph, original)
  assert.ok(!requests.some(r => ['send', 'editDiagram'].includes(r.action)))
})

test('fullscreen follows subflows and saves exactly one requested drag in the parent diagram', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, operations } = await openWorkspace(t)
  const button = name => page.getByRole('button', { name, exact:true })
  const draft = page.locator('[data-flow-composer]')
  await draft.fill('保留主流程的草稿')
  await button('全屏').click()
  await button('退出全屏').waitFor()
  await page.locator('.sfa-art [data-flow-node-open=replenish]').click()
  await page.locator('[data-session-id=child] .fc-node').first().waitFor()
  assert.ok(await button('退出全屏').isVisible())
  await button('返回上一级').click()
  const node = page.locator('[data-session-id=root] [data-flow-node-select=replenish]')
  await node.waitFor()
  await node.scrollIntoViewIfNeeded()
  const from = await center(node)
  const end = { x:from.x + 74, y:from.y - 12 }
  const result = await layoutRequest(page, () => withoutSnapping(page, () => drag(page, from, end)))
  assert.ok(result.ok())
  await page.locator('[data-flow-layout-undo]:enabled').waitFor()
  assert.ok(Math.abs((await center(node)).x - end.x) < 2)
  await button('退出全屏').click()
  await draft.waitFor()
  assert.equal(await draft.inputValue(),'保留主流程的草稿')
  assert.deepEqual(operations.map(x=>[x.nodeId,x.sessionId]),[['replenish','root']])
  assert.ok(Math.abs((await center(node)).x - (await center(page.locator('[data-node-id=replenish] rect'))).x) < 1)
})

test('glacier projection preserves zoom and hit targets during a drag and never writes back display units', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const { page, operations, requests } = await openWorkspace(t)
  const root = page.locator('[data-scene-flow-agent]')
  const node = root.locator('[data-flow-node-select=replenish]')
  const shape = root.locator('[data-node-id=replenish] rect')
  const zoom = root.locator('.sfa-zoom-value')
  const baseline = await zoom.innerText()
  const daily = await shape.boundingBox()
  const project = root.locator('[data-dsh-mode-option=project]')
  assert.equal(await root.getAttribute('data-dsh-theme'), 'glacier')
  await project.click()
  assert.equal(await zoom.innerText(), baseline)
  const ratio = (await shape.boundingBox()).width / daily.width
  assert.ok(Math.abs(ratio - 22/17) < .01)
  await node.scrollIntoViewIfNeeded()
  const from = await center(node)
  const to = { x: from.x + 80 * ratio, y: from.y }
  await withoutSnapping(page, async () => {
    await drag(page, from, to, false)
    const preview = await center(shape)
    assert.ok(Math.abs(preview.x - to.x) < 2, JSON.stringify({ from, to, preview, button: await center(node),
      transform: await shape.evaluate(s=>s.parentElement.getAttribute('transform')) }))
    assert.ok(Math.abs((await center(node)).x - to.x) < 2)
    assert.ok((await layoutRequest(page, () => page.mouse.up())).ok())
  })
  await page.locator('[data-flow-layout-undo]:enabled').waitFor()
  assert.equal(operations.length, 1)
  const saved = operations[0].position
  await root.locator('[data-dsh-mode-option=daily]').click()
  const position = await shape.evaluate(s => s.x.baseVal.value + s.width.baseVal.value / 2)
  assert.ok(Math.abs(position - saved.x) < 1)
  assert.ok(Math.abs((await center(node)).x - (await center(shape)).x) < 1)
  assert.equal(requests.filter(r => r.action === 'updateLayout').length, 1)
  assert.ok(!requests.some(r => ['send','setModel'].includes(r.action)))
})

test('real React mouse drag saves once, remains aligned, and supports undo and reset', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async (t) => {
  const { page, operations } = await openWorkspace(t)
  const undo = page.locator('[data-flow-layout-undo]')
  const reset = page.locator('[data-flow-layout-reset]')
  const node = page.locator('[data-flow-node-select=replenish]')
  const icon = page.locator('.sfa-art [data-flow-node-info=replenish]')
  const edge = page.locator('[data-from=replenish][data-to=stocktake] .fc-edge').first()
  const beforePath = await edge.getAttribute('d')
  assert.equal(await page.locator('[data-flow-layout-toggle]').count(), 0)
  assert.equal(await undo.getAttribute('aria-label'), '撤销')
  assert.equal(await reset.getAttribute('aria-label'), '恢复自动排版')
  assert.ok(await undo.isDisabled())
  assert.ok(await reset.isDisabled())
  await icon.click()
  assert.equal(await page.locator('[data-flow-note-text=replenish]').textContent(), '单独说明')
  await page.getByRole('button', { name: '关闭说明' }).click()
  assert.equal(await page.locator('[data-flow-note-card]').count(), 0)
  await node.scrollIntoViewIfNeeded()
  const beforeFit = await center(node)
  await page.getByRole('button', { name: '适应宽度' }).click()
  assert.ok(Math.abs((await center(node)).y - beforeFit.y) < 2, 'fit width should keep the current vertical position when the scale stays the same')
  await node.scrollIntoViewIfNeeded()
  const from = await center(node)
  const to = { x: from.x + 102, y: from.y - 24 }
  await node.click()
  assert.equal(operations.length, 0)
  await drag(page, from, to, false)
  assert.equal(operations.length, 0)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.equal(operations.length, 0)
  assert.ok(Math.abs((await center(node)).x - from.x) < 2)
  const response = await layoutRequest(page, () => withoutSnapping(page, async () => {
    await drag(page, from, to, false)
    assert.equal(operations.length, 0)
    assert.ok(Math.abs((await center(node)).x - to.x) < 2)
    assert.notEqual(await edge.getAttribute('d'), beforePath, 'the preview reroutes before saving')
    await page.mouse.up()
  }))
  assert.ok(response.ok())
  await page.waitForFunction(({ original }) => document.querySelector('[data-from=replenish][data-to=stocktake] .fc-edge').getAttribute('d') !== original,
    { original: beforePath })
  assert.equal(operations.length, 1)
  assert.deepEqual({ ...operations[0], requestId: 'id', position: 'position' },
    { action: 'updateLayout', operation: 'move', requestId: 'id', nodeId: 'replenish', sessionId: 'root',
      expectedRevision: 2, expectedLayoutRevision: 0, position: 'position' })
  assert.ok(Math.abs((await center(node)).x - to.x) < 2)
  assert.ok(Math.abs((await center(node)).y - to.y) < 2)
  assert.ok(await undo.isEnabled())
  assert.ok(await reset.isEnabled())
  assert.ok(await icon.isEnabled())
  const stage = page.getByRole('region', { name: '流程图画布' })
  await stage.evaluate((element) => {
    element.scrollLeft = element.scrollWidth
    element.scrollTop = element.scrollHeight
  })
  await layoutRequest(page, () => reset.click())
  await page.waitForFunction(({ original }) => document.querySelector('[data-from=replenish][data-to=stocktake] .fc-edge').getAttribute('d') === original,
    { original: beforePath })
  const start = await center(page.locator('[data-flow-node-select=start]'))
  const viewport = await stage.boundingBox()
  assert.ok(start.x >= viewport.x && start.x < viewport.x + viewport.width
    && start.y >= viewport.y && start.y < viewport.y + viewport.height, 'reset brings the automatic graph into view')
  await layoutRequest(page, () => undo.click())
  await page.waitForFunction(({ original }) => document.querySelector('[data-from=replenish][data-to=stocktake] .fc-edge').getAttribute('d') !== original,
    { original: beforePath })
  assert.deepEqual(operations.map(({ operation }) => operation), ['move', 'reset', 'undo'])
})

test('a narrow window keeps the preview under the mouse while scrolling and refuses occupied drops', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async (t) => {
  const { page, operations } = await openWorkspace(t)
  await page.setViewportSize({ width: 625, height: 800 })
  const stage = page.getByRole('region', { name: '流程图画布' })
  const node = page.locator('[data-flow-node-select=replenish]')
  const target = page.locator('[data-flow-node-select=reserve]')
  await node.scrollIntoViewIfNeeded()
  let from = await center(node)
  await drag(page, from, await center(target))
  await page.getByRole('alert').filter({ hasText: '该处无法放置' }).waitFor()
  assert.equal(operations.length, 0)
  assert.ok(Math.abs((await center(node)).x - from.x) < 2)
  // The shorter public fixture can initially fit above the fold.
  await node.evaluate(el => el.scrollIntoView({block:'center',inline:'nearest'}))
  from = await center(node)
  const stageBounds = await stage.boundingBox()
  const point = { x: Math.min(from.x + 35, stageBounds.x + stageBounds.width - 18), y: from.y + 23 }
  await withoutSnapping(page, async () => {
    await drag(page, from, point, false)
    const beforeScroll = await stage.evaluate((element) => element.scrollTop)
    await page.mouse.wheel(0, -52)
    await page.waitForFunction((before) => document.querySelector('.sfa-stage').scrollTop < before, beforeScroll)
    assert.ok(Math.abs((await center(node)).y - point.y) < 2)
    assert.equal(await node.getAttribute('data-layout-drag'), 'moving')
    const saved = await layoutRequest(page, () => page.mouse.up())
    assert.ok(saved.ok())
  })
  await page.locator('[data-flow-layout-undo]:enabled').waitFor()
  assert.ok(Math.abs((await center(node)).x - point.x) < 2)
  assert.ok(Math.abs((await center(node)).y - point.y) < 2)
  assert.equal(operations.length, 1)
})

test('old-layer requests finish on their source and failed moves retry the original request ID', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async (t) => {
  const { page, copies, operations, responseControls } = await openWorkspace(t)
  const layoutStatus = page.locator('[data-flow-layout-status]')
  const node = page.locator('[data-flow-node-select=replenish]')
  const childEntrance = page.locator('.sfa-art [data-flow-node-open=replenish]')
  const completed = Promise.withResolvers()
  responseControls.beforeLayout = ({ sessionId }) => sessionId === 'root' ? completed.promise : undefined
  await node.scrollIntoViewIfNeeded()
  const from = await center(node)
  const rootDrop = layoutRequest(page, () => withoutSnapping(page, () => drag(page, from, { x: from.x + 80, y: from.y - 20 })))
  await page.locator('[data-flow-canvas][data-layout-busy=true]').waitFor()
  await childEntrance.click()
  await page.locator('[data-session-id=child] .fc-node').first().waitFor()
  assert.ok(await page.locator('[data-flow-layout-undo]').isDisabled())
  completed.resolve()
  assert.ok((await rootDrop).ok())
  assert.equal(await page.locator('[data-session-id=child]').count(), 1)
  assert.deepEqual(copies.get('child').layout.positions, {})
  assert.ok(copies.get('root').layout.positions.replenish)

  await node.scrollIntoViewIfNeeded()
  const childFrom = await center(node)
  const childTo = { x: childFrom.x - 140, y: childFrom.y }
  responseControls.fail = { status: 503, code: 'service-unavailable' }
  const failed = await layoutRequest(page, () => withoutSnapping(page, () => drag(page, childFrom, childTo)))
  assert.equal(failed.status(), 503)
  const retry = page.locator('[data-flow-layout-retry]')
  await retry.waitFor()
  const button = name => page.getByRole('button', { name, exact: true })
  await button('导出').click()
  assert.ok(await button('draw.io（可编辑）').isDisabled())
  await page.getByText('请先在画布中确认布局，再导出流程图。').waitFor()
  await button('关闭').click()
  assert.ok(Math.abs((await center(node)).x - childFrom.x) < 2)
  delete responseControls.fail
  const retried = await layoutRequest(page, () => retry.click())
  assert.ok(retried.ok())
  await page.locator('[data-flow-layout-undo]:enabled').waitFor()
  assert.deepEqual(operations.at(-1), operations.at(-2))
  assert.equal(operations.at(-1).sessionId, 'child')
  assert.ok(copies.get('child').layout.positions.replenish.x < 0)
  assert.ok(Math.abs((await center(node)).x - childTo.x) < 2)

  await page.locator('[data-flow-subflow-back]').click()
  await page.locator('[data-session-id=root] .fc-node').first().waitFor()
  assert.ok(await page.locator('[data-flow-layout-undo]').isEnabled())
  assert.ok(Math.abs((await center(node)).x - (from.x + 80)) < 2)

  copies.get('root').layout = { positions: { replenish: { x: 426, y: 416 } }, revision: 4, canUndo: true }
  copies.get('root').updatedAt += 1
  responseControls.fail = { status: 409, code: 'LAYOUT_REVISION_CHANGED' }
  const stale = await layoutRequest(page, () => page.locator('[data-flow-layout-reset]').click())
  assert.equal(stale.status(), 409)
  await layoutStatus.filter({ hasText: '请在最新布局上重试' }).waitFor()
  delete responseControls.fail
  const reset = await layoutRequest(page, () => page.locator('[data-flow-layout-reset]').click())
  assert.ok(reset.ok())
  assert.equal(operations.at(-1).expectedLayoutRevision, 4)
})

test('inline controls keep node, edge, title and delete operations without a modal or model call', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async t => {
  const {page, copies, requests, responseControls} = await openWorkspace(t)
  await page.setViewportSize({width:1000,height:820})
  const source = copies.get('root')
  responseControls.edit = (payload, session) => {
    session.graph = applyOperations(session.graph,payload.operations)
    session.revision++
    return {session}
  }
  const btn = name => page.getByRole('button',{name,exact:true})
  const event = async action=>{
    const r=source.revision
    await action()
    await page.locator('[data-revision="'+(r+1)+'"]').waitFor()
    await page.locator('[data-canvas-action]').waitFor({state:'hidden'})
    assert.equal(await page.locator('dialog[open]').count(),0)
  }
  const field = name=>page.getByLabel(name,{exact:true})
  await btn('修改流程图标题').click()
  await field('流程图标题').fill('分支交接')
  await event(()=>btn('保存').click())
  assert.equal(source.graph.title,'分支交接')
  const node=page.locator('[data-flow-node-select=replenish]')
  await node.click()
  await event(()=>field('节点类型').selectOption('decision'))
  assert.equal(await node.getAttribute('data-shape'),'diamond')
  await btn('新增连线').click()
  await field('终点').selectOption('start')
  await field('连线类型').selectOption('return')
  await field('条件文字').fill('原路退回')
  await event(()=>btn('建立连线').click())
  const edge=source.graph.edges.length-1
  const label=page.locator('[data-flow-edge="'+edge+'"]')
  assert.deepEqual(source.graph.edges[edge],{from:'replenish',to:'start',kind:'return',label:'原路退回'})
  await label.click()
  await btn('修改连线').click()
  await field('终点').selectOption('intake')
  await field('条件文字').fill('重新提交')
  await event(()=>btn('保存连线').click())
  assert.equal(source.graph.edges[edge].label,'重新提交')
  assert.equal(source.graph.edges[edge].to,'intake')
  await label.click()
  await btn('删除连线').click()
  await btn('取消').click()
  assert.equal(source.graph.edges.length,edge+1)
  await btn('删除连线').click()
  await event(()=>btn('确认删除').click())
  assert.equal(source.graph.edges.length,edge)
  await node.click()
  await btn('删除节点').click()
  await page.getByText(/子流程将一并归档/).waitFor()
  await btn('取消').click()
  assert.ok(await node.isVisible())
  await btn('删除节点').click()
  await event(()=>btn('确认删除').click())
  assert.ok(!source.graph.nodes.some(n=>n.id==='replenish'))
  assert.equal(requests.filter(r=>r.action==='editDiagram').length,6)
  assert.ok(!requests.some(r=>r.action==='send'))
})
