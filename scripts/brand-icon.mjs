import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

const side = 512
const clipped = (n) => Math.max(0, Math.min(1, n))
const mask = (distance) => clipped(.5 - distance)

function box(x, y, width, height, radius) {
  const u = Math.abs(x) - width / 2 + radius
  const v = Math.abs(y) - height / 2 + radius
  return Math.hypot(Math.max(0, u), Math.max(0, v)) + Math.min(Math.max(u, v), 0) - radius
}

function segment(x, y, ax, ay, bx, by) {
  const dx = bx - ax
  const dy = by - ay
  const t = clipped(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))
  return Math.hypot(x - ax - t * dx, y - ay - t * dy)
}

const raw = Buffer.alloc(side * (1 + 4 * side))
for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
  const index = y * (1 + 4 * side) + 1 + x * 4
  const ratio = (x + y) / (2 * side)
  const tile = mask(box(x - 256, y - 256, 459, 459, 114))
  const frame = box(x - 249, y - 274, 232, 173, 29)
  const outline = mask(Math.abs(frame) - 9)
  const edge = mask(segment(x, y, 139, 218, 340, 218) - 8)
  const play = Math.max(...[[229, 251, 229, 310], [229, 251, 282, 280], [229, 310, 282, 280]]
    .map(([ax, ay, bx, by]) => mask(segment(x, y, ax, ay, bx, by) - 8)))
  const u = Math.abs(x - 368)
  const v = Math.abs(y - 150)
  const flare = mask((Math.sqrt(u / 36) + Math.sqrt(v / 36) - 1) * 55)
  const white = Math.max(outline, edge, play, flare)
  raw[index] = (120 - 46 * ratio) * (1 - white) + 255 * white
  raw[index + 1] = (111 - 50 * ratio) * (1 - white) + 252 * white
  raw[index + 2] = (247 - 29 * ratio) * (1 - white) + 255 * white
  raw[index + 3] = 255 * tile
}

function chunk(name, data) {
  const body = Buffer.concat([Buffer.from(name), data])
  let crc = 0xffffffff
  for (const byte of body) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0)
  return Buffer.concat([length, body, checksum])
}

const header = Buffer.alloc(13)
header.writeUInt32BE(side)
header.writeUInt32BE(side, 4)
header[8] = 8
header[9] = 6
const output = join(import.meta.dirname, '..', 'release')
await mkdir(output, { recursive: true })
await writeFile(join(output, 'littlehero-icon.png'), Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))
]))
