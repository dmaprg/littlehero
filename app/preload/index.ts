import { contextBridge, ipcRenderer } from 'electron'
import { calls, channel, events } from '../shared/channels'
import type { GenerationUpdate, HeroAPI, ModelProgress } from '../shared/contract'

function listen<T>(name: string, handler: (value: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, value: T) => handler(value)
  ipcRenderer.on(name, listener)
  return () => ipcRenderer.removeListener(name, listener)
}

const api = Object.fromEntries(calls.map((name) => [name, (...args: unknown[]) => ipcRenderer.invoke(channel(name), ...args)]))
const bridge = {
  ...api,
  onModelProgress: (handle: (value: ModelProgress) => void) => listen(events.model, handle),
  onGeneration: (handle: (value: GenerationUpdate) => void) => listen(events.generation, handle),
  onWorkspaceChange: (handle: () => void) => listen(events.workspace, handle)
} as unknown as HeroAPI

contextBridge.exposeInMainWorld('hero', bridge)
