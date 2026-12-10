import { bookmarkGiveaway } from './fixtures/graph-cases.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { keepNewest } from '../agent-plugin/client/ui.mjs'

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

async function openWorkspace(t) {
  const require = createRequire(join(browserDeps, 'package.json'))
  const { build } = require('esbuild')
  const { chromium } = require(playwrightLocation)
  const { outputFiles: [react] } = await build({
    stdin: {
      contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      window.__ModuleLoader__ = {load(bundle) {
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
  const graph = structuredClone(bookmarkGiveaway)
  const baseSession = { id: 'root', rootId: 'root', title: graph.title, revision: 2, updatedAt: 40,
    trail: [{ id: 'root', label: '主流程' }], graph, turns: [], nodeDetails: { replenish: { childId: 'child', note: '单独说明' } },
    layout: { positions: {}, revision: 0, canUndo: false } }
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
        const positions = { ...source.layout.positions }
        if (payload.operation === 'move') positions[payload.nodeId] = payload.position
        if (payload.operation !== 'undo') undo.push(source.layout.positions)
        source.layout = { positions: payload.operation === 'undo' ? undo.pop()
          : payload.operation === 'reset' ? {} : positions, revision: source.layout.revision + 1, canUndo: undo.length > 0 }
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

async function layoutRequest(page, action) {
  const response = page.waitForResponse((candidate) => candidate.request().postDataJSON()?.action === 'updateLayout')
  await action()
  return response
}

test('real React mouse drag saves once, remains aligned, and supports undo and reset', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async (t) => {
  const { page, operations } = await openWorkspace(t)
  const toggle = page.locator('[data-flow-layout-toggle]')
  const undo = page.locator('[data-flow-layout-undo]')
  const reset = page.locator('[data-flow-layout-reset]')
  const node = page.locator('[data-flow-node-select=replenish]')
  const icon = page.locator('.sfa-art [data-flow-node-info=replenish]')
  const edge = page.locator('[data-from=replenish][data-to=stocktake] .fc-edge').first()
  const beforePath = await edge.getAttribute('d')
  assert.equal(await toggle.count(), 1)
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
  assert.equal(await undo.count(), 0)
  assert.equal(await reset.count(), 0)
  await icon.click()
  assert.equal(await page.locator('[data-flow-note-text=replenish]').textContent(), '单独说明')
  await toggle.click()
  assert.equal(await icon.count(), 0)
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
  const response = await layoutRequest(page, async () => {
    await drag(page, from, to, false)
    assert.equal(operations.length, 0)
    assert.ok(Math.abs((await center(node)).x - to.x) < 2)
    assert.equal(await edge.getAttribute('d'), beforePath)
    await page.mouse.up()
  })
  assert.ok(response.ok())
  await page.waitForFunction(({ original }) => document.querySelector('[data-from=replenish][data-to=stocktake] .fc-edge').getAttribute('d') !== original,
    { original: beforePath })
  assert.equal(operations.length, 1)
  assert.deepEqual({ ...operations[0], requestId: 'id', position: 'position' },
    { action: 'updateLayout', operation: 'move', requestId: 'id', nodeId: 'replenish', sessionId: 'root',
      expectedRevision: 2, expectedLayoutRevision: 0, position: 'position' })
  assert.ok(Math.abs((await center(node)).x - to.x) < 2)
  assert.ok(Math.abs((await center(node)).y - to.y) < 2)
  await toggle.click()
  assert.equal(await reset.count(), 0)
  assert.ok(Math.abs((await center(node)).x - to.x) < 2)
  await toggle.click()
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
  const toggle = page.locator('[data-flow-layout-toggle]')
  const stage = page.getByRole('region', { name: '流程图画布' })
  const node = page.locator('[data-flow-node-select=replenish]')
  const target = page.locator('[data-flow-node-select=reserve]')
  await toggle.click()
  await node.scrollIntoViewIfNeeded()
  const from = await center(node)
  await drag(page, from, await center(target))
  await page.getByRole('alert').filter({ hasText: '该处无法放置' }).waitFor()
  assert.equal(operations.length, 0)
  assert.ok(Math.abs((await center(node)).x - from.x) < 2)
  const stageBounds = await stage.boundingBox()
  const point = { x: Math.min(from.x + 35, stageBounds.x + stageBounds.width - 18), y: from.y + 23 }
  const beforeScroll = await stage.evaluate((element) => element.scrollTop)
  await drag(page, from, point, false)
  await page.mouse.wheel(0, -52)
  await page.waitForFunction((before) => document.querySelector('.sfa-stage').scrollTop < before, beforeScroll)
  assert.ok(Math.abs((await center(node)).y - point.y) < 2)
  assert.equal(await node.getAttribute('data-layout-drag'), 'moving')
  const saved = await layoutRequest(page, () => page.mouse.up())
  assert.ok(saved.ok())
  await page.locator('[data-flow-layout-undo]:enabled').waitFor()
  assert.ok(Math.abs((await center(node)).x - point.x) < 2)
  assert.ok(Math.abs((await center(node)).y - point.y) < 2)
  assert.equal(operations.length, 1)
})

test('old-layer requests finish on their source and failed moves retry the original request ID', {
  skip: !(browserDeps && playwrightLocation && browser) && 'requires local React, Playwright and Chromium',
}, async (t) => {
  const { page, copies, operations, responseControls } = await openWorkspace(t)
  const toggle = page.locator('[data-flow-layout-toggle]')
  const layoutStatus = page.locator('[data-flow-layout-status]')
  const node = page.locator('[data-flow-node-select=replenish]')
  const childEntrance = page.locator('.sfa-art [data-flow-node-open=replenish]')
  const completed = Promise.withResolvers()
  responseControls.beforeLayout = ({ sessionId }) => sessionId === 'root' ? completed.promise : undefined
  await toggle.click()
  await node.scrollIntoViewIfNeeded()
  const from = await center(node)
  const rootDrop = layoutRequest(page, () => drag(page, from, { x: from.x + 80, y: from.y - 20 }))
  await layoutStatus.filter({ hasText: '正在保存布局' }).waitFor()
  await toggle.click()
  await childEntrance.click()
  await page.locator('[data-session-id=child] .fc-node').first().waitFor()
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
  completed.resolve()
  assert.ok((await rootDrop).ok())
  assert.equal(await page.locator('[data-session-id=child]').count(), 1)
  assert.deepEqual(copies.get('child').layout.positions, {})
  assert.ok(copies.get('root').layout.positions.replenish)

  await toggle.click()
  await node.scrollIntoViewIfNeeded()
  const childFrom = await center(node)
  const childTo = { x: childFrom.x - 140, y: childFrom.y }
  responseControls.fail = { status: 503, code: 'service-unavailable' }
  const failed = await layoutRequest(page, () => drag(page, childFrom, childTo))
  assert.equal(failed.status(), 503)
  const retry = page.locator('[data-flow-layout-retry]')
  await retry.waitFor()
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
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
  assert.ok(Math.abs((await center(node)).x - (from.x + 80)) < 2)

  await toggle.click()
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
