import { useState } from 'react'
import { formatBackupDay } from '../features/backup/backup'
import { DialogFrame } from './DialogFrame'
import { Icon } from './Icon'

export function BackupDialog({ lastBackupAt, onSave, onRestore, onClose }: { lastBackupAt: number; onSave: () => void; onRestore: () => void; onClose: () => void }) {
  const [saved, setSaved] = useState(false)
  return (
    <DialogFrame title="Copia de seguridad" icon="backup" onClose={onClose}>
      <p>Guarda en un archivo tus viajes, destinos, repostajes, mantenimiento, ajustes y dónde aparcaste.</p>
      {!saved && <p><strong>{lastBackupAt ? `Última copia: ${formatBackupDay(lastBackupAt)}.` : 'No consta ninguna copia hecha desde esta tablet.'}</strong></p>}
      {saved && <p className="cockpit-dialog__ok" role="status">Copia enviada a las descargas de la tablet. Guárdala también fuera de ella, por si se estropea o se pierde.</p>}
      <button type="button" className="cockpit-button" onClick={() => { onSave(); setSaved(true) }}><Icon name="download" size={20} />Guardar una copia</button>
      <button type="button" className="cockpit-button cockpit-button--secondary" onClick={onRestore}><Icon name="restore" size={20} />Restaurar una copia</button>
      <p className="cockpit-dialog__note">El archivo no lleva contraseña e incluye tu casa, tu trabajo y los lugares y horas de tus recorridos: no lo compartas.</p>
      <button type="button" className="cockpit-button cockpit-button--secondary" onClick={onClose}>Cerrar</button>
    </DialogFrame>
  )
}
