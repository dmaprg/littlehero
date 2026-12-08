import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CopilotClient, ModelInfo } from '@github/copilot-sdk'
import type { CopilotStatus } from '../shared/contract'

const signIn = '未登录 GitHub Copilot。请打开 Copilot CLI，输入 /login，然后重新检查。'
const unavailable = '无法连接 GitHub Copilot。请检查网络、订阅或组织策略，然后重试。'
const noModels = '该账号没有可用的 Copilot 模型。请检查订阅或组织策略。'

type Client = Pick<CopilotClient, 'start' | 'getAuthStatus' | 'listModels' | 'createSession' | 'deleteSession' | 'stop' | 'forceStop'>
type CreateClient = (directory: string, env: Record<string, string>, cliPath?: string) => Promise<Client>

const createClient: CreateClient = async (directory, env, cliPath) => {
  const { CopilotClient } = await import('@github/copilot-sdk')
  return new CopilotClient({
    cliPath, cwd: directory, env, useLoggedInUser: true, logLevel: 'error',
    cliArgs: ['--disable-builtin-mcps', '--no-custom-instructions', '--no-auto-update']
  })
}

export function copilotCliPath(root: string, platform = process.platform, arch = process.arch) {
  return join(root, 'node_modules', '@github', `copilot-${platform}-${arch}`, platform === 'win32' ? 'copilot.exe' : 'copilot')
}

export function copilotLoginCommand(cli: string, platform = process.platform) {
  const command = platform === 'win32' ? `& '${cli.replaceAll("'", "''")}'` : `'${cli.replaceAll("'", "'\\''")}'`
  return `${command} --no-auto-update --disable-builtin-mcps --no-custom-instructions`
}

function choices(models: ModelInfo[]): CopilotStatus['models'] {
  const found = new Map<string, string>()
  for (const { id, name, policy } of models) {
    if (id && id.length <= 200 && (!policy || policy.state === 'enabled')) {
      found.set(id, name?.slice(0, 100) || id)
    }
  }
  return Array.from(found, ([id, name]) => ({ id, name })).slice(0, 200)
}

function deadline<T>(task: Promise<T>, ms: number, onTimeout?: () => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(unavailable))
      onTimeout?.()
    }, ms)
    void task.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

export class CopilotPlanner {
  constructor(private readonly cliPath?: string, private readonly makeClient: CreateClient = createClient) {}

  private async run<T>(use: (client: Client, directory: string, signal: AbortSignal) => Promise<T>, timeout: number): Promise<T> {
    const directory = await mkdtemp(join(tmpdir(), 'littlehero-copilot-'))
    const abort = new AbortController()
    let client: Client | undefined
    try {
      // Use the signed-in CLI account, not unrelated tokens inherited by the desktop app.
      const env = Object.fromEntries(Object.entries(process.env).flatMap(([name, value]) =>
        value === undefined || /^(?:COPILOT_GITHUB_TOKEN|GH_TOKEN|GITHUB_TOKEN|GITHUB_COPILOT_API_TOKEN|COPILOT_API_URL|COPILOT_CLI_PATH)$/i.test(name)
          ? [] : [[name, value]]))
      client = await this.makeClient(directory, env, this.cliPath)
      const runtime = client
      return await deadline(runtime.start().then(() => {
        abort.signal.throwIfAborted()
        return use(runtime, directory, abort.signal)
      }), timeout, () => abort.abort())
    } finally {
      if (client) {
        const runtime = client
        let failed = abort.signal.aborted
        if (!failed) failed = await deadline(runtime.stop(), 2000).then((errors) => errors.length > 0, () => true)
        if (failed) await deadline(runtime.forceStop(), 3000).catch(() => undefined)
      }
      // Sessions in the app-owned directory are disposable; never clean up the account's CLI data.
      await rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
    }
  }

  async status(): Promise<CopilotStatus> {
    try {
      return await this.run(async (client, _directory, signal) => {
        const auth = await client.getAuthStatus()
        if (!auth.isAuthenticated) return { ready: false, models: [], message: signIn }
        signal.throwIfAborted()
        const models = choices(await client.listModels())
        return {
          ready: models.length > 0, models, login: auth.login || undefined,
          message: models.length ? `Copilot 已连接 · ${models.length} 个可用模型` : noModels
        }
      }, 18_000)
    } catch {
      return { ready: false, models: [], message: unavailable }
    }
  }

  request(model: string, instruction: string, story: string): Promise<string | undefined> {
    return this.run(async (client, directory, signal) => {
      if (!(await client.getAuthStatus()).isAuthenticated) throw new Error(signIn)
      signal.throwIfAborted()
      const models = choices(await client.listModels())
      const selected = model ? models.find((item) => item.id === model)
        : models.find((item) => item.id === 'auto') ?? models[0]
      if (!selected) throw new Error(noModels)
      signal.throwIfAborted()
      const session = await client.createSession({
        clientName: 'Little Hero', model: selected.id, workingDirectory: directory, configDir: directory,
        tools: [], availableTools: [], mcpServers: {}, infiniteSessions: { enabled: false },
        onPermissionRequest: () => ({ kind: 'denied-by-rules', rules: [] }),
        systemMessage: { mode: 'replace', content: instruction }
      })
      try {
        // The only user payload passed to Copilot is the reviewed story text.
        signal.throwIfAborted()
        const response = await session.sendAndWait({ prompt: story }, 30_000)
        return response?.data.content
      } finally {
        await deadline(client.deleteSession(session.sessionId), 1500).catch(() => undefined)
      }
    }, 40_000)
  }
}
