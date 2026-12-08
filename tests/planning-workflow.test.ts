import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Controller } from '../app/main/controller'
import { generateClip, requestScenePlan } from '../app/main/engines'
import { Library, newDraft, type Preferences } from '../app/main/state'
import { defaults } from '../app/shared/contract'

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    decryptString: () => 'fixture-key'
  }
}))
vi.mock('../app/main/engines', () => ({
  inspectEngine: async () => ({ ready: true }),
  generateClip: vi.fn(),
  requestScenePlan: vi.fn(),
  validateEndpoint: vi.fn()
}))

describe('project planning and video generation', () => {
  it('uses the selected provider for video and only uses cloud planning when configured', async () => {
    const root = await mkdtemp(join(tmpdir(), 'littlehero-planner-workflow-'))
    const library = new Library(root)
    const service = new Controller(library, { workspace: vi.fn(), generation: vi.fn(), model: vi.fn() })
    const front = { id: randomUUID(), role: 'front' as const }
    const draft = { ...newDraft(defaults.defaultOutput), title: '不传给策划模型的项目名', story: '在花园里看星星。' }
    const id = randomUUID()
    const endpoint = 'https://example.com/v1'
    const prefs: Preferences = {
      settings: { ...defaults, engine: 'local-api', localVideoModel: 'local-video', cloudId: id, cloudProfiles: [{
        id, endpoint, name: '测试方案', videoModel: 'cloud-video', plannerModel: 'story-fixture',
        allowsChildPortraits: true, noTraining: true, dpa: true, approvalEndpoint: endpoint, keyConfigured: false
      }] },
      sealedKeys: { [id]: { endpoint, box: 'encrypted-fixture' } }
    }
    try {
      await library.prepare()
      await library.setGuardian({ region: 'us', guardian: true, permission: true, content: true })
      await library.saveDraft({ ...draft, photos: [front] })
      await writeFile(library.photoPath(front.id), 'portrait fixture')
      await library.setPreferences(prefs)
      const local = await service.createProject(draft)
      expect(local.scenes[0].description).toBe(draft.story)
      expect(local.notes).toContain('由本机内置规则分镜。')
      expect(requestScenePlan).not.toHaveBeenCalled()
      expect(generateClip).toHaveBeenLastCalledWith(expect.objectContaining({ engine: 'local-api', model: 'local-video' }), expect.anything())

      await library.setPreferences({ ...prefs, settings: { ...prefs.settings, engine: 'cloud' } })
      vi.mocked(requestScenePlan).mockResolvedValueOnce({
        choices: [{ message: { content: '{"scenes":["在花园里望向星空。"]}' } }]
      })
      const online = await service.createProject(draft)
      expect(online.scenes[0].description).toBe('在花园里望向星空。')
      expect(online.notes).toContain('由所选策划模型分镜。')
      expect(requestScenePlan).toHaveBeenCalledExactlyOnceWith({ endpoint, key: 'fixture-key', model: 'story-fixture' }, [
        { role: 'system', content: expect.stringContaining('只输出 JSON') },
        { role: 'user', content: draft.story }
      ])
      const cloudVideo = expect.objectContaining({ engine: 'cloud', endpoint, model: 'cloud-video' })
      expect(generateClip).toHaveBeenLastCalledWith(cloudVideo,
        expect.objectContaining({ photos: [{ role: 'front', file: library.photoPath(front.id) }] }))

      vi.mocked(requestScenePlan).mockRejectedValueOnce(new Error('offline'))
      const fallback = await service.createProject(draft)
      expect(fallback.notes).toContain('由本机内置规则分镜。')
      expect(fallback.scenes[0].description).toBe(draft.story)
      expect(generateClip).toHaveBeenLastCalledWith(cloudVideo, expect.anything())
    } finally { await rm(root, { force: true, recursive: true }) }
  })
})
