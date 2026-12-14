/** ASCII INI keys can be edited byte-for-byte in UTF-8/ANSI, or decoded with their UTF-16 BOM. */
export function decodeGameConfig(bytes: Buffer): { text: string; encode: (text: string) => Buffer } {
  const little = bytes[0] === 0xff && bytes[1] === 0xfe
  const big = bytes[0] === 0xfe && bytes[1] === 0xff
  if (little || big) {
    if ((bytes.length - 2) % 2) throw new Error('Invalid UTF-16 game config')
    const content = Buffer.from(bytes.subarray(2))
    if (big) content.swap16()
    return {
      text: content.toString('utf16le'),
      encode: text => {
        const output = Buffer.from(text, 'utf16le')
        if (big) output.swap16()
        return Buffer.concat([bytes.subarray(0, 2), output])
      }
    }
  }
  // Latin-1 is a reversible byte mapping, preserving UTF-8 BOMs and legacy Chinese encodings.
  return {
    text: bytes.toString('latin1'),
    encode: text => Buffer.from(text, 'latin1')
  }
}

const general = /^\s*\[General\]\s*(?:[;#].*)?$/i
const section = /^\s*\[[^\]]+\]/
export function readGameWindowMode(text: string): 0 | 1 | 2 | null {
  let inGeneral = false
  for (const line of text.replace(/^\u00ef\u00bb\u00bf/, '').split(/\r\n|\n|\r/)) {
    if (section.test(line)) inGeneral = general.test(line)
    const match = inGeneral
      ? /^\s*WindowMode\s*=\s*([012])\s*(?:[;#].*)?$/i.exec(line)
      : null
    if (match) {
      return Number(match[1]) as 0 | 1 | 2
    }
  }
  return null
}

export function setGameWindowBorderless(text: string): string {
  const newline = text.match(/\r\n|\n|\r/)?.[0] ?? '\r\n'
  const lines = text.split(/\r\n|\n|\r/)
  let inGeneral = false
  let foundSection = false
  let replaced = false
  let insertAt = lines.length
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/^\u00ef\u00bb\u00bf/, '')
    if (section.test(line)) {
      if (inGeneral && !replaced) insertAt = i
      inGeneral = general.test(line)
      if (inGeneral) foundSection = true
    }
    if (inGeneral && /^\s*WindowMode\s*=/i.test(line)) {
      lines[i] = lines[i].replace(
        /(WindowMode\s*=\s*)[^\s;#]*/i,
        (_match, prefix: string) => `${prefix}2`
      )
      replaced = true
    }
  }
  if (!replaced) {
    if (!foundSection) {
      lines.push('[General]', 'WindowMode=2')
    } else {
      lines.splice(insertAt, 0, 'WindowMode=2')
    }
  }
  return lines.join(newline)
}
