import { describeEmergencyLocation, type KnownPosition } from '../core/emergency'
import { useMeasuredPosition } from '../hooks/useMeasuredPosition'
import { ToolDialog } from './Navigation'

export function EmergencyDialog({ lastKnown, onClose }: { lastKnown: KnownPosition | null; onClose: () => void }) {
  const { position, searching, now } = useMeasuredPosition(lastKnown)
  return <ToolDialog title="Emergencia 112" icon="phone" danger text={describeEmergencyLocation(position, searching, now)} onClose={onClose} />
}
