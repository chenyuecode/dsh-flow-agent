import { bookmarkGiveaway } from './fixtures/graph-cases.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeSessionSummary } from '../agent-plugin/client/ui.mjs'

test('a child result cannot add its session to the root history selector', () => {
  const roots = [{ id: 'root', title: '业务流程', updatedAt: 100 }]
  const child = { id: 'child', rootId: 'root', title: '采购子流程', updatedAt: 200 }
  assert.deepEqual(mergeSessionSummary(roots, child), roots)
})

test('a delayed point-name response only follows the original uninterrupted visit', async () => {
  const { sendNavigationTarget } = await import('../agent-plugin/client/api.mjs')
  const response = { navigateTo: 'child', session: { id: 'child' } }
  const transaction = { requestId: 'request', text: '细化采购' }
  assert.equal(sendNavigationTarget(response, transaction, 'root', 'root', 3, 3), 'child')
  assert.equal(sendNavigationTarget(response, transaction, 'root', 'other', 3, 4), null)
  assert.equal(sendNavigationTarget(response, transaction, 'root', 'root', 3, 5), null)
  assert.equal(sendNavigationTarget(response, { ...transaction, followOnCompletion: false }, 'root', 'root', 5, 5), null)
  assert.equal(sendNavigationTarget({ ...response, navigateTo: 'wrong' }, transaction, 'root', 'root', 3, 3), null)
})

test('resubmission supplies only the original service request fields', async () => {
  const { recoverSend } = await import('../agent-plugin/client/api.mjs')
  const request = async (action, payload) => {
    if (action === 'getSession') return { session: { id: 'root', turns: [] } }
    assert.deepEqual(payload, { sessionId: 'root', requestId: 'request', text: ' 细化采购\n' })
    return { session: { id: 'child', turns: [{ id: 'request', status: 'completed' }] }, navigateTo: 'child' }
  }
  const result = await recoverSend(request, 'root', { requestId: 'request', text: ' 细化采购\n', followOnCompletion: false })
  assert.equal(result.navigateTo, 'child')
})

test('each node, including the endpoint, has a distinct button clear of route and condition geometry', async () => {
  const { renderFlow } = await import('../agent-plugin/client/diagram/flow.mjs')
  const { placeNodeControls } = await import('../agent-plugin/client/node-controls.mjs')
  const graph = structuredClone(bookmarkGiveaway)
  const { geometry } = renderFlow(graph)
  const { controls, extraWidth } = placeNodeControls(geometry, { replenish: { childId: 'child' } }, .84)
  assert.equal(controls.length, 13)
  assert.equal(extraWidth, 0)
  assert.ok(controls.some(({ nodeId, kind }) => nodeId === 'done' && kind === 'note'))
  assert.ok(controls.some(({ nodeId, kind }) => nodeId === 'replenish' && kind === 'child'))
  function overlaps(a, b) {
    return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  }
  for (const [index, box] of controls.entries()) {
    assert.equal(controls.slice(index + 1).some((peer) => overlaps(box, peer)), false)
    for (const { points, label } of geometry.edges) {
      if (label) assert.equal(overlaps(box, label), false)
      for (const [index, a] of points.slice(0, -1).entries()) {
        const b = points[index + 1]
        const corridor = { x: Math.min(a.x, b.x) - 1, y: Math.min(a.y, b.y) - 1,
          w: Math.abs(a.x - b.x) + 2, h: Math.abs(a.y - b.y) + 2 }
        assert.equal(overlaps(box, corridor), false, box.nodeId + ' overlaps a route')
      }
    }
  }
})

test('the note card favors adjacent whitespace and remains within a narrow canvas', async () => {
  const { placeNoteCard } = await import('../agent-plugin/client/node-controls.mjs')
  const trigger = { x: 170, y: 112, w: 22, h: 22 }
  const card = { w: 226, h: 120 }
  const occupied = [{ x: 70, y: 140, w: 100, h: 38 }]
  assert.deepEqual(placeNoteCard(trigger, card, { x: 0, y: 52, w: 500, h: 290 }, occupied),
    { x: 202, y: 106, overlap: false })
  const narrow = placeNoteCard(trigger, card, { x: 0, y: 52, w: 258, h: 270 }, occupied)
  assert.ok(narrow.x >= 8 && narrow.x + card.w <= 250)
  assert.ok(narrow.y >= 60 && narrow.y + card.h <= 314)
})

test('routed turns leave the parent even when a queued parent snapshot arrived first', async () => {
  const { keepNewest } = await import('../agent-plugin/client/ui.mjs')
  const earlier = { id: 'root', revision: 2, updatedAt: 10, turns: [
    { id: 'initial', status: 'completed' }, { id: 'moving', status: 'queued' },
  ] }
  const later = { id: 'root', revision: 2, updatedAt: 11, turns: [{ id: 'initial', status: 'completed' }] }
  assert.equal(keepNewest(earlier, later), later)
  assert.equal(keepNewest(later, earlier), later)
})

test('recovery resends a queued source request and honors the authoritative child destination', async () => {
  const { recoverSend } = await import('../agent-plugin/client/api.mjs')
  const transaction = { requestId: 'moving', text: '细化采购' }
  const request = async (action, payload) => {
    if (action === 'getSession') return { session: { id: 'root', turns: [{ id: 'moving', status: 'queued' }] } }
    assert.deepEqual(payload, { sessionId: 'root', ...transaction })
    return { session: { id: 'child', turns: [{ id: 'moving', sourceId: 'root', status: 'completed' }] }, navigateTo: 'child' }
  }
  assert.equal((await recoverSend(request, 'root', transaction)).navigateTo, 'child')
})

test('recovery can reconcile an archived source and cannot navigate to its archived result', async () => {
  const { recoverSend, sendNavigationTarget } = await import('../agent-plugin/client/api.mjs')
  const transaction = { requestId: 'moving', text: '细化采购' }
  const outcome = { session: { id: 'gone', archived: true }, navigateTo: 'gone' }
  const request = async (action) => {
    if (action === 'getSession') throw Object.assign(new Error(), { code: 'SUBFLOW_ARCHIVED' })
    return outcome
  }
  assert.equal(await recoverSend(request, 'origin', transaction), outcome)
  assert.equal(sendNavigationTarget(outcome, transaction, 'origin', 'origin', 2, 2), null)
})
