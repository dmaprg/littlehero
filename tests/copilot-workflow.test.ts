import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Controller } from '../app/main/controller'
import { generateClip, requestScenePlan } from '../app/main/engines'
import { Library, newDraft } from '../app/main/state'
import { defaults } from '../app/shared/contract'

vi.mock('electron', () => ({}))
vi.mock('../app/main/engines', () => ({
  inspectEngine: async () => ({ ready: true }),
  generateClip: vi.fn(),
  requestScenePlan: vi.fn(),
  validateEndpoint: vi.fn()
}))

describe('Copilot and video engines', () => {
  it('only uses Copilot after opt-in and does not change the video provider, including on fallback', async () => {
    const root = await mkdtemp(join(tmpdir(), 'littlehero-planner-workflow-'))
    const library = new Library(root)
    const request = vi.fn(async () => '{"scenes":["在花园里望向星空。"]}')
    const service = new Controller(library, { workspace: vi.fn(), generation: vi.fn(), model: vi.fn() },
      { request, status: vi.fn() })
    const front = { id: randomUUID(), role: 'front' as const }
    const draft = { ...newDraft(defaults.defaultOutput), title: '不传给策划模型的项目名', story: '在花园里看星星。' }
    const settings = { ...defaults, engine: 'local-api' as const, localVideoModel: 'video-fixture', copilotModel: 'story-fixture' }
    try {
      await library.prepare()
      await library.setGuardian({ region: 'us', guardian: true, permission: true, content: true })
      await library.saveDraft({ ...draft, photos: [front] })
      await writeFile(library.photoPath(front.id), 'portrait fixture')
      await library.setPreferences({ settings, sealedKeys: {} })
      const local = await service.createProject(draft)
      expect(local.scenes[0].description).toBe(draft.story)
      expect(request).not.toHaveBeenCalled()

      await library.setPreferences({ settings: { ...settings, copilotEnabled: true }, sealedKeys: {} })
      const online = await service.createProject(draft)
      expect(online.scenes[0].description).toBe('在花园里望向星空。')
      expect(online.notes).toContain('由 GitHub Copilot 分镜。')
      expect(request).toHaveBeenCalledWith('story-fixture', expect.stringContaining('只输出 JSON'), draft.story)
      expect(generateClip).toHaveBeenLastCalledWith(
        expect.objectContaining({ engine: 'local-api', model: 'video-fixture' }),
        expect.objectContaining({ photos: [{ role: 'front', file: library.photoPath(front.id) }] })
      )

      request.mockRejectedValueOnce(new Error('no Copilot session'))
      const fallback = await service.createProject(draft)
      expect(fallback.notes).toContain('GitHub Copilot 未返回可用分镜，已改用本机内置规则。')
      expect(fallback.scenes[0].description).toBe(draft.story)
      expect(requestScenePlan).not.toHaveBeenCalled()
    } finally { await rm(root, { force: true, recursive: true }) }
  })
})
