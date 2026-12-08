import { POLICY_VERSION, type AppSettings, type ConsentState, type Draft } from './models'
import { checkEndpoint } from './network'
import { reviewPrompt } from './safety'

export function creationBlockers(
  consent: ConsentState,
  settings: AppSettings,
  draft: Draft,
  apiKeyConfigured = true
): string[] {
  const reasons: string[] = []
  if (!consent.accepted || consent.policyVersion !== POLICY_VERSION) {
    reasons.push('请先完成监护人确认。')
  }
  if (settings.provider === 'api') {
    if (!settings.noTrainingConfirmed) {
      reasons.push('使用云端 API 前，请确认供应商不会把上传内容用于训练模型。')
    }
    if (!settings.dpaConfirmed) {
      reasons.push('使用云端 API 前，请确认已经签署数据处理协议（DPA）。')
    }
    if (!settings.apiEndpoint.trim()) reasons.push('请填写云端 API 地址。')
    else {
      const problem = checkEndpoint(settings.apiEndpoint, 'api')
      if (problem) reasons.push(problem)
    }
    if (!settings.apiPlannerModel.trim()) reasons.push('请填写云端策划模型名称。')
    if (!settings.apiVideoModel.trim()) reasons.push('请填写云端视频模型名称。')
    if (!apiKeyConfigured) reasons.push('请先保存云端 API 密钥。')
  }
  const name = draft.displayName.trim()
  if (name) {
    const nameReview = reviewPrompt(name)
    if (!nameReview.ok || nameReview.rewroteCharacter) {
      reasons.push('片中称呼请使用普通昵称，不要使用角色名或受版权保护的名字。')
    }
  }
  if (!draft.photos.some((photo) => photo.role === 'front')) {
    reasons.push('请至少添加一张正面照片。')
  }
  if (draft.photos.some((photo) => photo.role === 'character') && !draft.characterConfirmed) {
    reasons.push('请确认角色参考图不是可识别的版权角色，软件只会借鉴不可识别的色彩和剪影。')
  }
  if (!draft.prompt.trim()) reasons.push('请写下想讲的故事。')
  if (draft.prompt.trim()) {
    const review = reviewPrompt(draft.prompt)
    if (!review.ok) reasons.push(...review.blocks.map((block) => block.message))
  }
  if (draft.width % 16 !== 0 || draft.height % 16 !== 0) {
    reasons.push('分辨率的宽和高都需要是 16 的倍数。')
  }
  return reasons
}
