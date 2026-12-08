import { describe, expect, it } from 'vitest'
import { creationBlockers } from '../src/shared/gate'
import { defaultSettings, emptyConsent, emptyDraft, type ConsentState, type Draft } from '../src/shared/models'

const accepted: ConsentState = {
  ...emptyConsent(),
  accepted: true,
  policyVersion: '1',
  region: 'cn',
  guardian: true,
  likeness: true,
  prohibited: true,
  syntheticLabel: true,
  regionDuties: true,
  consentedAt: '2026-12-07T00:00:00.000Z'
}

function readyDraft(): Draft {
  return {
    ...emptyDraft(),
    prompt: '在花园里轻轻走路，然后向家人挥手。',
    photos: [{ id: '11111111-1111-4111-8111-111111111111', role: 'front', previewUrl: '' }]
  }
}

describe('creationBlockers', () => {
  it('requires guardian consent before any project', () => {
    expect(creationBlockers(emptyConsent(), defaultSettings(), readyDraft())).toContain('请先完成监护人确认。')
  })

  it('requires a front photo and a story', () => {
    const reasons = creationBlockers(accepted, defaultSettings(), emptyDraft())
    expect(reasons).toContain('请至少添加一张正面照片。')
    expect(reasons).toContain('请写下想讲的故事。')
  })

  it('requires no-training confirmation and a DPA before a cloud API is used', () => {
    const settings = {
      ...defaultSettings(),
      provider: 'api' as const,
      apiEndpoint: 'https://api.example.com/v1',
      apiPlannerModel: 'planner',
      apiVideoModel: 'video'
    }
    const reasons = creationBlockers(accepted, settings, readyDraft())
    expect(reasons.some((reason) => reason.includes('训练'))).toBe(true)
    expect(reasons.some((reason) => reason.includes('DPA'))).toBe(true)
  })

  it('blocks a prohibited story even when consent is complete', () => {
    const draft = { ...readyDraft(), prompt: '穿上泳装跑向大海' }
    expect(creationBlockers(accepted, defaultSettings(), draft).some((reason) => reason.includes('泳装'))).toBe(true)
  })

  it('accepts a local project that has consent, a front photo, and a safe story', () => {
    expect(creationBlockers(accepted, defaultSettings(), readyDraft())).toEqual([])
  })
})
