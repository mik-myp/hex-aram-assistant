import { toPinyinIndex } from './pinyin'

export function shopItemSearchLabel(name: string): string {
  const initials = toPinyinIndex(name).initials
  return initials ? `${name} · ${initials}` : name
}

export function shopItemCopyTip(name: string): string {
  const initials = toPinyinIndex(name).initials
  return `✓ 已复制「${name}」${initials ? `· 商店若不能粘贴可直接输入 ${initials}` : ''}`
}
