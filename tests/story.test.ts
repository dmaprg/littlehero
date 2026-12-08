import { describe, expect, it } from 'vitest'
import { splitStory } from '../src/shared/story'

describe('splitStory', () => {
  it('keeps a short story as one scene', () => {
    expect(splitStory('小猫去公园。', 4)).toEqual(['小猫去公园。'])
  })

  it('splits on story beats', () => {
    expect(
      splitStory('先在森林里醒来。然后遇见一位披风英雄。接着一起看星星。', 4)
    ).toEqual(['先在森林里醒来', '遇见一位披风英雄', '一起看星星。'])
  })

  it('splits numbered scenes and caps the count', () => {
    const scenes = splitStory('1. 起床\n2. 出门\n3. 看云\n4. 回家', 2)
    expect(scenes).toHaveLength(2)
    expect(scenes[0]).toBe('起床')
    expect(scenes[1]).toContain('出门')
    expect(scenes[1]).toContain('回家')
  })
})
