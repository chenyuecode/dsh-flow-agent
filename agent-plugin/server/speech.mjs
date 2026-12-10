import { AgentError } from './model.mjs'

const MAX_DURATION_SECONDS = 120
const MAX_AUDIO_BYTES = 4 * 1024 * 1024
export const MAX_REQUEST_BYTES = Math.ceil(MAX_AUDIO_BYTES / 3) * 4 + 32_768

export function speechStatus(service) {
  const limits = { maxDurationSeconds: MAX_DURATION_SECONDS, maxAudioBytes: MAX_AUDIO_BYTES }
  if (typeof service?.resolve !== 'function' || typeof service?.transcribe !== 'function') {
    return { ...limits, available: false, state: 'unavailable' }
  }
  if (typeof service.snapshot !== 'function') return { ...limits, available: true, state: 'ready' }
  try {
    const { selection, providers } = service.snapshot()
    const selected = providers.find(provider => provider.id === selection.providerId)
    const phase = selected?.preparation?.phase
    const ready = !!selected && (phase === undefined || phase === 'ready' || phase === 'standby')
    return { ...limits, available: ready, state: ready ? 'ready' : selected ? 'preparing' : 'unavailable' }
  } catch {
    return { ...limits, available: false, state: 'unavailable' }
  }
}

// DSH speech provider input is a canonical 16 kHz mono PCM16 WAV recording.
// Same byte and header checks as the native speech-to-text wave validator.
function decodeAudio(value) {
  const invalid = () => new AgentError('请输入 16 kHz 单声道 PCM WAV 录音。', 400, 'INVALID_AUDIO')
  if (typeof value !== 'string' || !value.length || value.length % 4 !== 0) throw invalid()
  if (value.length > Math.ceil(MAX_AUDIO_BYTES / 3) * 4) {
    throw new AgentError('录音超过语音输入大小上限，请分段录制。', 413, 'AUDIO_TOO_LONG')
  }
  const data = Buffer.from(value, 'base64')
  if (data.toString('base64') !== value || data.length < 46
    || data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WAVE'
    || data.toString('ascii', 12, 16) !== 'fmt ' || data.readUInt32LE(16) !== 16
    || data.readUInt16LE(20) !== 1 || data.readUInt16LE(22) !== 1
    || data.readUInt32LE(24) !== 16_000 || data.readUInt32LE(28) !== 32_000
    || data.readUInt16LE(32) !== 2 || data.readUInt16LE(34) !== 16
    || data.toString('ascii', 36, 40) !== 'data' || data.readUInt32LE(4) !== data.length - 8
    || data.readUInt32LE(40) !== data.length - 44 || (data.length - 44) % 2 !== 0) throw invalid()
  if (data.length > MAX_AUDIO_BYTES || data.length - 44 > MAX_DURATION_SECONDS * 32_000) {
    throw new AgentError('录音超过 120 秒或大小上限，请分段录制。', 413, 'AUDIO_TOO_LONG')
  }
  return data
}

export async function transcribe(service, audioBase64, signal) {
  const status = speechStatus(service)
  if (!status.available) {
    if (status.state === 'preparing') {
      throw new AgentError('语音识别尚未准备好，请在 DSH 的语音输入设置中查看准备状态。', 503, 'SPEECH_NOT_READY')
    }
    throw new AgentError('语音识别未启用，可以直接输入文字。', 503, 'SPEECH_UNAVAILABLE')
  }
  const audio = decodeAudio(audioBase64)
  try {
    const spec = service.resolve({ audio })
    const result = await service.transcribe(spec, signal)
    if (typeof result?.text !== 'string') {
      throw new Error('Invalid speech response')
    }
    return { text: result.text }
  } catch {
    throw new AgentError('语音识别未完成，可以重新录制或直接输入文字。', 502, 'SPEECH_TRANSCRIBE_FAILED')
  }
}
