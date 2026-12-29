import { useId, type InputHTMLAttributes, type ReactNode } from 'react'

export function Field({ label, ...input }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId()
  return (
    <div className="cockpit-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} autoComplete="off" {...input} />
    </div>
  )
}

/** Fila entera pulsable: en marcha es más fácil acertar que con un interruptor pequeño. */
export function Switch({ label, detail, checked, onChange }: { label: string; detail?: ReactNode; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} className="cockpit-switch" onClick={() => onChange(!checked)}>
      <span><strong>{label}</strong>{detail && <small>{detail}</small>}</span>
      <i aria-hidden="true" />
    </button>
  )
}

export function Choices<Value extends string | number>({ label, options, value, onChange }: {
  label: string
  options: { value: Value; label: string }[]
  value: Value
  onChange: (value: Value) => void
}) {
  return (
    <div className="cockpit-segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button type="button" key={option.value} className={option.value === value ? 'is-active' : ''} aria-pressed={option.value === value} onClick={() => onChange(option.value)}>{option.label}</button>
      ))}
    </div>
  )
}
