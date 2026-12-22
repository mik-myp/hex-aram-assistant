// Real child process used by the native-helper tests; only OCR itself is simulated.
const mode = process.argv[2]
const send = (message) => {
  if (process.connected) process.send(message)
}
let bytes = Buffer.alloc(0)
let frameNumber = 0
let quitting = false
process.on('message', () => {}) // Keep the ignored-QUIT fixture alive until the parent kills it.
if (mode !== 'silent-handshake') {
  const line =
    mode === 'unsupported'
      ? 'UNSUPPORTED'
      : mode === 'init-error'
        ? 'ERROR:init'
        : mode === 'startup-json'
          ? '{"ok":true,"text":"unexpected","words":[]}'
          : 'READY:zh-Hans-CN'
  process.stdout.write(`${line}\n`)
  send({ type: 'handshake' })
  if (mode === 'unsupported') process.stdout.end(() => process.exit(0))
} else send({ type: 'started' })

process.stdin.on('data', (chunk) => {
  bytes = Buffer.concat([bytes, chunk])
  while (bytes.length >= 12) {
    const magic = bytes.readUInt32LE(0),
      width = bytes.readUInt32LE(4),
      height = bytes.readUInt32LE(8)
    if (magic === 0x54495551) {
      quitting = true
      const header = bytes.subarray(0, 12).toString('hex')
      bytes = bytes.subarray(12)
      send({ type: 'quit', header })
      if (mode !== 'ignore-quit') process.send({ type: 'closed' }, () => process.exit(0))
      return
    }
    if (
      magic !== 0x314f4248 ||
      width < 1 ||
      height < 1 ||
      width > 4096 ||
      height > 4096 ||
      width * height * 4 > 33554432
    ) {
      process.stdout.write('ERROR:bounds\n')
      return
    }
    const size = width * height * 4
    if (bytes.length < size + 12) return
    const pixels = bytes.subarray(12, 12 + size).toString('hex')
    bytes = bytes.subarray(12 + size)
    send({ type: 'frame', width, height, pixels, frameNumber: ++frameNumber })
    if (mode === 'crash') {
      process.exit(7)
      return
    }
    if (mode === 'silent-frame') continue
    if (mode === 'malformed') {
      process.stdout.write('{"ok":true}\n')
      continue
    }
    if (mode === 'huge-line') {
      process.stdout.write('x'.repeat(4 * 1024 * 1024 + 1))
      continue
    }
    if (mode === 'frame-error') {
      process.stdout.write('ERROR:recognize:-2147024809\n')
      continue
    }
    const response = Buffer.from(
      JSON.stringify({
        ok: true,
        text: '歌利亚巨人',
        words: [{ t: '歌利亚巨人', x0: 0, x1: width, y0: 0, y1: height }]
      }) + '\n'
    )
    // Split within a Chinese UTF-8 character and across the NDJSON line.
    if (mode === 'fragmented') {
      const offset = response.indexOf(Buffer.from('歌')) + 1
      process.stdout.write(response.subarray(0, offset))
      setTimeout(() => process.stdout.write(response.subarray(offset)), 5)
    } else process.stdout.write(response)
  }
})
process.stdin.on('end', () => {
  if (!quitting) process.exit(0)
})
