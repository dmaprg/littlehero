import { randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dialog, nativeImage, type BrowserWindow } from 'electron'
import { emptyDraft, type Draft, type DraftPhoto, type PhotoRole } from '../shared/models'
import { readJson, writeJson } from './files'
import { parseDraft, storedProjectSchema, draftSchema } from './schemas'

const MAX_BYTES = 20 * 1024 * 1024

export class Library {
  constructor(
    private readonly mediaDir: string,
    private readonly projectsDir: string,
    private readonly draftFile: string
  ) {}

  async getDraft(): Promise<Draft> {
    const stored = parseDraft(await readJson(this.draftFile))
    const photos: DraftPhoto[] = []
    for (const photo of stored.photos) {
      const previewUrl = this.preview(this.mediaPath(photo.id))
      if (!previewUrl) continue
      photos.push({ ...photo, previewUrl })
    }
    return { ...emptyDraft(), ...stored, photos }
  }

  async saveDraft(input: unknown): Promise<Draft> {
    const parsed = draftSchema.safeParse(input)
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message || '草稿无法保存。')
    const photos = []
    for (const photo of parsed.data.photos) {
      if (!(await this.exists(this.mediaPath(photo.id)))) continue
      photos.push(photo)
    }
    const unique = new Map(photos.map((photo) => [photo.role, photo]))
    await writeJson(this.draftFile, { ...parsed.data, photos: [...unique.values()] })
    return this.getDraft()
  }

  async choosePhoto(role: PhotoRole, parent: BrowserWindow | null): Promise<DraftPhoto | null> {
    const options: Electron.OpenDialogOptions = {
      title: '选择照片',
      properties: ['openFile'],
      filters: [{ name: '照片', extensions: ['jpg', 'jpeg', 'png', 'webp'] }]
    }
    const selected = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    const source = selected.filePaths[0]
    if (!source) return null
    const imported = await this.importFile(source)
    const draft = await this.getDraft()
    const previous = draft.photos.find((photo) => photo.role === role)
    const photos = draft.photos.filter((photo) => photo.role !== role)
    photos.push({ id: imported.id, role, previewUrl: imported.previewUrl })
    await this.saveDraft({ ...draft, photos })
    if (previous) await this.sweep()
    return { id: imported.id, role, previewUrl: imported.previewUrl }
  }

  async discardPhoto(id: string): Promise<Draft> {
    const draft = await this.getDraft()
    await this.saveDraft({ ...draft, photos: draft.photos.filter((photo) => photo.id !== id) })
    await this.sweep()
    return this.getDraft()
  }

  async dataUrl(id: string): Promise<string> {
    const bytes = await readFile(this.mediaPath(id))
    return `data:image/jpeg;base64,${bytes.toString('base64')}`
  }

  preview(file: string): string {
    const image = nativeImage.createFromPath(file)
    if (image.isEmpty()) return ''
    const width = Math.max(1, Math.min(480, image.getSize().width || 480))
    return `data:image/jpeg;base64,${image.resize({ width, quality: 'good' }).toJPEG(76).toString('base64')}`
  }

  async sweep(): Promise<void> {
    const used = await this.referencedIds()
    const entries = await readdir(this.mediaDir).catch(() => [])
    for (const entry of entries) {
      const id = entry.replace(/\.jpg$/i, '')
      if (!entry.toLowerCase().endsWith('.jpg') || used.has(id)) continue
      await rm(join(this.mediaDir, entry), { force: true })
    }
  }

  private async importFile(source: string): Promise<{ id: string; previewUrl: string }> {
    const info = await stat(source)
    if (!info.isFile() || info.size > MAX_BYTES) throw new Error('请选择 20 MB 以内的照片。')
    const image = nativeImage.createFromPath(source)
    if (image.isEmpty()) throw new Error('这张照片无法读取。')
    await mkdir(this.mediaDir, { recursive: true })
    const size = image.getSize()
    const edge = Math.max(size.width, size.height)
    const sized = edge > 1280 ? image.resize({ width: Math.max(1, Math.round(size.width * (1280 / edge))), quality: 'good' }) : image
    const id = randomUUID()
    await writeFile(this.mediaPath(id), sized.toJPEG(84))
    return { id, previewUrl: this.preview(this.mediaPath(id)) }
  }

  private mediaPath(id: string): string {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new Error('照片无效。')
    }
    return join(this.mediaDir, `${id}.jpg`)
  }

  private async exists(file: string): Promise<boolean> {
    return stat(file).then((info) => info.isFile()).catch(() => false)
  }

  private async referencedIds(): Promise<Set<string>> {
    const used = new Set<string>()
    const draft = parseDraft(await readJson(this.draftFile))
    for (const photo of draft.photos) used.add(photo.id)
    const projects = await readdir(this.projectsDir).catch(() => [])
    for (const entry of projects) {
      const stored = storedProjectSchema.safeParse(await readJson(join(this.projectsDir, entry, 'project.json')))
      if (!stored.success) continue
      for (const photo of stored.data.photos) used.add(photo.id)
    }
    return used
  }
}
