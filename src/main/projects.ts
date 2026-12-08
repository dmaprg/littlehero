import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { creationBlockers } from '../shared/gate'
import type { AppSettings, ConsentState, Draft, ProjectDetail, ProjectProgress, ProjectSummary } from '../shared/models'
import { checkEndpoint } from '../shared/network'
import { composeVideoPrompt, reviewPrompt } from '../shared/safety'
import { readJson, writeJson } from './files'
import type { Library } from './library'
import type { LocalRuntime } from './local-runtime'
import { planScenes } from './planner'
import { storedProjectSchema, type StoredProject } from './schemas'
import { probeVideo, renderVideo, writeLabel } from './video-provider'

export class Studio {
  private busy = false

  constructor(private readonly deps: {
    mediaDir: string
    projectsDir: string
    library: Library
    runtime: LocalRuntime
    readSettings: () => Promise<AppSettings>
    readConsent: () => Promise<ConsentState>
    readSecret: () => Promise<string>
    notify: (progress: ProjectProgress) => void
  }) {}

  async list(): Promise<ProjectSummary[]> {
    const entries = await readdir(this.deps.projectsDir).catch(() => [])
    const projects: ProjectSummary[] = []
    for (const entry of entries) {
      const stored = storedProjectSchema.safeParse(await readJson(join(this.deps.projectsDir, entry, 'project.json')))
      if (stored.success) projects.push(this.summary(stored.data))
    }
    return projects.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async get(id: string): Promise<ProjectDetail> {
    return this.detail(await this.load(id))
  }

  async delete(id: string): Promise<void> {
    await rm(this.folder(id), { recursive: true, force: true })
    await this.deps.library.sweep()
  }

  async create(): Promise<ProjectDetail> {
    return this.exclusive(async () => {
      const settings = await this.deps.readSettings()
      const consent = await this.deps.readConsent()
      const draft = await this.deps.library.getDraft()
      const secret = await this.deps.readSecret()
      const reasons = creationBlockers(consent, settings, draft, Boolean(secret))
      if (reasons[0]) throw new Error(reasons[0])
      const review = reviewPrompt(draft.prompt)
      if (!review.ok) throw new Error(review.blocks[0]?.message || '这个故事不能生成。')
      const id = randomUUID()
      this.deps.notify({ projectId: id, phase: 'planning', message: '正在整理分镜…' })
      const displayName = draft.displayName.trim() || '小主角'
      const plan = await planScenes({
        prompt: review.safeText,
        displayName,
        characterBrief: review.characterBrief,
        maxScenes: settings.maxScenes,
        ...(await this.planner(settings, secret))
      })
      const notices = [...review.notices]
      let photos = draft.photos.map((photo) => ({ id: photo.id, role: photo.role }))
      if (review.rewroteCharacter && photos.some((photo) => photo.role === 'character')) {
        photos = photos.filter((photo) => photo.role !== 'character')
        notices.push('故事点名了商业角色，角色参考图不会发给模型。')
      }
      const now = new Date()
      const stored: StoredProject = {
        id,
        title: `${displayName} · ${now.getMonth() + 1}月${now.getDate()}日`,
        createdAt: now.toISOString(),
        status: 'planned',
        displayName,
        prompt: draft.prompt.trim(),
        safePrompt: review.safeText,
        notices,
        characterBrief: review.characterBrief,
        planSource: plan.source,
        width: draft.width,
        height: draft.height,
        durationSec: draft.durationSec,
        photos,
        scenes: plan.scenes.map((scene, index) => ({
          index: index + 1,
          narration: scene.narration,
          visual: scene.visual,
          videoPrompt: composeVideoPrompt(scene.visual, review.characterBrief, displayName),
          status: 'planned'
        }))
      }
      await this.save(stored)
      return this.detail(await this.renderStored(stored, settings, secret))
    })
  }

  async render(id: string): Promise<ProjectDetail> {
    return this.exclusive(async () => {
      const settings = await this.deps.readSettings()
      const consent = await this.deps.readConsent()
      const secret = await this.deps.readSecret()
      const stored = await this.load(id)
      const draft: Draft = {
        prompt: stored.prompt,
        displayName: stored.displayName,
        photos: stored.photos.map((photo) => ({ ...photo, previewUrl: '' })),
        characterConfirmed: true,
        width: stored.width,
        height: stored.height,
        durationSec: stored.durationSec
      }
      const reasons = creationBlockers(consent, settings, draft, Boolean(secret))
      if (reasons[0]) throw new Error(reasons[0])
      return this.detail(await this.renderStored(stored, settings, secret))
    })
  }

  private async renderStored(stored: StoredProject, settings: AppSettings, secret: string): Promise<StoredProject> {
    const kind = settings.provider
    const endpoint = kind === 'api' ? settings.apiEndpoint : settings.videoEndpoint
    const problem = endpoint.trim() ? checkEndpoint(endpoint, kind) : '还没有填写视频服务地址。'
    const link = problem ? { connected: false, endpoint, error: problem } : await probeVideo(endpoint, kind, kind === 'api' ? secret : '')
    if (!link.connected) {
      const readyCount = stored.scenes.filter((scene) => scene.status === 'ready').length
      if (readyCount === 0) stored.status = 'planned'
      else if (readyCount === stored.scenes.length) stored.status = 'ready'
      await this.save(stored)
      this.deps.notify({
        projectId: stored.id,
        phase: 'done',
        message: `分镜已经通过安全检查。${link.error || '连接视频模型后可以渲染。'}`
      })
      return stored
    }
    const references = []
    for (const photo of stored.photos) {
      references.push({ role: photo.role, dataUrl: await this.deps.library.dataUrl(photo.id) })
    }
    let ready = 0
    for (const scene of stored.scenes) {
      if (scene.status === 'ready' && scene.outputPath) {
        ready += 1
        continue
      }
      const visual = reviewPrompt(scene.visual)
      if (!visual.ok) {
        scene.status = 'error'
        scene.error = visual.blocks[0]?.message || '这一镜没有通过安全检查。'
        continue
      }
      scene.status = 'rendering'
      scene.error = undefined
      stored.status = 'rendering'
      await this.save(stored)
      this.deps.notify({
        projectId: stored.id,
        phase: 'rendering',
        sceneIndex: scene.index,
        message: `正在渲染第 ${scene.index} 镜…`
      })
      const prompt = composeVideoPrompt(visual.safeText, stored.characterBrief, stored.displayName)
      const dest = join(this.folder(stored.id), `scene-${scene.index}.mp4`)
      try {
        await renderVideo({
          endpoint,
          kind,
          apiKey: kind === 'api' ? secret : '',
          model: kind === 'api' ? settings.apiVideoModel : '',
          prompt,
          width: stored.width,
          height: stored.height,
          seconds: stored.durationSec,
          references,
          dest
        })
        await writeLabel(join(this.folder(stored.id), `scene-${scene.index}.json`), scene.index, prompt)
        scene.videoPrompt = prompt
        scene.outputPath = dest
        scene.status = 'ready'
        ready += 1
      } catch (error) {
        scene.status = 'error'
        scene.error = error instanceof Error ? error.message : '这一镜没有渲染成功。'
      }
      await this.save(stored)
    }
    stored.status = ready === stored.scenes.length ? 'ready' : 'error'
    await this.save(stored)
    this.deps.notify({
      projectId: stored.id,
      phase: 'done',
      message: stored.status === 'ready' ? '短片已完成，并标明为 AI 合成。' : '有的镜头没有渲染成功，可以稍后重试。'
    })
    return stored
  }

  private async planner(settings: AppSettings, secret: string): Promise<{ endpoint: string | null; model: string; apiKey: string }> {
    if (settings.provider === 'api') {
      return {
        endpoint: `${settings.apiEndpoint.replace(/\/$/, '')}/chat/completions`,
        model: settings.apiPlannerModel,
        apiKey: secret
      }
    }
    const runtime = await this.deps.runtime.status(true)
    if (!runtime.modelInstalled || !runtime.host || !runtime.model) {
      return { endpoint: null, model: '', apiKey: '' }
    }
    return {
      endpoint: `${runtime.host.replace(/\/$/, '')}/v1/chat/completions`,
      model: runtime.model,
      apiKey: ''
    }
  }

  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('上一部短片还在处理。')
    this.busy = true
    try {
      return await work()
    } finally {
      this.busy = false
    }
  }

  private folder(id: string): string {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new Error('项目无效。')
    }
    return join(this.deps.projectsDir, id)
  }

  private async load(id: string): Promise<StoredProject> {
    const stored = storedProjectSchema.safeParse(await readJson(join(this.folder(id), 'project.json')))
    if (!stored.success) throw new Error('找不到这部短片。')
    return stored.data
  }

  private async save(stored: StoredProject): Promise<void> {
    const folder = this.folder(stored.id)
    await mkdir(folder, { recursive: true })
    await writeJson(join(folder, 'project.json'), stored)
  }

  private summary(stored: StoredProject): ProjectSummary {
    return {
      id: stored.id,
      title: stored.title,
      createdAt: stored.createdAt,
      status: stored.status,
      sceneCount: stored.scenes.length,
      readyCount: stored.scenes.filter((scene) => scene.status === 'ready').length
    }
  }

  private async detail(stored: StoredProject): Promise<ProjectDetail> {
    return {
      ...this.summary(stored),
      displayName: stored.displayName,
      prompt: stored.prompt,
      safePrompt: stored.safePrompt,
      notices: stored.notices,
      characterBrief: stored.characterBrief,
      planSource: stored.planSource,
      width: stored.width,
      height: stored.height,
      durationSec: stored.durationSec,
      folderPath: this.folder(stored.id),
      photos: stored.photos.map((photo) => ({
        ...photo,
        previewUrl: this.deps.library.preview(join(this.deps.mediaDir, `${photo.id}.jpg`))
      })),
      scenes: stored.scenes
    }
  }
}
