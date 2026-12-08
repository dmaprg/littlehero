import { createWriteStream } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { checkEndpoint, classifyHost } from '../shared/network'
import type { VideoLinkStatus } from '../shared/models'

const READY = new Set(['ready', 'succeeded', 'completed', 'complete', 'done', 'success'])
const PENDING = new Set(['queued', 'pending', 'processing', 'running', 'in_progress', 'starting'])

interface VideoJob {
  id?: string
  status?: string
  error?: unknown
  videoUrl?: string
  url?: string
  output_url?: string
}

export async function probeVideo(endpoint: string, kind: 'local' | 'api', apiKey: string): Promise<VideoLinkStatus> {
  const invalid = checkEndpoint(endpoint, kind)
  if (invalid) return { connected: false, endpoint, error: invalid }
  const base = endpoint.replace(/\/$/, '')
  try {
    const response = await fetch(`${base}/models`, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      signal: AbortSignal.timeout(4000)
    })
    if (response.ok) return { connected: true, endpoint: base }
    return { connected: false, endpoint: base, error: `视频服务没有就绪（${response.status}）。` }
  } catch {
    return { connected: false, endpoint: base, error: '视频服务没有响应。' }
  }
}

export async function renderVideo(options: {
  endpoint: string
  kind: 'local' | 'api'
  apiKey: string
  model: string
  prompt: string
  width: number
  height: number
  seconds: number
  references: Array<{ role: string; dataUrl: string }>
  dest: string
}): Promise<void> {
  const invalid = checkEndpoint(options.endpoint, options.kind)
  if (invalid) throw new Error(invalid)
  const base = options.endpoint.replace(/\/$/, '')
  const response = await fetch(`${base}/videos`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
      'X-No-Train': 'true'
    },
    body: JSON.stringify({
      model: options.model || undefined,
      prompt: options.prompt,
      width: options.width,
      height: options.height,
      seconds: options.seconds,
      noTrain: true,
      label: 'AI 合成 · 监护人授权',
      references: options.references
    }),
    signal: AbortSignal.timeout(4 * 60 * 1000)
  })
  if (isVideo(response)) {
    await writeBody(response, options.dest)
    return
  }
  const payload = (await response.json().catch(() => ({}))) as VideoJob
  if (!response.ok) throw new Error(jobError(payload, response.status))
  const immediate = mediaUrl(payload)
  if (immediate && isReady(payload.status)) {
    await download(immediate, options.dest, options.endpoint, options.kind, options.apiKey)
    return
  }
  if (!payload.id) throw new Error('视频服务没有返回任务编号。')
  const deadline = Date.now() + 4 * 60 * 1000
  while (Date.now() < deadline) {
    await delay(2000)
    const polled = await fetch(`${base}/videos/${encodeURIComponent(payload.id)}`, {
      headers: options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {},
      signal: AbortSignal.timeout(20_000)
    })
    const job = (await polled.json().catch(() => ({}))) as VideoJob
    if (!polled.ok) throw new Error(jobError(job, polled.status))
    const status = (job.status || '').toLowerCase()
    if (status === 'error' || status === 'failed' || status === 'cancelled') {
      throw new Error(jobError(job, polled.status))
    }
    const url = mediaUrl(job)
    if (url && (isReady(status) || !status)) {
      await download(url, options.dest, options.endpoint, options.kind, options.apiKey)
      return
    }
    if (status && !PENDING.has(status) && !READY.has(status)) {
      throw new Error(`视频服务返回了无法识别的状态：${status}`)
    }
  }
  throw new Error('这一镜等待超时，可以稍后重新渲染。')
}

function isVideo(response: Response): boolean {
  const type = response.headers.get('content-type') || ''
  return response.ok && (type.includes('video/') || type.includes('octet-stream'))
}

async function writeBody(response: Response, dest: string): Promise<void> {
  if (!response.body) throw new Error('视频服务没有返回画面。')
  const stream = Readable.fromWeb(response.body as NodeReadableStream)
  await pipeline(stream, createWriteStream(dest))
}

function mediaUrl(job: VideoJob): string {
  return job.videoUrl || job.url || job.output_url || ''
}

function isReady(status: string | undefined): boolean {
  if (!status) return false
  return READY.has(status.toLowerCase())
}

function jobError(job: VideoJob, status: number): string {
  const detail = typeof job.error === 'string'
    ? job.error
    : job.error && typeof job.error === 'object' && 'message' in job.error
      ? String((job.error as { message?: unknown }).message ?? '')
      : ''
  const text = detail.replace(/data:image\/[a-z0-9+.;,/-]+/gi, '[image]').slice(0, 280)
  return text || `视频服务拒绝了这一镜（${status}）。`
}

async function download(url: string, dest: string, endpoint: string, kind: 'local' | 'api', apiKey: string): Promise<void> {
  const target = new URL(url)
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new Error('视频地址无效。')
  }
  const expected = new URL(endpoint)
  const host = classifyHost(target.hostname)
  const sameHost = target.hostname === expected.hostname
  const localHost = kind === 'local' && (host === 'loopback' || host === 'private')
  if (!sameHost && !localHost) throw new Error('视频地址不在已确认的服务上，已取消下载。')
  const response = await fetch(target, {
    headers: apiKey && target.hostname === new URL(endpoint).hostname
      ? { Authorization: `Bearer ${apiKey}` }
      : {},
    signal: AbortSignal.timeout(60_000)
  })
  if (!response.ok || !response.body) throw new Error('视频下载失败。')
  const length = Number(response.headers.get('content-length') || 0)
  if (length > 200 * 1024 * 1024) throw new Error('视频文件过大。')
  await writeBody(response, dest)
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function writeLabel(file: string, sceneIndex: number, prompt: string): Promise<void> {
  await writeFile(file, JSON.stringify({
    label: 'AI 合成 · 监护人授权',
    scene: sceneIndex,
    prompt
  }, null, 2), 'utf8')
}
