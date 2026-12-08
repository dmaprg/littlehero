import { reviewPrompt } from '../shared/safety'
import { splitStory } from '../shared/story'

export interface PlannedScene {
  narration: string
  visual: string
}

export async function planScenes(options: {
  prompt: string
  displayName: string
  characterBrief: string
  maxScenes: number
  endpoint: string | null
  model: string
  apiKey: string
}): Promise<{ scenes: PlannedScene[]; source: 'model' | 'builtin' }> {
  const builtin = splitStory(options.prompt, options.maxScenes).map((part) => ({
    narration: part,
    visual: `${options.displayName}，${part}`
  }))
  if (!options.endpoint || !options.model.trim()) return { scenes: builtin, source: 'builtin' }
  try {
    const response = await fetch(options.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {})
      },
      body: JSON.stringify({
        model: options.model,
        temperature: 0.4,
        messages: [
          {
            role: 'system',
            content: [
              '你是家庭儿童短片的分镜策划。只输出 JSON，格式为 {"scenes":[{"narration":"...","visual":"..."}]}。',
              `最多 ${options.maxScenes} 个场景。主角称呼是「${options.displayName}」。`,
              `角色设定：${options.characterBrief}`,
              '每个 visual 只写一个穿着完整戏服的轻缓动作。',
              '不要写出任何商业角色、商标、电影服装，也不要写年龄变化。',
              '不要复述禁止事项。'
            ].join('')
          },
          { role: 'user', content: options.prompt }
        ]
      }),
      signal: AbortSignal.timeout(45_000)
    })
    if (!response.ok) return { scenes: builtin, source: 'builtin' }
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const text = payload.choices?.[0]?.message?.content ?? ''
    const scenes = sanitizeScenes(parseScenes(text), options.maxScenes)
    if (scenes.length === 0) return { scenes: builtin, source: 'builtin' }
    return { scenes, source: 'model' }
  } catch {
    return { scenes: builtin, source: 'builtin' }
  }
}

function parseScenes(text: string): PlannedScene[] {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return []
  const parsed = JSON.parse(text.slice(start, end + 1)) as {
    scenes?: Array<{ narration?: unknown; visual?: unknown }>
  }
  if (!Array.isArray(parsed.scenes)) return []
  return parsed.scenes.flatMap((scene) => {
    if (typeof scene?.narration !== 'string' || typeof scene.visual !== 'string') return []
    return [{ narration: scene.narration.trim().slice(0, 500), visual: scene.visual.trim().slice(0, 500) }]
  })
}

function sanitizeScenes(scenes: PlannedScene[], maxScenes: number): PlannedScene[] {
  const clean: PlannedScene[] = []
  for (const scene of scenes.slice(0, maxScenes)) {
    if (!scene.narration || !scene.visual) return []
    const narration = reviewPrompt(scene.narration)
    const visual = reviewPrompt(scene.visual)
    if (!narration.ok || !visual.ok) return []
    clean.push({ narration: narration.safeText, visual: visual.safeText })
  }
  return clean
}
