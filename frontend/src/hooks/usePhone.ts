import { useSyncExternalStore } from 'react'

/** De pie o tumbado. Las tablets más pequeñas tumbadas pasan de 480 de alto o de 960 de ancho. La misma medida está en App.css. */
const PHONE = '(max-width:700px),(max-width:960px) and (max-height:480px)'
const phoneQuery = () => typeof window.matchMedia === 'function' ? window.matchMedia(PHONE) : null
const isPhone = () => phoneQuery()?.matches ?? false
const onChange = (notify: () => void) => {
  const query = phoneQuery()
  query?.addEventListener('change', notify)
  return () => query?.removeEventListener('change', notify)
}

/** La app va en la pantalla de un móvil, y no en la de una tablet. */
export const usePhone = () => useSyncExternalStore(onChange, isPhone)
