import { isAbsolute, join, relative, resolve } from 'node:path'
import { ZodError } from 'zod'
import {
  app,
  BrowserWindow,
  ipcMain,
  session,
  shell
} from 'electron'
import { IPC } from '../shared/ipc'
import {
  emptyConsent,
  POLICY_VERSION,
  type ConsentState,
  type PhotoRole,
  type ProjectProgress,
  type RuntimeStatus
} from '../shared/models'
import { checkEndpoint } from '../shared/network'
import { readJson, writeJson } from './files'
import { Library } from './library'
import { LocalRuntime } from './local-runtime'
import { Studio } from './projects'
import { consentInputSchema, parseSettings, settingsSchema, storedConsentSchema } from './schemas'
import { readSecret, writeSecret } from './secrets'
import { probeVideo } from './video-provider'

const root = () => app.getPath('userData')
const mediaDir = () => join(root(), 'media')
const projectsDir = () => join(root(), 'projects')
const settingsFile = () => join(root(), 'littlehero-settings.json')
const consentFile = () => join(root(), 'littlehero-consent.json')
const draftFile = () => join(root(), 'littlehero-draft.json')
const secretFile = () => join(root(), 'littlehero-api-key.bin')

let mainWindow: BrowserWindow | null = null
let library: Library
let runtime: LocalRuntime
let studio: Studio

function broadcast(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send(channel, payload)
  }
}

function message(error: unknown): string {
  if (error instanceof ZodError) return error.issues[0]?.message || '输入无效。'
  if (error instanceof Error) return error.message
  return '没有完成这项操作。'
}

function handle(
  channel: string,
  listener: (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown
): void {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return await listener(event, ...args)
    } catch (error) {
      throw new Error(message(error))
    }
  })
}

async function readSettings() {
  return parseSettings(await readJson(settingsFile()))
}

async function readConsent(): Promise<ConsentState> {
  const parsed = storedConsentSchema.safeParse(await readJson(consentFile()))
  if (!parsed.success || parsed.data.policyVersion !== POLICY_VERSION) return emptyConsent()
  return parsed.data
}

function insideUserData(target: string): boolean {
  const rel = relative(resolve(root()), resolve(target))
  return Boolean(target) && (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)))
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1180,
    minHeight: 760,
    show: false,
    title: 'Little Hero',
    backgroundColor: '#0e0e0c',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  window.once('ready-to-show', () => window.show())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (devUrl && url.startsWith(devUrl)) return
    if (url.startsWith('file://')) return
    event.preventDefault()
  })
  mainWindow = window
  window.on('closed', () => {
    if (mainWindow?.id === window.id) mainWindow = null
  })
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void window.loadFile(join(__dirname, '../renderer/index.html'))
}

function registerIpc(): void {
  handle(IPC.getConsent, () => readConsent())
  handle(IPC.saveConsent, async (_event, input: unknown) => {
    const accepted = consentInputSchema.parse(input)
    const consent: ConsentState = {
      ...accepted,
      accepted: true,
      policyVersion: POLICY_VERSION,
      consentedAt: new Date().toISOString()
    }
    await writeJson(consentFile(), consent)
    return consent
  })
  handle(IPC.getSettings, async () => ({
    settings: await readSettings(),
    apiKeyConfigured: Boolean(await readSecret(secretFile()))
  }))
  handle(IPC.saveSettings, async (_event, input: unknown) => {
    const settings = settingsSchema.parse(input)
    if (settings.videoEndpoint.trim()) {
      const problem = checkEndpoint(settings.videoEndpoint, 'local')
      if (problem) throw new Error(problem)
    }
    if (settings.apiEndpoint.trim()) {
      const problem = checkEndpoint(settings.apiEndpoint, 'api')
      if (problem) throw new Error(problem)
    }
    await writeJson(settingsFile(), settings)
    return { settings, apiKeyConfigured: Boolean(await readSecret(secretFile())) }
  })
  handle(IPC.secretStatus, async () => ({ configured: Boolean(await readSecret(secretFile())) }))
  handle(IPC.setSecret, async (_event, key: unknown) => {
    if (typeof key !== 'string') throw new Error('密钥无效。')
    await writeSecret(secretFile(), key)
    return { configured: Boolean(key.trim()) }
  })
  handle(IPC.getDraft, () => library.getDraft())
  handle(IPC.saveDraft, (_event, input: unknown) => library.saveDraft(input))
  handle(IPC.choosePhoto, (event, role: unknown) => {
    if (role !== 'front' && role !== 'side' && role !== 'threeQuarter' && role !== 'character') {
      throw new Error('照片角度无效。')
    }
    return library.choosePhoto(role as PhotoRole, BrowserWindow.fromWebContents(event.sender))
  })
  handle(IPC.discardPhoto, (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('照片无效。')
    return library.discardPhoto(id)
  })
  handle(IPC.listProjects, () => studio.list())
  handle(IPC.getProject, (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('项目无效。')
    return studio.get(id)
  })
  handle(IPC.deleteProject, (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('项目无效。')
    return studio.delete(id)
  })
  handle(IPC.createProject, () => studio.create())
  handle(IPC.renderProject, (_event, id: unknown) => {
    if (typeof id !== 'string') throw new Error('项目无效。')
    return studio.render(id)
  })
  handle(IPC.runtimeStatus, () => runtime.status())
  handle(IPC.installRuntime, () => runtime.install())
  handle(IPC.videoStatus, async () => {
    const settings = await readSettings()
    if (settings.provider === 'api') {
      return probeVideo(settings.apiEndpoint, 'api', await readSecret(secretFile()))
    }
    return probeVideo(settings.videoEndpoint, 'local', '')
  })
  handle(IPC.showItem, (_event, filePath: unknown) => {
    if (typeof filePath !== 'string' || !insideUserData(filePath)) throw new Error('无法打开这个位置。')
    shell.showItemInFolder(filePath)
  })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })
}

app.whenReady().then(async () => {
  if (process.platform === 'win32') app.setAppUserModelId('com.littlehero.desktop')
  library = new Library(mediaDir(), projectsDir(), draftFile())
  runtime = new LocalRuntime(root(), (status: RuntimeStatus) => broadcast(IPC.runtimeChanged, status))
  studio = new Studio({
    mediaDir: mediaDir(),
    projectsDir: projectsDir(),
    library,
    runtime,
    readSettings,
    readConsent,
    readSecret: () => readSecret(secretFile()),
    notify: (progress: ProjectProgress) => broadcast(IPC.projectProgress, progress)
  })
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  if (!process.env.ELECTRON_RENDERER_URL) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': ["default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'"]
        }
      })
    })
  }
  if (!gotLock) {
    app.quit()
    return
  }
  registerIpc()
  createWindow()
  void library.sweep()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
}).catch((error: unknown) => {
  console.error(message(error))
  app.quit()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  void runtime?.close()
})

process.on('uncaughtException', (error) => {
  console.error(message(error))
})
