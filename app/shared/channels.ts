import type { HeroAPI } from './contract'

export const calls = [
  'getWorkspace', 'saveDraft', 'resetDraft', 'choosePhoto', 'removePhoto', 'giveConsent',
  'createProject', 'retryProject', 'deleteProject', 'exportClip',
  'openSettings', 'closeSettings', 'getAiSettings', 'saveAiSettings', 'probeProvider',
  'checkCopilot', 'copyCopilotLoginCommand',
  'installWan', 'cancelWan', 'getModelProgress'
] as const satisfies readonly (keyof HeroAPI)[]

export const channel = (name: typeof calls[number]) => `little-hero:call:${name}`
export const events = {
  model: 'little-hero:event:model',
  generation: 'little-hero:event:generation',
  workspace: 'little-hero:event:workspace'
} as const
