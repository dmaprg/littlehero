import { deflateSync } from 'node:zlib'
import { createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'

const size = 1024
const bytes = Buffer.alloc(size * size * 4)
for (let y = 0; y < size; y += 1) {
  for (let x = 0; x < size; x += 1) {
    const offset = (y * size + x) * 4
    const dx = x - size / 2
    const dy = y - size / 2
    const distance = Math.sqrt(dx * dx + dy * dy)
    const ring = distance > 300 && distance < 430
    const diamond = Math.abs(dx) + Math.abs(dy) < 150
    const ink = ring || (diamond && distance < 280)
    bytes[offset] = ink ? 212 : 14
    bytes[offset + 1] = ink ? 180 : 14
    bytes[offset + 2] = ink ? 131 : 12
    bytes[offset + 3] = 255
  }
}

const raw = Buffer.alloc((size * 4 + 1) * size)
for (let y = 0; y < size; y += 1) {
  raw[y * (size * 4 + 1)] = 0
  bytes.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
}

const crcTable = new Uint32Array(256)
for (let n = 0; n < 256; n += 1) {
  let c = n
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  crcTable[n] = c
}
function crc32(buffer) {
  let crc = 0xffffffff
  for (const value of buffer) crc = crcTable[(crc ^ value) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const name = Buffer.from(type)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])))
  return Buffer.concat([length, name, data, checksum])
}

const ihdr = Buffer.alloc(13)
ihdr.writeUInt32BE(size, 0)
ihdr.writeUInt32BE(size, 4)
ihdr[8] = 8
ihdr[9] = 6
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw)),
  chunk('IEND', Buffer.alloc(0))
])

await mkdir('resources/icons', { recursive: true })
await new Promise((resolve, reject) => {
  const stream = createWriteStream('resources/icons/icon.png')
  stream.on('finish', resolve)
  stream.on('error', reject)
  stream.end(png)
})
