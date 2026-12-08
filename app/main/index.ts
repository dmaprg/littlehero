import { join } from 'node:path'
import { app, BrowserWindow, clipboard, ipcMain, protocol, session } from 'electron'
import { channel, events, type calls } from '../shared/channels'
import { mediaScheme } from '../shared/contract'
import { Controller, ipcErrorMessage } from './controller'
import { CopilotPlanner, copilotCliPath, copilotLoginCommand } from './copilot'
import { mediaResponse } from './media'
import { Library } from './state'

protocol.registerSchemesAsPrivileged([{
  scheme: mediaScheme,
  privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true }
}])

app.setName('Little Hero')
let studio: BrowserWindow | null = null
let preferences: BrowserWindow | null = null
let controller: Controller | undefined
const rendererFile = join(import.meta.dirname, '../renderer/index.html')

function announce(event: string, value?: unknown) {
  for (const window of [studio, preferences]) {
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(event, value)
  }
}

function openWindow(view: 'studio' | 'settings'): BrowserWindow {
  const narrow = view === 'settings'
  const window = new BrowserWindow({
    width: narrow ? 850 : 1420, height: narrow ? 750 : 920,
    minWidth: narrow ? 650 : 900, minHeight: narrow ? 520 : 600,
    title: narrow ? '偏好设置 · Little Hero' : 'Little Hero',
    parent: narrow ? studio ?? undefined : undefined,
    show: false, autoHideMenuBar: true, backgroundColor: '#f5f7fb',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false
    }
  })
  window.once('ready-to-show', () => window.show())
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const development = process.env.ELECTRON_RENDERER_URL
  const page = development ? new URL(development) : undefined
  if (page) {
    page.searchParams.set('view', view)
    void window.loadURL(page.href)
  } else {
    void window.loadFile(rendererFile, { query: { view } })
  }
  window.on('closed', () => {
    if (studio === window) studio = null
    if (preferences === window) preferences = null
  })
  return window
}

function showStudio() {
  if (!studio) studio = openWindow('studio')
  else {
    if (studio.isMinimized()) studio.restore()
    studio.show()
    studio.focus()
  }
}

function bindIpc(service: Controller, copilotCli: string) {
  function bind(name: typeof calls[number], handle: (window: BrowserWindow, ...args: unknown[]) => unknown) {
    ipcMain.handle(channel(name), async (event, ...args: unknown[]) => {
      try {
        const owner = BrowserWindow.fromWebContents(event.sender)
        if (!owner || (owner !== studio && owner !== preferences) || event.senderFrame !== event.sender.mainFrame) {
          throw new Error('请求不来自应用窗口。')
        }
        return await handle(owner, ...args)
      } catch (error) {
        throw new Error(ipcErrorMessage(error))
      }
    })
  }
  bind('getWorkspace', () => service.workspace())
  bind('saveDraft', (_window, fields) => service.saveDraft(fields))
  bind('resetDraft', () => service.resetDraft())
  bind('choosePhoto', (window, role) => service.choosePhoto(role, window))
  bind('removePhoto', (_window, role) => service.removePhoto(role))
  bind('giveConsent', (_window, consent) => service.consent(consent))
  bind('createProject', (_window, fields) => service.createProject(fields))
  bind('retryProject', (_window, id) => service.retryProject(id))
  bind('deleteProject', (_window, id) => service.deleteProject(id))
  bind('exportClip', (window, id, index, reviewed) => service.exportClip(id, index, reviewed, window))
  bind('openSettings', () => {
    if (!preferences) preferences = openWindow('settings')
    else {
      if (preferences.isMinimized()) preferences.restore()
      preferences.show()
      preferences.focus()
    }
  })
  bind('closeSettings', (owner) => {
    if (owner === preferences) setTimeout(() => { if (!owner.isDestroyed()) owner.close() }, 0)
  })
  bind('getAiSettings', () => service.settings())
  bind('saveAiSettings', (_window, snapshot, key) => service.saveSettings(snapshot, key))
  bind('probeProvider', (_window, snapshot) => service.probe(snapshot))
  bind('checkCopilot', (owner) => {
    if (owner !== preferences) throw new Error('请在 AI 设置中检查 Copilot 账号。')
    return service.checkCopilot()
  })
  bind('copyCopilotLoginCommand', (owner) => {
    if (owner !== preferences) throw new Error('请在 AI 设置中操作 Copilot 账号。')
    clipboard.writeText(copilotLoginCommand(copilotCli))
  })
  bind('installWan', (window) => service.install(window))
  bind('cancelWan', () => service.cancelInstall())
  bind('getModelProgress', () => service.modelProgress())
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (app.isReady() && controller) showStudio() })
  app.whenReady().then(async () => {
    if (process.platform === 'win32') app.setAppUserModelId('com.littlehero.desktop')
    const library = new Library(join(app.getPath('userData'), 'workbench-v2'))
    await library.prepare()
    const copilotCli = copilotCliPath(app.isPackaged ? join(process.resourcesPath, 'app.asar.unpacked') : join(import.meta.dirname, '../..'))
    const copilot = new CopilotPlanner(copilotCli)
    const service = new Controller(library, {
      workspace: () => announce(events.workspace),
      generation: (project, message) => announce(events.generation, { project, message }),
      model: (progress) => announce(events.model, progress)
    }, copilot)
    controller = service
    // Finish maintenance before allowing the first photo import.
    await service.prune().catch(() => undefined)
    protocol.handle(mediaScheme, (request) => mediaResponse(service, request))
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, done) => done(false))
    session.defaultSession.setPermissionCheckHandler(() => false)
    bindIpc(service, copilotCli)
    showStudio()
    app.on('activate', showStudio)
  }).catch((error: unknown) => {
    console.error('Little Hero could not initialize:', ipcErrorMessage(error))
    app.exit(1)
  })
}

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
app.on('before-quit', () => controller?.cancelInstall())
