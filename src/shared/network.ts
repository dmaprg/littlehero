export type HostClass = 'loopback' | 'private' | 'public' | 'blocked'

export function classifyHost(hostname: string): HostClass {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (host === 'localhost' || host === '::1' || host.endsWith('.localhost')) return 'loopback'
  if (host === '0.0.0.0' || host === '169.254.169.254' || host === 'metadata.google.internal') {
    return 'blocked'
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4) {
    const parts = ipv4.slice(1).map((part) => Number(part))
    if (parts.some((part) => part > 255)) return 'blocked'
    const a = parts[0] ?? 0
    const b = parts[1] ?? 0
    if (a === 127) return 'loopback'
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) return 'private'
    if (a === 169 && b === 254) return 'blocked'
    if (a === 0) return 'blocked'
    return 'public'
  }
  if (host.includes(':')) {
    if (host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) return 'blocked'
    return 'public'
  }
  return 'public'
}

export function checkEndpoint(raw: string, kind: 'local' | 'api'): string | null {
  const value = raw.trim()
  if (!value) return kind === 'local' ? '请填写本机视频服务地址。' : '请填写云端 API 地址。'
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return '地址格式不正确。'
  }
  if (url.username || url.password) return '地址里不能带账号或密码。'
  const host = classifyHost(url.hostname)
  if (host === 'blocked') return '这个地址不能使用。'
  if (kind === 'local') {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '本地服务只接受 http 或 https。'
    if (host !== 'loopback' && host !== 'private') {
      return '本地模式只能连接本机或局域网。公网服务请改用云端 API，并完成训练与 DPA 确认。'
    }
    return null
  }
  if (url.protocol !== 'https:') return '云端 API 必须使用 https。'
  if (host !== 'public') return '云端 API 必须是公网地址。本机或局域网请改用本地模式。'
  return null
}
