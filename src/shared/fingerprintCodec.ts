export function encodeFingerprintBytesBase64(bytes: Uint8Array): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0
    const triple = (b0 << 16) | (b1 << 8) | b2
    out += chars[(triple >> 18) & 63]
    out += chars[(triple >> 12) & 63]
    out += i + 1 < bytes.length ? chars[(triple >> 6) & 63] : '='
    out += i + 2 < bytes.length ? chars[triple & 63] : '='
  }
  return out
}

export function decodeFingerprintBytesBase64(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '')
  const outLen = Math.floor((clean.length * 3) / 4)
  const out = new Uint8Array(outLen)
  const lookup = (c: number): number => {
    if (c >= 65 && c <= 90) return c - 65
    if (c >= 97 && c <= 122) return c - 71
    if (c >= 48 && c <= 57) return c + 4
    if (c === 43) return 62
    if (c === 47) return 63
    return 0
  }
  let oi = 0
  for (let i = 0; i < clean.length; i += 4) {
    const a = lookup(clean.charCodeAt(i))
    const b = i + 1 < clean.length ? lookup(clean.charCodeAt(i + 1)) : 0
    const c = i + 2 < clean.length ? lookup(clean.charCodeAt(i + 2)) : 0
    const d = i + 3 < clean.length ? lookup(clean.charCodeAt(i + 3)) : 0
    const triple = (a << 18) | (b << 12) | (c << 6) | d
    if (oi < outLen) out[oi++] = (triple >> 16) & 255
    if (oi < outLen) out[oi++] = (triple >> 8) & 255
    if (oi < outLen) out[oi++] = triple & 255
  }
  return out
}
