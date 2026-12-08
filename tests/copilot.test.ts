import { access } from 'node:fs/promises'
import { join } from 'node:path'
import type { CopilotClient, ModelInfo } from '@github/copilot-sdk'
import { describe, expect, it, vi } from 'vitest'
import { CopilotPlanner, copilotCliPath, copilotLoginCommand } from '../app/main/copilot'

const enabled = { id: 'planner', name: 'Planner' } as ModelInfo
const blocked = { id: 'blocked', name: 'Blocked', policy: { state: 'disabled', terms: '' } } as ModelInfo

function setup(isAuthenticated = true) {
  const sendAndWait = vi.fn(async () => ({ data: { content: '{"scenes":["在花园里看星星。"]}' } }))
  const client = {
    start: vi.fn(async () => undefined),
    getAuthStatus: vi.fn(async () => ({ isAuthenticated, login: 'test-guardian', token: 'not-for-renderer' })),
    listModels: vi.fn(async () => [blocked, enabled]),
    createSession: vi.fn(async () => ({ sessionId: 'session', sendAndWait })),
    deleteSession: vi.fn(async () => undefined),
    stop: vi.fn(async (): Promise<Error[]> => []),
    forceStop: vi.fn(async () => undefined)
  }
  const create = vi.fn(async (_directory: string, _env: Record<string, string>) => client as unknown as CopilotClient)
  return { client, create, sendAndWait, planner: new CopilotPlanner(undefined, create) }
}

describe('Copilot subscription planner', () => {
  it('uses physical executables outside the Electron archive on both platforms', () => {
    const root = join('LittleHero', 'resources', 'app.asar.unpacked')
    const base = join(root, 'node_modules', '@github')
    expect(copilotCliPath(root, 'win32', 'x64')).toBe(join(base, 'copilot-win32-x64', 'copilot.exe'))
    expect(copilotCliPath(root, 'darwin', 'arm64')).toBe(join(base, 'copilot-darwin-arm64', 'copilot'))
    expect(copilotLoginCommand("C:\\User's folder\\copilot.exe", 'win32'))
      .toBe("& 'C:\\User''s folder\\copilot.exe' --no-auto-update --disable-builtin-mcps --no-custom-instructions")
    expect(copilotLoginCommand("/User's folder/copilot", 'darwin'))
      .toBe("'/User'\\''s folder/copilot' --no-auto-update --disable-builtin-mcps --no-custom-instructions")
  })

  it('reports a signed-out account without enumerating models or invoking inference', async () => {
    const { client, planner } = setup(false)
    expect(await planner.status()).toMatchObject({ ready: false, models: [], message: expect.stringContaining('未登录') })
    expect(client.listModels).not.toHaveBeenCalled()
    expect(client.createSession).not.toHaveBeenCalled()
    expect(client.stop).toHaveBeenCalledOnce()
  })

  it('exposes only the account name and eligible models', async () => {
    const { planner } = setup()
    const status = await planner.status()
    expect(status).toEqual({ ready: true, login: 'test-guardian', models: [{ id: 'planner', name: 'Planner' }], message: expect.any(String) })
  })

  it('uses a tool-free short-lived session and sends only the reviewed text', async () => {
    const { client, create, planner, sendAndWait } = setup()
    expect(await planner.request('', 'Only storyboard JSON.', '在花园里看星星。')).toContain('星星')
    const directory = create.mock.calls[0][0]
    expect(client.createSession).toHaveBeenCalledWith(expect.objectContaining({
      model: 'planner', workingDirectory: directory, configDir: directory,
      tools: [], availableTools: [], mcpServers: {}, infiniteSessions: { enabled: false },
      systemMessage: { mode: 'replace', content: 'Only storyboard JSON.' }
    }))
    expect(sendAndWait).toHaveBeenCalledWith({ prompt: '在花园里看星星。' }, 30_000)
    expect(client.deleteSession).toHaveBeenCalledWith('session')
    expect(client.stop).toHaveBeenCalledOnce()
    await expect(access(directory)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('does not silently switch to another Copilot model when the saved one is unavailable', async () => {
    const { client, planner } = setup()
    await expect(planner.request('blocked', 'Storyboard JSON.', '在花园里看星星。')).rejects.toThrow('没有可用')
    expect(client.createSession).not.toHaveBeenCalled()
    expect(client.stop).toHaveBeenCalledOnce()
  })

  it('forces runtime cleanup if graceful shutdown fails', async () => {
    const { client, planner } = setup()
    client.stop.mockResolvedValueOnce([new Error('runtime stalled')])
    expect((await planner.status()).ready).toBe(true)
    expect(client.forceStop).toHaveBeenCalledOnce()
  })
})
