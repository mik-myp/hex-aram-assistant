import { toPinyinIndex } from './pinyin'

export function shopItemSearchLabel(name: string): string {
  const initials = toPinyinIndex(name).initials
  return initials ? `${name} · ${initials}` : name
}
