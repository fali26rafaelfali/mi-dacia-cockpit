/**
 * La clave de TomTom y las consultas gastadas. Los nombres no empiezan por «cockpit_» a propósito: así la clave no
 * sale en la copia de seguridad, que es un archivo que se puede mandar a cualquiera.
 */
const KEY = 'tomtom_key'
const USED = 'tomtom_used'

/** TomTom da 2.500 al mes por clave. Con este tope por aparato caben dos (la tablet y el móvil) sin pasarse. */
export const MONTHLY_LIMIT = 1_200

export function loadTrafficKey(): string {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

/** Devuelve false si no se ha podido guardar. */
export function saveTrafficKey(key: string): boolean {
  try {
    if (key) localStorage.setItem(KEY, key)
    else localStorage.removeItem(KEY)
    return true
  } catch {
    return false
  }
}

const monthOf = (now: number) => new Date(now).toISOString().slice(0, 7)

export function usedThisMonth(now: number): number {
  try {
    const saved = JSON.parse(localStorage.getItem(USED) ?? 'null') as { month?: string; count?: number } | null
    return saved?.month === monthOf(now) && Number.isFinite(saved.count) ? saved.count! : 0
  } catch {
    return 0
  }
}

/** Apunta una consulta. Devuelve false, y no hay que hacerla, si ya no quedan o no se puede llevar la cuenta. */
export function spendQuery(now: number): boolean {
  const count = usedThisMonth(now)
  if (count >= MONTHLY_LIMIT) return false
  try {
    localStorage.setItem(USED, JSON.stringify({ month: monthOf(now), count: count + 1 }))
    return true
  } catch {
    return false
  }
}
