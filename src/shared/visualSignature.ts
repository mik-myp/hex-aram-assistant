export function computeSignatureDiff(a: Uint8Array | null, b: Uint8Array): number {
  if (!a || a.length !== b.length || a.length === 0) return 255
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
  return sum / a.length
}

export function hasVisualFrameChanged(a: Uint8Array | null, b: Uint8Array): boolean {
  if (!a || a.length !== b.length || a.length === 0) return true
  let sum = 0
  let maxDiff = 0
  for (let i = 0; i < a.length; i++) {
    const difference = Math.abs(a[i] - b[i])
    sum += difference
    if (difference > maxDiff) maxDiff = difference
  }
  return maxDiff > 24 || sum / a.length > 3.5
}

export function computeBgraVisualSignature(
  bgra: Uint8Array,
  imgW: number,
  imgH: number
): { sig: Uint8Array; contrastSpan: number } {
  const gridWidth = 24
  const gridHeight = 6
  const sig = new Uint8Array(gridWidth * gridHeight)
  let minLuma = 255
  let maxLuma = 0
  const stepX = imgW / gridWidth
  const stepY = imgH / gridHeight

  for (let gridY = 0; gridY < gridHeight; gridY++) {
    const pixelY = Math.min(imgH - 1, Math.floor((gridY + 0.5) * stepY))
    for (let gridX = 0; gridX < gridWidth; gridX++) {
      const pixelX = Math.min(imgW - 1, Math.floor((gridX + 0.5) * stepX))
      const index = (pixelY * imgW + pixelX) * 4
      const luma = Math.round(
        (bgra[index] * 114 + bgra[index + 1] * 587 + bgra[index + 2] * 299) / 1000
      )
      sig[gridY * gridWidth + gridX] = luma
      if (luma < minLuma) minLuma = luma
      if (luma > maxLuma) maxLuma = luma
    }
  }
  return { sig, contrastSpan: maxLuma - minLuma }
}
