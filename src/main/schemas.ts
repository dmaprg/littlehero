import { z } from 'zod'
import { defaultSettings, emptyDraft, type AppSettings, type Draft } from '../shared/models'

const photoRoleSchema = z.enum(['front', 'side', 'threeQuarter', 'character'])

export const settingsSchema = z.object({
  provider: z.enum(['local', 'api']).default('local'),
  plannerModel: z.string().trim().min(1).max(120).default('littlehero-planner'),
  videoEndpoint: z.string().trim().max(300).default('http://127.0.0.1:8788/v1'),
  apiEndpoint: z.string().trim().max(300).default(''),
  apiPlannerModel: z.string().trim().max(120).default(''),
  apiVideoModel: z.string().trim().max(120).default(''),
  noTrainingConfirmed: z.boolean().default(false),
  dpaConfirmed: z.boolean().default(false),
  maxScenes: z.number().int().min(1).max(6).default(4),
  width: z.number().int().min(256).max(1920).default(1280),
  height: z.number().int().min(256).max(1920).default(720),
  durationSec: z.number().int().min(4).max(12).default(6)
}).superRefine((value, context) => {
  if (value.width % 16 !== 0 || value.height % 16 !== 0) {
    context.addIssue({ code: 'custom', message: '分辨率的宽和高都需要是 16 的倍数。' })
  }
})

export const draftSchema = z.object({
  prompt: z.string().max(4000).default(''),
  displayName: z.string().trim().max(20).default(''),
  photos: z.array(z.object({
    id: z.string().uuid(),
    role: photoRoleSchema
  })).max(4).default([]),
  characterConfirmed: z.boolean().default(false),
  width: z.number().int().min(256).max(1920).default(1280),
  height: z.number().int().min(256).max(1920).default(720),
  durationSec: z.number().int().min(4).max(12).default(6)
}).superRefine((value, context) => {
  const roles = value.photos.map((photo) => photo.role)
  if (new Set(roles).size !== roles.length) {
    context.addIssue({ code: 'custom', message: '同一种角度只能保留一张照片。' })
  }
  if (value.width % 16 !== 0 || value.height % 16 !== 0) {
    context.addIssue({ code: 'custom', message: '分辨率的宽和高都需要是 16 的倍数。' })
  }
})

export const consentInputSchema = z.object({
  region: z.enum(['us', 'eu', 'cn', 'other']),
  guardian: z.literal(true),
  likeness: z.literal(true),
  prohibited: z.literal(true),
  syntheticLabel: z.literal(true),
  regionDuties: z.literal(true)
})

export const storedConsentSchema = z.object({
  accepted: z.boolean(),
  policyVersion: z.string(),
  region: z.enum(['us', 'eu', 'cn', 'other']).nullable(),
  guardian: z.boolean(),
  likeness: z.boolean(),
  prohibited: z.boolean(),
  syntheticLabel: z.boolean(),
  regionDuties: z.boolean(),
  consentedAt: z.string().nullable()
})

const sceneSchema = z.object({
  index: z.number().int().min(1).max(6),
  narration: z.string().max(2000),
  visual: z.string().max(2000),
  videoPrompt: z.string().max(4000),
  status: z.enum(['planned', 'rendering', 'ready', 'error']),
  outputPath: z.string().optional(),
  error: z.string().optional()
})

export const storedProjectSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1).max(80),
  createdAt: z.string(),
  status: z.enum(['planned', 'rendering', 'ready', 'error']),
  displayName: z.string().max(20),
  prompt: z.string().max(4000),
  safePrompt: z.string().max(4000),
  notices: z.array(z.string().max(300)).max(20),
  characterBrief: z.string().max(2000),
  planSource: z.enum(['model', 'builtin']),
  width: z.number().int(),
  height: z.number().int(),
  durationSec: z.number().int(),
  photos: z.array(z.object({ id: z.string().uuid(), role: photoRoleSchema })).max(4),
  scenes: z.array(sceneSchema).max(6)
})

export type StoredProject = z.infer<typeof storedProjectSchema>

export function parseSettings(value: unknown): AppSettings {
  const parsed = settingsSchema.safeParse(value ?? {})
  return parsed.success ? parsed.data : defaultSettings()
}

export function parseDraft(value: unknown): Omit<Draft, 'photos'> & { photos: { id: string, role: Draft['photos'][number]['role'] }[] } {
  const parsed = draftSchema.safeParse(value ?? {})
  return parsed.success ? parsed.data : emptyDraft()
}
