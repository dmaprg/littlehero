import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import type { Controller } from './controller'

export async function mediaResponse(controller: Controller, request: Request): Promise<Response> {
  if (request.method !== 'HEAD' && request.method !== 'GET') return new Response(null, { status: 405 })
  try {
    const url = new URL(request.url)
    if (url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 404 })
    const segments = url.pathname.slice(1).split('/')
    if (segments.length > 2 || (segments.length === 2 && !/^[1-8]$/.test(segments[1]))) return new Response(null, { status: 404 })
    const item = await controller.media(url.hostname, segments[0], segments.length === 2 ? Number(segments[1]) : undefined)
    if (!item) return new Response(null, { status: 404 })
    const info = await stat(item.path)
    if (!info.isFile() || !info.size) return new Response(null, { status: 404 })
    let start = 0
    let end = info.size - 1
    const range = request.headers.get('range')
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range)
      if (match?.[1]) {
        start = Number(match[1])
        if (match[2]) end = Math.min(end, Number(match[2]))
      } else if (match?.[2]) {
        start = Math.max(0, info.size - Number(match[2]))
      } else start = info.size
      if (!Number.isSafeInteger(start) || start >= info.size || start > end) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${info.size}` } })
      }
    }
    const headers = new Headers({
      'Content-Type': item.mime, 'Content-Length': String(end - start + 1),
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes'
    })
    if (range) headers.set('Content-Range', `bytes ${start}-${end}/${info.size}`)
    const body = request.method === 'HEAD'
      ? null
      : Readable.toWeb(createReadStream(item.path, { start, end })) as ReadableStream
    return new Response(body, { status: range ? 206 : 200, headers })
  } catch {
    return new Response(null, { status: 404 })
  }
}
