export function splitStory(prompt: string, maxScenes: number): string[] {
  const cleaned = prompt.replace(/\s+/g, ' ').trim()
  if (!cleaned) return []
  const max = Math.min(6, Math.max(1, Math.floor(maxScenes)))

  const lines = prompt
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
  const numbered = lines.filter((line) =>
    /^(?:\d+[.、)]|第[一二三四五六七八九十\d]+[幕场章节])/.test(line)
  )
  if (numbered.length >= 2) {
    return clamp(
      numbered.map((line) => line.replace(/^(?:\d+[.、)]\s*|第[一二三四五六七八九十\d]+[幕场章节]\s*)/, '').trim()),
      max
    )
  }

  const marked = cleaned
    .split(/(?:^|[。！？!?，,]\s*)(?:然后|接着|随后|最后|其次)|(?:^|[.!?,]\s*)(?:then|next|finally|after that)\b/i)
    .map((part) => part.trim())
    .filter((part) => part.length > 1)
  if (marked.length >= 2) return clamp(marked, max)

  const sentences = cleaned
    .split(/(?<=[。！？!?])/)
    .map((part) => part.trim())
    .filter(Boolean)
  if (sentences.length >= 3) return clamp(sentences, max)
  if (cleaned.length > 180) {
    const clauses = cleaned.split(/[，,；;]/).map((part) => part.trim()).filter(Boolean)
    if (clauses.length >= 2) return clamp(clauses, max)
  }
  return [cleaned]
}

function clamp(parts: string[], max: number): string[] {
  const usable = parts.map((part) => part.trim()).filter(Boolean)
  if (usable.length <= max) return usable
  const head = usable.slice(0, max - 1)
  const tail = usable.slice(max - 1).join('')
  return [...head, tail]
}
