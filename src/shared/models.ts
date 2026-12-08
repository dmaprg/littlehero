export const POLICY_VERSION = '1'

export const photoRoles = ['front', 'side', 'threeQuarter', 'character'] as const
export type PhotoRole = (typeof photoRoles)[number]

export const regions = ['us', 'eu', 'cn', 'other'] as const
export type Region = (typeof regions)[number]

export const providers = ['local', 'api'] as const
export type ProviderKind = (typeof providers)[number]

export interface ConsentState {
  accepted: boolean
  policyVersion: string
  region: Region | null
  guardian: boolean
  likeness: boolean
  prohibited: boolean
  syntheticLabel: boolean
  regionDuties: boolean
  consentedAt: string | null
}

export interface AppSettings {
  provider: ProviderKind
  plannerModel: string
  videoEndpoint: string
  apiEndpoint: string
  apiPlannerModel: string
  apiVideoModel: string
  noTrainingConfirmed: boolean
  dpaConfirmed: boolean
  maxScenes: number
  width: number
  height: number
  durationSec: number
}

export interface DraftPhoto {
  id: string
  role: PhotoRole
  previewUrl: string
}

export interface Draft {
  prompt: string
  displayName: string
  photos: DraftPhoto[]
  characterConfirmed: boolean
  width: number
  height: number
  durationSec: number
}

export interface Scene {
  index: number
  narration: string
  visual: string
  videoPrompt: string
  status: 'planned' | 'rendering' | 'ready' | 'error'
  outputPath?: string
  error?: string
}

export interface ProjectSummary {
  id: string
  title: string
  createdAt: string
  status: 'planned' | 'rendering' | 'ready' | 'error'
  sceneCount: number
  readyCount: number
}

export interface ProjectDetail extends ProjectSummary {
  displayName: string
  prompt: string
  safePrompt: string
  notices: string[]
  characterBrief: string
  planSource: 'model' | 'builtin'
  width: number
  height: number
  durationSec: number
  folderPath: string
  photos: DraftPhoto[]
  scenes: Scene[]
}

export interface SettingsSnapshot {
  settings: AppSettings
  apiKeyConfigured: boolean
}

export interface RuntimeStatus {
  phase:
    | 'idle'
    | 'downloading-runtime'
    | 'extracting-runtime'
    | 'starting'
    | 'downloading-model'
    | 'configuring-model'
    | 'ready'
    | 'error'
  runtimeInstalled: boolean
  serviceRunning: boolean
  modelInstalled: boolean
  host: string
  model: string
  message?: string
  progress?: number
  error?: string
}

export interface VideoLinkStatus {
  connected: boolean
  endpoint: string
  error?: string
}

export interface ProjectProgress {
  projectId: string
  phase: 'checking' | 'planning' | 'rendering' | 'done' | 'error'
  message: string
  sceneIndex?: number
}

export interface LittleHeroApi {
  getConsent(): Promise<ConsentState>
  saveConsent(input: {
    region: Region
    guardian: true
    likeness: true
    prohibited: true
    syntheticLabel: true
    regionDuties: true
  }): Promise<ConsentState>
  getSettings(): Promise<SettingsSnapshot>
  saveSettings(input: AppSettings): Promise<SettingsSnapshot>
  secretStatus(): Promise<{ configured: boolean }>
  setSecret(key: string): Promise<{ configured: boolean }>
  getDraft(): Promise<Draft>
  saveDraft(draft: Draft): Promise<void>
  choosePhoto(role: PhotoRole): Promise<DraftPhoto | null>
  discardPhoto(id: string): Promise<Draft>
  listProjects(): Promise<ProjectSummary[]>
  getProject(id: string): Promise<ProjectDetail>
  deleteProject(id: string): Promise<void>
  createProject(): Promise<ProjectDetail>
  renderProject(id: string): Promise<ProjectDetail>
  runtimeStatus(): Promise<RuntimeStatus>
  installRuntime(): Promise<RuntimeStatus>
  videoStatus(): Promise<VideoLinkStatus>
  onRuntime(callback: (status: RuntimeStatus) => void): () => void
  onProjectProgress(callback: (progress: ProjectProgress) => void): () => void
  showItem(filePath: string): Promise<void>
}

export const emptyConsent = (): ConsentState => ({
  accepted: false,
  policyVersion: POLICY_VERSION,
  region: null,
  guardian: false,
  likeness: false,
  prohibited: false,
  syntheticLabel: false,
  regionDuties: false,
  consentedAt: null
})

export const defaultSettings = (): AppSettings => ({
  provider: 'local',
  plannerModel: 'littlehero-planner',
  videoEndpoint: 'http://127.0.0.1:8788/v1',
  apiEndpoint: '',
  apiPlannerModel: '',
  apiVideoModel: '',
  noTrainingConfirmed: false,
  dpaConfirmed: false,
  maxScenes: 4,
  width: 1280,
  height: 720,
  durationSec: 6
})

export const emptyDraft = (): Draft => ({
  prompt: '',
  displayName: '',
  photos: [],
  characterConfirmed: false,
  width: 1280,
  height: 720,
  durationSec: 6
})

export const resolutionPresets = [
  { width: 1280, height: 720, label: '1280 × 720' },
  { width: 1920, height: 1080, label: '1920 × 1080' },
  { width: 720, height: 1280, label: '720 × 1280' },
  { width: 1080, height: 1920, label: '1080 × 1920' }
] as const

export const durationPresets = [4, 6, 8, 10, 12] as const
