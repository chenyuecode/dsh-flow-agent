// Adapts the DSH recording transport: MediaRecorder -> Web Audio -> 16 kHz mono WAV.
export const recordingLimitSeconds = 120
const sampleRate = 16000

export function encodeWave(samples) {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(bytes.buffer)
  const writeText = (offset, text) => {
    for (let index = 0; index < text.length; index += 1) bytes[offset + index] = text.charCodeAt(index)
  }
  writeText(0, 'RIFF')
  view.setUint32(4, bytes.length - 8, true)
  writeText(8, 'WAVE')
  writeText(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeText(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (const [index, sample] of samples.entries()) {
    const value = Math.max(-1, Math.min(1, sample))
    view.setInt16(44 + index * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true)
  }
  return bytes
}

export function audioBase64(bytes) {
  let text = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    text += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  }
  return btoa(text)
}

export class Microphone {
  constructor() {
    this.lifetime = new AbortController()
    this.chunks = []
  }

  async start(onInterrupted) {
    if (!globalThis.navigator?.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined'
      || typeof AudioContext === 'undefined' || typeof OfflineAudioContext === 'undefined') {
      throw new Error('当前环境无法录音，可以继续输入文字。')
    }
    const signal = this.lifetime.signal
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: false,
    })
    if (signal.aborted) {
      stream.getTracks().forEach((track) => track.stop())
      signal.throwIfAborted()
    }
    this.stream = stream
    try {
      this.context = new AudioContext()
      this.recorder = new MediaRecorder(stream)
      const interrupted = () => { if (!signal.aborted) onInterrupted(new Error('录音中断，请检查麦克风后重试。')) }
      this.recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size) this.chunks.push(event.data)
      }, { signal })
      this.recorder.addEventListener('error', interrupted, { signal })
      stream.getTracks().forEach((track) => track.addEventListener('ended', interrupted, { signal }))
      this.recorder.start()
    } catch (error) {
      this.release()
      throw error
    }
  }

  async finish(durationLimit = recordingLimitSeconds) {
    const { recorder, context } = this
    const signal = this.lifetime.signal
    if (!recorder || recorder.state !== 'recording') throw new Error('没有可识别的录音。')
    try {
      await new Promise((resolve, reject) => {
        const cleanup = () => {
          signal.removeEventListener('abort', onAbort)
          recorder.removeEventListener('stop', onStop)
          recorder.removeEventListener('error', onError)
        }
        const onStop = () => { cleanup(); resolve() }
        const onError = () => { cleanup(); reject(new Error('无法读取录音。')) }
        const onAbort = () => { cleanup(); reject(signal.reason) }
        recorder.addEventListener('stop', onStop, { once: true })
        recorder.addEventListener('error', onError, { once: true })
        signal.addEventListener('abort', onAbort, { once: true })
        try { recorder.stop() } catch (error) { cleanup(); reject(error) }
      })
      this.stopTracks()
      signal.throwIfAborted()
      const blob = new Blob(this.chunks, { type: recorder.mimeType })
      if (!blob.size) throw new Error('没有可识别的录音。')
      const decoded = await context.decodeAudioData(await blob.arrayBuffer())
      signal.throwIfAborted()
      const length = Math.max(1, Math.floor(Math.min(decoded.duration, durationLimit) * sampleRate))
      const offline = new OfflineAudioContext(1, length, sampleRate)
      const source = offline.createBufferSource()
      source.buffer = decoded
      source.connect(offline.destination)
      source.start()
      const audio = await offline.startRendering()
      signal.throwIfAborted()
      return encodeWave(audio.getChannelData(0))
    } finally {
      this.release()
    }
  }

  stopTracks() {
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = undefined
  }

  release() {
    this.lifetime.abort()
    if (this.recorder?.state === 'recording') {
      try { this.recorder.stop() } catch { /* the device may already have ended */ }
    }
    this.stopTracks()
    if (this.context && this.context.state !== 'closed') void this.context.close().catch(() => {})
    this.context = undefined
    this.recorder = undefined
    this.chunks = []
  }
}

export function audioError(error) {
  if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
    return '麦克风权限未开启。请检查系统或浏览器的麦克风授权。'
  }
  if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') return '未检测到可用的麦克风。'
  if (error?.name === 'NotReadableError') return '无法读取麦克风，请检查设备连接后重试。'
  return error?.message || '语音识别失败，请重试。'
}
