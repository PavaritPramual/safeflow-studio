import { useRef, useState } from 'react'
import { Check, ChevronDown, FilePenLine, House, SlidersHorizontal, X } from 'lucide-react'
import { devices } from './simulator'
import { builtins, saveDraft, type Draft } from './draft-devices'
import { DeviceIcon } from './device-drawer'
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

export function DraftEditor({ draft, onSave, onOpenChange }: {
  draft: Draft
  onSave: (next: Draft) => void
  onOpenChange: (value: boolean) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [next, setNext] = useState(draft.initial)
  const [items, setItems] = useState(draft.items)
  const types = [...builtins, ...draft.types]
  const [failed, setFailed] = useState(false)
  return (
    <>
      <button className="initial-state" onClick={() => {
        setNext(draft.initial)
        setItems(draft.items)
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
        {items.length > 0 && <p>WAF covers only the original three devices.</p>}
        {items.map((item, i) => {
          const template = types.find((type) => type.typeId === item.typeId)!
          return (
            <label key={item.deviceId} className="draft-row">
              <DeviceIcon icon={template.icon} active={item.initial} />
              <strong>{item.name}</strong>
              <select aria-label={item.name} value={Number(item.initial)}
                onChange={(e) => setItems(items.map((d, n) => i === n ? { ...d, initial: e.target.value === '1' } : d))}>
                <option value="0">{template.off}</option>
                <option value="1">{template.on}</option>
              </select>
            </label>
          )
        })}
        {draft.invalid && <p>Saving will replace the unreadable draft, including any custom types and devices.</p>}
        {failed && <p role="alert">Could not save the draft. Check storage or reload if the draft changed elsewhere.</p>}
        <footer>
          <button className="plain" onClick={() => dialog.current?.close()}>Cancel</button>
          <button className="primary" onClick={() => {
            const updated = saveDraft({ ...draft, initial: next, items })
            if (!updated) {
              setFailed(true)
              return
            }
            onSave(updated)
            dialog.current?.close()
          }}>{draft.invalid ? 'Replace draft' : 'Save draft'}</button>
        </footer>
      </dialog>
    </>
  )
}
