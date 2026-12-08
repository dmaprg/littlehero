import { safeStorage } from 'electron'
import { z } from 'zod'
import { engineNames, type AiSettings, type CloudProfile } from '../shared/contract'
import { validateEndpoint, type Connection } from './engines'
import { identifier, settingsSchema, type Preferences } from './state'

export function getKey(prefs: Preferences, profile?: CloudProfile): string {
  if (!profile || !safeStorage.isEncryptionAvailable()) return ''
  const saved = prefs.sealedKeys[profile.id]
  if (!saved || saved.endpoint !== profile.endpoint) return ''
  try {
    return safeStorage.decryptString(Buffer.from(saved.box, 'base64'))
  } catch {
    return ''
  }
}

export function publicSettings(prefs: Preferences): AiSettings {
  return {
    ...prefs.settings,
    cloudProfiles: prefs.settings.cloudProfiles.map((profile) => ({ ...profile, keyConfigured: Boolean(getKey(prefs, profile)) }))
  }
}

export function activeName(settings: AiSettings): string {
  if (settings.engine !== 'cloud') return engineNames[settings.engine]
  const profile = settings.cloudProfiles.find((item) => item.id === settings.cloudId)
  return profile ? `云端 · ${profile.name}` : engineNames.cloud
}

export function updatePreferences(prefs: Preferences, incoming: unknown, keyChange: unknown): Preferences {
  const settings = settingsSchema.parse(incoming)
  validateEndpoint('comfy', settings.comfyUrl)
  validateEndpoint('local-api', settings.localUrl)
  const sealedKeys: Preferences['sealedKeys'] = {}
  settings.cloudProfiles = settings.cloudProfiles.map((profile) => {
    validateEndpoint('cloud', profile.endpoint)
    if (!profile.videoModel) throw new Error('云端方案必须填写视频模型。')
    const saved = prefs.sealedKeys[profile.id]
    if (saved?.endpoint === profile.endpoint) sealedKeys[profile.id] = saved
    const confirmedForEndpoint = profile.approvalEndpoint === profile.endpoint
    return {
      ...profile, keyConfigured: false,
      allowsChildPortraits: confirmedForEndpoint && profile.allowsChildPortraits,
      noTraining: confirmedForEndpoint && profile.noTraining,
      dpa: confirmedForEndpoint && profile.dpa
    }
  })
  if (settings.cloudId && !settings.cloudProfiles.some((item) => item.id === settings.cloudId)) throw new Error('请选择已保存的云端方案。')
  if (settings.engine === 'cloud' && !settings.cloudId) throw new Error('请先添加并选择一个云端方案。')
  const updates = z.array(z.object({ profileId: identifier, key: z.string().trim().max(512) })).max(10).parse(keyChange ?? [])
  for (const { profileId, key } of updates) {
    const profile = settings.cloudProfiles.find((item) => item.id === profileId)
    if (!profile) throw new Error('无法为不存在的云端方案保存密钥。')
    if (!key) delete sealedKeys[profileId]
    else {
      if (/\s/.test(key)) throw new Error('API 密钥不能包含空格或换行。')
      if (!safeStorage.isEncryptionAvailable()) throw new Error('系统安全存储不可用，无法保存 API 密钥。')
      sealedKeys[profileId] = { endpoint: profile.endpoint, box: safeStorage.encryptString(key).toString('base64') }
    }
  }
  return { settings, sealedKeys }
}

export function activeProvider(prefs: Preferences, guardian: boolean, settings = prefs.settings): {
  connection: Connection
  planner?: { endpoint: string; key: string; model: string }
} {
  if (settings.engine === 'comfy') {
    validateEndpoint(settings.engine, settings.comfyUrl)
    return { connection: { engine: settings.engine, endpoint: settings.comfyUrl } }
  }
  if (settings.engine === 'local-api') {
    validateEndpoint(settings.engine, settings.localUrl)
    return { connection: { engine: settings.engine, endpoint: settings.localUrl, model: settings.localVideoModel, key: '' } }
  }
  if (!guardian) throw new Error('使用云端前请先完成监护人确认。')
  const profile = settings.cloudProfiles.find((item) => item.id === settings.cloudId)
  if (!profile || !profile.videoModel) throw new Error('请选择并保存已配置的视频 API 方案。')
  validateEndpoint('cloud', profile.endpoint)
  if (profile.approvalEndpoint !== profile.endpoint || !profile.allowsChildPortraits || !profile.noTraining || !profile.dpa) {
    throw new Error('须确认该供应商允许处理授权的未成年人照片、不用于训练，并已签署 DPA。')
  }
  const key = getKey(prefs, profile)
  if (!key) throw new Error('请先保存此方案的 API 密钥。')
  return {
    connection: { engine: 'cloud', endpoint: profile.endpoint, model: profile.videoModel, key },
    planner: profile.plannerModel ? { endpoint: profile.endpoint, key, model: profile.plannerModel } : undefined
  }
}
