export interface ShareImageResult {
  ok: boolean
  message: string
  canceled?: boolean
  filePath?: string
}

export interface ShareImageApi {
  fetchShareAssetDataUrls: (urls: string[]) => Promise<Record<string, string | null>>
  copyShareImagePng: (dataUrl: string) => Promise<ShareImageResult>
  saveShareImagePng: (dataUrl: string, suggestedName: string) => Promise<ShareImageResult>
}
