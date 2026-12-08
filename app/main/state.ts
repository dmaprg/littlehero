import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { defaults, photoRoles, photoSlot, photoSlots, portraitSlots, type DraftFields, type Output } from '../shared/contract'

export const identifier = z.uuid()
export const roleSchema = z.enum(photoRoles)
const even = z.number().int().min(256).max(1920).multipleOf(2)
export const outputSchema = z.object({
  width: even,
  height: even,
  seconds: z.number().int().min(4).max(12)
})
export const draftSchema = z.object({
  title: z.string().trim().max(48),
  story: z.string().max(5000),
  characterAllowed: z.boolean(),
  output: outputSchema
})
const photoRecord = z.object({ id: identifier, role: roleSchema })
const uniqueSlots = (photos: z.infer<typeof photoRecord>[]) =>
  new Set(photos.map(({ role }) => photoSlot(role))).size === photos.length
const storedDraft = draftSchema.extend({ photos: z.array(photoRecord).max(photoSlots.length).refine(uniqueSlots) })
const approvalInput = z.object({ region: z.enum(['cn', 'us', 'eu', 'other']), guardian: z.literal(true),
  permission: z.literal(true), content: z.literal(true) })
export { approvalInput }
const approval = approvalInput.extend({ edition: z.literal(2), date: z.iso.datetime() })
const cloudProfile = z.object({
  id: identifier, name: z.string().trim().min(1).max(50), endpoint: z.string().trim().max(260),
  videoModel: z.string().trim().max(100), plannerModel: z.string().trim().max(100),
  allowsChildPortraits: z.boolean(), noTraining: z.boolean(), dpa: z.boolean(),
  approvalEndpoint: z.string().trim().max(260), keyConfigured: z.boolean().default(false)
})
export const settingsSchema = z.object({
  engine: z.enum(['comfy', 'local-api', 'cloud']), comfyUrl: z.string().trim().max(260),
  localUrl: z.string().trim().max(260), localVideoModel: z.string().trim().max(100),
  cloudProfiles: z.array(cloudProfile).max(10).refine((profiles) =>
    new Set(profiles.map((profile) => profile.id)).size === profiles.length),
  cloudId: z.union([identifier, z.literal('')]),
  copilotEnabled: z.boolean().default(defaults.copilotEnabled),
  copilotModel: z.string().trim().max(200).default(defaults.copilotModel),
  maxScenes: z.number().int().min(1).max(8), timeoutMinutes: z.number().int().min(1).max(90),
  defaultOutput: outputSchema
})
const preferences = z.object({
  settings: settingsSchema,
  sealedKeys: z.record(z.uuid(), z.object({ endpoint: z.string().max(260), box: z.string().max(2048) }))
})
const storedScene = z.object({
  index: z.number().int().min(1).max(8), description: z.string().min(1).max(12_000),
  state: z.enum(['planned', 'working', 'ready', 'failed']), error: z.string().max(400).optional()
})
const storedProject = z.object({
  id: identifier, title: z.string().min(1).max(48), createdAt: z.iso.datetime(), output: outputSchema,
  engineName: z.string().max(80), notes: z.array(z.string().max(500)).max(30),
  costume: z.string().max(4000), photos: z.array(photoRecord).max(portraitSlots.length)
    .refine((photos) => uniqueSlots(photos) && photos.every(({ role }) => role !== 'character')),
  scenes: z.array(storedScene).min(1).max(8)
})

export type DraftRecord = z.infer<typeof storedDraft>
export type ProjectRecord = z.infer<typeof storedProject>
export type Preferences = z.infer<typeof preferences>

export function newDraft(output: Output): DraftRecord {
  return { title: '', story: '', characterAllowed: false, output: { ...output }, photos: [] }
}

async function get<T>(file: string, schema: z.ZodType<T>): Promise<T | undefined> {
  const raw = await readFile(file, 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return undefined
    throw error
  })
  if (raw === undefined) return undefined
  try {
    const parsed = schema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

async function put(file: string, value: unknown): Promise<void> {
  const part = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(part, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
    await rename(part, file)
  } finally {
    await rm(part, { force: true })
  }
}

export class Library {
  constructor(readonly root: string) {}

  async prepare() {
    await Promise.all(['photos', 'projects'].map((folder) => mkdir(join(this.root, folder), { recursive: true, mode: 0o700 })))
  }

  async loadPreferences(): Promise<Preferences> {
    return await get(join(this.root, 'preferences.json'), preferences)
      ?? { settings: structuredClone(defaults), sealedKeys: {} }
  }

  setPreferences(value: Preferences) {
    return put(join(this.root, 'preferences.json'), preferences.parse(value))
  }

  async getGuardian() {
    return Boolean(await get(join(this.root, 'guardian.json'), approval))
  }

  setGuardian(input: unknown) {
    return put(join(this.root, 'guardian.json'), {
      ...approvalInput.parse(input), edition: 2, date: new Date().toISOString()
    })
  }

  async loadDraft(output: Output): Promise<DraftRecord> {
    return await get(join(this.root, 'draft.json'), storedDraft) ?? newDraft(output)
  }

  saveDraft(draft: DraftFields & Pick<DraftRecord, 'photos'>) {
    return put(join(this.root, 'draft.json'), storedDraft.parse(draft))
  }

  photoPath(id: string) {
    return join(this.root, 'photos', `${identifier.parse(id)}.jpg`)
  }

  private projectPath(id: string) {
    return join(this.root, 'projects', identifier.parse(id))
  }

  clipPath(id: string, index: number) {
    return join(this.projectPath(id), `${z.number().int().min(1).max(8).parse(index)}.mp4`)
  }

  async listProjects(): Promise<ProjectRecord[]> {
    const dirs = await readdir(join(this.root, 'projects'), { withFileTypes: true })
    const all = await Promise.all(dirs.filter((entry) => entry.isDirectory() && identifier.safeParse(entry.name).success)
      .map((entry) => this.readProject(entry.name)))
    return all.filter((project) => project !== undefined).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async readProject(id: string) {
    const project = await get(join(this.projectPath(id), 'project.json'), storedProject)
    if (!project || project.id !== id) return undefined
    return project
  }

  async saveProject(project: ProjectRecord) {
    const path = this.projectPath(project.id)
    await mkdir(path, { mode: 0o700, recursive: true })
    await put(join(path, 'project.json'), storedProject.parse(project))
  }

  async deleteProject(id: string) {
    await rm(this.projectPath(id), { recursive: true, force: true })
  }

  async prunePhotos(draft: DraftRecord, projects: ProjectRecord[]) {
    const retained = new Set([draft, ...projects].flatMap((record) => record.photos.map((photo) => photo.id)))
    const folder = join(this.root, 'photos')
    const names = await readdir(folder)
    await Promise.all(names.filter((name) => {
      const id = name.slice(0, -4)
      return name.endsWith('.jpg') && identifier.safeParse(id).success && !retained.has(id)
    }).map((name) => rm(join(folder, name), { force: true })))
  }
}
