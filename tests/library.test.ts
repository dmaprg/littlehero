import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Controller } from '../app/main/controller'
import { mediaResponse } from '../app/main/media'
import { cloudPlanner, planStory } from '../app/main/planning'
import { Library, newDraft, outputSchema, type ProjectRecord } from '../app/main/state'
import { defaults, photoSlots, type PhotoRole } from '../app/shared/contract'

async function usingLibrary<T>(work: (library: Library) => Promise<T>) {
  const dir = await mkdtemp(join(tmpdir(), 'littlehero-library-test-'))
  const library = new Library(dir)
  try {
    await library.prepare()
    return await work(library)
  } finally { await rm(dir, { recursive: true, force: true }) }
}

describe('local workbench storage', () => {
  it('records consent only when guardian, permission and prohibited-content checks are all affirmative', async () => {
    await usingLibrary(async (library) => {
      expect(await library.getGuardian()).toBe(false)
      expect(() => library.setGuardian({ region: 'us', guardian: true, permission: false, content: true })).toThrow()
      await library.setGuardian({ region: 'us', guardian: true, permission: true, content: true })
      expect(await library.getGuardian()).toBe(true)
    })
  })

  it('retains photos while referenced and prunes them after draft and project removal', async () => {
    await usingLibrary(async (library) => {
      const front = { id: randomUUID(), role: 'front' as const }
      const side = { id: randomUUID(), role: 'side' as const }
      const draft = { ...newDraft(defaults.defaultOutput), photos: [front, side] }
      await library.saveDraft(draft)
      await Promise.all([front, side].map((photo) => writeFile(library.photoPath(photo.id), 'fixture')))
      const project: ProjectRecord = {
        id: randomUUID(), title: '星星', createdAt: new Date().toISOString(), output: draft.output, engineName: '本地',
        notes: [], costume: '原创戏服', photos: [front], scenes: [{ index: 1, description: '一起读故事。', state: 'planned' }]
      }
      await library.saveProject(project)
      expect(await library.readProject(project.id)).toEqual(project)
      const cleared = { ...draft, photos: [] }
      await library.saveDraft(cleared)
      await library.prunePhotos(cleared, await library.listProjects())
      expect(await readdir(join(library.root, 'photos'))).toEqual([`${front.id}.jpg`])
      await library.deleteProject(project.id)
      await library.prunePhotos(cleared, await library.listProjects())
      expect(await readdir(join(library.root, 'photos'))).toEqual([])
    })
  })

  it('keeps legacy photo roles and persists both new side and oblique slots', async () => {
    await usingLibrary(async (library) => {
      const photo = (role: PhotoRole) => ({ id: randomUUID(), role })
      const legacyPhotos = (['front', 'side', 'angle', 'character'] as const).map(photo)
      const draft = { ...newDraft(defaults.defaultOutput), photos: legacyPhotos }
      const project: ProjectRecord = {
        id: randomUUID(), title: '星星', createdAt: new Date().toISOString(), output: draft.output, engineName: '本地',
        notes: [], costume: '原创戏服', photos: legacyPhotos.filter(({ role }) => role !== 'character'),
        scenes: [{ index: 1, description: '一起读故事。', state: 'planned' }]
      }
      await library.saveDraft(draft)
      await library.saveProject(project)
      expect(await library.loadDraft(draft.output)).toEqual(draft)
      expect(await library.readProject(project.id)).toEqual(project)

      const photos = photoSlots.map(photo)
      const allPortraits = photos.filter(({ role }) => role !== 'character')
      await library.saveDraft({ ...draft, photos })
      await library.saveProject({ ...project, photos: allPortraits })
      expect((await library.loadDraft(draft.output)).photos).toEqual(photos)
      expect((await library.readProject(project.id))?.photos).toEqual(allPortraits)
      const duplicateAngle = [photo('angle'), photo('angle-left')]
      expect(() => library.saveDraft({ ...draft, photos: duplicateAngle })).toThrow()
      await expect(library.saveProject({ ...project, photos: duplicateAngle })).rejects.toThrow()
      await expect(library.saveProject({ ...project, photos: [photo('character')] })).rejects.toThrow()
      expect((await library.loadDraft(draft.output)).photos).toEqual(photos)
      expect((await library.readProject(project.id))?.photos).toEqual(allPortraits)
    })
  })

  it('supports 1080p and rejects odd or out-of-range values', () => {
    expect(outputSchema.safeParse({ width: 1920, height: 1080, seconds: 5 }).success).toBe(true)
    expect(outputSchema.safeParse({ width: 1055, height: 720, seconds: 4 }).success).toBe(false)
    expect(outputSchema.safeParse({ width: 1280, height: 720, seconds: 30 }).success).toBe(false)
  })

  it('keeps video settings and saved credentials while dropping legacy Copilot preferences', async () => {
    await usingLibrary(async (library) => {
      const id = randomUUID()
      const endpoint = 'https://example.com/v1'
      const settings = { ...defaults, engine: 'cloud', cloudId: id, maxScenes: 7, cloudProfiles: [{
        id, endpoint, name: '测试方案', videoModel: 'video', plannerModel: 'planner',
        allowsChildPortraits: true, noTraining: true, dpa: true, approvalEndpoint: endpoint, keyConfigured: false
      }] }
      const sealedKeys = { [id]: { endpoint, box: 'encrypted-fixture' } }
      const file = join(library.root, 'preferences.json')
      await writeFile(file, JSON.stringify({
        settings: { ...settings, copilotEnabled: true, copilotModel: 'old-model' }, sealedKeys
      }))
      const current = await library.loadPreferences()
      expect(current).toEqual({ settings, sealedKeys })
      await library.setPreferences(current)
      expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(current)
    })
  })

  it('serves limited byte ranges for approved media', async () => {
    await usingLibrary(async (library) => {
      const id = randomUUID()
      const path = library.photoPath(id)
      await writeFile(path, '0123456789')
      const controller = { media: async (kind: string, value: string) => kind === 'photo' && value === id ? { path, mime: 'image/jpeg' } : null }
      const call = (url: string, range?: string) => mediaResponse(controller as unknown as Controller,
        new Request(url, { headers: range ? { Range: range } : undefined }))
      const response = await call(`littlehero-media://photo/${id}`, 'bytes=2-6')
      expect(response.status).toBe(206)
      expect(response.headers.get('content-range')).toBe('bytes 2-6/10')
      expect(await response.text()).toBe('23456')
      expect((await call(`littlehero-media://photo/${id}`, 'bytes=99-')).status).toBe(416)
      expect((await call(`littlehero-media://photo/${id}?anything`)).status).toBe(404)
    })
  })
})

describe('online planner safety', () => {
  it('falls back to local rules when the planner introduces a blocked scene', async () => {
    const send = vi.fn(async () => ({
      choices: [{ message: { content: JSON.stringify({ scenes: ['在花园里看星星。', '穿上比基尼。'] }) } }]
    }))
    const status = await planStory('1. 在花园里看星星。\n2. 向家人挥手。', 4, cloudPlanner({
      endpoint: 'https://example.com/v1', key: 'dummy-key', model: 'mock-model'
    }, send))
    expect(status.online).toBe(false)
    expect(status.descriptions).toHaveLength(2)
    expect(status.descriptions.join('')).not.toContain('比基尼')
    expect(send).toHaveBeenCalledOnce()
  })

  it('accepts valid planner JSON and falls back on invalid output or disconnect', async () => {
    const story = '在花园里看星星。'
    const valid = vi.fn(async () => '```json\n{"scenes":["在花园里望向星空。"]}\n```')
    expect(await planStory(story, 4, valid)).toEqual({ online: true, descriptions: ['在花园里望向星空。'] })
    expect(valid).toHaveBeenCalledWith(expect.stringContaining('4 镜以内'), story)
    for (const planner of [
      async () => '{"scenes":["穿上比基尼。"]}',
      async () => 'not JSON',
      async () => { throw new Error('offline') }
    ]) {
      expect(await planStory(story, 4, planner)).toEqual({ online: false, descriptions: [story] })
    }
  })
})
