import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import packageInfo from '../agent-plugin/package.json' with { type: 'json' }

test('the packaged client installs the independent native sidebar and main page', async () => {
  const entry = new URL('../agent-plugin/client.js', import.meta.url)
  const script = await readFile(entry, 'utf8').catch(() => '')
  let loaded
  vm.runInNewContext(script, { window: { __ModuleLoader__: { load(bundle) { loaded = bundle } } } })
  assert.equal(loaded?.id, '@colinap/dsh-scene-flow-agent')
  const plugin = loaded.factory((name) => {
    assert.equal(name, 'react')
    return { createElement() {} }
  })
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'layout'])
  const registrations = new Map()
  plugin.apply({
    slots: {
      inject: (slot, install) => { assert.ok(['main', 'sidebar.panellist'].includes(slot)); install() },
      register: (options, component) => registrations.set(options.name, { options, component }),
    },
  })
  assert.equal(registrations.size, 2)
  assert.equal(registrations.get('main').options.key, 'scene-flow-agent')
  assert.equal(typeof registrations.get('main').component, 'function')
  assert.equal(registrations.get('sidebar.panellist').options.id, 'scene-flow-agent')
  assert.equal(registrations.get('sidebar.panellist').options.label(), '流程梳理智能体')
})

test('the native API preserves UTF-8 input and classifies network and service responses', async () => {
  const module = await import('../agent-plugin/client/api.mjs').catch(() => null)
  assert.ok(module?.createApi, 'independent API client should exist')
  const fields = { sessionId: 'a', requestId: 'r', text: '  原始输入\n补正🧪  ' }
  const api = module.createApi(async (path, options) => {
    assert.equal(path, 'api/scene-flow-agent/request')
    assert.equal(options.credentials, 'include')
    assert.deepEqual(JSON.parse(options.body), { action: 'send', ...fields })
    return new Response(JSON.stringify({ session: { id: 'a' } }))
  })
  assert.equal((await api.request('send', fields)).session.id, 'a')
  const failed = module.createApi(async () => { throw new Error('socket disconnected') })
  await assert.rejects(() => failed.request('send', fields), { code: 'network', status: 0 })
  assert.equal(failed.events[0]?.action, 'send')
  assert.equal(JSON.stringify(failed.events).includes(fields.text), false)
  const rejected = module.createApi(async () => new Response(JSON.stringify({ code: 'session_busy', error: '请等待' }), { status: 409 }))
  await assert.rejects(() => rejected.request('send', fields), { code: 'session_busy', status: 409, message: '请等待' })
})

test('recovery consults the authoritative turn and submits the same id and original text only when missing', async () => {
  const module = await import('../agent-plugin/client/api.mjs').catch(() => null)
  assert.ok(module?.recoverSend, 'independent send recovery should exist')
  const transaction = { requestId: 'stable', text: ' 原话 \n' }
  const calls = []
  const request = async (action, fields) => {
    calls.push([action, fields])
    return { session: { id: 'original', turns: [] } }
  }
  await module.recoverSend(request, 'original', transaction)
  assert.deepEqual(calls, [['getSession', { sessionId: 'original' }], ['send', { sessionId: 'original', ...transaction }]])
  const completed = { id: 'original', turns: [{ id: 'stable', status: 'completed' }] }
  const result = await module.recoverSend(async (action) => {
    assert.equal(action, 'getSession')
    return { session: completed }
  }, 'original', transaction)
  assert.equal(result.session, completed)
})

test('recordings use the installed host’s canonical mono 16 kHz PCM16 WAV format', async () => {
  const module = await import('../agent-plugin/client/audio.mjs').catch(() => null)
  assert.ok(module?.encodeWave, 'canonical encoder should exist')
  const bytes = module.encodeWave(new Float32Array([-2, -0.5, 0, 0.5, 2]))
  const view = new DataView(bytes.buffer)
  assert.equal(Buffer.from(bytes.slice(0, 4)).toString(), 'RIFF')
  assert.equal(view.getUint16(20, true), 1)
  assert.equal(view.getUint16(22, true), 1)
  assert.equal(view.getUint32(24, true), 16000)
  assert.equal(view.getUint16(34, true), 16)
  assert.equal(view.getUint32(40, true), 10)
  assert.deepEqual(Array.from({ length: 5 }, (_, i) => view.getInt16(44 + 2 * i, true)), [-32768, -16384, 0, 16384, 32767])
  assert.equal(module.audioBase64(bytes), Buffer.from(bytes).toString('base64'))
})

test('a diagnostic download after reconnection includes the earlier client failure and excludes the original input', async () => {
  const { createApi, diagnosticReport } = await import('../agent-plugin/client/api.mjs')
  assert.equal(typeof diagnosticReport, 'function')
  let connected = false
  const api = createApi(async () => {
    if (!connected) throw new Error('network down')
    return Response.json({ filename: '诊断.json', mime: 'application/json', content: JSON.stringify({
      pluginVersion: packageInfo.version, service: { sessions: 'ready' }, turns: [{ number: 1, model: { durationMs: 35 } }],
    }) })
  })
  await assert.rejects(() => api.request('send', { text: '原始业务文本 AX792' }), { code: 'network' })
  const offline = diagnosticReport(api, undefined, {})
  assert.equal(offline.scope, 'client-only')
  assert.equal(offline.client.events[0].code, 'network')
  connected = true
  const exported = await api.request('exportLog', { sessionId: 'restored', kind: 'diagnostics' })
  const merged = diagnosticReport(api, { id: 'restored', revision: 1 }, {}, undefined, exported.content)
  assert.equal(merged.scope, 'service-and-client')
  assert.equal(merged.service.sessions, 'ready')
  assert.equal(merged.turns[0].model.durationMs, 35)
  assert.equal(merged.client.version, packageInfo.version)
  assert.equal(merged.client.events[0].action, 'send')
  assert.equal(merged.client.events[0].status, 0)
  assert.ok(merged.client.events[0].durationMs >= 0)
  assert.equal(JSON.stringify(merged).includes('AX792'), false)
})

test('a new epoch-timestamped session preserves the earlier session for switching back', async () => {
  const { mergeSessionSummary } = await import('../agent-plugin/client/ui.mjs')
  assert.equal(typeof mergeSessionSummary, 'function')
  const earlier = { id: 'earlier', title: '已梳理', updatedAt: 1785921032231, revision: 3 }
  const later = { id: 'later', title: '新建会话', updatedAt: 1785921032245, revision: 0 }
  const first = mergeSessionSummary([], earlier)
  const second = mergeSessionSummary(first, later)
  const afterBack = mergeSessionSummary(second, earlier)
  assert.deepEqual(afterBack.map(({ id }) => id), ['later', 'earlier'])
  assert.equal(afterBack.find(({ id }) => id === 'earlier').title, '已梳理')
})

test('the 1.4 runtime check accepts only compatible stable Node versions', async () => {
  const {supportsNode,nodeRange} = await import('../agent-plugin/scripts/runtime.mjs')
  assert.equal(packageInfo.engines.node,nodeRange)
  for (const v of ['24.22.3','24.23.0','26.13.1','27.0.0']) assert.equal(supportsNode(v),true,v)
  for (const v of ['22.21.0','24.22.2','24.22.3-beta.1','25.4.0','26.13.0']) assert.equal(supportsNode(v),false,v)
})
