import { deflateSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'

const BG = [124, 92, 255]

function crc32(buf) {
  let c
  const table = []
  for (let n = 0; n < 256; n++) {
    c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  let crc = 0xffffffff
  for (const byte of buf) crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function png(size, pixels) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function inNote(x, y) {
  const dx = (x - 0.42) / 0.13
  const dy = (y - 0.68) / 0.098
  if (dx * dx + dy * dy <= 1) return true
  if (x >= 0.5 && x <= 0.545 && y >= 0.3 && y <= 0.68) return true
  if (y >= 0.3 && y <= 0.48) {
    const t = (y - 0.3) / 0.18
    if (x >= 0.545 && x <= 0.545 + 0.16 * (1 - t)) return true
  }
  return false
}

function render(size) {
  const ss = 4
  const pixels = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let hits = 0
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size
          const v = (y + (sy + 0.5) / ss) / size
          if (inNote(u, v)) hits++
        }
      }
      const alpha = hits / (ss * ss)
      const i = (y * size + x) * 4
      pixels[i] = Math.round(BG[0] * (1 - alpha) + 255 * alpha)
      pixels[i + 1] = Math.round(BG[1] * (1 - alpha) + 255 * alpha)
      pixels[i + 2] = Math.round(BG[2] * (1 - alpha) + 255 * alpha)
      pixels[i + 3] = 255
    }
  }
  return png(size, pixels)
}

writeFileSync('public/icon-192.png', render(192))
writeFileSync('public/icon-512.png', render(512))
console.log('icons written')
