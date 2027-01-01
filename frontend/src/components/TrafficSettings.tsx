import { useState } from 'react'
import { LA_LINEA, SAN_ROQUE } from '../features/demo/constants'
import { fetchIncidents, TrafficError, type Box } from '../features/traffic/traffic'
import { MONTHLY_LIMIT, spendQuery, usedThisMonth } from '../features/traffic/trafficKey'
import type { TrafficStatus } from '../features/traffic/useTraffic'
import { Field, Switch } from './Fields'
import { Icon } from './Icon'

/** Para probar la clave vale cualquier sitio: el de la demo, y así no se manda dónde está el coche. */
const TEST_BOX: Box = [Math.min(LA_LINEA[0], SAN_ROQUE[0]) - .1, Math.min(LA_LINEA[1], SAN_ROQUE[1]) - .1, Math.max(LA_LINEA[0], SAN_ROQUE[0]) + .1, Math.max(LA_LINEA[1], SAN_ROQUE[1]) + .1]

const PROBLEMS: Partial<Record<TrafficStatus, string>> = {
  key: 'TomTom no acepta la clave. Mira que esté copiada entera y que no le falte el permiso de tráfico (Traffic API).',
  limit: 'TomTom dice que se han hecho demasiadas consultas. La app lo vuelve a intentar dentro de media hora.',
  down: 'No se ha podido preguntar a TomTom. Puede ser la conexión o su servicio.',
  spent: 'Se han gastado las consultas de este mes. El tráfico vuelve el día 1.',
}

export function TrafficSettings({ enabled, onEnabled, apiKey, onKey, status }: {
  enabled: boolean
  onEnabled: (enabled: boolean) => void
  apiKey: string
  /** Devuelve false si no se ha podido guardar. */
  onKey: (key: string) => boolean
  /** Cómo fue la última consulta conduciendo. */
  status: TrafficStatus
}) {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const problem = PROBLEMS[status]

  const save = async () => {
    const key = draft.trim()
    if (!key || busy) return
    setBusy(true)
    setResult(null)
    try {
      if (!spendQuery(Date.now())) throw new TrafficError('limit')
      await fetchIncidents(key, TEST_BOX)
      const kept = onKey(key)
      setDraft('')
      setResult({ ok: kept, text: kept ? 'La clave funciona y está guardada.' : 'La clave funciona, pero este aparato no deja guardarla: se perderá al cerrar la app.' })
    } catch (error) {
      // No se guarda: se queda escrita para corregirla o volver a probar.
      setResult({ ok: false, text: PROBLEMS[error instanceof TrafficError ? error.reason : 'down']! })
    } finally {
      setBusy(false)
    }
  }

  return <>
    <Switch label="Tráfico y accidentes" detail={!enabled ? 'Avisa de lo que haya en tu ruta, con internet' : apiKey ? 'Al navegar con REAL GPS' : 'Falta la clave de TomTom'} checked={enabled} onChange={onEnabled} />
    {enabled && <>
      {apiKey
        ? <button type="button" className="cockpit-button cockpit-button--secondary" onClick={() => { onKey(''); setResult(null) }}><Icon name="close" size={20} />Quitar la clave de TomTom</button>
        : <form onSubmit={(event) => { event.preventDefault(); void save() }}>
          <Field label="Clave de TomTom" type="password" autoCapitalize="none" spellCheck={false} value={draft} onChange={(event) => setDraft(event.target.value)} />
          <button type="submit" className="cockpit-button" disabled={!draft.trim() || busy}>{busy ? 'Comprobando…' : 'Comprobar y guardar'}</button>
        </form>}
      {result ? <p className={result.ok ? 'cockpit-dialog__note' : 'cockpit-dialog__error'} role={result.ok ? 'status' : 'alert'}>{result.text}</p>
        : apiKey && problem && <p className="cockpit-dialog__error" role="alert">{problem}</p>}
      <p className="cockpit-dialog__note">La clave se queda en este aparato y no va en la copia de seguridad. Al navegar, TomTom recibe la zona por la que vas, sin la dirección exacta. Este mes: {usedThisMonth(Date.now())} de {MONTHLY_LIMIT} consultas; al llegar al tope la app deja de preguntar. Puede faltar algún accidente, sobre todo si acaba de pasar. Datos: TomTom.</p>
    </>}
  </>
}
