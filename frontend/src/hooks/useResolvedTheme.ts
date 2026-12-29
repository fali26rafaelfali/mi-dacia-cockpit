import { useEffect, useSyncExternalStore } from 'react'

const lightQuery = () => typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: light)') : null
const systemIsLight = () => lightQuery()?.matches ?? false
const onSystemChange = (notify: () => void) => {
  const query = lightQuery()
  query?.addEventListener('change', notify)
  return () => query?.removeEventListener('change', notify)
}

/** «Automático» sigue el tema de la tablet, y la barra de Android toma el color de la app. */
export function useResolvedTheme(setting: string): 'dark' | 'light' {
  const systemLight = useSyncExternalStore(onSystemChange, systemIsLight)
  const theme = setting === 'light' || (setting === 'system' && systemLight) ? 'light' : 'dark'
  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#e9edf1' : '#0b0e12')
  }, [theme])
  return theme
}
