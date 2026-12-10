import packageInfo from './package.json' with { type: 'json' }
import { AgentError, HarnessModel } from './server/model.mjs'
import { FlowAgentService } from './server/service.mjs'
import { MAX_REQUEST_BYTES } from './server/speech.mjs'
import { resolveDataDirectory } from './server/store.mjs'

export const name = 'scene-flow-agent'
export const inject = ['llm', 'connection']

async function requestBody(request) {
  const contentLength = Number(request.headers.get('content-length'))
  const oversized = () => new AgentError('请求内容过大，请分段发送。', 413, 'REQUEST_TOO_LARGE')
  if (contentLength > MAX_REQUEST_BYTES) throw oversized()
  const text = await request.text()
  if (Buffer.byteLength(text) > MAX_REQUEST_BYTES) throw oversized()
  let body
  try {
    body = JSON.parse(text)
  } catch {
    throw new AgentError('请求 JSON 无效。', 400, 'INVALID_JSON')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.action !== 'string') {
    throw new AgentError('请求需要提供操作名称。', 400, 'INVALID_REQUEST')
  }
  return body
}

export function apply(ctx, config = {}) {
  let startupError
  let service
  try {
    service = new FlowAgentService({
      dataDir: resolveDataDirectory(config.dataDir),
      model: new HarnessModel(ctx.llm),
      getSpeech: () => ctx.get('speechToText'),
      pluginVersion: packageInfo.version,
    })
  } catch (error) {
    startupError = error
  }
  ctx.connection.fetch.register({
    path: '/api/scene-flow-agent/request',
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(request) {
      const headers = { 'cache-control': 'no-store' }
      try {
        const body = await requestBody(request)
        if (startupError) throw startupError
        return Response.json(await service.request(body, request.signal), { headers })
      } catch (error) {
        const failure = error instanceof AgentError
          ? error : new AgentError('流程梳理智能体暂时不可用。', 500, 'INTERNAL_ERROR')
        return Response.json({ error: failure.message, code: failure.code }, { status: failure.status, headers })
      }
    },
  })
  ctx.effect(() => () => service?.close())
}
