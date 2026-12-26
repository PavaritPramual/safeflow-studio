import { useRef, useState } from 'react'
import { Check, ChevronDown, FilePenLine, House, SlidersHorizontal, X } from 'lucide-react'
import { devices, preference, remember } from './simulator'
import { stateCode } from './state-code'

export const draftPath = '/dashboard?home=experimental'
const homes = [
  { path: '/dashboard', name: 'Standard Home', note: 'Simulator & runs', icon: House },
  { path: draftPath, name: 'Experimental Home', note: 'Local draft only', icon: FilePenLine },
]

export function HomePicker({ draft, navigate }: { draft: boolean; navigate: (path: string) => void }) {
  const picker = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const current = homes[draft ? 1 : 0]
  return (
    <div className="home-name">
      <button
        className="plain home-picker"
        popoverTarget="home-options"
        ref={trigger}
        onClick={(e) => {
          const left = e.currentTarget.getBoundingClientRect().left
          picker.current?.style.setProperty('--picker-left', left + 'px')
        }}
      >
        <House /> {current.name} <ChevronDown />
      </button>
      <div id="home-options" role="group" aria-label="Choose home" popover="auto" ref={picker}>
        {homes.map(({ path, name, note, icon: Icon }) => (
          <button key={path} aria-pressed={current.path === path} onClick={() => {
            picker.current?.hidePopover()
            trigger.current?.focus()
            if (current.path !== path) navigate(path)
          }}>
            <Icon />
            <span>{name}<small>{note}</small></span>
            {current.path === path && <Check />}
          </button>
        ))}
      </div>
    </div>
  )
}

// Draft values describe a proposed initial state. No simulator time, run ID or decision.
const draftKey = 'experimental-home.initial.v1'
const defaults = { windowOpen: false, acOn: true, fanOn: false }
type Initial = typeof defaults

export function readDraft() {
  const stored = preference(draftKey)
  if (stored === null) return { initial: defaults, invalid: false }
  try {
    const data = JSON.parse(stored)
    if (data && Object.keys(data).length === devices.length &&
        devices.every(({ field }) => typeof data[field] === 'boolean')) {
      const { windowOpen, acOn, fanOn } = data
      return { initial: { windowOpen, acOn, fanOn } as Initial, invalid: false }
    }
  } catch {
    // Preserve the original until the user explicitly saves a replacement.
  }
  return { initial: defaults, invalid: true }
}

export function DraftEditor({ draft, onSave, onOpenChange }: {
  draft: ReturnType<typeof readDraft>
  onSave: (next: ReturnType<typeof readDraft>) => void
  onOpenChange: (value: boolean) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [next, setNext] = useState(draft.initial)
  const [failed, setFailed] = useState(false)
  return (
    <>
      <button className="initial-state" onClick={() => {
        setNext(draft.initial)
        setFailed(false)
        dialog.current?.showModal()
        onOpenChange(true)
      }}>
        <SlidersHorizontal /> Initial state
      </button>
      <dialog
        className="state-key draft-editor"
        aria-labelledby="draft-title"
        ref={dialog}
        onClose={() => onOpenChange(false)}
      >
        <header className="home-header">
          <h2 id="draft-title">Initial state <code>{stateCode(next)}</code></h2>
          <button className="plain ml-auto" aria-label="Close" onClick={() => dialog.current?.close()}>
            <X />
          </button>
        </header>
        <p>Set the starting values for this browser’s draft. No commands are sent to the simulator.</p>
        {devices.map(({ name, field, icon: Icon, on, off }) => (
          <div key={field} className="draft-row">
            <Icon />
            <strong>{name}</strong>
            <div role="group" aria-label={name}>
              {[false, true].map((value) => (
                <button
                  key={String(value)}
                  aria-pressed={next[field] === value}
                  onClick={() => setNext({ ...next, [field]: value })}
                >
                  {next[field] === value && <Check />}
                  {value ? on : off}
                </button>
              ))}
            </div>
          </div>
        ))}
        {draft.invalid && <p>Saving will replace the unreadable initial state.</p>}
        {failed && <p role="alert">Could not save the draft. Check browser storage and try again.</p>}
        <footer>
          <button className="plain" onClick={() => dialog.current?.close()}>Cancel</button>
          <button className="primary" onClick={() => {
            if (!remember(draftKey, JSON.stringify(next))) {
              setFailed(true)
              return
            }
            onSave({ initial: next, invalid: false })
            dialog.current?.close()
          }}>{draft.invalid ? 'Replace draft' : 'Save draft'}</button>
        </footer>
      </dialog>
    </>
  )
}
