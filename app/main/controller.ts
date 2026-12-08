import { randomUUID } from 'node:crypto'
import { copyFile, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dialog, nativeImage, type BrowserWindow } from 'electron'
import { z } from 'zod'
import { mediaScheme, photoSlot, type Draft, type ModelProgress, type Photo, type Project, type Workspace } from '../shared/contract'
import { makeScenePrompt, paletteNames, reviewStory } from '../shared/story-policy'
import { CopilotPlanner } from './copilot'
import { downloadWan, generateClip, inspectEngine } from './engines'
import { cloudPlanner, planStory, type Planner } from './planning'
import { activeName, activeProvider, publicSettings, updatePreferences } from './preferences'
import { Library, draftSchema, identifier, newDraft, roleSchema, settingsSchema, type DraftRecord, type ProjectRecord } from './state'

function message(error: unknown): string {
  if (error instanceof z.ZodError) return '输入无效，请检查项目名称、故事长度或输出数值。'
  return error instanceof Error ? error.message.slice(0, 360) : '操作未完成，请重试。'
}

function existing(file: string) {
  return stat(file).then((value) => value.isFile()).catch(() => false)
}

function photoView(photo: DraftRecord['photos'][number]): Photo {
  return { ...photo, previewUrl: `${mediaScheme}://photo/${photo.id}` }
}

export class Controller {
  private queue = Promise.resolve()
  private working = false
  private download: AbortController | undefined
  private transfer: ModelProgress = { active: false, percent: 0, message: '' }

  constructor(private readonly library: Library, private readonly notify: {
    workspace: () => void
    generation: (project: Project, note: string) => void
    model: (progress: ModelProgress) => void
  }, private readonly copilot: Pick<CopilotPlanner, 'request' | 'status'> = new CopilotPlanner()) {}

  private mutate<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.queue.then(fn)
    this.queue = result.then(() => undefined, () => undefined)
    return result
  }

  async workspace(): Promise<Workspace> {
    const prefs = await this.library.loadPreferences()
    const [guardian, draft, projects] = await Promise.all([
      this.library.getGuardian(), this.library.loadDraft(prefs.settings.defaultOutput), this.library.listProjects()
    ])
    return {
      guardian, draft: guardian ? await this.draftView(draft) : await this.draftView(newDraft(prefs.settings.defaultOutput)),
      projects: guardian ? await Promise.all(projects.map((project) => this.projectView(project))) : [],
      activeEngine: activeName(prefs.settings),
      busy: this.working
    }
  }

  async consent(input: unknown) {
    await this.library.setGuardian(input)
    this.notify.workspace()
  }

  saveDraft(input: unknown): Promise<void> {
    return this.mutate(async () => {
      await this.requireGuardian()
      const current = await this.draftRecord()
      const fields = draftSchema.parse(input)
      await this.library.saveDraft({
        ...current, ...fields,
        characterAllowed: fields.characterAllowed && current.photos.some((photo) => photo.role === 'character')
      })
    })
  }

  resetDraft(): Promise<Draft> {
    return this.mutate(async () => {
      await this.requireGuardian()
      this.requireIdle()
      const prefs = await this.library.loadPreferences()
      const draft = newDraft(prefs.settings.defaultOutput)
      await this.library.saveDraft(draft)
      await this.prune()
      return this.draftView(draft)
    })
  }

  async choosePhoto(input: unknown, parent: BrowserWindow): Promise<Photo | null> {
    const role = roleSchema.parse(input)
    await this.requireGuardian()
    this.requireIdle()
    const selected = await dialog.showOpenDialog(parent, {
      title: '选择参考照片', properties: ['openFile'],
      filters: [{ name: '照片', extensions: ['jpg', 'jpeg', 'png'] }]
    })
    const source = selected.filePaths[0]
    if (selected.canceled || !source) return null
    return this.mutate(async () => {
      await this.requireGuardian()
      this.requireIdle()
      const info = await stat(source)
      if (!info.isFile() || info.size > 20 * 1024 * 1024) throw new Error('请选择不超过 20 MB 的照片。')
      const image = nativeImage.createFromBuffer(await readFile(source))
      const { width, height } = image.getSize()
      if (image.isEmpty() || width < 64 || height < 64 || width * height > 40_000_000) {
        throw new Error('照片无法读取或尺寸不受支持（至少 64×64，最多 4000 万像素）。')
      }
      const max = Math.max(width, height)
      const size = max > 1280 ? { width: Math.round(width * 1280 / max), height: Math.round(height * 1280 / max) } : null
      const jpeg = (size ? image.resize({ ...size, quality: 'best' }) : image).toJPEG(86)
      const photo = { id: randomUUID(), role }
      const current = await this.draftRecord()
      await writeFile(this.library.photoPath(photo.id), jpeg, { mode: 0o600, flag: 'wx' })
      try {
        await this.library.saveDraft({
          ...current, characterAllowed: role === 'character' ? false : current.characterAllowed,
          photos: [...current.photos.filter((item) => photoSlot(item.role) !== photoSlot(role)), photo]
        })
      } catch (error) {
        await rm(this.library.photoPath(photo.id), { force: true })
        throw error
      }
      await this.prune()
      return photoView(photo)
    })
  }

  removePhoto(input: unknown) {
    return this.mutate(async () => {
      await this.requireGuardian()
      this.requireIdle()
      const role = roleSchema.parse(input)
      const current = await this.draftRecord()
      await this.library.saveDraft({
        ...current, characterAllowed: role === 'character' ? false : current.characterAllowed,
        photos: current.photos.filter((item) => photoSlot(item.role) !== photoSlot(role))
      })
      await this.prune()
    })
  }

  createProject(input: unknown): Promise<Project> {
    return this.exclusive(async () => {
      const prefs = await this.library.loadPreferences()
      const draft = await this.mutate(async () => {
        const current = await this.draftRecord()
        const result = { ...current, ...draftSchema.parse(input) }
        await this.library.saveDraft(result)
        return result
      })
      const front = draft.photos.find((photo) => photo.role === 'front')
      if (!front || !(await existing(this.library.photoPath(front.id)))) throw new Error('请先添加一张正面照片。')
      const character = draft.photos.find((photo) => photo.role === 'character')
      if (character && !draft.characterAllowed) throw new Error('请确认角色参考图的使用权，且不是可识别的商业角色。')
      const review = reviewStory(draft.story)
      const projectId = randomUUID()
      const notes = [...review.notes]
      let outfit = review.costume
      if (character && review.notes.length === 0) {
        const image = nativeImage.createFromPath(this.library.photoPath(character.id))
        const colors = image.isEmpty() ? [] : paletteNames(image.resize({ width: 18, height: 18 }).toBitmap())
        if (colors.length) outfit += `原创服装的色彩参考：${colors.join('、')}。不沿用任何参考图形。`
        notes.push('角色图只在本机提取粗略色彩，原图不会提供给模型。')
      } else if (character) notes.push('故事中的商业角色已原创化，未使用所附角色图。')
      let planner: Planner | undefined
      if (prefs.settings.copilotEnabled) {
        planner = (instruction, story) => this.copilot.request(prefs.settings.copilotModel, instruction, story)
      } else {
        try {
          const configured = activeProvider(prefs, true).planner
          if (configured) planner = cloudPlanner(configured)
        } catch {
          // An unavailable provider never prevents private, local planning.
        }
      }
      const plan = await planStory(review.text, prefs.settings.maxScenes, planner)
      notes.push(prefs.settings.copilotEnabled
        ? plan.online ? '由 GitHub Copilot 分镜。' : 'GitHub Copilot 未返回可用分镜，已改用本机内置规则。'
        : plan.online ? '由所选策划模型分镜。' : '由本机内置规则分镜。')
      const project: ProjectRecord = {
        id: projectId, title: draft.title || '未命名作品', createdAt: new Date().toISOString(),
        output: draft.output, engineName: activeName(prefs.settings), costume: outfit,
        notes: notes.slice(0, 28), photos: draft.photos.filter((photo) => photo.role !== 'character'),
        scenes: plan.descriptions.map((description, index) => ({ index: index + 1, description, state: 'planned' }))
      }
      await this.library.saveProject(project)
      await this.emit(project, `已生成 ${project.scenes.length} 个分镜。`)
      return this.render(project, prefs)
    })
  }

  retryProject(input: unknown): Promise<Project> {
    return this.exclusive(async () => {
      const id = identifier.parse(input)
      const project = await this.library.readProject(id)
      if (!project) throw new Error('找不到这个作品。')
      return this.render(project, await this.library.loadPreferences())
    })
  }

  deleteProject(input: unknown): Promise<void> {
    return this.mutate(async () => {
      await this.requireGuardian()
      this.requireIdle()
      await this.library.deleteProject(identifier.parse(input))
      await this.prune()
      this.notify.workspace()
    })
  }

  async exportClip(projectId: unknown, sceneIndex: unknown, reviewed: unknown, parent: BrowserWindow) {
    await this.requireGuardian()
    if (reviewed !== true) throw new Error('请先观看并复核该场景。')
    const id = identifier.parse(projectId)
    const index = z.number().int().min(1).max(8).parse(sceneIndex)
    const project = await this.library.readProject(id)
    const source = this.library.clipPath(id, index)
    if (!project?.scenes.some((scene) => scene.index === index && scene.state === 'ready') || !await existing(source)) {
      throw new Error('这一镜还没有可导出的视频。')
    }
    const title = project.title.replace(/[<>:"/\\|?*]/g, '_').slice(0, 44)
    const result = await dialog.showSaveDialog(parent, {
      title: '导出 AI 合成场景',
      defaultPath: `${title}-第${index}镜-AI合成.mp4`,
      filters: [{ name: 'MP4 视频', extensions: ['mp4'] }]
    })
    if (result.canceled || !result.filePath) return false
    await copyFile(source, result.filePath)
    return true
  }

  async settings() {
    return publicSettings(await this.library.loadPreferences())
  }

  saveSettings(settings: unknown, change: unknown) {
    return this.mutate(async () => {
      const prefs = updatePreferences(await this.library.loadPreferences(), settings, change)
      await this.library.setPreferences(prefs)
      this.notify.workspace()
      return publicSettings(prefs)
    })
  }

  async probe(settings: unknown) {
    try {
      const selected = settingsSchema.parse(settings)
      const { connection } = activeProvider(await this.library.loadPreferences(), await this.library.getGuardian(), selected)
      return await inspectEngine(connection)
    } catch (error) {
      return { ready: false, message: message(error) }
    }
  }

  checkCopilot() {
    return this.copilot.status()
  }

  modelProgress() {
    return this.transfer
  }

  async install(parent: BrowserWindow) {
    if (this.download) throw new Error('已有模型正在下载。')
    const controller = new AbortController()
    this.download = controller
    let status: ModelProgress = { active: false, percent: 0, message: '' }
    try {
      const selection = await dialog.showOpenDialog(parent, { title: '选择 ComfyUI 实际使用的 models 文件夹', properties: ['openDirectory'] })
      if (selection.canceled || !selection.filePaths[0]) return
      this.updateTransfer({ active: true, percent: 0, message: '正在检查可用空间和已安装文件…' })
      await downloadWan(selection.filePaths[0], AbortSignal.any([controller.signal, AbortSignal.timeout(6 * 60 * 60 * 1000)]),
        (progress) => this.updateTransfer(progress))
      status = { active: false, percent: 100, message: '模型已就绪。如果服务未识别，请重启 ComfyUI。' }
    } catch (error) {
      status = { active: false, percent: 0, message: controller.signal.aborted ? '已取消下载。' : message(error) }
    } finally {
      this.download = undefined
      this.updateTransfer(status)
    }
  }

  cancelInstall() {
    this.download?.abort()
  }

  async media(kind: string, id: string, index?: number): Promise<{ path: string; mime: string } | null> {
    if (!identifier.safeParse(id).success || !await this.library.getGuardian()) return null
    if (kind === 'photo' && index === undefined) {
      return { path: this.library.photoPath(id), mime: 'image/jpeg' }
    }
    if (kind === 'scene' && index !== undefined) {
      const record = await this.library.readProject(id)
      if (record?.scenes.some((scene) => scene.index === index && scene.state === 'ready')) {
        return { path: this.library.clipPath(id, index), mime: 'video/mp4' }
      }
    }
    return null
  }

  async prune() {
    await this.library.prunePhotos(await this.draftRecord(), await this.library.listProjects())
  }

  private updateTransfer(value: ModelProgress) {
    this.transfer = value
    this.notify.model(value)
  }

  private async render(project: ProjectRecord, prefs: Awaited<ReturnType<Library['loadPreferences']>>): Promise<Project> {
    let connection
    let offline = ''
    try {
      connection = activeProvider(prefs, true).connection
      const health = await inspectEngine(connection)
      if (!health.ready) offline = health.message
    } catch (error) {
      offline = message(error)
    }
    project.notes = project.notes.filter((note) => !note.startsWith('未渲染：'))
    if (offline || !connection) {
      const note = `未渲染：${offline || '视频引擎尚未连接。'}`
      project.notes.push(note.slice(0, 500))
      await this.library.saveProject(project)
      return this.emit(project, note)
    }
    project.engineName = activeName(prefs.settings)
    for (const scene of project.scenes) {
      const destination = this.library.clipPath(project.id, scene.index)
      if (scene.state === 'ready' && await existing(destination)) continue
      scene.state = 'working'
      delete scene.error
      await this.library.saveProject(project)
      await this.emit(project, `正在生成第 ${scene.index} / ${project.scenes.length} 镜…`)
      try {
        const safe = reviewStory(scene.description)
        await generateClip(connection, {
          prompt: makeScenePrompt(safe.text, project.costume), output: project.output, destination,
          timeoutMinutes: prefs.settings.timeoutMinutes,
          photos: project.photos.flatMap((photo) => photo.role === 'character' ? [] : [{ role: photo.role, file: this.library.photoPath(photo.id) }])
        })
        scene.state = 'ready'
      } catch (error) {
        scene.state = 'failed'
        scene.error = message(error)
      }
      await this.library.saveProject(project)
      await this.emit(project, scene.state === 'ready' ? `第 ${scene.index} 镜已生成。` : `第 ${scene.index} 镜未完成。`)
    }
    const ready = project.scenes.filter((scene) => scene.state === 'ready').length
    return this.emit(project, `已完成 ${ready} / ${project.scenes.length} 镜，可在工作区预览。`)
  }

  private async draftRecord(): Promise<DraftRecord> {
    return this.library.loadDraft((await this.library.loadPreferences()).settings.defaultOutput)
  }

  private async draftView(draft: DraftRecord): Promise<Draft> {
    const photos = await Promise.all(draft.photos.map(async (photo) =>
      await existing(this.library.photoPath(photo.id)) ? photoView(photo) : null))
    return { ...draft, photos: photos.filter((photo) => photo !== null) }
  }

  private async projectView(record: ProjectRecord): Promise<Project> {
    const { id, title, createdAt, output, engineName, notes } = record
    const scenes = await Promise.all(record.scenes.map(async (scene) => {
      if (scene.state === 'ready') {
        return await existing(this.library.clipPath(id, scene.index))
          ? { ...scene, previewUrl: `${mediaScheme}://scene/${id}/${scene.index}` }
          : { ...scene, state: 'failed' as const, error: '本机找不到这个视频，重试可重新生成。' }
      }
      return scene.state === 'working' && !this.working
        ? { ...scene, state: 'failed' as const, error: '上次渲染已中断，可重试。' } : scene
    }))
    return { id, title, createdAt, output, engineName, notes, scenes }
  }

  private async emit(record: ProjectRecord, note: string) {
    const project = await this.projectView(record)
    this.notify.generation(project, note)
    return project
  }

  private requireIdle() {
    if (this.working) throw new Error('正在生成作品，请等当前任务结束。')
  }

  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    this.requireIdle()
    this.working = true
    try {
      await this.requireGuardian()
      return await work()
    } finally {
      this.working = false
      this.notify.workspace()
    }
  }

  private async requireGuardian() {
    if (!await this.library.getGuardian()) throw new Error('请先完成监护人确认。')
  }
}

export const ipcErrorMessage = message
