import { useRef, useState } from 'react'
import {
  ArrowLeft, Check, DoorClosed, Lamp, Lightbulb, Lock, Plug, Plus, Trash2, X,
} from 'lucide-react'
import { Appliance } from './board-tools'
import { devices } from './simulator'
import {
  builtins, commandError, deviceError, icons, slug, typeError,
  type DeviceType, type Instance, type SymbolName, type Transition,
} from './draft-devices'
import './device-drawer.css'

export function DeviceIcon({ icon, active }: { icon: SymbolName; active: boolean }) {
  if (icon === 'Window' || icon === 'Air conditioner' || icon === 'Fan') {
    const field = devices.find((device) => device.name === icon)!.field
    return <Appliance field={field} active={active} />
  }
  const Icon = { Lamp, Lightbulb, Plug, Lock, Door: DoorClosed }[icon]
  return <Icon className="device-icon" aria-hidden />
}

function StateSelect({ type, value, label, change }: {
  type: DeviceType
  value: boolean
  label: string
  change: (value: boolean) => void
}) {
  return (
    <select aria-label={label} value={Number(value)} onChange={(e) => change(e.target.value === '1')}>
      <option value="0">{type.off || 'State 1'}</option>
      <option value="1">{type.on || 'State 2'}</option>
    </select>
  )
}

export function Commands({ type }: { type: DeviceType }) {
  return (
    <div className="device-commands">
      {[...new Set(type.transitions.map((row) => row.command))].map((cmd) => <code key={cmd}>{cmd}</code>)}
    </div>
  )
}

function CreateType({ types, save, back, close }: {
  types: DeviceType[]
  save: (type: DeviceType) => boolean
  back: () => void
  close: () => void
}) {
  const [type, setType] = useState<DeviceType>(() => ({
    typeId: crypto.randomUUID(), name: '', icon: 'Lamp', off: 'Off', on: 'On', initial: false,
    transitions: [
      { command: '', from: false, to: true },
      { command: '', from: true, to: false },
    ],
  }))
  const [error, setError] = useState('')
  function change(patch: Partial<DeviceType>) {
    setType({ ...type, ...patch })
    setError('')
  }
  function update(index: number, patch: Partial<Transition>) {
    change({ transitions: type.transitions.map((row, i) => i === index ? { ...row, ...patch } : row) })
  }
  const suggested = (row: Transition) => {
    const prefix = slug(type.name)
    const action = slug(row.to ? type.on : type.off)
    return prefix && action ? prefix + '.' + action : ''
  }
  return (
    <form onSubmit={(event) => {
      event.preventDefault()
      const next = {
        ...type, name: type.name.trim(), off: type.off.trim(), on: type.on.trim(),
        transitions: type.transitions.map((row) => ({
          ...row, command: row.command.trim() || suggested(row),
        })),
      }
      const issue = typeError(next, types)
      if (issue) setError(issue)
      else if (!save(next)) setError('Could not save type. Check storage or reload if the draft changed elsewhere.')
    }}>
      <header>
        <button type="button" className="plain" aria-label="Back to devices" onClick={back}><ArrowLeft /></button>
        <h2 id="device-drawer-title">Create device type</h2>
        <button type="button" className="plain ml-auto" aria-label="Close" onClick={close}><X /></button>
      </header>
      <div className="drawer-content">
        <label>Type name
          <input autoFocus placeholder="Lamp" value={type.name} maxLength={40}
            onChange={(e) => change({ name: e.target.value })} />
        </label>
        <fieldset>
          <legend>Icon</legend>
          <div className="device-icons">
            {icons.map((icon) => (
              <button type="button" key={icon} title={icon} aria-label={icon}
                aria-pressed={type.icon === icon} onClick={() => change({ icon })}>
                <DeviceIcon icon={icon} active />
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset className="state-options">
          <legend>States</legend>
          {(['off', 'on'] as const).map((key, i) => (
            <div key={key}>
              <input type="radio" name="default" aria-label={`Default state ${i + 1}`}
                checked={type.initial === !!i} onChange={() => change({ initial: !!i })} />
              <input aria-label={`State ${i + 1}`} value={type[key]} maxLength={24}
                onChange={(e) => change({ [key]: e.target.value })} />
              {type.initial === !!i && <small>Default</small>}
            </div>
          ))}
        </fieldset>
        <section>
          <div className="transition-heading">
            <h3>Transitions</h3>
            <button type="button" className="plain" onClick={() => change({
              transitions: [...type.transitions, { command: '', from: false, to: true }],
            })}><Plus />Add transition</button>
          </div>
          <div className="type-edge" aria-hidden><span>Command</span><span>From</span><span>To</span></div>
          {type.transitions.map((row, i) => (
            <div className="type-edge" key={i}>
              <input aria-label={`Command ${i + 1}`} spellCheck={false} maxLength={64}
                placeholder={commandError(suggested(row)) ? 'Enter command' : suggested(row)} value={row.command}
                onChange={(e) => update(i, { command: e.target.value })} />
              <StateSelect label={`From ${i + 1}`} type={type} value={row.from} change={(from) => update(i, { from })} />
              <StateSelect label={`To ${i + 1}`} type={type} value={row.to} change={(to) => update(i, { to })} />
              <button type="button" className="plain" aria-label={`Remove transition ${i + 1}`}
                onClick={() => change({ transitions: type.transitions.filter((_, n) => i !== n) })}>
                <Trash2 />
              </button>
            </div>
          ))}
          <p>Blank commands use the suggestions shown. Types are saved in this browser for reuse.</p>
          {type.name.trim() && type.transitions.some((row) => !row.command.trim() && commandError(suggested(row))) &&
            <p>Enter commands manually where no suggestion fits. Use up to 64 characters.</p>}
        </section>
      </div>
      <footer>
        {error && <p role="alert">{error}</p>}
        <button type="button" onClick={back}>Cancel</button>
        <button className="primary">Save type</button>
      </footer>
    </form>
  )
}

export function AddDevice({ custom, items, saveType, add }: {
  custom: DeviceType[]
  items: Instance[]
  saveType: (type: DeviceType) => boolean
  add: (item: Instance) => void
}) {
  const drawer = useRef<HTMLDialogElement>(null)
  const [creating, setCreating] = useState(false)
  const [selected, setSelected] = useState(builtins[0])
  const [name, setName] = useState('')
  const [id, setId] = useState<string | null>(null)
  const [initial, setInitial] = useState(false)
  const [error, setError] = useState('')
  const types = [...builtins, ...custom]
  function pick(type: DeviceType) {
    setSelected(type)
    setInitial(type.initial)
    setError('')
  }
  const close = () => drawer.current?.close()
  return (
    <>
      <button className="add-device" onClick={() => {
        pick(builtins[0])
        setName('')
        setId(null)
        setCreating(false)
        drawer.current?.showModal()
      }}><Plus />Add device</button>
      <dialog className="device-drawer" ref={drawer} aria-labelledby="device-drawer-title"
        onKeyDown={(event) => event.stopPropagation()}>
        {creating ? (
          <CreateType types={types} close={close} back={() => setCreating(false)} save={(type) => {
            if (!saveType(type)) return false
            pick(type)
            setCreating(false)
            return true
          }} />
        ) : (
          <form onSubmit={(event) => {
            event.preventDefault()
            const item = { name: name.trim(), deviceId: (id ?? slug(name)).trim(), typeId: selected.typeId, initial }
            const issue = deviceError(item, items, types)
            if (issue) return setError(issue)
            add(item)
            close()
          }}>
            <header>
              <h2 id="device-drawer-title">Add device</h2>
              <button type="button" className="plain ml-auto" aria-label="Close" onClick={close}><X /></button>
            </header>
            <div className="drawer-content">
              <fieldset>
                <legend>Device type</legend>
                <div className="device-options">
                  {types.map((type) => (
                    <button key={type.typeId} type="button"
                      aria-pressed={type.typeId === selected.typeId} onClick={() => pick(type)}>
                      <DeviceIcon icon={type.icon} active />
                      {type.name}
                      {type.typeId === selected.typeId && <Check className="type-tick" />}
                    </button>
                  ))}
                </div>
                <button type="button" className="plain create-type" onClick={() => setCreating(true)}>
                  <Plus />Create device type
                </button>
              </fieldset>
              <label>Device name
                <input placeholder="Desk lamp" value={name} maxLength={48}
                  onChange={(e) => { setName(e.target.value); setError('') }} />
              </label>
              <label>Device ID
                <input className="device-id" placeholder="desk_lamp" spellCheck={false} maxLength={48}
                  value={id ?? slug(name)} onChange={(e) => { setId(e.target.value); setError('') }} />
              </label>
              <label>Initial state
                <StateSelect type={selected} label="Initial state" value={initial} change={setInitial} />
              </label>
              <section>
                <h3>Supported commands</h3>
                <Commands type={selected} />
                <p>Save layout to keep added devices in this local draft.</p>
              </section>
            </div>
            <footer>
              {error && <p role="alert">{error}</p>}
              <button type="button" onClick={close}>Cancel</button>
              <button className="primary">Add to board</button>
            </footer>
          </form>
        )}
      </dialog>
    </>
  )
}
