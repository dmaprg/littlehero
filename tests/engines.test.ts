import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadWan, generateClip, inspectEngine, validateEndpoint, type Connection } from '../app/main/engines'
import { wanModels } from '../app/main/wan-assets'
import type { ModelProgress, PortraitRole } from '../app/shared/contract'

const dnsLookup = vi.hoisted(() => vi.fn())
vi.mock('node:dns', async importOriginal => ({
  ...await importOriginal<typeof import('node:dns')>(),
  lookup: dnsLookup
}))

// Keep official names and immutable download URLs, but inject small verified
// byte fixtures instead of reaching Hugging Face or downloading 18 GB in tests.
vi.mock('../app/main/wan-assets', async importOriginal => {
  const actual = await importOriginal<typeof import('../app/main/wan-assets')>()
  return {
    ...actual,
    wanModels: Object.fromEntries(Object.entries(actual.wanModels).map(([id, asset]) => [
      id, { ...asset, bytes: fixtureWeight(asset.name).length, sha256: createHash('sha256').update(fixtureWeight(asset.name)).digest('hex') }
    ]))
  }
})

function fixtureWeight(name: string): string {
  return `fixture data for ${name}`
}

function box(kind: string, ...parts: Buffer[]): Buffer {
  const bytes = Buffer.concat(parts)
  const header = Buffer.alloc(8)
  header.writeUInt32BE(bytes.length + 8)
  header.write(kind, 4)
  return Buffer.concat([header, bytes])
}

function clip(handler = 'vide'): Buffer {
  return Buffer.concat([
    box('ftyp', Buffer.from('isom\0\0\0\0isom')),
    box('moov', box('trak', box('mdia', box('hdlr', Buffer.alloc(8), Buffer.from(handler))))),
    box('mdat', Buffer.from([1, 2, 3]))
  ])
}

function sendJson(res: ServerResponse, payload: unknown, status = 200): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(payload))
}

function sendClip(res: ServerResponse, bytes = clip()): void {
  res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': bytes.length })
  res.end(bytes)
}

async function requestBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk)
  return Buffer.concat(chunks)
}

type Handler = (req: IncomingMessage, res: ServerResponse) => unknown | Promise<unknown>
const servers: Server[] = []
let work: string

async function mockServer(handler: Handler): Promise<string> {
  const server = createServer((req, res) => {
    void Promise.resolve().then(() => handler(req, res)).catch(error => {
      res.destroy(error as Error)
    })
  })
  servers.push(server)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw Error('Expected TCP address')
  return `http://127.0.0.1:${addr.port}`
}

const api = (endpoint: string, engine: 'local-api' | 'cloud' = 'local-api'): Connection =>
  ({ engine, endpoint, model: 'director', key: 'secret' })
const comfy = (endpoint: string): Connection => ({ engine: 'comfy', endpoint })
const job = () => ({
  prompt: '蓝色斗篷与黄色靴子',
  output: { width: 1280, height: 720, seconds: 4 },
  photos: [] as Array<{ role: PortraitRole; file: string }>,
  destination: join(work, 'clip.mp4'),
  timeoutMinutes: 0.1
})

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'littlehero-engines-'))
})

afterEach(async () => {
  vi.unstubAllGlobals()
  dnsLookup.mockReset()
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => {
    server.close(() => resolve())
    server.closeAllConnections()
  })))
  await rm(work, { recursive: true, force: true })
})

describe('engine address and readiness', () => {
  it('only accepts literal loopback for local connectors and HTTPS public hosts for cloud', () => {
    expect(() => validateEndpoint('comfy', 'http://127.0.0.1:8188')).not.toThrow()
    expect(() => validateEndpoint('local-api', 'http://[::1]:8188/v1')).not.toThrow()
    expect(() => validateEndpoint('cloud', 'https://api.example.net/v1')).not.toThrow()
    expect(() => validateEndpoint('cloud', 'https://[2606:4700::1111]/')).not.toThrow()
    for (const address of ['http://localhost:8188', 'http://127.1:8188', 'http://0x7f000001', 'http://127.0.0.2',
      'http://192.168.1.1', 'https://api.example.net', 'http://127.0.0.1@8.8.8.8', 'file:///127.0.0.1']) {
      expect(() => validateEndpoint('comfy', address)).toThrow(/[本服]/)
    }
    for (const address of ['http://api.example.net', 'https://127.0.0.1', 'https://[::ffff:7f00:1]',
      'https://[fc00::1]', 'https://[2002:7f00:1::]', 'https://100.64.0.1', 'https://example.local', 'https://worker.localhost.']) {
      expect(() => validateEndpoint('cloud', address)).toThrow(/公网 HTTPS/)
    }
  })

  it('rejects credentials, query, and fragment in stored endpoints, and checks known inventory', async () => {
    const seen: Array<[string | undefined, string | undefined]> = []
    const address = await mockServer((req, res) => {
      seen.push([req.url, req.headers.authorization])
      sendJson(res, { data: [{ id: 'director' }] })
    })
    const endpoint = `${address}/v1/`
    expect(await inspectEngine(api(address.replace('://', '://user:password@'))))
      .toEqual({ ready: false, message: expect.stringMatching(/账号/) })
    expect(() => validateEndpoint('local-api', `${endpoint}?secret=query#fragment`)).toThrow(/查询参数/)
    expect((await inspectEngine(api(endpoint))).ready).toBe(true)
    expect(await inspectEngine({ ...api(endpoint), engine: 'local-api', model: 'missing', key: '' }))
      .toEqual({ ready: false, message: expect.stringMatching(/未列出/) })
    expect(seen).toEqual([['/v1/models', 'Bearer secret'], ['/v1/models', undefined]])
  })

  it('accepts a local service default model with an empty 2xx models response', async () => {
    const address = await mockServer((_req, res) => res.writeHead(204).end())
    expect((await inspectEngine({ engine: 'local-api', endpoint: address, model: '', key: '' })).ready).toBe(true)
  })

  it('does not open a socket to a cloud hostname that resolves to non-public IPs', async () => {
    dnsLookup.mockImplementationOnce((_host, options, callback) => {
      expect(options).toEqual({ all: true })
      callback(null, [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }])
    })
    expect(await inspectEngine(api('https://api.example.net', 'cloud'))).toEqual({
      ready: false, message: expect.stringMatching(/公网地址/)
    })
    expect(dnsLookup).toHaveBeenCalledOnce()
  })

  it('reports an offline network or an oversized metadata response as not ready', async () => {
    const closed = await mockServer(() => {})
    await new Promise<void>(resolve => servers.pop()?.close(() => resolve()))
    expect((await inspectEngine(api(closed))).ready).toBe(false)
    const large = await mockServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('A'.repeat(2_100_000))
    })
    expect(await inspectEngine(api(large))).toEqual({ ready: false, message: expect.stringMatching(/数据过大/) })
  })
})

describe('compatible video provider', () => {
  it.each([
    { inputs: ['angle', 'side', 'front'], outgoing: ['front', 'side', 'angle'] },
    { inputs: ['angle-right', 'side-2', 'angle-left', 'side', 'front'], outgoing: ['front', 'side', 'side-2', 'angle', 'angle-right'] }
  ] satisfies Array<{ inputs: PortraitRole[]; outgoing: PortraitRole[] }>)('sends $outgoing in order without character art or filenames', async ({ inputs, outgoing }) => {
    const fixtures = new Map(await Promise.all(inputs.map(async (role, index) => {
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, index, 0xff, 0xd9])
      const file = join(work, `private-${index}.jpg`)
      await writeFile(file, jpeg)
      return [role, { file, dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}` }] as const
    })))
    const received: Array<{ url: string | undefined; auth: string | undefined; body: unknown }> = []
    const address = await mockServer(async (req, res) => {
      received.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse((await requestBody(req)).toString()) })
      sendClip(res)
    })
    const spec = job()
    spec.photos = [...inputs.map(role => ({ role, file: fixtures.get(role)!.file })),
      { role: 'character', file: join(work, 'not-present') } as unknown as typeof spec.photos[number]]
    await generateClip(api(`${address}/v1`), spec)
    expect(received).toEqual([{
      url: '/v1/videos', auth: 'Bearer secret', body: {
        model: 'director', prompt: spec.prompt, width: 1280, height: 720, seconds: 4, noTrain: true, label: 'AI 合成',
        references: outgoing.map(role => ({ role, dataUrl: fixtures.get(
          role === 'angle' && fixtures.has('angle-left') ? 'angle-left' : role
        )!.dataUrl }))
      }
    }])
    expect(await readFile(spec.destination)).toEqual(clip())
    expect(await readdir(work)).toEqual(['clip.mp4', ...inputs.map((_, index) => `private-${index}.jpg`)])
  })

  it('polls a same-origin job and resolves a signed same-origin result URL without its fragment', async () => {
    const paths: string[] = []
    const address = await mockServer((req, res) => {
      paths.push(req.url ?? '')
      if (req.method === 'POST') {
        res.writeHead(202, { location: '/v1/task/123', 'retry-after': '0' })
        res.end()
      } else if (req.url === '/v1/task/123') {
        sendJson(res, { status: 'completed', video_url: '../media/clip.mp4?token=abc#ignored' })
      } else {
        sendClip(res)
      }
    })
    await generateClip(api(`${address}/v1`), job())
    expect(paths).toEqual(['/v1/videos', '/v1/task/123', '/v1/media/clip.mp4?token=abc'])
  })

  it('polls by job ID when no explicit status URL is given', async () => {
    const paths: string[] = []
    const address = await mockServer((req, res) => {
      paths.push(req.url ?? '')
      if (req.method === 'POST') {
        res.setHeader('retry-after', '0')
        sendJson(res, { id: 'my-job', status: 'queued' }, 202)
      } else {
        sendClip(res)
      }
    })
    await generateClip(api(`${address}/v1`), job())
    expect(paths).toEqual(['/v1/videos', '/v1/videos/my-job'])
  })

  it.each(['redirect', 'status URL', 'result URL', 'credentials'])('rejects unsafe continuation via %s', async kind => {
    const other = vi.fn((_req, res: ServerResponse) => sendClip(res))
    const external = await mockServer(other)
    const handler = vi.fn((_req: IncomingMessage, res: ServerResponse) => {
      if (kind === 'redirect') {
        res.writeHead(307, { location: `${external}/receive` })
        res.end()
      } else if (kind === 'status URL') {
        sendJson(res, { statusUrl: `${external}/receive` }, 202)
      } else if (kind === 'credentials') {
        sendJson(res, { videoUrl: `http://user:pw@${_req.headers.host}/receive` })
      } else {
        sendJson(res, { videoUrl: `${external}/receive` })
      }
    })
    const address = await mockServer(handler)
    await expect(generateClip(api(address), job())).rejects.toThrow(/重定向|不受信任/)
    expect(await readdir(work)).toEqual([])
    expect(other).not.toHaveBeenCalled()
    expect(handler).toHaveBeenCalledOnce()
  })

  it.each([
    ['not a movie', Buffer.from('not a movie')],
    ['audio only', clip('soun')],
    ['truncated', clip().subarray(0, -1)]
  ])('does not replace an existing clip with %s and cleans its partial file', async (_title, bytes) => {
    const spec = job()
    await writeFile(spec.destination, 'existing')
    const address = await mockServer((_req, res) => sendClip(res, bytes))
    await expect(generateClip(api(address), spec)).rejects.toThrow(/有效的 MP4/)
    expect(await readFile(spec.destination, 'utf8')).toBe('existing')
    expect(await readdir(work)).toEqual(['clip.mp4'])
  })

  it('rejects an oversized video from headers before writing it', async () => {
    const address = await mockServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': 256 * 1024 * 1024 + 1 })
      res.end(clip())
    })
    await expect(generateClip(api(address), job())).rejects.toThrow(/256 MB/)
    expect(await readdir(work)).toEqual([])
  })

  it('times out a stalled response without leaving temporary output', async () => {
    const address = await mockServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'video/mp4' })
      res.write(clip().subarray(0, 12))
    })
    await expect(generateClip(api(address), { ...job(), timeoutMinutes: 0.003 })).rejects.toThrow(/超时/)
    expect(await readdir(work)).toEqual([])
  })

  it('does not submit invalid output dimensions or invalid reference data', async () => {
    const handler = vi.fn((_req, res: ServerResponse) => sendClip(res))
    const address = await mockServer(handler)
    const spec = job()
    await expect(generateClip(api(address), { ...spec, output: { ...spec.output, width: 1001 } })).rejects.toThrow(/偶数/)
    const nonJpeg = join(work, 'wrong.jpg')
    await writeFile(nonJpeg, 'not a JPEG')
    await expect(generateClip(api(address), { ...spec, photos: [{ role: 'front', file: nonJpeg }] })).rejects.toThrow(/JPEG/)
    expect(handler).not.toHaveBeenCalled()
  })
})

function comfyHealth(req: IncomingMessage, res: ServerResponse, opts: { cpu?: boolean; missing?: string } = {}): boolean {
  if (req.url === '/system_stats') {
    sendJson(res, { devices: [{ type: opts.cpu ? 'cpu' : 'cuda' }, { type: 'cuda' }] })
    return true
  }
  const match = req.url?.match(/^\/object_info\/(\w+)$/)
  if (!match) return false
  const name = match[1]
  if (opts.missing === name) {
    sendJson(res, {})
    return true
  }
  const required = name === 'UNETLoader' ? { unet_name: [[opts.missing === 'weights' ? 'other' : wanModels.diffusion.name]] }
    : name === 'CLIPLoader' ? { clip_name: [[wanModels.encoder.name]] }
    : name === 'VAELoader' ? { vae_name: [[wanModels.vae.name]] } : {}
  sendJson(res, { [name]: { input: { required } } })
  return true
}

describe('ComfyUI GPU Wan TI2V', () => {
  it('reports missing GPU, required core nodes, and installed weights', async () => {
    for (const [options, ready, message] of [
      [{}, true, /已就绪/], [{ cpu: true }, false, /主 GPU/], [{ missing: 'VideoTrim' }, false, /VideoTrim/],
      [{ missing: 'weights' }, false, /未找到模型/]
    ] as const) {
      const address = await mockServer((req, res) => comfyHealth(req, res, options))
      expect(await inspectEngine(comfy(address))).toEqual({ ready, message: expect.stringMatching(message) })
    }
  })

  it('uploads only the first portrait to temp, resizes the official graph and fetches VideoTrim output', async () => {
    const paths: string[] = []
    let upload = Buffer.alloc(0)
    let submitted: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {}
    let name = ''
    let historyVisits = 0
    const resolved = 'ws-id-123'
    const jpegFile = join(work, 'my-face.jpg')
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xed, 0xff, 0xd9])
    await writeFile(jpegFile, jpeg)
    const address = await mockServer(async (req, res) => {
      if (comfyHealth(req, res)) return
      paths.push(req.url ?? '')
      if (req.url === '/upload/image') {
        upload = Buffer.from(await requestBody(req))
        name = upload.toString().match(/filename="([^"]+)"/)?.[1] ?? ''
        sendJson(res, { name, type: 'temp', subfolder: '' })
      } else if (req.url === '/prompt') {
        submitted = JSON.parse((await requestBody(req)).toString()).prompt
        sendJson(res, { prompt_id: resolved })
      } else if (req.url === `/history/${resolved}`) {
        historyVisits++
        sendJson(res, historyVisits === 1 ? {} : { [resolved]: {
          outputs: {
            '77': { images: [{ filename: 'wrong.mp4', type: 'output', subfolder: 'wrong' }] },
            '12': { images: [{ filename: 'ComfyUI_temp_video_00001_.mp4', type: 'temp', subfolder: '' }] }
          }, status: { completed: true }
        } })
      } else {
        sendClip(res)
      }
    })
    const spec = { ...job(), output: { width: 1800, height: 1920, seconds: 12 } }
    spec.photos = [{ role: 'angle-right', file: 'must-not-read.jpg' }, { role: 'side', file: 'must-not-read.jpg' },
      { role: 'front', file: jpegFile }]
    await generateClip(comfy(address), spec)
    expect(paths).toEqual(['/upload/image', '/prompt', `/history/${resolved}`, `/history/${resolved}`,
      '/view?filename=ComfyUI_temp_video_00001_.mp4&subfolder=&type=temp'])
    expect(upload.toString()).toContain('name="type"\r\n\r\ntemp')
    expect(upload.toString()).not.toContain('my-face')
    expect(upload.includes(jpeg)).toBe(true)
    expect(submitted['13']).toEqual({ class_type: 'LoadImage', inputs: { image: `${name} [temp]` } })
    expect(submitted['4']).toMatchObject({ class_type: 'ModelSamplingSD3', inputs: { shift: 8 } })
    expect(submitted['7']).toMatchObject({ class_type: 'Wan22ImageToVideoLatent', inputs: { start_image: ['13', 0] } })
    const { width, height, length } = submitted['7'].inputs as Record<string, number>
    expect(width * height).toBeLessThanOrEqual(1280 * 704)
    expect([width % 32, height % 32, length % 4]).toEqual([0, 0, 1])
    expect(length).toBeLessThanOrEqual(121)
    expect(submitted['10']).toMatchObject({ class_type: 'ImageScale', inputs: { width: 1800, height: 1920 } })
    expect(submitted['12']).toMatchObject({ class_type: 'VideoTrim', inputs: { trim: { trim: { duration: 12 } } } })
    expect(await readFile(spec.destination)).toEqual(clip())
  })

  it('rejects an unsafe preview filename and does not request /view', async () => {
    const paths: string[] = []
    const address = await mockServer((req, res) => {
      if (comfyHealth(req, res)) return
      paths.push(req.url ?? '')
      if (req.url === '/prompt') sendJson(res, { prompt_id: 'p' })
      else sendJson(res, { p: { outputs: { '12': { images: [{ filename: '../export.mp4', subfolder: '', type: 'temp' }] } } } })
    })
    await expect(generateClip(comfy(address), job())).rejects.toThrow(/路径无效/)
    expect(paths).toEqual(['/prompt', '/history/p'])
  })
})

describe('Wan model installer', () => {
  it('only follows approved hosts, verifies bytes, and skips existing valid weights on retry', async () => {
    const progress: ModelProgress[] = []
    const mock = vi.fn(async (url: URL, init: RequestInit) => {
      expect(init).toMatchObject({ redirect: 'manual', credentials: 'omit' })
      const name = url.pathname.split('/').at(-1) ?? ''
      if (url.hostname === 'huggingface.co') {
        expect(url.pathname).toContain('/Comfy-Org/Wan-2.2/resolve/5df3a4a3ed0628002308022198249dbbbd045d09/split_files/')
        return new Response(null, { status: 302, headers: { location: `https://us.aws.cdn.hf.co/${name}?token=xyz` } })
      }
      expect(url.hostname).toBe('us.aws.cdn.hf.co')
      return new Response(fixtureWeight(name), { headers: { 'content-length': String(fixtureWeight(name).length) } })
    })
    vi.stubGlobal('fetch', mock)
    await downloadWan(work, new AbortController().signal, value => progress.push(value))
    expect(mock).toHaveBeenCalledTimes(6)
    for (const asset of Object.values(wanModels)) {
      expect(await readFile(join(work, asset.directory, asset.name), 'utf8')).toBe(fixtureWeight(asset.name))
      expect(await readdir(join(work, asset.directory))).toEqual([asset.name])
    }
    expect(progress[0]).toMatchObject({ percent: 0, active: true })
    expect(progress.at(-1)).toMatchObject({ percent: 100, active: false })
    expect(progress.map(event => event.percent)).toEqual([...progress.map(event => event.percent)].sort((a, b) => a - b))
    mock.mockClear()
    await downloadWan(work, new AbortController().signal, () => {})
    expect(mock).not.toHaveBeenCalled()
  })

  it('does not follow a model redirect outside the allowlist', async () => {
    const mock = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://hf.co.example.net/nope' } }))
    vi.stubGlobal('fetch', mock)
    await expect(downloadWan(work, new AbortController().signal, () => {})).rejects.toThrow(/不受信任/)
    expect(mock).toHaveBeenCalledOnce()
    expect(await readdir(join(work, wanModels.diffusion.directory))).toEqual([])
  })

  it.each(['hash', 'size', 'cancel'])('cleans the partial download on %s and retains previous bytes', async mode => {
    const states: ModelProgress[] = []
    const { directory, name } = wanModels.diffusion
    const folder = join(work, directory)
    const prior = 'prior file'
    await mkdir(folder)
    await writeFile(join(folder, name), prior)
    const control = new AbortController()
    const data = fixtureWeight(name)
    const content = mode === 'hash' ? 'X'.repeat(data.length) : data + 'X'
    vi.stubGlobal('fetch', vi.fn(async () => mode === 'cancel'
      ? new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from('part'))
          control.signal.addEventListener('abort', () => controller.error(new Error('aborted')), { once: true })
        }
      }))
      : new Response(content)))
    const install = downloadWan(work, control.signal, value => {
      states.push(value)
      if (mode === 'cancel' && value.percent > 0) control.abort()
    })
    await expect(install).rejects.toThrow(/校验|允许的大小|已取消/)
    expect(states.at(-1)).toMatchObject({ active: false, percent: 0 })
    expect(await readFile(join(folder, name), 'utf8')).toBe(prior)
    expect(await readdir(folder)).toEqual([name])
  })
})
