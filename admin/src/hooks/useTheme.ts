import { useCallback, useEffect, useState } from 'react'

export type AdminTheme = 'dark' | 'light'

const STORAGE_KEY = 'hexbuddy-admin-theme'
const THEME_EVENT = 'hexbuddy-admin-theme-change'

function readInitialTheme(): AdminTheme {
  if (typeof window === 'undefined') return 'dark'
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

function applyThemeToDocument(theme: AdminTheme): void {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.classList.toggle('light', theme === 'light')
}

export function useAdminTheme() {
  const [theme, setThemeState] = useState<AdminTheme>(readInitialTheme)

  useEffect(() => {
    applyThemeToDocument(theme)
  }, [theme])

  useEffect(() => {
    const sync = () => setThemeState(readInitialTheme())
    window.addEventListener(THEME_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(THEME_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  const setTheme = useCallback((next: AdminTheme) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {}
    applyThemeToDocument(next)
    setThemeState(next)
    window.dispatchEvent(new Event(THEME_EVENT))
  }, [])

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'dark' ? 'light' : 'dark')
  }, [setTheme, theme])

  return { theme, setTheme, toggleTheme }
}
