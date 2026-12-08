import { createHash, randomInt, randomUUID } from 'node:crypto'
import { lookup } from 'node:dns'
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdir, open, rename, rm, statfs } from 'node:fs/promises'
import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { dirname, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { photoSlot, portraitSlots, type ModelProgress, type Output, type PortraitRole, type ProviderStatus } from '../shared/contract'
import { wanDownloadUrl, wanModels } from './wan-assets'

export type Connection =
  | { engine: 'comfy'; endpoint: string }
  | { engine: 'local-api' | 'cloud'; endpoint: string; model: string; key: string }

type ClipJob = {
  prompt: string
  output: Output
  photos: Array<{ role: PortraitRole; file: string }>
  destination: string
  timeoutMinutes: number
}
type Json = Record<string, unknown>

const maxPhoto = 6 * 1024 * 1024
const maxJson = 2 * 1024 * 1024
const maxVideo = 256 * 1024 * 1024

class EngineError extends Error {}

function record(value: unknown): Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
}

function string(value: unknown): string | undefined {
  return typeof value === 'string' && value.length ? value : undefined
}

const privateV4 = new BlockList()
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3]
] as const) privateV4.addSubnet(address, bits)
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')
const reservedV6 = new BlockList()
for (const [address, bits] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]
] as const) reservedV6.addSubnet(address, bits, 'ipv6')

function publicAddress(address: string): boolean {
  const family = isIP(address)
  return family === 4 ? !privateV4.check(address)
    : family === 6 && globalV6.check(address, 'ipv6') && !reservedV6.check(address, 'ipv6')
}

function endpoint(engine: Connection['engine'], input: string): URL {
  let url: URL
  try {
    if (typeof input !== 'string' || input.length > 4096 || !/^https?:\/\//i.test(input.trim())) throw Error()
    url = new URL(input)
  } catch {
    throw new EngineError('请输入有效的服务地址。')
  }
  if (url.username || url.password || /[?#]/.test(input)) {
    throw new EngineError('服务地址不能包含账号、密码、查询参数或片段。')
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (engine === 'cloud') {
    const publicHost = isIP(hostname) ? publicAddress(hostname)
      : hostname.includes('.') && !/(?:^|\.)(?:localhost|local|internal|lan|home\.arpa)$/i.test(hostname)
    if (url.protocol !== 'https:' || !publicHost) throw new EngineError('云端服务必须使用公网 HTTPS 地址。')
  } else {
    const authority = input.trim().match(/^https?:\/\/([^/?#\\]+)/i)?.[1]?.split('@').at(-1)
    if (!authority || !/^(?:127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(authority) ||
        (url.hostname !== '127.0.0.1' && url.hostname !== '[::1]')) {
      throw new EngineError('本地服务地址必须使用 127.0.0.1 或 [::1]。')
    }
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + '/'
  return url
}

export function validateEndpoint(engine: Connection['engine'], input: string): void {
  endpoint(engine, input)
}

function continuation(value: string, from: URL, origin: string): URL {
  let url: URL
  try {
    if (value.length > 4096) throw Error()
    url = new URL(value, from)
  } catch {
    throw new EngineError('视频服务返回了无效的任务或下载地址。')
  }
  // origin alone is not enough: blob: URLs can report the same origin as HTTPS.
  if (url.origin !== origin || url.protocol !== from.protocol || url.username || url.password) {
    throw new EngineError('视频服务返回了不受信任的任务或下载地址。')
  }
  url.hash = ''
  return url
}

const lookupPublic: LookupFunction = (hostname, options, callback) => {
  // Validate the actual answers used by the socket, not a separate preflight DNS
  // lookup; that would leave a window for DNS rebinding before sending portraits.
  lookup(hostname, { all: true }, (error, answers) => {
    const matches = answers?.filter(({ family }) => !options.family || family === options.family ||
      `IPv${family}` === options.family)
    if (error || !answers?.length || answers.some(({ address }) => !publicAddress(address)) || !matches?.length) {
      callback(new EngineError('云端服务必须解析到公网地址。'), options.all ? [] : '', 0)
    } else if (options.all) {
      callback(null, matches)
    } else {
      callback(null, matches[0].address, matches[0].family)
    }
  })
}

function transport(connection: Connection, base: URL, signal: AbortSignal) {
  const authorization = connection.engine === 'comfy' || !connection.key.trim() ? undefined : `Bearer ${connection.key.trim()}`
  return async (url: URL, method = 'GET', body?: Buffer, contentType?: string): Promise<IncomingMessage> => {
    if (url.origin !== base.origin || url.protocol !== base.protocol || url.username || url.password) {
      throw new EngineError('禁止将资料发送到其他地址。')
    }
    const request = url.protocol === 'https:' ? httpsRequest : httpRequest
    // Node's direct transport never follows redirects or uses the environment's HTTP proxy.
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = request(url, {
        method, signal, agent: false, lookup: connection.engine === 'cloud' ? lookupPublic : undefined,
        headers: {
          'accept-encoding': 'identity',
          ...(connection.engine === 'cloud' ? { 'x-no-train': 'true' } : {}),
          ...(authorization ? { authorization } : {}),
          ...(body ? { 'content-type': contentType, 'content-length': body.byteLength } : {})
        }
      }, resolve)
      req.once('error', reject)
      req.end(body)
    })
    const status = response.statusCode ?? 0
    if (status < 200 || status >= 300 || status === 206) {
      response.destroy()
      throw new EngineError(status >= 300 && status < 400
        ? '视频服务重定向已被阻止。' : `视频服务请求失败（HTTP ${status}）。`)
    }
    return response
  }
}

type Request = ReturnType<typeof transport>

function length(value: string | null | undefined): number | undefined {
  if (value == null) return undefined
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new EngineError('服务返回了无效的数据长度。')
  }
  return Number(value)
}

async function json(response: IncomingMessage): Promise<unknown> {
  try {
    if ((length(response.headers['content-length']) ?? 0) > maxJson) throw new EngineError('服务返回的数据过大。')
    const chunks: Buffer[] = []
    let bytes = 0
    for await (const chunk of response as AsyncIterable<Buffer>) {
      bytes += chunk.length
      if (bytes > maxJson) throw new EngineError('服务返回的数据过大。')
      chunks.push(chunk)
    }
    if (!bytes) return {}
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
    } catch {
      throw new EngineError('服务返回的数据不是有效的 JSON。')
    }
  } finally {
    response.destroy()
  }
}

const comfyNodes = [
  'UNETLoader', 'CLIPLoader', 'VAELoader', 'CLIPTextEncode', 'ModelSamplingSD3',
  'Wan22ImageToVideoLatent', 'LoadImage', 'KSampler', 'VAEDecode', 'ImageScale', 'CreateVideo', 'VideoTrim'
] as const
const comfyWeights = [
  ['UNETLoader', 'unet_name', wanModels.diffusion.name],
  ['CLIPLoader', 'clip_name', wanModels.encoder.name],
  ['VAELoader', 'vae_name', wanModels.vae.name]
] as const

async function requireGpu(request: Request, base: URL): Promise<void> {
  const { devices } = record(await json(await request(new URL('system_stats', base))))
  const primary = Array.isArray(devices) ? string(record(devices[0]).type)?.toLowerCase() : undefined
  if (!primary || !['cuda', 'xpu', 'mps', 'privateuseone'].includes(primary)) {
    throw new EngineError('ComfyUI 未报告可用的主 GPU，请检查设备与启动参数。')
  }
}

function hasChoice(node: Json, name: string, expected: string): boolean {
  const field = record(record(node.input).required)[name]
  return Array.isArray(field) && (
    (Array.isArray(field[0]) && field[0].includes(expected)) ||
    (Array.isArray(record(field[1]).options) && (record(field[1]).options as unknown[]).includes(expected))
  )
}

async function requireComfy(request: Request, base: URL): Promise<void> {
  await requireGpu(request, base)
  for (const name of comfyNodes) {
    const nodes = record(await json(await request(new URL(`object_info/${name}`, base))))
    if (!Object.hasOwn(nodes, name)) throw new EngineError(`ComfyUI 缺少核心节点 ${name}，请更新 ComfyUI。`)
    const weight = comfyWeights.find(([node]) => node === name)
    if (weight && !hasChoice(record(nodes[name]), weight[1], weight[2])) {
      throw new EngineError(`ComfyUI 未找到模型 ${weight[2]}。`)
    }
  }
}

function vendorModel(connection: Exclude<Connection, { engine: 'comfy' }>): string {
  const model = connection.model.trim()
  if ((connection.engine === 'cloud' && !model) || model.length > 256) throw new EngineError('请填写有效的视频模型名称。')
  if (connection.engine === 'cloud' && !connection.key.trim()) throw new EngineError('请先配置云端 API 密钥。')
  return model
}

export async function inspectEngine(connection: Connection): Promise<ProviderStatus> {
  try {
    const base = endpoint(connection.engine, connection.endpoint)
    const request = transport(connection, base, AbortSignal.timeout(8_000))
    if (connection.engine === 'comfy') {
      await requireComfy(request, base)
      return { ready: true, message: 'ComfyUI GPU 与 Wan 2.2 模型已就绪。' }
    }
    const model = vendorModel(connection)
    const response = await request(new URL('models', base))
    if (model && /(?:\/|\+)json(?:[;\s]|$)/i.test(response.headers['content-type'] ?? '')) {
      const data = await json(response)
      const models = Array.isArray(data) ? data : record(data).data ?? record(data).models
      if (Array.isArray(models) && models.length && !models.some(value => value === model || record(value).id === model)) {
        throw new EngineError('视频服务未列出配置的模型。')
      }
    } else {
      response.destroy()
    }
    return { ready: true, message: '兼容视频服务已就绪。' }
  } catch (error) {
    return { ready: false, message: error instanceof EngineError ? error.message : '无法连接视频服务，请检查地址和运行状态。' }
  }
}

export async function requestScenePlan(
  credentials: { endpoint: string; key: string; model: string },
  messages: { role: string; content: string }[]
): Promise<unknown> {
  const connection = { engine: 'cloud' as const, ...credentials }
  const base = endpoint(connection.engine, connection.endpoint)
  const request = transport(connection, base, AbortSignal.timeout(35_000))
  const body = Buffer.from(JSON.stringify({ model: vendorModel(connection), max_tokens: 1600, messages }))
  return json(await request(new URL('chat/completions', base), 'POST', body, 'application/json'))
}

function validateOutput(output: Output): void {
  const { width, height, seconds } = output
  if (![width, height].every(side => Number.isInteger(side) && side >= 2 && side <= 3840 && side % 2 === 0) ||
      width * height > 3840 * 2160 || !Number.isFinite(seconds) || seconds < 1 || seconds > 30) {
    throw new EngineError('视频尺寸必须为有效的偶数，时长须为 1–30 秒。')
  }
}

function portraitFiles(photos: ClipJob['photos']): ClipJob['photos'] {
  return portraitSlots.flatMap(slot => {
    const photo = photos.find(candidate => photoSlot(candidate.role) === slot)
    return photo ? [photo] : []
  })
}

async function jpeg(file: string, signal: AbortSignal): Promise<Buffer<ArrayBuffer>> {
  signal.throwIfAborted()
  const source = await open(file, 'r')
  try {
    const info = await source.stat()
    if (!info.isFile() || info.size < 4 || info.size > maxPhoto) {
      throw new EngineError('参考照片必须是小于 6 MB 的 JPEG。')
    }
    const data = Buffer.alloc(info.size + 1)
    let bytes = 0
    while (bytes < data.length) {
      signal.throwIfAborted()
      const result = await source.read(data, bytes, data.length - bytes, bytes)
      if (!result.bytesRead) break
      bytes += result.bytesRead
    }
    if (bytes !== info.size || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff ||
        data[bytes - 2] !== 0xff || data[bytes - 1] !== 0xd9) {
      throw new EngineError('参考照片不是有效的 JPEG。')
    }
    return data.subarray(0, bytes)
  } finally {
    await source.close()
  }
}

type Node = { class_type: string; inputs: Json }
const trimNode = '12'
function wanWorkflow(prompt: string, output: Output, seedImage?: string): Record<string, Node> {
  // Comfy-Org/workflow_templates: video_wan2_2_5B_ti2v.json. Keep Wan inputs
  // aligned to 32 pixels and 4n+1 frames; scale the decoded images to the exact
  // output size before encoding, and trim to the requested playback length.
  const { width, height, seconds } = output
  const scale = Math.min(1, 1280 / Math.max(width, height), Math.sqrt(1280 * 704 / (width * height)))
  const internalSide = (n: number) => Math.max(32, Math.floor(n * scale / 32) * 32)
  // Keep the post-decode resize batch bounded even if the requested MP4 is
  // much larger than the latent resolution. Comfy's core ImageScale is batched.
  const targetFrames = Math.min(120, Math.floor(240_000_000 / (width * height) / 4) * 4)
  const fps = Math.max(1, Math.min(24, Math.floor(targetFrames / seconds)))
  return {
    '1': { class_type: 'UNETLoader', inputs: { unet_name: wanModels.diffusion.name, weight_dtype: 'default' } },
    '2': { class_type: 'CLIPLoader', inputs: { clip_name: wanModels.encoder.name, type: 'wan', device: 'default' } },
    '3': { class_type: 'VAELoader', inputs: { vae_name: wanModels.vae.name } },
    '4': { class_type: 'ModelSamplingSD3', inputs: { model: ['1', 0], shift: 8 } },
    '5': { class_type: 'CLIPTextEncode', inputs: { clip: ['2', 0], text: prompt } },
    '6': { class_type: 'CLIPTextEncode', inputs: { clip: ['2', 0], text: '低质量，模糊，过曝，静态，字幕，畸形手部，畸形脸部，背景杂乱' } },
    ...(seedImage ? { '13': { class_type: 'LoadImage', inputs: { image: seedImage } } } : {}),
    '7': { class_type: 'Wan22ImageToVideoLatent', inputs: {
      vae: ['3', 0], width: internalSide(width), height: internalSide(height),
      length: Math.ceil(seconds * fps / 4) * 4 + 1, batch_size: 1,
      ...(seedImage ? { start_image: ['13', 0] } : {})
    } },
    '8': { class_type: 'KSampler', inputs: {
      model: ['4', 0], positive: ['5', 0], negative: ['6', 0], latent_image: ['7', 0],
      seed: randomInt(0, 2 ** 47 - 1), steps: 20, cfg: 5, sampler_name: 'uni_pc', scheduler: 'simple', denoise: 1
    } },
    '9': { class_type: 'VAEDecode', inputs: { samples: ['8', 0], vae: ['3', 0] } },
    '10': { class_type: 'ImageScale', inputs: {
      image: ['9', 0], upscale_method: 'bicubic', width, height, crop: 'center'
    } },
    '11': { class_type: 'CreateVideo', inputs: { images: ['10', 0], fps } },
    [trimNode]: { class_type: 'VideoTrim', inputs: {
      video: ['11', 0], trim: { trim: { start_time: 0, duration: seconds } }, strict_duration: true
    } }
  }
}

function mp4Type(response: IncomingMessage): boolean {
  return /^(?:video\/mp4|application\/(?:mp4|octet-stream))(?:\s*;|$)/i.test(response.headers['content-type'] ?? '')
}

async function comfyClip(request: Request, base: URL, job: ClipJob, signal: AbortSignal): Promise<IncomingMessage> {
  await requireComfy(request, base)
  // TI2V 5B accepts a single start image. Don't upload the unused portraits.
  const photo = job.photos.find(({ role }) => role === 'front')
  let seedImage: string | undefined
  if (photo) {
    const data = await jpeg(photo.file, signal)
    const name = `littlehero-${randomUUID()}.jpg`
    const boundary = `littlehero-${randomUUID()}`
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="type"\r\n\r\ntemp\r\n` +
        `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${name}"\r\nContent-Type: image/jpeg\r\n\r\n`),
      data, Buffer.from(`\r\n--${boundary}--\r\n`)
    ])
    const saved = record(await json(await request(new URL('upload/image', base), 'POST', body, `multipart/form-data; boundary=${boundary}`)))
    if (saved.name !== name || saved.type !== 'temp' || saved.subfolder !== '') {
      throw new EngineError('ComfyUI 未将参考照片保存到临时目录。')
    }
    seedImage = `${name} [temp]`
  }

  const workflow = Buffer.from(JSON.stringify({ prompt: wanWorkflow(job.prompt, job.output, seedImage) }))
  const { prompt_id: id } = record(await json(await request(new URL('prompt', base), 'POST', workflow, 'application/json')))
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
    throw new EngineError('ComfyUI 未返回有效的任务编号。')
  }
  const history = new URL(`history/${id}`, base)
  while (true) {
    const entry = record(record(await json(await request(history)))[id])
    const status = record(entry.status)
    if (status.status_str === 'error') throw new EngineError('ComfyUI 视频生成失败，请查看本地控制台。')
    const preview = record(record(entry.outputs)[trimNode])
    if (Array.isArray(preview.images) && preview.images.length) {
      const image = record(preview.images[0])
      if (image.type !== 'temp' || image.subfolder !== '' ||
          typeof image.filename !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,180}\.mp4$/i.test(image.filename)) {
        throw new EngineError('ComfyUI 返回的临时 MP4 路径无效。')
      }
      const view = new URL('view', base)
      view.search = new URLSearchParams({ filename: image.filename, subfolder: '', type: 'temp' }).toString()
      return request(view)
    }
    if (status.completed === true) throw new EngineError('ComfyUI 已完成任务，但未返回临时 MP4。')
    await delay(1_000, undefined, { signal })
  }
}

function retryDelay(value: string | undefined): number {
  if (!value) return 1_000
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return Number.isFinite(ms) ? Math.min(5_000, Math.max(250, ms)) : 1_000
}

async function vendorClip(connection: Exclude<Connection, { engine: 'comfy' }>, request: Request,
  base: URL, job: ClipJob, signal: AbortSignal): Promise<IncomingMessage> {
  const model = vendorModel(connection)
  const references = []
  for (const { role, file } of portraitFiles(job.photos)) {
    // Keep the original API role for the first oblique slot.
    references.push({ role: role === 'angle-left' ? 'angle' : role, dataUrl: `data:image/jpeg;base64,${(await jpeg(file, signal)).toString('base64')}` })
  }
  const videos = new URL('videos', base)
  const { width, height, seconds } = job.output
  const body = Buffer.from(JSON.stringify({
    model: model || undefined, prompt: job.prompt, width, height, seconds, noTrain: true, label: 'AI 合成', references
  }))
  let response = await request(videos, 'POST', body, 'application/json')
  let responseUrl = videos
  let polling = false
  while (response.statusCode === 202 || !mp4Type(response)) {
    const { location, 'retry-after': retry } = response.headers
    const accepted = response.statusCode === 202
    const data = record(await json(response))
    const status = string(data.status)?.toLowerCase() ?? (accepted ? 'pending' : '')
    if (['failed', 'error', 'canceled', 'cancelled', 'expired', 'rejected'].includes(status)) {
      throw new EngineError('视频服务报告生成失败。')
    }
    const pending = ['pending', 'queued', 'processing', 'running', 'in_progress'].includes(status)
    const video = string(data.videoUrl ?? data.video_url ?? record(data.output).url) ?? (!pending ? string(data.url) : undefined)
    if (video) return request(continuation(video, responseUrl, base.origin))
    const target = string(data.statusUrl ?? data.status_url ?? data.pollUrl ?? data.poll_url)
    const id = string(data.id ?? data.jobId ?? data.job_id)
    if (id && !/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new EngineError('视频服务返回了无效的任务编号。')
    const next = target ?? location ?? (pending ? string(data.url) : undefined)
    if (next) responseUrl = continuation(next, responseUrl, base.origin)
    else if (!polling && id) responseUrl = new URL(`videos/${id}`, base)
    else if (!polling || (!pending && !id)) throw new EngineError('视频服务未返回可用的 MP4 或异步任务。')
    polling = true
    await delay(retryDelay(retry), undefined, { signal })
    response = await request(responseUrl)
  }
  return response
}

function meter(limit: number, onChunk: (chunk: Buffer, bytes: number) => void = () => {}): Transform {
  let bytes = 0
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.byteLength
      if (bytes > limit) return done(new EngineError('下载的数据超过允许的大小。'))
      try {
        onChunk(chunk, bytes)
        done(null, chunk)
      } catch (error) {
        done(error as Error)
      }
    }
  })
}

async function validateMp4(file: string, signal: AbortSignal): Promise<void> {
  const handle = await open(file, 'r')
  const bad = () => new EngineError('视频服务没有返回有效的 MP4 视频。')
  const read = async (position: number, bytes: number) => {
    signal.throwIfAborted()
    const buffer = Buffer.alloc(bytes)
    if ((await handle.read(buffer, 0, bytes, position)).bytesRead !== bytes) throw bad()
    return buffer
  }
  let count = 0
  async function* boxes(start: number, end: number) {
    for (let position = start; position < end;) {
      if (++count > 10_000 || end - position < 8) throw bad()
      const header = await read(position, 8)
      const kind = header.toString('latin1', 4)
      const size32 = header.readUInt32BE()
      const headerSize = size32 === 1 ? 16 : 8
      if (end - position < headerSize) throw bad()
      const bytes = size32 === 0 ? end - position
        : size32 === 1 ? Number((await read(position + 8, 8)).readBigUInt64BE()) : size32
      if (bytes < headerSize || bytes > end - position) throw bad()
      yield { kind, payload: position + headerSize, end: position + bytes }
      position += bytes
    }
  }
  try {
    const { size } = await handle.stat()
    let media = false
    let videoTrack = false
    let first = true
    for await (const box of boxes(0, size)) {
      if (first) {
        if (box.kind !== 'ftyp' || box.end - box.payload < 8) throw bad()
        first = false
      }
      if (box.kind === 'mdat' && box.end > box.payload) media = true
      if (box.kind !== 'moov') continue
      for await (const track of boxes(box.payload, box.end)) {
        if (track.kind !== 'trak') continue
        for await (const mdia of boxes(track.payload, track.end)) {
          if (mdia.kind !== 'mdia') continue
          for await (const handler of boxes(mdia.payload, mdia.end)) {
            if (handler.kind === 'hdlr' && handler.end - handler.payload >= 12 &&
                (await read(handler.payload + 8, 4)).toString('ascii') === 'vide') videoTrack = true
          }
        }
      }
    }
    if (!media || !videoTrack) throw bad()
  } finally {
    await handle.close()
  }
}

async function writeClip(response: IncomingMessage, destination: string, signal: AbortSignal): Promise<void> {
  const part = join(dirname(destination), `.littlehero-${randomUUID()}.part`)
  try {
    const bytes = length(response.headers['content-length'])
    if (bytes === 0 || (bytes !== undefined && bytes > maxVideo)) {
      throw new EngineError('视频文件为空或超过 256 MB。')
    }
    const mime = response.headers['content-type']
    if (mime && !mp4Type(response)) throw new EngineError('视频服务未返回 MP4 文件。')
    await pipeline(response, meter(maxVideo), createWriteStream(part, { flags: 'wx', mode: 0o600 }), { signal })
    await validateMp4(part, signal)
    signal.throwIfAborted()
    await rename(part, destination)
  } finally {
    response.destroy()
    await rm(part, { force: true })
  }
}

export async function generateClip(connection: Connection, job: ClipJob): Promise<void> {
  const base = endpoint(connection.engine, connection.endpoint)
  validateOutput(job.output)
  if (!job.prompt.trim() || Buffer.byteLength(job.prompt) > 32_768) throw new EngineError('视频提示词为空或过长。')
  if (!Number.isFinite(job.timeoutMinutes) || job.timeoutMinutes <= 0) throw new EngineError('视频生成超时时间无效。')
  const signal = AbortSignal.timeout(Math.ceil(Math.min(job.timeoutMinutes, 180) * 60_000))
  const request = transport(connection, base, signal)
  try {
    const response = connection.engine === 'comfy'
      ? await comfyClip(request, base, job, signal) : await vendorClip(connection, request, base, job, signal)
    await writeClip(response, job.destination, signal)
  } catch (error) {
    if (signal.aborted) throw new EngineError('视频生成超时。')
    if (error instanceof EngineError) throw error
    throw new EngineError('无法生成或保存视频，请检查服务状态和磁盘空间。')
  }
}

function approvedWanHost(url: URL): boolean {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
    /^(?:huggingface\.co|cdn-lfs\.huggingface\.co|cdn-lfs(?:-[a-z\d-]+)?\.hf\.co|cas-bridge\.xethub\.hf\.co|(?:[a-z\d-]+\.)+cdn\.hf\.co)$/.test(url.hostname)
}

async function fetchWan(start: URL, signal: AbortSignal): Promise<Response> {
  let url = start
  for (let hop = 0; hop <= 5 && approvedWanHost(url); hop++) {
    const response = await fetch(url, { signal, redirect: 'manual', credentials: 'omit' })
    if (response.status === 200) return response
    const location = response.headers.get('location')
    await response.body?.cancel()
    if (![301, 302, 303, 307, 308].includes(response.status) || !location || location.length > 8192) break
    url = new URL(location, url)
  }
  throw new EngineError('无法从官方模型仓库下载，或官方仓库返回了不受信任的地址。')
}

type WanAsset = { directory: string; name: string; bytes: number; sha256: string }

async function existingWeight(file: string, asset: WanAsset, signal: AbortSignal): Promise<boolean> {
  const info = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return undefined
  })
  if (!info?.isFile() || info.size !== asset.bytes) return false
  const hash = createHash('sha256')
  let bytes = 0
  for await (const chunk of createReadStream(file, { signal }) as AsyncIterable<Buffer>) {
    bytes += chunk.byteLength
    if (bytes > asset.bytes) return false
    hash.update(chunk)
  }
  return bytes === asset.bytes && hash.digest('hex') === asset.sha256
}

async function installWeight(file: string, asset: WanAsset, signal: AbortSignal, progress: (bytes: number) => void): Promise<void> {
  const part = `${file}.${randomUUID()}.part`
  const response = await fetchWan(wanDownloadUrl(asset), signal)
  if (!response.body) throw new EngineError('官方仓库返回了空文件。')
  // Fetch's DOM declaration and Node's stream/web declaration model the same runtime stream.
  const source = Readable.fromWeb(response.body as unknown as Parameters<typeof Readable.fromWeb>[0])
  try {
    const reported = length(response.headers.get('content-length'))
    if (reported !== undefined && reported !== asset.bytes) throw new EngineError('模型文件大小与官方记录不符。')
    const hash = createHash('sha256')
    let bytes = 0
    await pipeline(source, meter(asset.bytes, (chunk, count) => {
      bytes = count
      hash.update(chunk)
      progress(bytes)
    }), createWriteStream(part, { flags: 'wx', mode: 0o600 }), { signal })
    if (bytes !== asset.bytes || hash.digest('hex') !== asset.sha256) {
      throw new EngineError('模型文件未通过大小或 SHA-256 校验。')
    }
    signal.throwIfAborted()
    await rename(part, file)
  } finally {
    source.destroy()
    await rm(part, { force: true })
  }
}

export async function downloadWan(modelsDir: string, signal: AbortSignal, notify: (progress: ModelProgress) => void): Promise<void> {
  const assets: WanAsset[] = Object.values(wanModels)
  const total = assets.reduce((sum, asset) => sum + asset.bytes, 0)
  let complete = 0
  let percent = 0
  try {
    for (const asset of assets) {
      signal.throwIfAborted()
      const folder = join(modelsDir, asset.directory)
      const file = join(folder, asset.name)
      notify({ percent, message: `检查模型：${asset.name}`, active: true })
      await mkdir(folder, { recursive: true })
      if (!await existingWeight(file, asset, signal)) {
        const { bsize, bavail } = await statfs(folder, { bigint: true })
        if (bsize * bavail < BigInt(asset.bytes)) throw new EngineError(`可用磁盘空间不足，无法安装 ${asset.name}。`)
        notify({ percent, message: `下载模型：${asset.name}`, active: true })
        await installWeight(file, asset, signal, bytes => {
          const next = Math.min(99, Math.floor((complete + bytes) * 100 / total))
          if (next > percent) {
            percent = next
            notify({ percent, message: `下载模型：${asset.name}`, active: true })
          }
        })
      }
      complete += asset.bytes
      percent = Math.min(99, Math.floor(complete * 100 / total))
    }
    signal.throwIfAborted()
    notify({ percent: 100, message: 'Wan 2.2 模型已安装并通过校验。', active: false })
  } catch (error) {
    const failure = signal.aborted ? new EngineError('已取消模型下载。') : error instanceof EngineError ? error
      : new EngineError('无法下载或保存模型，请检查网络及磁盘空间。')
    notify({ percent: Math.min(percent, Math.floor(complete * 100 / total)), message: failure.message, active: false })
    throw failure
  }
}
