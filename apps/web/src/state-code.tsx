import { useRef } from 'react'
import { CircleHelp, X } from 'lucide-react'
import type { HomeState } from '../../../packages/contracts/home'
import { devices } from './simulator'

type Bits = Pick<HomeState, (typeof devices)[number]['field']>

export function stateCode(state: Bits) {
  return devices.map(({ field }) => Number(state[field])).join('')
}

export function StateCode({ state, label = 'State code' }: { state: Bits; label?: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const code = stateCode(state)
  return (
    <>
      <button className="state-code" aria-label={`Explain ${label} ${code}`}
        onClick={() => dialog.current?.showModal()}>
        <span>WAF</span><code>{code}</code><CircleHelp aria-hidden />
      </button>
      <dialog className="state-key" aria-label="State code" ref={dialog}>
        <header className="home-header">
          <h2>{label} <code>{code}</code></h2>
          <button className="plain ml-auto" aria-label="Close" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </header>
        <p>Read the digits from left to right. Each digit describes one device.</p>
        {devices.map(({ letter, name, field, on, off }, index) => (
          <div className="bit-row" key={field}>
            <code>{letter}</code>
            <div><strong>{name}</strong><small>0 = {off} · 1 = {on}</small></div>
            <span>{state[field] ? on : off}</span>
            <code data-active={state[field]}>{code[index]}</code>
          </div>
        ))}
        <p>000 means the window is closed, the air conditioner is off and the fan is off.</p>
      </dialog>
    </>
  )
}
