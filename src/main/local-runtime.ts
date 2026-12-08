import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdir, open, readdir, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import extractZip from 'extract-zip'
import * as tar from 'tar'
import type { RuntimeStatus } from '../shared/models'

const OLLAMA_VERSION = 'v0.33.1'
const PLANNER_SOURCE = 'qwen2.5:3b'
const PLANNER_ALIAS = 'littlehero-planner'
const OWNED_HOST = '127.0.0.1:11435'
const SYSTEM_HOST = '127.0.0.1:11434'

interface OllamaTag {
  name?: string
  model?: string
}

interface StreamStatus {
  status?: string
  completed?: number
  total?: number
  error?: string
}

function runtimeAsset(): string {
  if (process.platform === 'win32') {
    return process.arch === 'arm64' ? 'ollama-windows-arm64.zip' : 'ollama-windows-amd64.zip'
  }
  if (process.platform === 'darwin') return 'ollama-darwin.tgz'
  throw new Error('目前只提供 Windows 和 macOS 的本地运行时。')
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true).catch(() => false)
}

export class LocalRuntime {
  private readonly root: string
  private readonly runtimeDirectory: string
  private readonly modelDirectory: string
  private managed: ChildProcess | null = null
  private installPromise: Promise<RuntimeStatus> | null = null
  private current: RuntimeStatus = {
    phase: 'idle',
    runtimeInstalled: false,
    serviceRunning: false,
    modelInstalled: false,
    host: '',
    model: ''
  }

  constructor(
    userData: string,
    private readonly notify: (status: RuntimeStatus) => void
  ) {
    this.root = join(userData, 'local-ai')
    this.runtimeDirectory = join(this.root, 'ollama')
    this.modelDirectory = join(this.root, 'models')
  }

  private update(patch: Partial<RuntimeStatus>): RuntimeStatus {
    this.current = { ...this.current, ...patch }
    this.notify(this.current)
    return this.current
  }

  async status(startOwned = true): Promise<RuntimeStatus> {
    if (this.installPromise) return this.current
    try {
      const ownedExe = await this.executablePath()
      let host = ''
      let tags = await this.tags(OWNED_HOST)
      if (!tags && ownedExe && startOwned) {
        await this.start(ownedExe)
        tags = await this.waitFor(OWNED_HOST)
      }
      if (tags) host = OWNED_HOST
      if (!tags) {
        const system = await this.tags(SYSTEM_HOST)
        if (system) {
          tags = system
          host = SYSTEM_HOST
        }
      }
      const names = tags ? this.tagNames(tags) : []
      const model = names.some((name) => name === PLANNER_ALIAS || name.startsWith(`${PLANNER_ALIAS}:`))
        ? PLANNER_ALIAS
        : names.some((name) => name === PLANNER_SOURCE || name.startsWith(`${PLANNER_SOURCE}:`))
          ? PLANNER_SOURCE
          : ''
      return this.update({
        phase: model ? 'ready' : 'idle',
        runtimeInstalled: Boolean(ownedExe) || host === SYSTEM_HOST,
        serviceRunning: Boolean(tags),
        modelInstalled: Boolean(model),
        host: host ? `http://${host}` : '',
        model,
        progress: undefined,
        error: undefined,
        message: model
          ? '本地策划模型已就绪。照片不会发给这个模型。'
          : tags
            ? '本地服务已启动，策划模型还没有下载。'
            : ownedExe
              ? '本地运行时已安装，尚未启动。'
              : '还没有本地策划模型。'
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : '本地运行时无法检查。'
      return this.update({ phase: 'error', error: message, message })
    }
  }

  install(): Promise<RuntimeStatus> {
    if (!this.installPromise) {
      this.installPromise = this.performInstall().finally(() => {
        this.installPromise = null
      })
    }
    return this.installPromise
  }

  private async performInstall(): Promise<RuntimeStatus> {
    try {
      await mkdir(this.root, { recursive: true })
      let host = OWNED_HOST
      let tags = await this.tags(OWNED_HOST)
      const ownedExe = await this.executablePath()
      if (!tags && ownedExe) {
        await this.start(ownedExe)
        tags = await this.waitFor(OWNED_HOST)
      }
      if (!tags && !ownedExe) {
        const system = await this.tags(SYSTEM_HOST)
        if (system) {
          tags = system
          host = SYSTEM_HOST
        }
      }
      if (!tags && !ownedExe) {
        const executable = await this.downloadRuntime()
        await this.start(executable)
        tags = await this.waitFor(OWNED_HOST)
        host = OWNED_HOST
      }
      if (!tags) throw new Error('本地运行时没有启动成功。')
      const names = this.tagNames(tags)
      if (!names.some((name) => name === PLANNER_SOURCE || name.startsWith(`${PLANNER_SOURCE}:`))) {
        await this.pullModel(host, PLANNER_SOURCE)
      }
      if (!names.some((name) => name === PLANNER_ALIAS || name.startsWith(`${PLANNER_ALIAS}:`))) {
        await this.copyModel(host)
      }
      return this.update({
        phase: 'ready',
        runtimeInstalled: true,
        serviceRunning: true,
        modelInstalled: true,
        host: `http://${host}`,
        model: PLANNER_ALIAS,
        progress: 1,
        message: host === SYSTEM_HOST
          ? '已使用这台电脑上正在运行的 Ollama，并准备好策划模型。'
          : '本地策划模型已就绪。',
        error: undefined
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : '本地模型安装失败。'
      this.update({ phase: 'error', error: message, message })
      throw error
    }
  }

  private async executablePath(): Promise<string | null> {
    if (!(await exists(this.runtimeDirectory))) return null
    const expected = process.platform === 'win32' ? 'ollama.exe' : 'ollama'
    const pending = [this.runtimeDirectory]
    while (pending.length) {
      const current = pending.pop()
      if (!current) break
      for (const entry of await readdir(current, { withFileTypes: true })) {
        const path = join(current, entry.name)
        if (entry.isFile() && entry.name.toLowerCase() === expected) return path
        if (entry.isDirectory()) pending.push(path)
      }
    }
    return null
  }

  private async tags(host: string): Promise<OllamaTag[] | null> {
    try {
      const response = await fetch(`http://${host}/api/tags`, { signal: AbortSignal.timeout(2500) })
      if (!response.ok) return null
      const payload = (await response.json()) as { models?: OllamaTag[] }
      return payload.models ?? []
    } catch {
      return null
    }
  }

  private tagNames(tags: OllamaTag[]): string[] {
    return tags.map((item) => item.name || item.model || '').filter(Boolean)
  }

  private async downloadRuntime(): Promise<string> {
    const asset = runtimeAsset()
    const url = `https://github.com/ollama/ollama/releases/download/${OLLAMA_VERSION}/${asset}`
    const archive = join(this.root, `${asset}.download`)
    this.update({ phase: 'downloading-runtime', message: '正在下载本地运行时…', progress: 0 })
    const response = await fetch(url, { redirect: 'follow' })
    if (!response.ok || !response.body) throw new Error(`运行时下载失败（${response.status}）。`)
    const total = Number(response.headers.get('content-length')) || undefined
    const file = await open(archive, 'w')
    const hash = createHash('sha256')
    let completed = 0
    let lastUpdate = 0
    try {
      const reader = response.body.getReader()
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        await file.write(value)
        hash.update(value)
        completed += value.byteLength
        if (Date.now() - lastUpdate > 250) {
          lastUpdate = Date.now()
          this.update({
            phase: 'downloading-runtime',
            message: '正在下载本地运行时…',
            progress: total ? completed / total : undefined
          })
        }
      }
    } finally {
      await file.close()
    }
    await this.verifyChecksum(asset, archive, hash.digest('hex'))
    this.update({ phase: 'extracting-runtime', message: '正在解压本地运行时…', progress: undefined })
    await rm(this.runtimeDirectory, { recursive: true, force: true })
    await mkdir(this.runtimeDirectory, { recursive: true })
    if (asset.endsWith('.zip')) await extractZip(archive, { dir: this.runtimeDirectory })
    else await tar.x({ file: archive, cwd: this.runtimeDirectory })
    await rm(archive, { force: true })
    const executable = await this.executablePath()
    if (!executable) throw new Error('运行时里没有找到可执行文件。')
    if (process.platform !== 'win32') await chmod(executable, 0o755)
    this.update({ runtimeInstalled: true })
    return executable
  }

  private async verifyChecksum(asset: string, archive: string, actual: string): Promise<void> {
    const response = await fetch(`https://github.com/ollama/ollama/releases/download/${OLLAMA_VERSION}/sha256sum.txt`)
    if (!response.ok) {
      await rm(archive, { force: true })
      throw new Error('无法核对运行时的校验和。')
    }
    const line = (await response.text()).split(/\r?\n/).find((item) => item.trim().endsWith(asset))
    const expected = line?.trim().split(/\s+/)[0]?.toLowerCase()
    if (!expected || expected !== actual.toLowerCase()) {
      await rm(archive, { force: true })
      throw new Error('运行时校验和不匹配，已取消安装。')
    }
  }

  private async start(executable: string): Promise<void> {
    if (this.managed && this.managed.exitCode === null) return
    await mkdir(this.modelDirectory, { recursive: true })
    this.update({ phase: 'starting', message: '正在启动本地运行时…', serviceRunning: false })
    const child = spawn(executable, ['serve'], {
      cwd: dirname(executable),
      windowsHide: true,
      env: {
        ...process.env,
        OLLAMA_HOST: OWNED_HOST,
        OLLAMA_MODELS: this.modelDirectory
      }
    })
    this.managed = child
    child.stdout?.on('data', () => undefined)
    child.stderr?.on('data', () => undefined)
    child.once('error', (error) => {
      this.update({ phase: 'error', error: error.message, serviceRunning: false })
    })
    child.once('exit', () => {
      if (this.managed === child) this.managed = null
    })
  }

  private async waitFor(host: string): Promise<OllamaTag[] | null> {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const tags = await this.tags(host)
      if (tags) {
        this.update({ serviceRunning: true })
        return tags
      }
      await delay(500)
    }
    return null
  }

  private async pullModel(host: string, model: string): Promise<void> {
    this.update({ phase: 'downloading-model', message: `正在下载策划模型 ${model}…`, progress: 0 })
    const response = await fetch(`http://${host}/api/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, stream: true })
    })
    await this.consume(response, 'downloading-model', `正在下载策划模型 ${model}…`)
  }

  private async copyModel(host: string): Promise<void> {
    this.update({ phase: 'configuring-model', message: '正在准备 Little Hero 的策划模型…' })
    const response = await fetch(`http://${host}/api/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: PLANNER_ALIAS,
        from: PLANNER_SOURCE,
        stream: false
      })
    })
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 240)
      throw new Error(`策划模型配置失败（${response.status}）${detail ? `：${detail}` : ''}。`)
    }
  }

  private async consume(response: Response, phase: RuntimeStatus['phase'], fallback: string): Promise<void> {
    if (!response.ok || !response.body) {
      const detail = (await response.text()).slice(0, 240)
      throw new Error(`${fallback}失败（${response.status}）${detail ? `：${detail}` : ''}。`)
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let pending = ''
    while (true) {
      const { done, value } = await reader.read()
      pending += decoder.decode(value, { stream: !done })
      const lines = pending.split(/\r?\n/)
      pending = lines.pop() || ''
      for (const line of lines) {
        if (!line.trim()) continue
        const item = JSON.parse(line) as StreamStatus
        if (item.error) throw new Error(item.error)
        this.update({
          phase,
          message: item.status || fallback,
          progress: item.total && item.completed !== undefined ? item.completed / item.total : undefined
        })
      }
      if (done) break
    }
  }

  async close(): Promise<void> {
    if (this.managed && this.managed.exitCode === null) this.managed.kill()
    this.managed = null
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
