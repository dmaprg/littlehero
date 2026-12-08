import { contextBridge, ipcRenderer } from 'electron'
import { IPC } from '../shared/ipc'
import type {
  AppSettings,
  Draft,
  LittleHeroApi,
  PhotoRole,
  ProjectProgress,
  Region,
  RuntimeStatus
} from '../shared/models'

const api: LittleHeroApi = {
  getConsent: () => ipcRenderer.invoke(IPC.getConsent),
  saveConsent: (input: {
    region: Region
    guardian: true
    likeness: true
    prohibited: true
    syntheticLabel: true
    regionDuties: true
  }) => ipcRenderer.invoke(IPC.saveConsent, input),
  getSettings: () => ipcRenderer.invoke(IPC.getSettings),
  saveSettings: (input: AppSettings) => ipcRenderer.invoke(IPC.saveSettings, input),
  secretStatus: () => ipcRenderer.invoke(IPC.secretStatus),
  setSecret: (key: string) => ipcRenderer.invoke(IPC.setSecret, key),
  getDraft: () => ipcRenderer.invoke(IPC.getDraft),
  saveDraft: (draft: Draft) => ipcRenderer.invoke(IPC.saveDraft, draft),
  choosePhoto: (role: PhotoRole) => ipcRenderer.invoke(IPC.choosePhoto, role),
  discardPhoto: (id: string) => ipcRenderer.invoke(IPC.discardPhoto, id),
  listProjects: () => ipcRenderer.invoke(IPC.listProjects),
  getProject: (id: string) => ipcRenderer.invoke(IPC.getProject, id),
  deleteProject: (id: string) => ipcRenderer.invoke(IPC.deleteProject, id),
  createProject: () => ipcRenderer.invoke(IPC.createProject),
  renderProject: (id: string) => ipcRenderer.invoke(IPC.renderProject, id),
  runtimeStatus: () => ipcRenderer.invoke(IPC.runtimeStatus),
  installRuntime: () => ipcRenderer.invoke(IPC.installRuntime),
  videoStatus: () => ipcRenderer.invoke(IPC.videoStatus),
  onRuntime: (callback: (status: RuntimeStatus) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: RuntimeStatus) => callback(status)
    ipcRenderer.on(IPC.runtimeChanged, listener)
    return () => ipcRenderer.removeListener(IPC.runtimeChanged, listener)
  },
  onProjectProgress: (callback: (progress: ProjectProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: ProjectProgress) => callback(progress)
    ipcRenderer.on(IPC.projectProgress, listener)
    return () => ipcRenderer.removeListener(IPC.projectProgress, listener)
  },
  showItem: (filePath: string) => ipcRenderer.invoke(IPC.showItem, filePath)
}

contextBridge.exposeInMainWorld('littleHero', api)
