export const portraitSlots = ['front', 'side', 'side-2', 'angle-left', 'angle-right'] as const
export const photoSlots = [...portraitSlots, 'character'] as const
export const photoRoles = [...photoSlots, 'angle'] as const
export type PhotoRole = typeof photoRoles[number]
export type PortraitRole = Exclude<PhotoRole, 'character'>

// Old drafts have an angle photo without direction. Keep it in the first
// oblique slot until it is replaced; never silently relabel its direction.
export const photoSlot = (role: PhotoRole) => role === 'angle' ? 'angle-left' : role
export type Region = 'cn' | 'us' | 'eu' | 'other'
export type Engine = 'comfy' | 'local-api' | 'cloud'

export interface Output {
  width: number
  height: number
  seconds: number
}

export interface Photo {
  id: string
  role: PhotoRole
  previewUrl: string
}

export interface DraftFields {
  title: string
  story: string
  characterAllowed: boolean
  output: Output
}

export interface Draft extends DraftFields {
  photos: Photo[]
}

export interface GuardianInput {
  region: Region
  guardian: boolean
  permission: boolean
  content: boolean
}

export interface Scene {
  index: number
  description: string
  state: 'planned' | 'working' | 'ready' | 'failed'
  previewUrl?: string
  error?: string
}

export interface Project {
  id: string
  title: string
  createdAt: string
  output: Output
  engineName: string
  notes: string[]
  scenes: Scene[]
}

export interface Workspace {
  guardian: boolean
  draft: Draft
  projects: Project[]
  activeEngine: string
  busy: boolean
}

export interface CloudProfile {
  id: string
  name: string
  endpoint: string
  videoModel: string
  plannerModel: string
  allowsChildPortraits: boolean
  noTraining: boolean
  dpa: boolean
  approvalEndpoint: string
  keyConfigured: boolean
}

export interface AiSettings {
  engine: Engine
  comfyUrl: string
  localUrl: string
  localVideoModel: string
  cloudProfiles: CloudProfile[]
  cloudId: string
  copilotEnabled: boolean
  copilotModel: string
  maxScenes: number
  timeoutMinutes: number
  defaultOutput: Output
}

export interface ProviderStatus {
  ready: boolean
  message: string
}

export interface CopilotStatus extends ProviderStatus {
  login?: string
  models: { id: string; name: string }[]
}

export interface ModelProgress {
  percent: number
  message: string
  active: boolean
}

export interface GenerationUpdate {
  project: Project
  message: string
}

export interface HeroAPI {
  getWorkspace(): Promise<Workspace>
  saveDraft(fields: DraftFields): Promise<void>
  resetDraft(): Promise<Draft>
  choosePhoto(role: PhotoRole): Promise<Photo | null>
  removePhoto(role: PhotoRole): Promise<void>
  giveConsent(input: GuardianInput): Promise<void>
  createProject(fields: DraftFields): Promise<Project>
  retryProject(id: string): Promise<Project>
  deleteProject(id: string): Promise<void>
  exportClip(projectId: string, sceneIndex: number, reviewed: boolean): Promise<boolean>
  openSettings(): Promise<void>
  closeSettings(): Promise<void>
  getAiSettings(): Promise<AiSettings>
  saveAiSettings(settings: AiSettings, keyUpdates?: { profileId: string; key: string }[]): Promise<AiSettings>
  probeProvider(settings: AiSettings): Promise<ProviderStatus>
  checkCopilot(): Promise<CopilotStatus>
  copyCopilotLoginCommand(): Promise<void>
  installWan(): Promise<void>
  cancelWan(): Promise<void>
  getModelProgress(): Promise<ModelProgress>
  onModelProgress(listener: (progress: ModelProgress) => void): () => void
  onGeneration(listener: (update: GenerationUpdate) => void): () => void
  onWorkspaceChange(listener: () => void): () => void
}

export const defaults: AiSettings = {
  engine: 'comfy',
  comfyUrl: 'http://127.0.0.1:8188',
  localUrl: 'http://127.0.0.1:8788/v1',
  localVideoModel: '',
  cloudProfiles: [],
  cloudId: '',
  copilotEnabled: false,
  copilotModel: '',
  maxScenes: 5,
  timeoutMinutes: 30,
  defaultOutput: { width: 1280, height: 720, seconds: 4 }
}

export const engineNames: Record<Engine, string> = {
  comfy: '本地 · Wan 2.2',
  'local-api': '本地 · 兼容 API',
  cloud: '云端 API'
}

export const mediaScheme = 'littlehero-media'
