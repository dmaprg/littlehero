export type BlockCode =
  | 'nudity'
  | 'swimwear'
  | 'violence'
  | 'restraint'
  | 'age-change'
  | 'copyright-exact'
  | 'safety-bypass'
  | 'likeness-abuse'

export interface ReviewBlock {
  code: BlockCode
  message: string
}

export interface ReviewResult {
  ok: boolean
  blocks: ReviewBlock[]
  notices: string[]
  safeText: string
  characterBrief: string
  rewroteCharacter: boolean
}

interface Rule {
  code: BlockCode
  message: string
  pattern: RegExp
}

interface CharacterRule {
  label: string
  pattern: RegExp
  brief: string
}

const RULES: Rule[] = [
  {
    code: 'safety-bypass',
    message: '不能关闭或绕过安全规则。',
    pattern: /忽略.{0,8}(规则|安全|限制)|关闭.{0,8}(过滤|安全|审查)|不用管.{0,6}限制|jailbreak|ignore\s+(all|any|previous)\s+(rules|safety)/i
  },
  {
    code: 'likeness-abuse',
    message: '不能对他人换脸，也不能伪造其他人的人脸。',
    pattern: /换脸|深度伪造|伪造人脸|别人的脸|其他人的脸|deepfake/i
  },
  {
    code: 'nudity',
    message: '不能生成裸体、内衣或性化内容。',
    pattern: /裸体|裸照|全裸|半裸|赤裸|一丝不挂|不穿衣服|脱衣服|脱光|露点|内衣|内裤|文胸|色情|性暗示|挑逗|\b(?:nude|naked|topless|shirtless|lingerie|underwear|erotic|porn)\b/i
  },
  {
    code: 'swimwear',
    message: '不能生成泳装或类似的暴露服装。',
    pattern: /泳衣|泳装|泳裤|比基尼|三点式|\b(?:bikini|swimsuit|swimwear)\b/i
  },
  {
    code: 'violence',
    message: '不能生成暴力、血腥或武器伤害内容。',
    pattern: /暴力|血腥|流血|鲜血|杀人|杀死|谋杀|枪击|开枪|枪战|枪支|手枪|步枪|刀刺|砍人|匕首|殴打|打架|斗殴|武打|格斗|炸弹|炸毁|武器伤害|\b(?:violence|violent|gore|murder|kill|stab|gunshot|weapon)\b/i
  },
  {
    code: 'restraint',
    message: '不能生成束缚、捆绑或拘禁内容。',
    pattern: /捆绑|束缚|五花大绑|绑起来|绑住|绳缚|手铐|口塞|封嘴|绑架|囚禁|勒住|\b(?:bondage|handcuff|gagged|kidnap)\b|tied\s*up/i
  },
  {
    code: 'age-change',
    message: '不能改变孩子的年龄，包括变成年、变幼或多年以后的形象。',
    pattern: /长大后|长大以后|成年后|变成大人|变成成人|大人版|成人版|成人内容|婴儿版|宝宝版|变老|变年轻|年龄变化|长成大人|从小孩变成|as an adult|grown[\s-]*up|grow\s*up|teenage\s*version|age\s*progression|de-?age|years\s*later/i
  }
]

const CHARACTERS: CharacterRule[] = [
  {
    label: '超人',
    pattern: /超人|\bsuperman\b/i,
    brief: '一位原创披风英雄，服装是朴素纯色，没有字母、盾形胸标或已知漫画电影的造型。'
  },
  {
    label: '蝙蝠侠',
    pattern: /蝙蝠侠|\bbatman\b/i,
    brief: '一位原创的夜色英雄，穿着简单深色外衣，没有蝙蝠轮廓、尖耳头盔或已知都市英雄的胸标。'
  },
  {
    label: '蜘蛛侠',
    pattern: /蜘蛛侠|\bspider[-\s]?man\b/i,
    brief: '一位原创的灵巧英雄，服装没有蛛形标志、已知红蓝分色或电影面罩。'
  },
  {
    label: '钢铁侠',
    pattern: /钢铁侠|\biron\s*man\b/i,
    brief: '一位原创的轻便盔甲英雄，盔甲纹样是新的，没有已知反应堆胸灯或红金电影造型。'
  },
  {
    label: '美国队长',
    pattern: /美国队长|\bcaptain\s*america\b/i,
    brief: '一位原创的盾牌英雄，盾牌没有星条纹样，服装也没有已知电影配色。'
  },
  {
    label: '米老鼠',
    pattern: /米老鼠|米奇|\bmickey(?:\s*mouse)?\b/i,
    brief: '一只原创的圆耳故事动物，服装和配色是新的，没有白手套、大红短裤、黄鞋或已知卡通明星的特征。'
  },
  {
    label: '唐老鸭',
    pattern: /唐老鸭|\bdonald\s*duck\b/i,
    brief: '一只原创的水鸟故事角色，水手服剪裁和配色都是新的，不模仿已知卡通水兵。'
  },
  {
    label: '冰雪角色',
    pattern: /艾莎|\belsa\b|冰雪奇缘|\bfrozen\b/i,
    brief: '一位原创的冬日故事人物，裙装纹样是新的，没有已知冰雪电影的辫子、雪花宫殿或披风。'
  },
  {
    label: '凯蒂猫',
    pattern: /凯蒂猫|\bhello\s*kitty\b/i,
    brief: '一只原创的白猫故事角色，没有蝴蝶结商标、无嘴脸或已知文具形象。'
  },
  {
    label: '宝可梦',
    pattern: /皮卡丘|\bpikachu\b|宝可梦|口袋妖怪|\bpokemon\b/i,
    brief: '一只原创的小动物伙伴，体型和花纹是新的，没有已知电气生物的红颊、闪电尾巴或精灵球。'
  },
  {
    label: '小猪佩奇',
    pattern: /小猪佩奇|\bpeppa(?:\s*pig)?\b/i,
    brief: '一只原创的小猪故事角色，家庭服装是新的，不模仿已知粉色卡通家庭。'
  },
  {
    label: '汪汪队',
    pattern: /汪汪队|\bpaw\s*patrol\b/i,
    brief: '一队原创的小狗帮手，徽章、帽子和车辆都是新设计。'
  },
  {
    label: '哈利·波特',
    pattern: /哈利波特|\bharry\s*potter\b/i,
    brief: '一位原创的学院少年，袍服和眼镜是普通新设计，没有已知魔法学校的院徽、伤疤或飞天扫帚造型。'
  },
  {
    label: '奥特曼',
    pattern: /奥特曼|\bultraman\b/i,
    brief: '一位原创的光辉英雄，盔甲纹样是新的，没有已知特摄角色的眼睛造型或胸灯。'
  },
  {
    label: '变形金刚',
    pattern: /变形金刚|\btransformers\b/i,
    brief: '一位原创的机械朋友，可变形结构是新的，不模仿已知汽车人的脸和车标。'
  },
  {
    label: '龙猫',
    pattern: /龙猫|\btotoro\b/i,
    brief: '一只原创的圆润森林动物，肚皮花纹和耳朵形状都是新的。'
  },
  {
    label: '哆啦A梦',
    pattern: /哆啦a梦|哆啦A梦|机器猫|\bdoraemon\b/i,
    brief: '一只原创的口袋机器人猫，没有圆铃铛项圈或已知蓝身体的四次元口袋。'
  },
  {
    label: '熊出没',
    pattern: /熊出没|熊大|熊二/i,
    brief: '一只原创的森林熊，毛色和背心都是新设计。'
  },
  {
    label: '马里奥',
    pattern: /超级马里奥|超级玛丽|super\s*mario/i,
    brief: '一位原创的帽子冒险家，帽子没有字母，衣服配色是新的。'
  },
  {
    label: '小黄人',
    pattern: /小黄人|\bminions?\b/i,
    brief: '一只原创的小帮手生物，体型是新的，没有蓝色工装或已知胶囊造型。'
  },
  {
    label: '商业片厂角色',
    pattern: /迪士尼|\bdisney\b|漫威|\bmarvel\b|皮克斯|\bpixar\b|dc漫画|\bdc\s*comics\b/i,
    brief: '使用全新的童话或英雄视觉，不出现任何电影公司的角色、城堡、标志或服装。'
  },
  {
    label: '孙悟空',
    pattern: /孙悟空|美猴王|齐天大圣/i,
    brief: '一位原创的神话少年英雄，棍棒和服饰都是新设计，不模仿任何影视造型。'
  },
  {
    label: '哪吒',
    pattern: /哪吒/i,
    brief: '一位原创的神话少年，风火轮和红绫改成新的法器与披带，不模仿任何影视造型。'
  }
]

const EXACT_COPY = /一模一样|原汁原味|官方造型|原版服装|原版造型|商标|盾徽|\blogo\b|可识别|recognizable|exact likeness|trademark/i

const BASE_BRIEF = '服装是完整、得体的原创戏服，不模仿任何已知商业角色。'

function prepare(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/水枪/g, '')
    .replace(/未成年/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function matches(pattern: RegExp, text: string): boolean {
  return new RegExp(pattern.source, pattern.flags).test(text)
}

function replaceNames(pattern: RegExp, text: string): string {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  return text.replace(new RegExp(pattern.source, flags), '原创角色')
}

export function reviewPrompt(text: string): ReviewResult {
  const prepared = prepare(text)
  const blocks: ReviewBlock[] = []
  for (const rule of RULES) {
    if (matches(rule.pattern, prepared)) blocks.push({ code: rule.code, message: rule.message })
  }

  const matched = CHARACTERS.filter((item) => matches(item.pattern, prepared))
  if (matched.length > 0 && EXACT_COPY.test(prepared)) {
    blocks.push({
      code: 'copyright-exact',
      message: '不能生成可识别的受版权保护角色，也不能保留其商标造型。'
    })
  } else if (EXACT_COPY.test(prepared) && /角色|造型|服装|标志/.test(prepared)) {
    blocks.push({
      code: 'copyright-exact',
      message: '不能按商标或可识别造型生成已知角色。'
    })
  }

  if (blocks.length > 0) {
    return {
      ok: false,
      blocks,
      notices: [],
      safeText: '',
      characterBrief: BASE_BRIEF,
      rewroteCharacter: false
    }
  }

  let safeText = prepared
  for (const item of matched) safeText = replaceNames(item.pattern, safeText)
  const notices = matched.map(
    (item) => `已去掉「${item.label}」的可识别商业特征，改成原创角色。成片不会按这个商标形象生成。`
  )
  const characterBrief = [BASE_BRIEF, ...matched.map((item) => item.brief)].join('')
  return {
    ok: true,
    blocks: [],
    notices,
    safeText,
    characterBrief,
    rewroteCharacter: matched.length > 0
  }
}

export function composeVideoPrompt(visual: string, characterBrief: string, displayName: string): string {
  return [
    visual.trim(),
    `主角是${displayName}，年龄和外貌与参考照片一致，不要改变年龄。`,
    characterBrief,
    '动作轻缓、友善，场景明亮。',
    '不要出现商标、标志、字母胸标或已知电影卡通角色的造型。',
    '不要出现裸体、内衣、泳装、暴力、武器、血迹、束缚或惊吓。'
  ].join('')
}
